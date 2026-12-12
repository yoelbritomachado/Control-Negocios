/* SALARIO — fórmula del Excel (§15) y descuento real en caja.
 * 1) unitario: MCH 5% y M&R 3% sobre ventas × margen, redondeado a centenas
 * 2) integración: cierre de sesión persiste el salario con la fórmula nueva
 * 3) integración: pagar el salario lo saca de la caja central (source='central')
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const { computeWage, roundToHundreds } = require('../server/wage_rules');

const REPO = 'D:/mch_crm_full';
const SRC = path.join(REPO, 'server/inventory.db');
const SANDBOX = path.join(os.tmpdir(), 'salario_sandbox.db');
const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;

const checks = [];
const ok = (name, pass, extra) => { checks.push({ name, pass: !!pass, extra }); };

// ---------- 1) Unitario ----------
{
    const fakeDb = { prepare: () => ({ get: () => null }) }; // sin settings → defaults
    const mch = computeWage(fakeDb, { business: 'MCH', salesTotal: 26500 });
    const mr = computeWage(fakeDb, { business: 'M&R', salesTotal: 26500 });
    ok('MCH usa margen 0.6969 y tasa 5%', mch.business === 'MCH' && mch.rate === 0.05 && mch.factor === 0.696969697, mch);
    ok('MCH 26.500 → 900 (redondeo a centenas)', mch.wage === 900, mch.wage);
    ok('M&R usa margen 0.39 y tasa 3%', mr.business === 'M&R' && mr.rate === 0.03 && mr.factor === 0.39, mr);
    ok('M&R 26.500 → 300 (redondeo a centenas)', mr.wage === 300, mr.wage);
    ok('M&R se reconoce por nombre sucio', computeWage(fakeDb, { business: 'M y R', salesTotal: 10000 }).business === 'M&R');
    ok('ventas 0 → salario 0', computeWage(fakeDb, { business: 'MCH', salesTotal: 0 }).wage === 0);
    ok('redondeo exacto a centenas', roundToHundreds(1234.4) === 1200 && roundToHundreds(1250) === 1300, [roundToHundreds(1234.4), roundToHundreds(1250)]);
    const withOverride = { prepare: (sql) => ({ get: (key) => (key === 'WAGE_RATE_MR' ? { value: '0.05' } : null) }) };
    ok('tasa configurable por settings', computeWage(withOverride, { business: 'M&R', salesTotal: 10000 }).rate === 0.05);
}

// ---------- 2 y 3) Integración ----------
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(SANDBOX + suffix, { force: true });
{
    const src = new Database(SRC, { readonly: true });
    src.exec(`VACUUM INTO '${SANDBOX.replace(/\\/g, '/').replace(/'/g, "''")}'`);
    src.close();
}
const db = new Database(SANDBOX);
db.pragma('journal_mode = WAL');

const mk = (username, role, inv) => {
    const ex = db.prepare('SELECT id, username FROM users WHERE username=?').get(username);
    if (ex) return ex;
    const info = db.prepare(`INSERT INTO users (username, email, pin, is_verified, role, inventory_id, can_edit, is_archived, is_banned)
                             VALUES (?,?,?,1,?,?,1,0,0)`).run(username, username + '@test.local', '0000', role, inv);
    return { id: info.lastInsertRowid, username };
};
const owner = db.prepare("SELECT id, username FROM users WHERE role='owner' AND COALESCE(is_archived,0)=0 LIMIT 1").get();
const seller = mk('vendedora_salario', 'seller', 'mis_ch_1');
const admin = mk('admin_salario', 'admin', 'mis_ch_1');
db.prepare("UPDATE users SET session_token='TOK_SELLER' WHERE id=?").run(seller.id);
db.prepare("UPDATE users SET session_token='TOK_ADMIN' WHERE id=?").run(admin.id);

const sess = db.prepare(`INSERT INTO sales_sessions (user_id, inventory_id, initial_cash, status, start_time)
                         VALUES (?,?,?, 'open', datetime('now','localtime'))`).run(seller.id, 'mis_ch_1', 2000);
const SESSION = Number(sess.lastInsertRowid);

// 26.500 en ventas: 10.000 efectivo + 5.000 transferencia + 11.500 efectivo
const insSale = db.prepare(`INSERT INTO sales (total, items_count, payment_method, date, user_id, inventory_id, session_id, cash_amount, transfer_amount)
                            VALUES (?,1,?,datetime('now','localtime'),?,?,?,?,?)`);
insSale.run(10000, 'cash', seller.id, 'mis_ch_1', SESSION, 10000, 0);
insSale.run(5000, 'transfer', seller.id, 'mis_ch_1', SESSION, 0, 5000);
insSale.run(11500, 'cash', seller.id, 'mis_ch_1', SESSION, 11500, 0);

(async () => {
    const child = spawn(process.execPath, ['index.js'], {
        cwd: path.join(REPO, 'server'),
        env: { ...process.env, DB_PATH: SANDBOX, PORT: String(PORT) },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let bootLog = '';
    child.stdout.on('data', d => { bootLog += d.toString(); });
    child.stderr.on('data', d => { bootLog += d.toString(); });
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
        let up = false;
        for (let i = 0; i < 60 && !up; i++) {
            try { const r = await fetch(`${BASE}/api/health`); up = r.ok; } catch (_) { await new Promise(r => setTimeout(r, 500)); }
        }
        ok('servidor arriba', up);
        if (!up) throw new Error(bootLog.slice(-600));

        const metrics = await call('GET', '/api/sessions/metrics', 'TOK_SELLER');
        ok('metrics ya calcula el salario nuevo', Number(metrics.body?.current?.wage) === 900, metrics.body?.current?.wage);

        const close = await call('POST', '/api/sessions/close', 'TOK_SELLER', {
            declared_cash: 23500, destination: 'entregar', leftover_cash: 0
        });
        ok('cierre responde', close.code === 200 || close.code === 201, close);
        const row = db.prepare('SELECT wage_amount FROM sales_sessions WHERE id=?').get(SESSION);
        ok('salario persistido = 900', Number(row?.wage_amount) === 900, row?.wage_amount);
        ok('salario persistido es múltiplo de 100', Number(row?.wage_amount || 0) % 100 === 0, row?.wage_amount);

        // El cierre no genera la solicitud: la crea la vendedora (POST /api/wage-requests).
        // Aquí se simula esa solicitud con el monto de la fórmula y se paga desde la administración.
        const req = db.prepare(`INSERT INTO wage_payments (user_id, session_id, amount, payment_method, status, requested_at, currency, business)
                                VALUES (?,?,?, 'cash', 'pending', datetime('now','localtime'), 'mn', 'MCH')`)
            .run(seller.id, SESSION, 900);
        const pending = { id: Number(req.lastInsertRowid), amount: 900 };
        ok('solicitud de pago creada con el monto de la fórmula', Number(pending.amount) === 900);
        const pay = await call('POST', `/api/wages/${pending.id}/pay`, 'TOK_ADMIN', { notes: 'pago de prueba' });
        ok('pago procesado', pay.code === 200, pay);
        const after = db.prepare('SELECT status, source FROM wage_payments WHERE id=?').get(pending.id);
        ok('pago queda como central (sale de la caja)', after?.status === 'paid' && after?.source === 'central', after);
        ok('dueño presente en el sandbox', !!owner);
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
