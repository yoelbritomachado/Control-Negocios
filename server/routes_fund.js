'use strict';
/**
 * FONDO DE VENDEDORA — ciclo completo (REGLAS_DE_NEGOCIO.md §18 y §25).
 *
 * Reglas que implementa:
 *  - La venta NUNCA se bloquea. Si la vendedora declara que no recibió el fondo,
 *    sigue vendiendo pero no puede disponer de ese fondo.
 *  - Si nadie confirma la recepción, el dinero sigue bajo responsabilidad de la
 *    vendedora que lo dejó y la administradora recibe la alerta.
 *  - Menú de la administradora: lo tengo yo / sí le llegó / es de la otra vendedora /
 *    se perdió. El menú se puede cerrar sin decidir: nada se aplica hasta confirmar.
 *  - Una pérdida la acepta el DUEÑO y solo él decide quién la paga (administradora o
 *    una vendedora). El dinero perdido sale del efectivo del negocio; el descuento del
 *    salario lo devuelve al efectivo. Son dos asientos, nunca una sobrescritura.
 */
const crypto = require('crypto');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

const STATUS = {
    CARRY_PENDING: 'CARRY_PENDING',
    CARRY_ACCEPTED: 'CARRY_ACCEPTED',
    DISPUTED: 'DISPUTED',
    RESPONSIBILITY_RETAINED: 'RESPONSIBILITY_RETAINED',
    LOSS_PROPOSED: 'LOSS_PROPOSED',
    LOSS_ACCEPTED: 'LOSS_ACCEPTED',
    LOST_REPLACED: 'LOST_REPLACED',
    VOID: 'VOID'
};

module.exports = function mountFundRoutes({ db, app, logError, authenticate, requireAdmin }) {

    const isOwner = (req) => (req.user?.role || '') === 'owner';
    const isAdmin = (req) => ['admin', 'owner'].includes(req.user?.role || '');
    const fail = (res, e, ctx) => { logError(ctx, e); res.status(500).json({ error: e.message }); };

    const getFund = db.prepare('SELECT * FROM seller_funds WHERE id = ?');

    /** Aviso a la administración (tabla notifications que ya usa el CRM). */
    function notify(role, type, title, message, data) {
        try {
            const target = role === 'owner'
                ? db.prepare("SELECT id FROM users WHERE role = 'owner'").all()
                : db.prepare("SELECT id FROM users WHERE role IN ('admin','owner')").all();
            const ins = db.prepare(`INSERT INTO notifications (user_id, type, title, message, data) VALUES (?,?,?,?,?)`);
            for (const t of target) ins.run(t.id, type, title, message, data ? JSON.stringify(data) : null);
        } catch (e) { /* la notificación nunca debe romper el flujo del fondo */ }
    }

    const logEvent = db.prepare(`
        INSERT INTO seller_fund_events
            (event_id, fund_id, event_type, from_status, to_status, actor_user_id, actor_role,
             device_id, session_id, decision_code, reason, payload, occurred_at, received_at, applied_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);

    const setFund = db.prepare(`
        UPDATE seller_funds SET status = ?, custodian_user_id = ?, available = ?,
               responsible_user_id = ?, payer_user_id = ?, payer_role = ?,
               receiving_session_id = ?, receiving_user_id = ?,
               version = version + 1, note = ?, updated_at = ?
        WHERE id = ?
    `);

    function writeEvent({ fund, type, fromStatus, toStatus, req, sessionId, decision, reason, payload, occurredAt }) {
        const received = nowIso();
        logEvent.run(
            crypto.randomUUID(), fund.id, type, fromStatus || fund.status, toStatus,
            req?.user?.id ?? null, req?.user?.role ?? null, req?.headers?.['x-device-id'] || null,
            sessionId ?? null, decision ?? null, reason ?? null,
            payload ? JSON.stringify(payload) : null,
            occurredAt || received, received, received
        );
    }

    /** Crea el fondo cuando la vendedora cierra el día dejando dinero en el kiosco. */
    function createFundFromSessionClose({ session, inventoryId, business, userId, amount, companyId }) {
        const amt = r2(amount);
        if (!(amt > 0)) return null;
        const existing = db.prepare('SELECT id FROM seller_funds WHERE origin_session_id = ?').get(session.id);
        if (existing) return existing.id;

        const id = crypto.randomUUID();
        const ts = nowIso();
        const tx = db.transaction(() => {
            db.prepare(`
                INSERT INTO seller_funds
                    (id, company_id, inventory_id, business, origin_session_id, origin_user_id,
                     amount_total, currency, custodian_user_id, available, responsible_user_id,
                     status, version, created_at, updated_at)
                VALUES (?,?,?,?,?,?,?,'CUP',?,0,?,?,1,?,?)
            `).run(id, companyId ?? null, inventoryId, business || null, session.id, userId,
                amt, userId, userId, STATUS.CARRY_PENDING, ts, ts);

            db.prepare(`
                INSERT INTO seller_fund_parts (id, fund_id, business, currency, amount)
                VALUES (?,?,?,?,?)
            `).run(crypto.randomUUID(), id, business || 'MCH', 'CUP', amt);

            writeEvent({
                fund: { id, status: STATUS.CARRY_PENDING },
                type: 'FUND_CREATED', fromStatus: null, toStatus: STATUS.CARRY_PENDING,
                sessionId: session.id, payload: { amount: amt, inventory_id: inventoryId, business }
            });
        });
        tx();
        return id;
    }

    // ── 1. Lo que le espera a quien abre el kiosco ─────────────────────────────
    app.get('/api/fund/pending', authenticate, (req, res) => {
        try {
            const { inventory_id } = req.query;
            if (!inventory_id) return res.json({ fund: null });
            const f = db.prepare(`
                SELECT f.*, u.username AS origin_username
                FROM seller_funds f
                LEFT JOIN users u ON u.id = f.origin_user_id
                WHERE f.inventory_id = ? AND f.status = ?
                ORDER BY f.created_at DESC LIMIT 1
            `).get(inventory_id, STATUS.CARRY_PENDING);
            if (!f) return res.json({ fund: null });
            res.json({
                fund: {
                    id: f.id, amount: r2(f.amount_total), currency: f.currency,
                    inventory_id: f.inventory_id, business: f.business,
                    origin_user_id: f.origin_user_id, origin_username: f.origin_username,
                    created_at: f.created_at, status: f.status
                }
            });
        } catch (e) { fail(res, e, 'GET /api/fund/pending'); }
    });

    // ── 2. La vendedora que entra confirma que recibió ─────────────────────────
    app.post('/api/fund/:id/accept', authenticate, (req, res) => {
        try {
            const f = getFund.get(req.params.id);
            if (!f) return res.status(404).json({ error: 'Fondo no encontrado.' });
            if (f.status === STATUS.CARRY_ACCEPTED) return res.json({ success: true, already: true });
            if (f.status !== STATUS.CARRY_PENDING) {
                return res.status(409).json({ error: `El fondo está en estado ${f.status} y no se puede aceptar.` });
            }
            const sessionId = req.body?.session_id ?? null;
            const tx = db.transaction(() => {
                setFund.run(STATUS.CARRY_ACCEPTED, req.user.id, 1, req.user.id, null, null,
                    sessionId, req.user.id, 'Fondo recibido por quien abrió el kiosco', nowIso(), f.id);
                writeEvent({
                    fund: f, type: 'FUND_ACCEPTED', toStatus: STATUS.CARRY_ACCEPTED, req,
                    sessionId, payload: { amount: r2(f.amount_total) }
                });
            });
            tx();
            res.json({ success: true, status: STATUS.CARRY_ACCEPTED });
        } catch (e) { fail(res, e, 'POST /api/fund/:id/accept'); }
    });

    // ── 3. No recibí el fondo (la venta sigue) ─────────────────────────────────
    app.post('/api/fund/:id/dispute', authenticate, (req, res) => {
        try {
            const f = getFund.get(req.params.id);
            if (!f) return res.status(404).json({ error: 'Fondo no encontrado.' });
            if (f.status === STATUS.DISPUTED) return res.json({ success: true, already: true });
            if (f.status !== STATUS.CARRY_PENDING) {
                return res.status(409).json({ error: `El fondo está en estado ${f.status}.` });
            }
            const sessionId = req.body?.session_id ?? null;
            const reason = req.body?.reason || null;
            const tx = db.transaction(() => {
                // El dinero sigue bajo responsabilidad de quien lo dejó; NO se habilita.
                setFund.run(STATUS.DISPUTED, f.origin_user_id, 0, f.origin_user_id, null, null,
                    sessionId, req.user.id, reason, nowIso(), f.id);
                writeEvent({
                    fund: f, type: 'FUND_DISPUTED', toStatus: STATUS.DISPUTED, req,
                    sessionId, reason, payload: { amount: r2(f.amount_total), claimed_by: req.user.id }
                });
            });
            tx();
            notify('admin', 'fund_dispute', 'Problema con el fondo del kiosco',
                `${req.user.username || 'Una vendedora'} dice que no recibió el fondo de $${r2(f.amount_total).toFixed(2)} (${f.inventory_id}). Ella puede seguir vendiendo, pero no dispone de ese fondo.`,
                { fund_id: f.id, inventory_id: f.inventory_id, amount: r2(f.amount_total) });
            res.json({ success: true, status: STATUS.DISPUTED, sale_blocked: false });
        } catch (e) { fail(res, e, 'POST /api/fund/:id/dispute'); }
    });

    // ── 4. Bandeja de la administradora ────────────────────────────────────────
    app.get('/api/fund/disputes', authenticate, requireAdmin, (req, res) => {
        try {
            const rows = db.prepare(`
                SELECT f.*, uo.username AS origin_username, ur.username AS claimed_by_username,
                       i.name AS inventory_name
                FROM seller_funds f
                LEFT JOIN users uo ON uo.id = f.origin_user_id
                LEFT JOIN users ur ON ur.id = f.receiving_user_id
                LEFT JOIN inventories i ON i.id = f.inventory_id
                WHERE f.status IN (?,?)
                ORDER BY f.created_at DESC
            `).all(STATUS.DISPUTED, STATUS.LOSS_PROPOSED);
            res.json({
                disputes: rows.map(r => ({
                    id: r.id, status: r.status, amount: r2(r.amount_total), currency: r.currency,
                    inventory_id: r.inventory_id, inventory_name: r.inventory_name,
                    business: r.business, origin_username: r.origin_username,
                    claimed_by: r.receiving_user_id, claimed_by_username: r.claimed_by_username,
                    created_at: r.created_at, note: r.note
                }))
            });
        } catch (e) { fail(res, e, 'GET /api/fund/disputes'); }
    });

    // ── 5. Menú de decisión de la administradora ───────────────────────────────
    // decision: ADMIN_HAS_CASH | CURRENT_SELLER_RECEIVED | PREVIOUS_SELLER_RESPONSIBLE | LOSS_PROPOSED
    app.post('/api/fund/:id/resolve', authenticate, requireAdmin, (req, res) => {
        try {
            const f = getFund.get(req.params.id);
            if (!f) return res.status(404).json({ error: 'Fondo no encontrado.' });
            if (![STATUS.DISPUTED, STATUS.CARRY_PENDING].includes(f.status)) {
                return res.status(409).json({ error: `El fondo está en estado ${f.status}.` });
            }
            const decision = String(req.body?.decision || '').toUpperCase();
            const reason = req.body?.reason || null;
            const sessionId = req.body?.receiving_session_id ?? req.body?.session_id ?? null;
            const receiverId = req.body?.receiving_user_id ?? f.receiving_user_id ?? null;

            const allowed = ['ADMIN_HAS_CASH', 'CURRENT_SELLER_RECEIVED', 'PREVIOUS_SELLER_RESPONSIBLE', 'LOSS_PROPOSED'];
            if (!allowed.includes(decision)) {
                return res.status(400).json({ error: `Decisión inválida. Use: ${allowed.join(', ')}` });
            }

            const tx = db.transaction(() => {
                if (decision === 'ADMIN_HAS_CASH' || decision === 'CURRENT_SELLER_RECEIVED') {
                    if (!receiverId) throw new Error('Falta la vendedora que recibe el fondo (receiving_user_id).');
                    setFund.run(STATUS.CARRY_ACCEPTED, receiverId, 1, receiverId, null, null,
                        sessionId, receiverId,
                        decision === 'ADMIN_HAS_CASH'
                            ? 'La administradora lo tenía en su efectivo y lo entregó'
                            : 'La administradora confirma que el fondo sí le llegó a la vendedora',
                        nowIso(), f.id);
                    writeEvent({
                        fund: f, type: 'FUND_RESOLVED', toStatus: STATUS.CARRY_ACCEPTED, req,
                        sessionId, decision, reason, payload: { receiver_id: receiverId }
                    });
                } else if (decision === 'PREVIOUS_SELLER_RESPONSIBLE') {
                    setFund.run(STATUS.RESPONSIBILITY_RETAINED, f.origin_user_id, 0, f.origin_user_id,
                        null, null, null, null, reason, nowIso(), f.id);
                    writeEvent({
                        fund: f, type: 'FUND_RESOLVED', toStatus: STATUS.RESPONSIBILITY_RETAINED, req,
                        sessionId, decision, reason, payload: { responsible: f.origin_user_id }
                    });
                } else {
                    // LOSS_PROPOSED: la administradora declara la pérdida; la decide el DUEÑO.
                    const lossId = crypto.randomUUID();
                    const ts = nowIso();
                    db.prepare(`
                        INSERT INTO seller_fund_losses
                            (id, fund_id, amount_total, currency, status, reason, proposed_by, proposed_at, created_at, updated_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?)
                    `).run(lossId, f.id, r2(f.amount_total), f.currency || 'CUP', 'PROPOSED',
                        reason, req.user.id, ts, ts, ts);
                    setFund.run(STATUS.LOSS_PROPOSED, f.origin_user_id, 0, f.origin_user_id,
                        null, null, null, null, reason, ts, f.id);
                    writeEvent({
                        fund: f, type: 'LOSS_PROPOSED', toStatus: STATUS.LOSS_PROPOSED, req,
                        sessionId, decision, reason, payload: { loss_id: lossId, amount: r2(f.amount_total) }
                    });
                }
            });
            tx();
            if (decision === 'LOSS_PROPOSED') {
                notify('owner', 'fund_loss_proposed', 'Pérdida de fondo pendiente de tu decisión',
                    `La administración declara perdido el fondo de $${r2(f.amount_total).toFixed(2)} (${f.inventory_id}). Define quién lo paga.`,
                    { fund_id: f.id, inventory_id: f.inventory_id, amount: r2(f.amount_total) });
            }
            res.json({ success: true, decision });
        } catch (e) { fail(res, e, 'POST /api/fund/:id/resolve'); }
    });

    // ── 6. El dueño ve las pérdidas pendientes ─────────────────────────────────
    app.get('/api/fund/losses', authenticate, (req, res) => {
        try {
            if (!isOwner(req)) return res.status(403).json({ error: 'Solo el Dueño decide sobre una pérdida.' });
            const rows = db.prepare(`
                SELECT l.*, f.inventory_id, f.business, uo.username AS origin_username,
                       up.username AS proposed_by_username
                FROM seller_fund_losses l
                JOIN seller_funds f ON f.id = l.fund_id
                LEFT JOIN users uo ON uo.id = f.origin_user_id
                LEFT JOIN users up ON up.id = l.proposed_by
                WHERE l.status = 'PROPOSED'
                ORDER BY l.proposed_at DESC
            `).all();
            res.json({
                losses: rows.map(r => ({
                    id: r.id, fund_id: r.fund_id, amount: r2(r.amount_total), currency: r.currency,
                    inventory_id: r.inventory_id, business: r.business,
                    origin_username: r.origin_username, proposed_by: r.proposed_by_username,
                    proposed_at: r.proposed_at, reason: r.reason
                }))
            });
        } catch (e) { fail(res, e, 'GET /api/fund/losses'); }
    });

    // ── 7. El dueño acepta la pérdida y decide quién la paga ───────────────────
    app.post('/api/fund/losses/:id/accept', authenticate, (req, res) => {
        try {
            if (!isOwner(req)) return res.status(403).json({ error: 'Solo el Dueño decide sobre una pérdida.' });
            const loss = db.prepare('SELECT * FROM seller_fund_losses WHERE id = ?').get(req.params.id);
            if (!loss) return res.status(404).json({ error: 'Pérdida no encontrada.' });
            if (loss.status !== 'PROPOSED') return res.status(409).json({ error: `La pérdida está ${loss.status}.` });

            const payerId = Number(req.body?.payer_user_id);
            const payerRole = String(req.body?.payer_role || '').toLowerCase();
            if (!payerId || !['admin', 'seller'].includes(payerRole)) {
                return res.status(400).json({ error: 'Indica quién la paga: payer_user_id y payer_role (admin|seller).' });
            }
            const payer = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(payerId);
            if (!payer) return res.status(404).json({ error: 'El pagador indicado no existe.' });

            const fund = getFund.get(loss.fund_id);
            const ts = nowIso();
            const tx = db.transaction(() => {
                db.prepare(`UPDATE seller_fund_losses SET status='ACCEPTED', accepted_by=?, accepted_at=?,
                            payer_user_id=?, payer_role=?, updated_at=? WHERE id=?`)
                    .run(req.user.id, ts, payerId, payerRole, ts, loss.id);
                db.prepare(`UPDATE seller_funds SET status=?, payer_user_id=?, payer_role=?,
                            version=version+1, updated_at=? WHERE id=?`)
                    .run(STATUS.LOSS_ACCEPTED, payerId, payerRole, ts, fund.id);
                writeEvent({
                    fund, type: 'LOSS_ACCEPTED', toStatus: STATUS.LOSS_ACCEPTED, req,
                    decision: 'LOSS_ACCEPTED', payload: {
                        loss_id: loss.id, amount: r2(loss.amount_total),
                        payer_user_id: payerId, payer_role: payerRole, payer_username: payer.username
                    }
                });
            });
            tx();
            res.json({ success: true, payer: { id: payerId, username: payer.username, role: payerRole } });
        } catch (e) { fail(res, e, 'POST /api/fund/losses/:id/accept'); }
    });

    app.post('/api/fund/losses/:id/reject', authenticate, (req, res) => {
        try {
            if (!isOwner(req)) return res.status(403).json({ error: 'Solo el Dueño decide sobre una pérdida.' });
            const loss = db.prepare('SELECT * FROM seller_fund_losses WHERE id = ?').get(req.params.id);
            if (!loss) return res.status(404).json({ error: 'Pérdida no encontrada.' });
            if (loss.status !== 'PROPOSED') return res.status(409).json({ error: `La pérdida está ${loss.status}.` });
            const fund = getFund.get(loss.fund_id);
            const ts = nowIso();
            const tx = db.transaction(() => {
                db.prepare(`UPDATE seller_fund_losses SET status='REJECTED', rejected_by=?, rejected_at=?, updated_at=? WHERE id=?`)
                    .run(req.user.id, ts, ts, loss.id);
                db.prepare(`UPDATE seller_funds SET status=?, version=version+1, updated_at=? WHERE id=?`)
                    .run(STATUS.DISPUTED, ts, fund.id);
                writeEvent({
                    fund, type: 'LOSS_REJECTED', toStatus: STATUS.DISPUTED, req,
                    decision: 'LOSS_REJECTED', reason: req.body?.reason || null, payload: { loss_id: loss.id }
                });
            });
            tx();
            res.json({ success: true, status: STATUS.DISPUTED });
        } catch (e) { fail(res, e, 'POST /api/fund/losses/:id/reject'); }
    });

    // ── 8. Reposición: el descuento del salario devuelve el dinero al efectivo ──
    app.post('/api/fund/losses/:id/recover', authenticate, requireAdmin, (req, res) => {
        try {
            const loss = db.prepare('SELECT * FROM seller_fund_losses WHERE id = ?').get(req.params.id);
            if (!loss) return res.status(404).json({ error: 'Pérdida no encontrada.' });
            if (loss.status !== 'ACCEPTED') return res.status(409).json({ error: 'La pérdida todavía no está aceptada.' });
            const amount = r2(req.body?.amount);
            if (!(amount > 0)) return res.status(400).json({ error: 'El importe a reponer debe ser mayor a 0.' });
            const wagePaymentId = req.body?.wage_payment_id ?? null;
            const ts = nowIso();
            const id = crypto.randomUUID();
            const tx = db.transaction(() => {
                db.prepare(`INSERT INTO seller_fund_recoveries (id, loss_id, wage_payment_id, user_id, amount, currency, created_at)
                            VALUES (?,?,?,?,?,?,?)`)
                    .run(id, loss.id, wagePaymentId, loss.payer_user_id, amount, loss.currency || 'CUP', ts);
                const total = db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM seller_fund_recoveries WHERE loss_id = ?')
                    .get(loss.id).t;
                if (r2(total) >= r2(loss.amount_total)) {
                    db.prepare(`UPDATE seller_fund_losses SET status='REPLACED', updated_at=? WHERE id=?`).run(ts, loss.id);
                    db.prepare(`UPDATE seller_funds SET status=?, version=version+1, updated_at=? WHERE id=?`)
                        .run(STATUS.LOST_REPLACED, ts, loss.fund_id);
                }
            });
            tx();
            res.json({ success: true, recovery_id: id, amount });
        } catch (e) { fail(res, e, 'POST /api/fund/losses/:id/recover'); }
    });

    // ── 9. Reporte diario: fondo dejado por kiosco y con quién queda ───────────
    app.get('/api/fund/report', authenticate, requireAdmin, (req, res) => {
        try {
            const date = req.query.date || nowIso().slice(0, 10);
            const rows = db.prepare(`
                SELECT f.*, i.name AS inventory_name, uo.username AS origin_username,
                       ur.username AS receiver_username
                FROM seller_funds f
                LEFT JOIN inventories i ON i.id = f.inventory_id
                LEFT JOIN users uo ON uo.id = f.origin_user_id
                LEFT JOIN users ur ON ur.id = f.receiving_user_id
                WHERE date(f.created_at) = ?
                ORDER BY f.inventory_id, f.created_at
            `).all(date);
            const byKiosk = {};
            for (const r of rows) {
                const k = r.inventory_name || r.inventory_id;
                byKiosk[k] = byKiosk[k] || { kiosk: k, funds: [] };
                byKiosk[k].funds.push({
                    id: r.id, amount: r2(r.amount_total), currency: r.currency,
                    status: r.status, left_by: r.origin_username,
                    with_whom: r.receiver_username || r.origin_username,
                    business: r.business, created_at: r.created_at
                });
            }
            const pendingLosses = db.prepare(`SELECT COUNT(*) AS c FROM seller_fund_losses WHERE status='PROPOSED'`).get().c;
            res.json({
                date,
                kiosks: Object.values(byKiosk),
                totals: {
                    funds_left: rows.length,
                    amount: r2(rows.reduce((a, r) => a + (r.amount_total || 0), 0)),
                    disputes: rows.filter(r => r.status === STATUS.DISPUTED).length,
                    pending_losses: pendingLosses
                }
            });
        } catch (e) { fail(res, e, 'GET /api/fund/report'); }
    });

    // ── 10. Eventos offline (QR de la vendedora → tableta de la administradora) ─
    // Idempotente por event_id: el mismo QR aplicado dos veces no cambia nada.
    app.post('/api/fund/events/batch', authenticate, requireAdmin, (req, res) => {
        try {
            const events = Array.isArray(req.body?.events) ? req.body.events : [];
            const results = [];
            for (const ev of events) {
                const eventId = String(ev?.event_id || '').trim();
                const fundId = String(ev?.fund_id || '').trim();
                const type = String(ev?.event_type || '').toUpperCase();
                if (!eventId || !fundId || !type) { results.push({ event_id: eventId, applied: false, error: 'payload incompleto' }); continue; }
                if (db.prepare('SELECT 1 FROM seller_fund_events WHERE event_id = ?').get(eventId)) {
                    results.push({ event_id: eventId, applied: false, skipped: 'duplicado' }); continue;
                }
                const f = getFund.get(fundId);
                if (!f) { results.push({ event_id: eventId, applied: false, error: 'fondo inexistente' }); continue; }
                const tx = db.transaction(() => {
                    if (type === 'FUND_ACCEPTED' && f.status === STATUS.CARRY_PENDING) {
                        setFund.run(STATUS.CARRY_ACCEPTED, ev.user_id ?? req.user.id, 1, ev.user_id ?? req.user.id,
                            null, null, ev.session_id ?? null, ev.user_id ?? req.user.id,
                            'Aceptado offline, sincronizado por la administradora', nowIso(), f.id);
                        writeEvent({ fund: f, type: 'FUND_ACCEPTED', toStatus: STATUS.CARRY_ACCEPTED, req,
                            sessionId: ev.session_id ?? null, occurredAt: ev.occurred_at,
                            payload: { offline: true, origin_event_id: eventId } });
                    } else if (type === 'FUND_DISPUTED' && f.status === STATUS.CARRY_PENDING) {
                        setFund.run(STATUS.DISPUTED, f.origin_user_id, 0, f.origin_user_id, null, null,
                            ev.session_id ?? null, ev.user_id ?? null, ev.reason || null, nowIso(), f.id);
                        writeEvent({ fund: f, type: 'FUND_DISPUTED', toStatus: STATUS.DISPUTED, req,
                            sessionId: ev.session_id ?? null, reason: ev.reason || null,
                            occurredAt: ev.occurred_at, payload: { offline: true, origin_event_id: eventId } });
                    } else {
                        throw new Error(`estado ${f.status} no admite ${type}`);
                    }
                    // Guardar el event_id del dispositivo para que un reintento sea inofensivo
                    try {
                        logEvent.run(eventId, f.id, type + '_OFFLINE', f.status, f.status,
                            ev.user_id ?? null, 'offline', ev.device_id || null, ev.session_id ?? null,
                            null, ev.reason || null, JSON.stringify({ offline: true }),
                            ev.occurred_at || nowIso(), nowIso(), nowIso());
                    } catch (_) { /* el event_id ya existía: idempotente */ }
                });
                try { tx(); results.push({ event_id: eventId, applied: true }); }
                catch (err) { results.push({ event_id: eventId, applied: false, error: err.message }); }
            }
            res.json({ results });
        } catch (e) { fail(res, e, 'POST /api/fund/events/batch'); }
    });

    return { createFundFromSessionClose, STATUS };
};
