/* MÓDULO 6a — cola offline sin duplicados + activos de PWA.
 * 1) La misma venta enviada dos veces con la misma clave de idempotencia se guarda UNA vez.
 * 2) El mismo lote QR de traslado aplicado dos veces no duplica el traslado.
 * 3) El build del cliente publica manifest y service worker.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');

const REPO = 'D:/mch_crm_full';
const SRC = path.join(REPO, 'server/inventory.db');
const SANDBOX = path.join(os.tmpdir(), 'mod6_sandbox.db');
const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;

const checks = [];
const ok = (name, pass, extra) => { checks.push({ name, pass: !!pass, extra }); };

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
    return { id: Number(info.lastInsertRowid), username };
};
const admin = mk('admin_mod6', 'admin', 'mis_ch_1');
db.prepare("UPDATE users SET session_token='TOK_ADMIN' WHERE id=?").run(admin.id);

const code = 'QA-MOD6-001';
db.prepare('DELETE FROM product_inventory WHERE product_id IN (SELECT id FROM products WHERE code=?)').run(code);
db.prepare('DELETE FROM products WHERE code=?').run(code);
const prod = db.prepare(`INSERT INTO products (code, name, sale_price_manual, cost_mx, inventory_id) VALUES (?,?,?,?,?)`)
    .run(code, 'Producto QA Módulo 6', 200, 80, 'mis_ch_1');
const PID = Number(prod.lastInsertRowid);
db.prepare(`INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?,?,?) ON CONFLICT(product_id, inventory_id) DO UPDATE SET quantity=excluded.quantity`).run(PID, 'mis_ch_1', 20);
db.prepare(`INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?,?,?) ON CONFLICT(product_id, inventory_id) DO UPDATE SET quantity=excluded.quantity`).run(PID, 'almacen', 20);
db.prepare(`INSERT INTO sales_sessions (user_id, inventory_id, initial_cash, status, start_time) VALUES (?,?,?, 'open', datetime('now','localtime'))`).run(admin.id, 'mis_ch_1', 3000);

(async () => {
    const child = spawn(process.execPath, ['index.js'], {
        cwd: path.join(REPO, 'server'),
        env: { ...process.env, DB_PATH: SANDBOX, PORT: String(PORT) },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let bootLog = '';
    child.stdout.on('data', d => { bootLog += d.toString(); });
    child.stderr.on('data', d => { bootLog += d.toString(); });
    const call = async (method, url, body, who = 'TOK_ADMIN') => {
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

        // 1) venta offline reenviada con la misma clave
        const payload = {
            items: [{ product_id: PID, quantity: 1, price: 200, cost: 80 }],
            total: 200, paymentMethod: 'cash', cashAmount: 200, change: 0,
            inventoryId: 'mis_ch_1', isOfflineSync: true,
            offlineId: 'qa-off-0001', idempotencyKey: 'qa-off-0001'
        };
        const first = await call('POST', '/api/sales', payload);
        const second = await call('POST', '/api/sales', payload);
        const saleId1 = first.body?.saleId || first.body?.id;
        const saleId2 = second.body?.saleId || second.body?.id;
        ok('primera venta aceptada', first.code === 200 || first.code === 201, first.body);
        ok('reenvío no falla', second.code === 200 || second.code === 201, second.body);
        ok('el reenvío devuelve la MISMA venta', !!saleId1 && String(saleId1) === String(saleId2), { saleId1, saleId2 });
        const count = db.prepare("SELECT COUNT(*) c FROM sales WHERE idempotency_key='qa-off-0001'").get().c;
        ok('solo existe una fila en la base', count === 1, count);
        const stock = Number(db.prepare('SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?').get(PID, 'mis_ch_1').quantity);
        ok('el stock bajó una sola vez (19)', stock === 19, stock);

        // 2) lote QR de traslado aplicado dos veces
        const stockAlmBefore = Number(db.prepare('SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?').get(PID, 'almacen').quantity);
        const stockKioskBefore = Number(db.prepare('SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?').get(PID, 'mis_ch_1').quantity);
        const qr = { id: 'qa-qr-lote-0001', src: 'almacen', tgt: 'mis_ch_1', notes: 'QA módulo 6', items: [{ pid: PID, qty: 3 }] };
        const t1 = await call('POST', '/api/transfers/qr-import', { qrData: qr, action: 'apply' });
        ok('lote QR aplicado', t1.code === 200, t1.body);
        const afterFirst = {
            alm: Number(db.prepare('SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?').get(PID, 'almacen').quantity),
            kiosk: Number(db.prepare('SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?').get(PID, 'mis_ch_1').quantity)
        };
        ok('el lote movió 3 al kiosco', afterFirst.alm === stockAlmBefore - 3 && afterFirst.kiosk === stockKioskBefore + 3, { stockAlmBefore, stockKioskBefore, afterFirst });

        const check = await call('POST', '/api/transfers/qr-import', { qrData: qr, action: 'check' });
        ok('el servidor reconoce el lote ya aplicado', check.body?.exists === true, check.body);
        const t2 = await call('POST', '/api/transfers/qr-import', { qrData: qr, action: 'apply' });
        const afterSecond = {
            alm: Number(db.prepare('SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?').get(PID, 'almacen').quantity),
            kiosk: Number(db.prepare('SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?').get(PID, 'mis_ch_1').quantity)
        };
        ok('el reenvío no vuelve a mover stock', afterSecond.alm === afterFirst.alm && afterSecond.kiosk === afterFirst.kiosk, { afterFirst, afterSecond, code: t2.code });
        ok('el reenvío se reporta como duplicado', t2.body?.duplicate === true && t2.body?.applied === false, t2.body);
        const transfers = db.prepare("SELECT COUNT(*) c FROM transfers WHERE notes LIKE '%[QR_REF:qa-qr-lote-0001]%'").get().c;
        ok('un solo traslado del mismo lote', transfers === 1, { transfers, t2: t2.body });

        // 3) activos de PWA publicados
        const dist = path.join(REPO, 'client/dist');
        ok('service worker publicado', fs.existsSync(path.join(dist, 'sw.js')));
        ok('manifest publicado', fs.existsSync(path.join(dist, 'manifest.webmanifest')) || fs.existsSync(path.join(dist, 'manifest.json')));
        const swFull = fs.existsSync(path.join(dist, 'sw.js')) ? fs.readFileSync(path.join(dist, 'sw.js'), 'utf8') : '';
        ok('el service worker precachea la app', /precache|workbox/i.test(swFull), swFull.length);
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
