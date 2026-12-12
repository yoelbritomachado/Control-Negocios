/* Prueba del ciclo de FONDO contra una copia sandbox de la base. No toca produccion. */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SRC = process.env.FUND_SRC || 'D:/mch_crm_full/server/inventory.db';
const SANDBOX = process.env.FUND_SANDBOX || path.join(require('os').tmpdir(), 'fund_sandbox.db');
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(SANDBOX + suffix, { force: true });

// VACUUM INTO produce un snapshot consistente e incluye lo que esté en el WAL.
// Copiar el .db con fs.copyFileSync pierde el WAL y deja una base inconsistente.
{
    const srcDb = new Database(SRC, { readonly: true });
    srcDb.exec(`VACUUM INTO '${SANDBOX.replace(/\\/g, '/').replace(/'/g, "''")}'`);
    srcDb.close();
}


const db = new Database(SANDBOX);
db.pragma('journal_mode = WAL');
const { ensureFundSchema } = require('D:/mch_crm_full/server/fund_schema.js');
ensureFundSchema(db);

const owner = db.prepare("SELECT id, username FROM users WHERE role='owner' AND COALESCE(is_archived,0)=0 LIMIT 1").get();
// La base real solo tiene al dueño: se crean admin y vendedora de prueba DENTRO del sandbox.
const mk = (username, role, inv) => {
    const ex = db.prepare('SELECT id, username, inventory_id FROM users WHERE username=?').get(username);
    if (ex) return ex;
    const info = db.prepare(`INSERT INTO users (username, email, pin, is_verified, role, inventory_id, can_edit, is_archived, is_banned)
                             VALUES (?,?,?,1,?,?,1,0,0)`).run(username, username + '@test.local', '0000', role, inv);
    return { id: info.lastInsertRowid, username, inventory_id: inv };
};
const admin = mk('admin_test', 'admin', 'mis_ch_1');
const seller = mk('vendedora_test', 'seller', 'mis_ch_1');
if (!owner || !admin || !seller) { console.log('FALTAN USUARIOS', { owner, admin, seller }); process.exit(1); }
console.log('USUARIOS', { owner: owner.username, admin: admin.username, seller: seller.username, inv: seller.inventory_id });
db.prepare("UPDATE users SET session_token='TOK_OWNER' WHERE id=?").run(owner.id);
db.prepare("UPDATE users SET session_token='TOK_ADMIN' WHERE id=?").run(admin.id);
db.prepare("UPDATE users SET session_token='TOK_SELLER' WHERE id=?").run(seller.id);

const express = require('express');
const app = express();
app.use(express.json());
const logError = (c, e) => console.log('ERR', c, e.message);
const authenticate = (req, res, next) => {
    const t = (req.headers.authorization || '').split(' ')[1];
    const u = db.prepare('SELECT * FROM users WHERE session_token = ?').get(t);
    if (!u) return res.status(401).json({ error: 'no auth' });
    req.user = u; next();
};
const requireAdmin = (req, res, next) => (['admin', 'owner'].includes(req.user.role) ? next() : res.status(403).json({ error: 'no admin' }));
const fundApi = require('D:/mch_crm_full/server/routes_fund.js')({ db, app, logError, authenticate, requireAdmin });

const server = app.listen(3099, async () => {
    const base = 'http://127.0.0.1:3099';
    const call = async (method, url, who, body) => {
        const r = await fetch(base + url, {
            method,
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + who },
            body: body ? JSON.stringify(body) : undefined
        });
        let j = null; try { j = await r.json(); } catch (_) {}
        return { code: r.status, body: j };
    };
    const checks = [];
    const ok = (name, cond, extra) => { checks.push({ name, pass: !!cond, extra }); };

    try {
        const inv = seller.inventory_id || 'mis_ch_1';
        // 1. Creación del fondo al cerrar sesión (hook directo)
        const fundId = fundApi.createFundFromSessionClose({
            session: { id: 999001 }, inventoryId: inv, business: 'MCH', userId: seller.id, amount: 500
        });
        ok('crea fondo CARRY_PENDING', !!fundId, fundId);
        const row = db.prepare('SELECT * FROM seller_funds WHERE id=?').get(fundId);
        ok('estado inicial CARRY_PENDING / no disponible', row.status === 'CARRY_PENDING' && row.available === 0, row.status);

        // 2. Lo que ve quien abre el kiosco
        const pend = await call('GET', `/api/fund/pending?inventory_id=${encodeURIComponent(inv)}`, 'TOK_SELLER');
        ok('pending devuelve el fondo con monto', pend.code === 200 && pend.body?.fund?.amount === 500, JSON.stringify(pend.body));

        // 3. Aceptar
        const acc = await call('POST', `/api/fund/${fundId}/accept`, 'TOK_SELLER', { session_id: 111 });
        ok('aceptar -> CARRY_ACCEPTED', acc.code === 200 && acc.body.status === 'CARRY_ACCEPTED', JSON.stringify(acc.body));
        const accRow = db.prepare('SELECT * FROM seller_funds WHERE id=?').get(fundId);
        ok('aceptado: disponible y responsable = vendedora', accRow.available === 1 && accRow.responsible_user_id === seller.id, JSON.stringify(accRow));

        // 4. Segundo fondo + disputa (la venta NO se bloquea)
        const fund2 = fundApi.createFundFromSessionClose({ session: { id: 999002 }, inventoryId: inv, business: 'MCH', userId: seller.id, amount: 300 });
        const disp = await call('POST', `/api/fund/${fund2}/dispute`, 'TOK_SELLER', { session_id: 112, reason: 'No recibí el fondo' });
        ok('disputa responde sale_blocked:false', disp.code === 200 && disp.body.sale_blocked === false, JSON.stringify(disp.body));
        const d2 = db.prepare('SELECT * FROM seller_funds WHERE id=?').get(fund2);
        ok('disputado: no disponible y responsabilidad en la anterior', d2.status === 'DISPUTED' && d2.available === 0 && d2.responsible_user_id === seller.id, d2.status);

        // 5. Bandeja de la administradora
        const disp2 = await call('GET', '/api/fund/disputes', 'TOK_ADMIN');
        ok('admin ve la disputa', disp2.code === 200 && disp2.body.disputes.some(d => d.id === fund2), JSON.stringify(disp2.body));

        // 6. Menú: "el efectivo sí le llegó" (la vendedora puede usarlo)
        const res1 = await call('POST', `/api/fund/${fund2}/resolve`, 'TOK_ADMIN', { decision: 'CURRENT_SELLER_RECEIVED', receiving_user_id: seller.id, session_id: 112 });
        ok('resolve CURRENT_SELLER_RECEIVED', res1.code === 200, JSON.stringify(res1.body));
        const r2row = db.prepare('SELECT * FROM seller_funds WHERE id=?').get(fund2);
        ok('tras resolve: disponible', r2row.status === 'CARRY_ACCEPTED' && r2row.available === 1, r2row.status);

        // 7. Pérdida: la declara la administradora, la decide el dueño
        const fund3 = fundApi.createFundFromSessionClose({ session: { id: 999003 }, inventoryId: inv, business: 'MCH', userId: seller.id, amount: 400 });
        await call('POST', `/api/fund/${fund3}/dispute`, 'TOK_SELLER', { session_id: 113 });
        const prop = await call('POST', `/api/fund/${fund3}/resolve`, 'TOK_ADMIN', { decision: 'LOSS_PROPOSED', reason: 'Se perdió el efectivo' });
        ok('admin propone pérdida', prop.code === 200, JSON.stringify(prop.body));
        const ownerOnly = await call('GET', '/api/fund/losses', 'TOK_ADMIN');
        ok('la administradora NO ve pérdidas', ownerOnly.code === 403, String(ownerOnly.code));
        const losses = await call('GET', '/api/fund/losses', 'TOK_OWNER');
        ok('el dueño ve la pérdida propuesta', losses.code === 200 && losses.body.losses.length === 1, JSON.stringify(losses.body));
        const lossId = losses.body.losses[0]?.id;

        // 8. El dueño decide quién la paga
        const accLoss = await call('POST', `/api/fund/losses/${lossId}/accept`, 'TOK_OWNER', { payer_user_id: admin.id, payer_role: 'admin' });
        ok('dueño acepta y asigna pagador', accLoss.code === 200 && accLoss.body.payer.id === admin.id, JSON.stringify(accLoss.body));
        const f3 = db.prepare('SELECT * FROM seller_funds WHERE id=?').get(fund3);
        ok('fondo en LOSS_ACCEPTED con pagador', f3.status === 'LOSS_ACCEPTED' && f3.payer_user_id === admin.id, f3.status);

        // 9. Reposición con el salario
        const rec = await call('POST', `/api/fund/losses/${lossId}/recover`, 'TOK_ADMIN', { amount: 400, wage_payment_id: 777 });
        ok('reposición registrada', rec.code === 200, JSON.stringify(rec.body));
        const lossRow = db.prepare('SELECT * FROM seller_fund_losses WHERE id=?').get(lossId);
        const f3b = db.prepare('SELECT status FROM seller_funds WHERE id=?').get(fund3);
        ok('pérdida REPLACED y fondo LOST_REPLACED', lossRow.status === 'REPLACED' && f3b.status === 'LOST_REPLACED', lossRow.status + '/' + f3b.status);

        // 10. Reporte diario
        const rep = await call('GET', '/api/fund/report', 'TOK_ADMIN');
        ok('reporte trae kioscos y totales', rep.code === 200 && Array.isArray(rep.body.kiosks) && rep.body.totals.funds_left >= 3, JSON.stringify(rep.body.totals));

        // 11. QR offline idempotente
        const fund4 = fundApi.createFundFromSessionClose({ session: { id: 999004 }, inventoryId: inv, business: 'MCH', userId: seller.id, amount: 250 });
        const ev = { events: [{ event_id: 'EV-QR-1', fund_id: fund4, event_type: 'FUND_DISPUTED', user_id: seller.id, session_id: 114, occurred_at: '2026-12-12 10:00:00' }] };
        const b1 = await call('POST', '/api/fund/events/batch', 'TOK_ADMIN', ev);
        const b2 = await call('POST', '/api/fund/events/batch', 'TOK_ADMIN', ev);
        ok('QR aplicado la primera vez', b1.body.results[0].applied === true, JSON.stringify(b1.body));
        ok('QR duplicado no se aplica dos veces', b2.body.results[0].applied === false && b2.body.results[0].skipped === 'duplicado', JSON.stringify(b2.body));

        const passed = checks.filter(c => c.pass).length;
        console.log('RESULTADOS', passed + '/' + checks.length);
        for (const c of checks) console.log(c.pass ? 'OK  ' : 'FAIL', c.name, c.pass ? '' : JSON.stringify(c.extra));
    } catch (e) {
        console.log('EXCEPCION', e.message, e.stack?.split('\n')[1]);
    } finally {
        server.close(); setTimeout(() => process.exit(0), 300);
    }
});
