/**
 * EXCEL-11 — Historial de Control de Efectivo (SOLO LECTURA).
 *
 * Endpoint: GET /api/cash-control/ledger?bag=mn&business=MCH&period=YYYY-MM
 *
 * Devuelve la lista cronológica unificada de TODAS las variaciones de una bolsa
 * dentro del mes: ventas (por día), gastos, devoluciones, compras de divisas,
 * pagos de salario, inyecciones y ajustes de apertura (override del dueño).
 * Reusa las mismas reglas de atribución del arqueo (computeBags en index.js):
 *   - ventas/sesiones por sede de origen (inventories.business)
 *   - expenses/returns/currency_purchases por sesión→sede o usuario→sede
 *   - ajuste de apertura = settings bag_opening_override_<period>[_<biz>]_<bag>
 * No modifica ningún dato: solo SELECT.
 */

module.exports = function routesCashLedger({ db, app, logError, authenticate }) {

    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const BAGS = ['mn', 'transfer', 'usd', 'eur'];

    app.get('/api/cash-control/ledger', authenticate, (req, res) => {
        try {
            const { bag: bagRaw, business, period } = req.query;
            const bag = BAGS.includes(bagRaw) ? bagRaw : 'mn';
            if (!period || !/^\d{4}-\d{2}$/.test(period)) {
                return res.status(400).json({ error: "period YYYY-MM obligatorio." });
            }
            let biz = business && String(business).trim() !== '' ? String(business).trim() : null;
            if (biz && !['MCH', 'M&R'].includes(biz)) {
                return res.status(400).json({ error: "business inválido. Valores: MCH o M%26R." });
            }

            const [year, month] = period.split('-').map(Number);
            // QA-CAJA-02/04 (auditoría ChatGPT): el mes debe existir (1..12) y el año es de 4
            // dígitos; antes "2026-13" pasaba el regex y producía un rango sin sentido.
            if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
                return res.status(400).json({ error: "period inválido: use un año 2000-2100 y un mes 01-12." });
            }
            // QA-CAJA-02 (2026-12-02): las fechas de la DB son texto LOCAL ("YYYY-MM-DD HH:MM:SS").
            // Construirlas con toISOString() las convertía a UTC (en Kentucky, UTC-4/-5 según fecha):
            // el día 1 quedaba fuera (el espacio ordena antes que la 'T') y colaba filas del mes
            // siguiente. Medido en noviembre 2026: 26 ventas/1.256.000 en vez de 27/1.369.650.
            const pad2 = (n) => String(n).padStart(2, '0');
            const startIso = `${year}-${pad2(month)}-01 00:00:00`;
            // QA-CAJA-06 (auditoría ChatGPT): intervalo SEMIABIERTO [inicio, inicio del mes
            // siguiente). Un tope inclusivo "23:59:59" descartaba las fechas ISO del último día
            // ("2026-11-30T23:59:59.000Z"), porque 'T' ordena después del espacio.
            const nextY = month === 12 ? year + 1 : year;
            const nextM = month === 12 ? 1 : month + 1;
            const endExclusive = `${nextY}-${pad2(nextM)}-01 00:00:00`;

            // Sedes del negocio (mismo criterio que /api/cash-control: legacy '1.0' → MCH)
            let invIds = null;
            if (biz) {
                invIds = db.prepare('SELECT id FROM inventories WHERE business = ?').all(biz).map(r => r.id);
                if (biz === 'MCH' && !invIds.includes('1.0')) invIds = [...invIds, '1.0'];
            }
            const hasInv = !!(invIds && invIds.length);
            const invPh = hasInv ? invIds.map(() => '?').join(',') : '';
            const invF = (alias) => hasInv ? ` AND ${alias}.inventory_id IN (${invPh})` : '';
            // Atribución por ORIGEN para tablas sin inventory_id (sesión→sede o usuario→sede)
            const originF = hasInv ? ` AND COALESCE(ss.inventory_id, u.inventory_id, '') IN (${invPh})` : '';
            const invP = hasInv ? [...invIds] : [];

            // Nombre de referencia de sede/usuario (quién / dónde)
            const invNames = {};
            db.prepare('SELECT id, name FROM inventories').all().forEach(r => { invNames[r.id] = r.name; });
            const userName = (id) => (db.prepare('SELECT username FROM users WHERE id = ?').get(id) || {}).username || null;
            const invRef = (id) => invNames[id] || id || null;

            // ---------- SALDO INICIAL (heredado, mismas fórmulas de computeBags) ----------
            const beforeCond = "date < ?";
            const salesB = db.prepare(`
                SELECT
                    COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total
                                      WHEN payment_method = 'mixed' THEN COALESCE(cash_amount, 0) ELSE 0 END), 0) AS cash,
                    COALESCE(SUM(CASE WHEN payment_method = 'transfer' THEN total
                                      WHEN payment_method = 'mixed' THEN COALESCE(transfer_amount, 0) ELSE 0 END), 0) AS transfer
                FROM sales s WHERE ${beforeCond}${invF('s')}
            `).get(startIso, ...invP) || {};
            const injB = db.prepare(`
                SELECT COALESCE(SUM(ci.amount), 0) AS total
                FROM cash_injections ci JOIN sales_sessions ss ON ss.id = ci.session_id
                WHERE ci.created_at < ?${invF('ss')}
            `).get(startIso, ...invP) || {};
            const expB = db.prepare(`
                SELECT
                    COALESCE(SUM(CASE WHEN e.payment_method = 'cash' THEN e.amount
                                      WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_cash, 0) ELSE 0 END), 0) AS cash,
                    COALESCE(SUM(CASE WHEN e.payment_method = 'transfer' THEN e.amount
                                      WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_transfer, 0) ELSE 0 END), 0) AS transfer
                FROM expenses e
                LEFT JOIN sales_sessions ss ON ss.id = e.session_id
                LEFT JOIN users u ON u.id = e.user_id
                WHERE ${beforeCond}${originF}
            `).get(startIso, ...invP) || {};
            const retB = db.prepare(`
                SELECT COALESCE(SUM(r.amount_returned), 0) AS total
                FROM returns r
                LEFT JOIN sales_sessions ss ON ss.id = r.session_id
                LEFT JOIN users u ON u.id = r.user_id
                WHERE r.payment_method = 'cash' AND r.status = 'approved' AND ${beforeCond}${originF}
            `).get(startIso, ...invP) || {};
            const cpB = db.prepare(`
                SELECT cp.currency,
                       COALESCE(SUM(cp.amount_mn), 0) AS mn,
                       COALESCE(SUM(cp.amount_divisas), 0) AS divisas
                FROM currency_purchases cp
                LEFT JOIN sales_sessions ss ON ss.id = cp.session_id
                LEFT JOIN users u ON u.id = cp.user_id
                WHERE ${beforeCond.replace(/date/g, 'cp.date')}${originF}
                GROUP BY cp.currency
            `).all(startIso, ...invP);
            const cpUsdB = cpB.find(r => r.currency === 'USD') || { mn: 0, divisas: 0 };
            const cpEurB = cpB.find(r => r.currency === 'EUR') || { mn: 0, divisas: 0 };

            let opening = 0;
            // QA-CAJA-07: el saldo inicial solo puede apoyarse en sesiones ANTERIORES al período.
            // Antes tomaba la primera sesión de toda la historia sin filtrar la fecha, así que un
            // período previo al arranque del negocio heredaba un fondo inicial del futuro.
            let firstSession = null;
            if (bag === 'mn') {
                firstSession = hasInv
                    ? db.prepare(`SELECT COALESCE(initial_cash, 0) AS ic FROM sales_sessions WHERE start_time < ? AND inventory_id IN (${invPh}) ORDER BY start_time ASC LIMIT 1`).get(startIso, ...invP)
                    : db.prepare(`SELECT COALESCE(initial_cash, 0) AS ic FROM sales_sessions WHERE start_time < ? ORDER BY start_time ASC LIMIT 1`).get(startIso);
                opening = r2((firstSession?.ic || 0) + (salesB.cash || 0) + (injB.total || 0) - (expB.cash || 0) - (retB.total || 0) - (cpUsdB.mn || 0) - (cpEurB.mn || 0));
            } else if (bag === 'transfer') {
                opening = r2((salesB.transfer || 0) - (expB.transfer || 0));
            } else if (bag === 'usd') {
                opening = r2(cpUsdB.divisas || 0);
            } else if (bag === 'eur') {
                opening = r2(cpEurB.divisas || 0);
            }

            // ---------- LÍNEAS DEL MES ----------
            const lines = [];
            const push = (date, type, amount, reference, meta = {}) => {
                lines.push({ date, type, amount: r2(amount), reference, ...meta });
            };

            // 1) Ajuste de apertura (override del dueño) — DELTA sobre el saldo heredado
            const normBiz = biz === 'M&R' ? 'M%26R' : biz;
            const candidates = [];
            if (normBiz) candidates.push(`bag_opening_override_${period}_${normBiz}_${bag}`);
            candidates.push(`bag_opening_override_${period}_all_${bag}`);
            candidates.push(`bag_opening_override_${period}_${bag}`);
            let openingDelta = 0, openingMeta = null;
            for (const k of candidates) {
                const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
                if (row && Number.isFinite(parseFloat(row.value))) {
                    openingDelta = r2(parseFloat(row.value));
                    const mk = k.replace(`bag_opening_override_${period}`, `bag_opening_override_meta_${period}`);
                    const m = db.prepare('SELECT value FROM settings WHERE key = ?').get(mk);
                    if (m) { try { openingMeta = JSON.parse(String(m.value)); } catch (_) {} }
                    break;
                }
            }
            if (openingDelta !== 0) {
                push(startIso, 'ajuste_apertura', openingDelta,
                    `${openingMeta?.set_by || 'Dueño'}${openingMeta?.note ? ' · ' + openingMeta.note : ''}`);
            }

            // 2) Ventas por día (cash → mn / transfer → transfer)
            if (bag === 'mn' || bag === 'transfer') {
                const col = bag === 'mn' ? 'cash' : 'transfer';
                const sumExpr = bag === 'mn'
                    ? `SUM(CASE WHEN s.payment_method = 'cash' THEN s.total WHEN s.payment_method = 'mixed' THEN COALESCE(s.cash_amount, 0) ELSE 0 END)`
                    : `SUM(CASE WHEN s.payment_method = 'transfer' THEN s.total WHEN s.payment_method = 'mixed' THEN COALESCE(s.transfer_amount, 0) ELSE 0 END)`;
                const rows = db.prepare(`
                    SELECT date(s.date) AS d, ${sumExpr} AS t, COUNT(*) AS n
                    FROM sales s WHERE s.date >= ? AND s.date < ?${invF('s')}
                    GROUP BY d HAVING t != 0 ORDER BY d ASC
                `).all(startIso, endExclusive, ...invP);
                rows.forEach(r => push(r.d + 'T23:59:59.000Z', 'venta', r.t, `${r.n} venta(s) en el día`));
            }

            // 3) Inyecciones (mn)
            if (bag === 'mn') {
                const rows = db.prepare(`
                    SELECT ci.amount, ci.created_at, ci.concept, ss.inventory_id, ci.user_id
                    FROM cash_injections ci JOIN sales_sessions ss ON ss.id = ci.session_id
                    WHERE ci.created_at >= ? AND ci.created_at < ?${invF('ss')}
                    ORDER BY ci.created_at ASC
                `).all(startIso, endExclusive, ...invP);
                rows.forEach(r => push(r.created_at, 'inyeccion', r.amount,
                    `${userName(r.user_id) || '—'} · ${invRef(r.inventory_id) || '—'} · ${r.concept || 'Inyección'}`));
            }

            // 4) Gastos (cash → mn / transfer → transfer)
            if (bag === 'mn' || bag === 'transfer') {
                const expr = bag === 'mn'
                    ? `CASE WHEN e.payment_method = 'cash' THEN e.amount WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_cash, 0) ELSE 0 END`
                    : `CASE WHEN e.payment_method = 'transfer' THEN e.amount WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_transfer, 0) ELSE 0 END`;
                const rows = db.prepare(`
                    SELECT e.date, e.type, e.description, e.amount, e.payment_method, (${expr}) AS part, ss.inventory_id, e.user_id
                    FROM expenses e
                    LEFT JOIN sales_sessions ss ON ss.id = e.session_id
                    LEFT JOIN users u ON u.id = e.user_id
                    WHERE e.date >= ? AND e.date < ? AND (${expr}) != 0${originF}
                    ORDER BY e.date ASC
                `).all(startIso, endExclusive, ...invP);
                rows.forEach(r => push(r.date, 'gasto', -Math.abs(r.part),
                    `${userName(r.user_id) || '—'} · ${invRef(r.inventory_id) || '—'} · ${r.type}${r.description ? ' · ' + r.description : ''}`));
            }

            // 5) Devoluciones en efectivo (mn)
            if (bag === 'mn') {
                const rows = db.prepare(`
                    SELECT r.date, r.amount_returned, r.type, ss.inventory_id, r.user_id
                    FROM returns r
                    LEFT JOIN sales_sessions ss ON ss.id = r.session_id
                    LEFT JOIN users u ON u.id = r.user_id
                    WHERE r.payment_method = 'cash' AND r.status = 'approved'
                      AND r.date >= ? AND r.date < ?${originF}
                    ORDER BY r.date ASC
                `).all(startIso, endExclusive, ...invP);
                rows.forEach(r => push(r.date, 'devolucion', -Math.abs(r.amount_returned),
                    `${userName(r.user_id) || '—'} · ${invRef(r.inventory_id) || '—'} · ${r.type || 'Devolución'}`));
            }

            // 6) Compras de divisas: mn sale / usd+eur entran
            if (bag === 'mn' || bag === 'usd' || bag === 'eur') {
                const rows = db.prepare(`
                    SELECT cp.date, cp.currency, cp.amount_mn, cp.amount_divisas, ss.inventory_id, cp.user_id
                    FROM currency_purchases cp
                    LEFT JOIN sales_sessions ss ON ss.id = cp.session_id
                    LEFT JOIN users u ON u.id = cp.user_id
                    WHERE cp.date >= ? AND cp.date < ?${originF}
                    ORDER BY cp.date ASC
                `).all(startIso, endExclusive, ...invP);
                rows.forEach(r => {
                    const amt = bag === 'mn' ? -Math.abs(r.amount_mn || 0)
                        : (String(r.currency).toUpperCase() === bag.toUpperCase() ? (r.amount_divisas || 0) : 0);
                    if (amt === 0) return;
                    push(r.date, 'compra_divisas', amt,
                        `${userName(r.user_id) || '—'} · ${invRef(r.inventory_id) || '—'} · ${r.amount_mn} MN → ${r.amount_divisas} ${r.currency}`);
                });
            }

            // 7) Pagos de salario pagados (mn / usd según moneda del pago)
            // QA-CAJA-08 (auditoría ChatGPT): sin filtro de empresa el pago de un vendedor de
            // M&R restaba caja de MCH. Se atribuye por sede del usuario (mismo criterio que el
            // resto del ledger) y por la sede de la sesión cuando existe.
            if (bag === 'mn' || bag === 'usd') {
                const userF = hasInv ? ` AND COALESCE(u.inventory_id, '') IN (${invPh})` : '';
                const rows = db.prepare(`
                    SELECT wp.amount, wp.currency, wp.source, wp.paid_at, wp.requested_at, u.username
                    FROM wage_payments wp
                    JOIN users u ON u.id = wp.user_id
                    LEFT JOIN sales_sessions ss ON ss.id = wp.session_id
                    WHERE wp.status = 'paid' AND COALESCE(wp.currency, 'mn') = ?
                      AND COALESCE(wp.paid_at, wp.requested_at) >= ? AND COALESCE(wp.paid_at, wp.requested_at) < ?
                      ${userF}
                    ORDER BY COALESCE(wp.paid_at, wp.requested_at) ASC
                `).all(bag, startIso, endExclusive, ...invP);
                rows.forEach(r => push(r.paid_at || r.requested_at, 'pago_salario', -Math.abs(r.amount),
                    `${r.username || '—'}${r.source ? ' · ' + r.source : ''}`));
            }

            // Orden cronológico estable
            lines.sort((a, b) => String(a.date).localeCompare(String(b.date)));

            // Saldo final = inicial + ajuste + suma de líneas
            const totalVariation = lines.reduce((a, l) => a + l.amount, 0);
            const closing = r2(opening + totalVariation);

            res.json({
                success: true,
                bag, period, business: biz || null,
                opening_balance: opening,
                opening_adjustment: openingDelta,
                closing_balance: closing,
                total_income: r2(lines.filter(l => l.amount > 0).reduce((a, l) => a + l.amount, 0)),
                total_expense: r2(lines.filter(l => l.amount < 0).reduce((a, l) => a + l.amount, 0)),
                count: lines.length,
                // QA-CAJA-09 (auditoría ChatGPT): el cierre solo es auditable si el saldo inicial
                // está anclado. Se declara de dónde sale y se marca como estimado cuando no hay
                // ancla explícita del dueño, para no presentar como "cerrado" un saldo heredado.
                opening_anchor: {
                    source: bag !== 'mn' ? 'derived' : (openingDelta !== 0 ? 'override' : (firstSession ? 'first_session' : 'none')),
                    initial_cash: bag === 'mn' ? r2(firstSession?.ic || 0) : 0,
                    has_override: openingDelta !== 0
                },
                closing_is_estimate: bag === 'mn' ? !(openingDelta !== 0 || firstSession) : false,
                lines
            });
        } catch (e) {
            logError("Cash Control Ledger", e);
            res.status(500).json({ error: e.message });
        }
    });
};
