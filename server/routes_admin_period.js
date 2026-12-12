/**
 * EXCEL-07 / EXCEL-08 / EXCEL-09 — Cierre de período y pago al administrador.
 *
 * EXCEL-07: el admin cierra un período (rango de fechas, default mes calendario) y el
 *           sistema genera un informe automático coherente con /api/analysis:
 *           ventas (global y por negocio), ingresos, mercancía comprada (entradas),
 *           entradas al almacén, gastos y salarios pagados. Queda guardado en
 *           admin_periods y hay histórico.
 * EXCEL-08: al solicitar el pago, se valida contra períodos/pagos ya cobrados del
 *           admin: si hay días solapados se AVISA (mensaje claro) pero NO bloquea.
 *           El dueño puede editar las fechas del pago antes de confirmar.
 * EXCEL-09: el dueño paga con SwipeToConfirm (frontend): efectivo o transferencia,
 *           moneda MN (default) o USD. En USD se convierte a la tasa del día
 *           (settings RATE_USD_MN) y se descuenta de la caja USD (NO de MN).
 *           El monto se redondea a centenas (±$100) antes de convertir. El pago se
 *           registra reusando el patrón wage_payments (source='admin_period') y se
 *           descuenta de Control de Efectivo en la moneda elegida (computeBags).
 *
 * Visible SOLO para admin/owner (requireAdmin). El vendedor no ve nada.
 */

module.exports = function routesAdminPeriod({ db, app, logError, authenticate, requireAdmin }) {

    // --- Migración idempotente: tabla admin_periods + columnas de período en wage_payments ---
    try {
        db.exec(`CREATE TABLE IF NOT EXISTS admin_periods (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            period_start TEXT NOT NULL,
            period_end TEXT NOT NULL,
            business TEXT,
            report TEXT,
            total_sales REAL DEFAULT 0,
            total_income REAL DEFAULT 0,
            purchases REAL DEFAULT 0,
            warehouse_entries REAL DEFAULT 0,
            expenses REAL DEFAULT 0,
            wages_paid REAL DEFAULT 0,
            status TEXT DEFAULT 'closed',
            payment_id INTEGER,
            created_by INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);
    } catch (e) { console.warn("Migración EXCEL-07 (admin_periods):", e.message); }

    try {
        const wpCols = db.prepare("PRAGMA table_info(wage_payments)").all().map(c => c.name);
        const toAdd = {
            'period_start': 'TEXT',
            'period_end': 'TEXT',
            'source': wpCols.includes('source') ? null : "TEXT DEFAULT 'central'"
        };
        for (const [col, def] of Object.entries(toAdd)) {
            if (def && !wpCols.includes(col)) {
                db.exec(`ALTER TABLE wage_payments ADD COLUMN ${col} ${def}`);
            }
        }
    } catch (e) { console.warn("Migración EXCEL-08/09 (wage_payments period_start/period_end):", e.message); }

    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const BUSINESSES = ['MCH', 'M&R'];

    const getSetting = (key, fallback) => {
        try {
            const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
            if (!row) return fallback;
            const v = parseFloat(row.value);
            return Number.isFinite(v) ? v : fallback;
        } catch (e) { return fallback; }
    };

    // --- Informe del período (mismas fuentes que /api/analysis y Control de Efectivo) ---
    function buildReport(from, to, businessFilter) {
        const start = `${from} 00:00:00`;
        const end = `${to} 23:59:59`;
        const bizList = businessFilter && BUSINESSES.includes(businessFilter) ? [businessFilter] : BUSINESSES;

        // Sedes por negocio (incluye '1.0' → MCH por defecto, igual que cash-control)
        const invsByBiz = {};
        db.prepare('SELECT id, business, type FROM inventories').all().forEach(inv => {
            const biz = BUSINESSES.includes(inv.business) ? inv.business : 'MCH';
            (invsByBiz[biz] = invsByBiz[biz] || []).push(String(inv.id));
            if (String(inv.id) === '1.0') (invsByBiz['MCH'] = invsByBiz['MCH'] || []).push('1.0');
        });
        // Sedes de almacén (entradas al almacén)
        const whIds = db.prepare("SELECT id FROM inventories WHERE type = 'warehouse'").all().map(r => String(r.id));
        const whFallback = whIds.length ? whIds : ['alm', 'alm_mr'];

        const byBusiness = {};
        const g = { ventas: 0, ingresos: 0, compras: 0, entradas_almacen: 0, gastos: 0, salarios: 0 };

        for (const biz of bizList) {
            const invIds = invsByBiz[biz] || [];
            const invPh = invIds.length ? invIds.map(() => '?').join(',') : "''";
            const sf = invIds.length ? `AND s.inventory_id IN (${invPh})` : 'AND 1=0';
            const pf = invIds.length ? `AND inventory_id IN (${invPh})` : 'AND 1=0';
            const params = invIds;

            // Ventas brutas (global del negocio) + desglose cash/transfer
            const sales = db.prepare(`SELECT COALESCE(SUM(total),0) AS gross,
                    COALESCE(SUM(CASE WHEN payment_method='cash' THEN total ELSE 0 END),0) AS cash,
                    COALESCE(SUM(CASE WHEN payment_method='transfer' THEN total ELSE 0 END),0) AS transfer
                FROM sales s WHERE s.date >= ? AND s.date <= ? ${sf}`).get(start, end, ...params);

            // Devoluciones aprobadas (restan de ventas)
            const retInvCond = invIds.length
                ? `AND COALESCE(s.inventory_id, ss.inventory_id, u.inventory_id, '') IN (${invPh})`
                : 'AND 1 = 0';
            // QA-18 (2026-12-01): JOIN sales descartaba devoluciones sin venta (sale_id NULL).
            // Sede atribuida por la venta o, si no hay venta, por la sesion de caja.
            const ret = db.prepare(`SELECT COALESCE(SUM(r.amount_returned),0) AS t FROM returns r
                LEFT JOIN sales s ON s.id = r.sale_id
                LEFT JOIN sales_sessions ss ON ss.id = r.session_id
                LEFT JOIN users u ON u.id = r.user_id
                WHERE r.status = 'approved' AND r.date >= ? AND r.date <= ?
                ${retInvCond}`).get(start, end, ...params);
            const ventasNetas = Math.max(0, (sales.gross || 0) - (ret.t || 0));

            // Mercancía comprada (entradas recibidas a costo)
            const compras = db.prepare(`SELECT COALESCE(SUM(total),0) AS t FROM purchases
                WHERE date >= ? AND date <= ? AND status = 'received' ${pf}`).get(start, end, ...params);

            // Entradas que fueron directo al almacén (sedes tipo warehouse del negocio)
            const whPh = whFallback.map(() => '?').join(',');
            const whIdsBiz = db.prepare(`SELECT id FROM inventories WHERE type = 'warehouse' AND business = ?`).all(biz).map(r => String(r.id));
            const whList = whIdsBiz.length ? whIdsBiz : whFallback;
            const whListPh = whList.map(() => '?').join(',');
            const almacen = db.prepare(`SELECT COALESCE(SUM(total),0) AS t FROM purchases
                WHERE date >= ? AND date <= ? AND status = 'received' AND inventory_id IN (${whListPh})`).get(start, end, ...whList);

            // Gastos (cash + transfer, atribuidos por sede de sesión o usuario)
            const gastosRows = db.prepare(`SELECT COALESCE(e.amount_cash, e.amount) AS cash, COALESCE(e.amount_transfer,0) AS transfer
                FROM expenses e
                LEFT JOIN sales_sessions ss ON ss.id = e.session_id
                LEFT JOIN users u ON u.id = e.user_id
                WHERE e.date >= ? AND e.date <= ?
                  AND COALESCE(ss.inventory_id, u.inventory_id, '') IN (${invPh})`).all(start, end, ...params);
            const gastos = gastosRows.reduce((a, x) => a + (Number(x.cash) || 0) + (Number(x.transfer) || 0), 0);

            // Salarios pagados del negocio (EXCEL-01: business del pago o derivado del usuario/sede)
            const salarios = db.prepare(`SELECT COALESCE(SUM(wp.amount),0) AS t FROM wage_payments wp
                JOIN users u ON u.id = wp.user_id
                WHERE wp.status IN ('paid','approved')
                  AND COALESCE(wp.paid_at, wp.requested_at) >= ? AND COALESCE(wp.paid_at, wp.requested_at) <= ?
                  AND (CASE WHEN wp.business IS NOT NULL THEN wp.business
                       ELSE (SELECT i.business FROM inventories i WHERE i.id = u.inventory_id) END) = ?`)
                .get(start, end, biz);

            byBusiness[biz] = {
                ventas_brutas: r2(sales.gross),
                devoluciones: r2(ret.t),
                ventas_netas: r2(ventasNetas),
                ingresos: r2((sales.cash || 0) + (sales.transfer || 0)),
                ingresos_cash: r2(sales.cash),
                ingresos_transfer: r2(sales.transfer),
                mercancia_comprada: r2(compras.t),
                entradas_almacen: r2(almacen.t),
                gastos: r2(gastos),
                salarios_pagados: r2(salarios.t)
            };
            g.ventas += ventasNetas;
            g.ingresos += (sales.cash || 0) + (sales.transfer || 0);
            g.compras += (compras.t || 0);
            g.entradas_almacen += (almacen.t || 0);
            g.gastos += gastos;
            g.salarios += (salarios.t || 0);
        }

        return {
            from, to,
            business: businessFilter || 'todos',
            global: {
                ventas: r2(g.ventas),
                ingresos: r2(g.ingresos),
                mercancia_comprada: r2(g.compras),
                entradas_almacen: r2(g.entradas_almacen),
                gastos: r2(g.gastos),
                salarios_pagados: r2(g.salarios)
            },
            por_negocio: byBusiness
        };
    }

    // --- EXCEL-08: validación de solapes (SOLO informa, NO bloquea) ---
    function overlapCheck(userId, from, to) {
        // Períodos ya cobrados por este admin (pagos de admin ya pagados) o con pago pendiente
        const paid = db.prepare(`
            SELECT wp.id, wp.period_start, wp.period_end, wp.status
            FROM wage_payments wp
            WHERE wp.user_id = ? AND wp.source = 'admin_period'
              AND wp.status IN ('paid','approved')
              AND wp.period_start IS NOT NULL AND wp.period_end IS NOT NULL
            ORDER BY wp.period_start ASC
        `).all(userId);

        const overlaps = [];
        const covered = [];
        for (const p of paid) {
            if (String(p.period_start) <= String(to) && String(p.period_end) >= String(from)) {
                const ovFrom = p.period_start > from ? p.period_start : from;
                const ovTo = p.period_end < to ? p.period_end : to;
                overlaps.push({ payment_id: p.id, from: ovFrom, to: ovTo, period_start: p.period_start, period_end: p.period_end });
            }
            covered.push([p.period_start, p.period_end]);
        }

        // Días del rango solicitado aún no cubiertos por pagos (para el mensaje "te faltan por cobrar")
        const toDay = (s) => Math.floor(new Date(`${s}T00:00:00`).getTime() / 86400000);
        const coveredSet = new Set();
        for (const [a, b] of covered) {
            for (let d = toDay(a); d <= toDay(b); d++) coveredSet.add(d);
        }
        const gaps = [];
        let run = null;
        for (let d = toDay(from); d <= toDay(to); d++) {
            if (!coveredSet.has(d)) {
                if (!run) run = [d, d]; else run[1] = d;
            } else if (run) { gaps.push(run); run = null; }
        }
        if (run) gaps.push(run);
        const dayStr = (n) => new Date(n * 86400000).toISOString().slice(0, 10);

        let message = null;
        if (overlaps.length) {
            const o = overlaps[0];
            message = `Atención: del ${o.from} al ${o.to} ya te fue pagado; estás solicitando del ${from} al ${to}.`;
            if (gaps.length) {
                const gs = gaps.map(([a, b]) => a === b ? dayStr(a) : `del ${dayStr(a)} al ${dayStr(b)}`).join(', ');
                message += ` Te falta por cobrar: ${gs}.`;
            }
            message += ' Puedes continuar igualmente: el dueño decide si paga.';
        } else if (gaps.length && gaps.length && !(gaps.length === 1 && gaps[0][0] === toDay(from) && gaps[0][1] === toDay(to))) {
            const gs = gaps.map(([a, b]) => a === b ? dayStr(a) : `del ${dayStr(a)} al ${dayStr(b)}`).join(', ');
            message = `Nota: dentro del rango solicitado hay días aún no cobrados: ${gs}.`;
        }

        return { has_overlap: overlaps.length > 0, overlaps, uncovered: gaps.map(([a, b]) => ({ from: dayStr(a), to: dayStr(b) })), message };
    }

    // Middleware adicional: solo DUEÑO para pagar
    const requireOwner = (req, res, next) => {
        if (req.user.role !== 'owner') {
            return res.status(403).json({ error: 'Solo el Dueño puede realizar pagos al administrador.' });
        }
        next();
    };

    const validRange = (from, to) =>
        from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;

    // ==========================================================================
    // EXCEL-07: informe preview (sin guardar)
    // ==========================================================================
    app.get('/api/admin-periods/preview', authenticate, requireAdmin, (req, res) => {
        try {
            const { from, to, business } = req.query;
            if (!validRange(from, to)) return res.status(400).json({ error: 'Rango inválido: from y to (YYYY-MM-DD, from <= to).' });
            if (business && business !== 'todos' && !BUSINESSES.includes(business)) {
                return res.status(400).json({ error: "business inválido. Valores: MCH, M&R o vacío (todos)." });
            }
            res.json({ success: true, report: buildReport(from, to, business) });
        } catch (e) {
            logError("GET /api/admin-periods/preview", e);
            res.status(500).json({ error: e.message });
        }
    });

    // ==========================================================================
    // EXCEL-07: cerrar período (guarda informe + histórico)
    // ==========================================================================
    app.post('/api/admin-periods/close', authenticate, requireAdmin, (req, res) => {
        try {
            const { from, to, business } = req.body || {};
            if (!validRange(from, to)) return res.status(400).json({ error: 'Rango inválido: from y to (YYYY-MM-DD, from <= to).' });
            if (business && business !== 'todos' && !BUSINESSES.includes(business)) {
                return res.status(400).json({ error: "business inválido." });
            }
            // IDEMPOTENCIA (2026-09-30): evita períodos duplicados por doble clic/triple envío
            const dupPeriod = db.prepare(`SELECT id FROM admin_periods WHERE business = ? AND period_start = ? AND period_end = ?`).get(business || 'todos', from, to);
            if (dupPeriod) {
                return res.status(409).json({ error: `Ya existe un período cerrado para ese negocio y rango de fechas (id ${dupPeriod.id}).`, duplicate_period_id: dupPeriod.id });
            }
            const report = buildReport(from, to, business);
            const g = report.global;
            const info = db.prepare(`
                INSERT INTO admin_periods (period_start, period_end, business, report, total_sales, total_income,
                    purchases, warehouse_entries, expenses, wages_paid, status, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'closed', ?)
            `).run(from, to, report.business, JSON.stringify(report), g.ventas, g.ingresos,
                g.mercancia_comprada, g.entradas_almacen, g.gastos, g.salarios_pagados, req.user.id);
            const row = db.prepare('SELECT * FROM admin_periods WHERE id = ?').get(info.lastInsertRowid);
            res.json({ success: true, period: { ...row, report } });
        } catch (e) {
            logError("POST /api/admin-periods/close", e);
            res.status(500).json({ error: e.message });
        }
    });

    // ==========================================================================
    // EXCEL-07: histórico de períodos cerrados
    // ==========================================================================
    app.get('/api/admin-periods', authenticate, requireAdmin, (req, res) => {
        try {
            const rows = db.prepare(`
                SELECT ap.*, u.username AS created_by_name,
                       wp.id AS wp_id, wp.amount AS payment_amount, wp.currency AS payment_currency,
                       wp.payment_method AS payment_method, wp.status AS payment_status,
                       wp.period_start AS pay_period_start, wp.period_end AS pay_period_end
                FROM admin_periods ap
                LEFT JOIN users u ON u.id = ap.created_by
                LEFT JOIN wage_payments wp ON wp.id = ap.payment_id
                ORDER BY ap.period_start DESC, ap.id DESC
                LIMIT 200
            `).all();
            res.json({
                success: true,
                periods: rows.map(r => ({
                    ...r,
                    report: r.report ? JSON.parse(r.report) : null
                }))
            });
        } catch (e) {
            logError("GET /api/admin-periods", e);
            res.status(500).json({ error: e.message });
        }
    });

    // ==========================================================================
    // EXCEL-08: validación de solapes al solicitar pago (SOLO informa, NO bloquea)
    // ==========================================================================
    app.get('/api/admin-periods/overlap-check', authenticate, requireAdmin, (req, res) => {
        try {
            const { from, to } = req.query;
            if (!validRange(from, to)) return res.status(400).json({ error: 'Rango inválido.' });
            res.json({ success: true, ...overlapCheck(req.user.id, from, to) });
        } catch (e) {
            logError("GET /api/admin-periods/overlap-check", e);
            res.status(500).json({ error: e.message });
        }
    });

    // ==========================================================================
    // EXCEL-09 (paso 1): el admin SOLICITA el pago de un período cerrado
    // (equivalente al flujo del vendedor; aquí para el admin). Crea el registro
    // wage_payments pendiente con las fechas del período.
    // ==========================================================================
    app.post('/api/admin-periods/:id/request-payment', authenticate, requireAdmin, (req, res) => {
        try {
            const period = db.prepare('SELECT * FROM admin_periods WHERE id = ?').get(req.params.id);
            if (!period) return res.status(404).json({ error: 'Período no encontrado.' });
            if (period.payment_id) {
                const wp = db.prepare('SELECT status FROM wage_payments WHERE id = ?').get(period.payment_id);
                if (wp && wp.status !== 'cancelled') {
                    return res.status(400).json({ error: `Este período ya tiene una solicitud de pago (${wp.status}).` });
                }
            }
            // IDEMPOTENCIA (2026-09-30): defensa en profundidad — si ya existe una solicitud
            // no cancelada para este usuario y fechas (p. ej. por períodos duplicados históricos), no crear otra
            const dupWage = db.prepare(`SELECT id, status FROM wage_payments WHERE user_id = ? AND source = 'admin_period' AND period_start = ? AND period_end = ? AND status != 'cancelled' LIMIT 1`).get(req.user.id, period.period_start, period.period_end);
            if (dupWage) {
                return res.status(409).json({ error: `Ya existe una solicitud de pago del administrador para el período ${period.period_start} → ${period.period_end} (id ${dupWage.id}, estado ${dupWage.status}).`, duplicate_wage_payment_id: dupWage.id });
            }

            // EXCEL-08: validar solapes contra pagos ya cobrados — SOLO AVISA
            const overlap = overlapCheck(req.user.id, period.period_start, period.period_end);

            // Monto sugerido: salario admin del mes de inicio (settings, ya redondeado a centenas)
            // para el negocio del período; si no hay setting, 0 (el dueño pone el monto).
            const month = String(period.period_start).slice(0, 7);
            const biz = BUSINESSES.includes(period.business) ? period.business : 'MCH';
            let suggested = 0;
            try {
                const row = db.prepare('SELECT value FROM settings WHERE key = ?')
                    .get(`admin_salary_opening_${month}_${biz}`);
                if (row) suggested = Math.round((parseFloat(row.value) || 0) / 100) * 100;
            } catch (e) {}

            const info = db.prepare(`
                INSERT INTO wage_payments (user_id, session_id, amount, payment_method, status, source, period_start, period_end, notes)
                VALUES (?, NULL, ?, 'cash', 'pending', 'admin_period', ?, ?, ?)
            `).run(req.user.id, suggested, period.period_start, period.period_end,
                `Pago al administrador período ${period.period_start} → ${period.period_end} (${period.business})`);

            db.prepare('UPDATE admin_periods SET payment_id = ? WHERE id = ?').run(info.lastInsertRowid, period.id);

            // Notificar al dueño
            try {
                const owners = db.prepare("SELECT id FROM users WHERE role = 'owner'").all();
                const insN = db.prepare(`INSERT INTO notifications (user_id, type, title, message, data) VALUES (?, 'wage_request', ?, ?, ?)`);
                for (const o of owners) {
                    insN.run(o.id, 'Solicitud de pago del administrador',
                        `${req.user.username || 'Admin'} solicita pago del período ${period.period_start} → ${period.period_end}`,
                        JSON.stringify({ admin_period_id: period.id, wage_payment_id: info.lastInsertRowid, amount: suggested }));
                }
            } catch (e) {}

            res.json({ success: true, wage_payment_id: info.lastInsertRowid, suggested_amount: suggested, overlap });
        } catch (e) {
            logError("POST /api/admin-periods/:id/request-payment", e);
            res.status(500).json({ error: e.message });
        }
    });

    // ==========================================================================
    // EXCEL-09 (paso 2): el DUEÑO confirma el pago.
    // - Puede editar las fechas del período antes de confirmar (body.period_start/period_end).
    // - Moneda: 'mn' (default) o 'usd' → conversión a la tasa del día (settings RATE_USD_MN).
    // - Redondeo a centenas (±$100) del monto en MN antes de convertir.
    // - Descuenta de Control de Efectivo en la moneda elegida (computeBags resta los pagos
    //   source='admin_period' pagados de la bolsa mn o usd según currency).
    // ==========================================================================
    app.post('/api/admin-periods/:id/pay', authenticate, requireOwner, (req, res) => {
        try {
            const period = db.prepare('SELECT * FROM admin_periods WHERE id = ?').get(req.params.id);
            if (!period) return res.status(404).json({ error: 'Período no encontrado.' });
            if (!period.payment_id) return res.status(400).json({ error: 'Este período no tiene solicitud de pago pendiente.' });
            const wp = db.prepare('SELECT * FROM wage_payments WHERE id = ?').get(period.payment_id);
            if (!wp) return res.status(404).json({ error: 'Solicitud de pago no encontrada.' });
            if (wp.status === 'paid') return res.status(400).json({ error: 'Este pago ya fue realizado.' });

            const { payment_method, currency, amount, period_start, period_end } = req.body || {};
            const method = payment_method === 'transfer' ? 'transfer' : 'cash';
            const cur = String(currency || 'mn').toLowerCase() === 'usd' ? 'usd' : 'mn';

            // Fechas: el dueño puede editarlas antes de confirmar (EXCEL-08)
            const pStart = validRange(period_start, period_end || period_start) ? period_start : period.period_start;
            const pEnd = period_end && /^\d{4}-\d{2}-\d{2}$/.test(period_end) && period_end >= pStart ? period_end : period.period_end;

            // Monto en MN (moneda base de la solicitud). Redondeo a centenas ±$100 (SES-04).
            const amountMN = Number.isFinite(parseFloat(amount)) && parseFloat(amount) > 0
                ? parseFloat(amount)
                : (wp.amount || 0);
            if (amountMN <= 0) return res.status(400).json({ error: 'Monto inválido. Indica el monto a pagar.' });
            const roundedMN = Math.round(amountMN / 100) * 100;

            // Conversión USD a la tasa del día (settings) — matemática directa
            let paidAmount = roundedMN;
            let rateUsed = null;
            if (cur === 'usd') {
                rateUsed = getSetting('RATE_USD_MN', 550);
                if (!(rateUsed > 0)) return res.status(400).json({ error: 'Tasa USD-MN no configurada en Settings.' });
                paidAmount = r2(roundedMN / rateUsed);
            }

            // FIX 2026-12-01 (TZ): el resto del sistema guarda paid_at en hora LOCAL
            // (fmtLocal) y los rangos del período son fechas locales. Aquí se usaba
            // toISOString() (UTC) + sufijo Z: un pago hecho de noche caía en el día
            // siguiente y se salía de la ventana del período (y de la bolsa de caja).
            const nowIso = (() => {
                const d = new Date(), p = (n) => String(n).padStart(2, '0');
                return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
            })();

            // Actualizar el registro del pago (patrón wage_payments)
            db.prepare(`
                UPDATE wage_payments
                SET status = 'paid', paid_at = ?, paid_by = ?, amount = ?, currency = ?,
                    payment_method = ?, period_start = ?, period_end = ?,
                    notes = ?, business = COALESCE(business, ?)
                WHERE id = ?
            `).run(nowIso, req.user.id, paidAmount, cur, method, pStart, pEnd,
                `Pago al administrador período ${pStart} → ${pEnd} (${period.business})` +
                (cur === 'usd' ? ` — ${roundedMN} MN a tasa ${rateUsed} = ${paidAmount} USD` : ` — ${roundedMN} MN`),
                period.business && period.business !== 'todos' ? period.business : null,
                wp.id);

            // Actualizar el período (fechas editadas por el dueño)
            db.prepare('UPDATE admin_periods SET period_start = ?, period_end = ? WHERE id = ?')
                .run(pStart, pEnd, period.id);

            // Notificar al admin
            try {
                const insN = db.prepare(`INSERT INTO notifications (user_id, type, title, message, data) VALUES (?, 'wage_paid', ?, ?, ?)`);
                insN.run(wp.user_id, 'Pago del período realizado',
                    `Se te ha pagado ${cur === 'usd' ? `${paidAmount} USD (tasa ${rateUsed})` : `${paidAmount} MN`} — ${method === 'cash' ? 'Efectivo' : 'Transferencia'}`,
                    JSON.stringify({ admin_period_id: period.id, wage_payment_id: wp.id, amount: paidAmount, currency: cur }));
            } catch (e) {}

            res.json({
                success: true,
                message: 'Pago realizado correctamente',
                payment: {
                    wage_payment_id: wp.id,
                    amount_mn_rounded: roundedMN,
                    currency: cur,
                    amount_paid: paidAmount,
                    rate_used: rateUsed,
                    payment_method: method,
                    period_start: pStart,
                    period_end: pEnd
                }
            });
        } catch (e) {
            logError("POST /api/admin-periods/:id/pay", e);
            res.status(500).json({ error: e.message });
        }
    });

    // Tasa del día para la UI (conversión visible antes de confirmar)
    app.get('/api/admin-periods/rate', authenticate, requireAdmin, (req, res) => {
        try {
            res.json({ success: true, rate_usd_mn: getSetting('RATE_USD_MN', 550) });
        } catch (e) {
            logError("GET /api/admin-periods/rate", e);
            res.status(500).json({ error: e.message });
        }
    });
};
