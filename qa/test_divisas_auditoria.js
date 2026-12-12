/* AUDITORÍA DE DIVISAS — prueba de integración contra el servidor real y una copia sandbox.
 * Verifica: (1) la compra descuenta caja y suma a la bolsa global; (2) borrar deja ticket;
 * (3) una compra de sesión cerrada no se puede borrar; (4) la bitácora se consulta por API.
 * No toca producción: DB_PATH apunta al sandbox y el servidor escucha en 3099.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');

const REPO = 'D:/mch_crm_full';
const SRC = path.join(REPO, 'server/inventory.db');
const SANDBOX = path.join(os.tmpdir(), 'divisas_sandbox.db');
const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(SANDBOX + suffix, { force: true });
{
    const src = new Database(SRC, { readonly: true });
    src.exec(`VACUUM INTO '${SANDBOX.replace(/\\/g, '/').replace(/'/g, "''")}'`);
    src.close();
}

const db = new Database(SANDBOX);
db.pragma('journal_mode = WAL');

// Usuarios de prueba solo en el sandbox
const owner = db.prepare("SELECT id, username FROM users WHERE role='owner' AND COALESCE(is_archived,0)=0 LIMIT 1").get();
const mk = (username, role, inv) => {
    const ex = db.prepare('SELECT id, username FROM users WHERE username=?').get(username);
    if (ex) return ex;
    const info = db.prepare(`INSERT INTO users (username, email, pin, is_verified, role, inventory_id, can_edit, is_archived, is_banned)
                             VALUES (?,?,?,1,?,?,1,0,0)`).run(username, username + '@test.local', '0000', role, inv);
    return { id: info.lastInsertRowid, username };
};
const admin = mk('admin_divisas', 'admin', 'mis_ch_1');
db.prepare("UPDATE users SET session_token='TOK_ADMIN' WHERE id=?").run(admin.id);
db.prepare("UPDATE users SET session_token='TOK_OWNER' WHERE id=?").run(owner.id);
console.log('USUARIOS', { owner: owner.username, admin: admin.username });

// Dos sesiones: una abierta y una cerrada, para probar el candado.
const openSession = db.prepare(`INSERT INTO sales_sessions (user_id, inventory_id, initial_cash, status, start_time)
                                VALUES (?,?,?, 'open', datetime('now','localtime'))`).run(admin.id, 'mis_ch_1', 5000);
const SESSION_OPEN = Number(openSession.lastInsertRowid);
const closedSession = db.prepare(`INSERT INTO sales_sessions (user_id, inventory_id, initial_cash, status, start_time, end_time)
                                  VALUES (?,?,?, 'closed', datetime('now','localtime'), datetime('now','localtime'))`).run(admin.id, 'mis_ch_1', 3000);
const SESSION_CLOSED = Number(closedSession.lastInsertRowid);

// Compra histórica dentro de la sesión cerrada (el caso que NO se debe poder borrar).
db.prepare(`INSERT INTO currency_purchases (session_id, user_id, currency, amount_divisas, cost_per_divisa, amount_mn, payment_method, date, status, reason)
            VALUES (?,?, 'USD', 10, 400, 4000, 'cash', datetime('now','localtime'), 'pending_review', 'compra de prueba')`)
    .run(SESSION_CLOSED, admin.id);
const CLOSED_PURCHASE = db.prepare('SELECT id FROM currency_purchases WHERE session_id=?').get(SESSION_CLOSED).id;

const checks = [];
const ok = (name, pass, extra) => { checks.push({ name, pass: !!pass, extra }); };

(async () => {
    const child = spawn(process.execPath, ['index.js'], {
        cwd: path.join(REPO, 'server'),
        env: { ...process.env, DB_PATH: SANDBOX, PORT: String(PORT) },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let bootLog = '';
    child.stdout.on('data', d => { bootLog += d.toString(); });
    child.stderr.on('data', d => { bootLog += d.toString(); });

    const waitHealth = async () => {
        for (let i = 0; i < 60; i++) {
            try {
                const r = await fetch(`${BASE}/api/health`);
                if (r.ok) return true;
            } catch (_) {}
            await new Promise(r => setTimeout(r, 500));
        }
        return false;
    };

    const call = async (method, url, who, body) => {
        const r = await fetch(BASE + url, {
            method,
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + who },
            body: body ? JSON.stringify(body) : undefined
        });
        let j = null; try { j = await r.json(); } catch (_) {}
        return { code: r.status, body: j };
    };

    try {
        const healthy = await waitHealth();
        ok('servidor arriba', healthy);
        if (!healthy) throw new Error('servidor no arrancó: ' + bootLog.slice(-800));

        // Bolsa global antes
        const banksBefore = db.prepare("SELECT COALESCE(SUM(amount_divisas),0) t FROM currency_purchases WHERE currency='USD'").get().t;

        // 1. Compra en sesión abierta
        const buy = await call('POST', '/api/currency-purchase', 'TOK_ADMIN', {
            amount_divisas: 5, cost_per_divisa: 400, currency: 'USD', payment_method: 'cash', reason: 'prueba auditoria'
        });
        ok('compra registrada', buy.code === 200 || buy.code === 201, buy);
        const purchaseId = buy.body?.id || buy.body?.purchase?.id;
        ok('devuelve id de la compra', !!purchaseId, buy.body);

        const cashAfterBuy = await call('GET', '/api/sessions/available-cash', 'TOK_ADMIN');
        ok('efectivo disponible bajó 2.000 MN', Number(cashAfterBuy.body?.available) === 3000, cashAfterBuy.body?.available);

        const banksAfterBuy = db.prepare("SELECT COALESCE(SUM(amount_divisas),0) t FROM currency_purchases WHERE currency='USD'").get().t;
        ok('bolsa global de la banca sumó las 5 divisas', Number((banksAfterBuy - banksBefore).toFixed(2)) === 5, { banksBefore, banksAfterBuy });

        // 2. Borrar la compra de la sesión abierta → deja ticket
        const delOpen = await call('DELETE', `/api/currency-purchases/${purchaseId}`, 'TOK_ADMIN', { reason: 'error de captura' });
        ok('borra compra de sesión abierta', delOpen.code === 200, delOpen);
        const audit = db.prepare("SELECT * FROM divisas_audit_log WHERE purchase_id=? AND action='delete_purchase'").get(purchaseId);
        ok('escribe ticket de auditoría', !!audit, audit && audit.action);
        ok('el ticket guarda el monto borrado', audit && JSON.parse(audit.payload).amount_divisas === 5, audit && audit.payload);
        ok('el ticket registra al actor', audit && audit.actor_user_id === admin.id, audit && audit.actor_user_id);
        const gone = db.prepare('SELECT 1 FROM currency_purchases WHERE id=?').get(purchaseId);
        ok('la compra ya no existe', !gone);

        // 3. Borrar la compra de la sesión cerrada → bloqueado y sigue existiendo
        const delClosed = await call('DELETE', `/api/currency-purchases/${CLOSED_PURCHASE}`, 'TOK_ADMIN', { reason: 'intento en día cerrado' });
        ok('rechaza borrar en sesión cerrada', delClosed.code === 400, delClosed);
        const still = db.prepare('SELECT 1 FROM currency_purchases WHERE id=?').get(CLOSED_PURCHASE);
        ok('la compra del día cerrado sigue intacta', !!still);

        // 4. Bitácora por API (solo Dueño/Admin)
        const auditApi = await call('GET', '/api/history/divisas-audit?limit=10', 'TOK_OWNER');
        ok('consulta de bitácora responde', auditApi.code === 200, auditApi.code);
        ok('la bitácora trae la entrada', Array.isArray(auditApi.body?.entries) && auditApi.body.entries.some(e => e.purchase_id === purchaseId), auditApi.body?.entries?.length);
    } catch (e) {
        ok('sin excepción', false, e.message);
    } finally {
        child.kill();
        await new Promise(r => setTimeout(r, 300));
        const passed = checks.filter(c => c.pass).length;
        for (const c of checks) console.log((c.pass ? 'OK  ' : 'FAIL') + ' · ' + c.name, c.pass ? '' : JSON.stringify(c.extra));
        console.log(`\n${passed}/${checks.length} comprobaciones`);
        try { db.close(); } catch (_) {}
        for (const suffix of ['', '-wal', '-shm']) fs.rmSync(SANDBOX + suffix, { force: true });
        process.exit(passed === checks.length ? 0 : 1);
    }
})();
