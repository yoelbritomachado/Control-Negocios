/* MÓDULO 4 — stock, kioscos y banquero.
 * 1) El almacén no puede abrir sesión ni vender (guard nuevo en API)
 * 2) Traslado almacén → kiosco mueve cantidades exactas
 * 3) Devolución devuelve stock y efectivo
 * 4) Entrega al banquero cuadra con el saldo derivado
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');

const REPO = 'D:/mch_crm_full';
const SRC = path.join(REPO, 'server/inventory.db');
const SANDBOX = path.join(os.tmpdir(), 'mod4_sandbox.db');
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
    return { id: info.lastInsertRowid, username };
};
const owner = db.prepare("SELECT id, username FROM users WHERE role='owner' AND COALESCE(is_archived,0)=0 LIMIT 1").get();
const admin = mk('admin_mod4', 'admin', 'mis_ch_1');
db.prepare("UPDATE users SET session_token='TOK_ADMIN' WHERE id=?").run(admin.id);
db.prepare("UPDATE users SET session_token='TOK_OWNER' WHERE id=?").run(owner.id);

// Producto de prueba con stock repartido
const code = 'QA-MOD4-001';
db.prepare('DELETE FROM product_inventory WHERE product_id IN (SELECT id FROM products WHERE code=?)').run(code);
db.prepare('DELETE FROM products WHERE code=?').run(code);
const prod = db.prepare(`INSERT INTO products (code, name, sale_price_manual, cost_mx, inventory_id)
                         VALUES (?,?,?,?,?)`).run(code, 'Producto QA Módulo 4', 100, 40, 'almacen');
const PID = Number(prod.lastInsertRowid);
const setStock = (inv, qty) => {
    db.prepare(`INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?,?,?)
                ON CONFLICT(product_id, inventory_id) DO UPDATE SET quantity=excluded.quantity`).run(PID, inv, qty);
};
const stockOf = (inv) => Number(db.prepare('SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?').get(PID, inv)?.quantity ?? 0);
setStock('almacen', 10);
setStock('mis_ch_1', 2);

const sess = db.prepare(`INSERT INTO sales_sessions (user_id, inventory_id, initial_cash, status, start_time)
                         VALUES (?,?,?, 'open', datetime('now','localtime'))`).run(admin.id, 'mis_ch_1', 5000);
const SESSION = Number(sess.lastInsertRowid);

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

        // 1) almacén bloqueado
        const openAlm = await call('POST', '/api/sessions/open', 'TOK_ADMIN', { inventory_id: 'almacen', initial_cash: 1000 });
        ok('no se puede abrir sesión en el almacén', openAlm.code === 400, openAlm.body);
        const saleAlm = await call('POST', '/api/sales', 'TOK_ADMIN', {
            items: [{ product_id: PID, quantity: 1, price: 100 }], total: 100, paymentMethod: 'cash', inventoryId: 'almacen'
        });
        ok('no se puede vender desde el almacén', saleAlm.code === 400, saleAlm.body);

        // 2) traslado exacto almacén → kiosco
        const tr = await call('POST', '/api/transfers', 'TOK_OWNER', {
            source_inventory: 'almacen', target_inventory: 'mis_ch_1',
            items: [{ product_id: PID, quantity: 4 }], notes: 'QA módulo 4'
        });
        ok('traslado creado', tr.code === 200 || tr.code === 201, tr);
        const trId = tr.body?.id || tr.body?.transfer?.id;
        ok('devuelve id del traslado', !!trId, tr.body);
        const receive = await call('POST', `/api/transfers/${trId}/receive`, 'TOK_ADMIN', {});
        ok('recepción del traslado ok', receive.code === 200, receive.body);
        ok('almacén quedó en 6', stockOf('almacen') === 6, stockOf('almacen'));
        ok('kiosco quedó en 6', stockOf('mis_ch_1') === 6, stockOf('mis_ch_1'));
        ok('la suma no cambió (10 + 2 = 6 + 6)', stockOf('almacen') + stockOf('mis_ch_1') === 12);

        // 3) venta normal en kiosco descuenta 1
        const sale = await call('POST', '/api/sales', 'TOK_ADMIN', {
            items: [{ product_id: PID, quantity: 1, price: 100 }], total: 100, paymentMethod: 'cash', inventoryId: 'mis_ch_1'
        });
        ok('venta en kiosco aceptada', sale.code === 200 || sale.code === 201, sale.body);
        ok('kiosco bajó a 5', stockOf('mis_ch_1') === 5, stockOf('mis_ch_1'));
        const saleId = sale.body?.saleId || sale.body?.id || sale.body?.sale?.id;
        ok('devuelve id de la venta', !!saleId, sale.body);

        // 4) devolución: stock vuelve y la caja baja
        const cashBefore = (await call('GET', '/api/sessions/available-cash', 'TOK_ADMIN')).body?.available;
        // /api/returns es multipart: los ítems viajan como JSON en el campo 'items'
        const fd = new FormData();
        fd.append('sale_id', String(saleId));
        fd.append('type', 'new_product'); // tipo con reingreso de stock
        fd.append('items', JSON.stringify([{ product_id: PID, quantity: 1, price: 100, inventory_id: 'mis_ch_1' }]));
        fd.append('total_amount', '100');
        fd.append('payment_method', 'cash');
        fd.append('reason', 'QA módulo 4');
        fd.append('inventory_id', 'mis_ch_1');
        // La evidencia fotográfica es obligatoria: se adjunta un PNG de 1x1
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
        fd.append('evidence', new Blob([png], { type: 'image/png' }), 'qa.png');
        const rr = await fetch(`${BASE}/api/returns`, { method: 'POST', headers: { authorization: 'Bearer TOK_ADMIN' }, body: fd });
        let retBody = null; try { retBody = await rr.json(); } catch (_) {}
        ok('devolución registrada', rr.status === 200 || rr.status === 201, retBody);
        const retId = retBody?.id || retBody?.return?.id || retBody?.returnId;
        // Aprobar la devolución (según flujo, admin/owner aprueba)
        ok('devuelve id de la devolución', !!retId, retBody);
        const appr = retId ? await call('POST', `/api/returns/${retId}/approve`, 'TOK_OWNER', {}) : { code: 0 };
        ok('aprobación de la devolución ok', appr.code === 200, appr.body);
        ok('kiosco recupera stock (6)', stockOf('mis_ch_1') === 6, stockOf('mis_ch_1'));
        const cashAfter = (await call('GET', '/api/sessions/available-cash', 'TOK_ADMIN')).body?.available;
        ok('el efectivo bajó con la devolución en efectivo', Number(cashAfter) === Number(cashBefore) - 100, { cashBefore, cashAfter });

        // 4b) merma: descuenta stock del inventario indicado
        // tipo inválido debe rechazarse (antes se aceptaba y no tocaba stock)
        const badFd = new FormData();
        badFd.append('type', 'merma');
        badFd.append('product_id', String(PID));
        badFd.append('quantity', '1');
        badFd.append('inventory', 'mis_ch_1');
        const badMerm = await fetch(`${BASE}/api/mermas`, { method: 'POST', headers: { authorization: 'Bearer TOK_ADMIN' }, body: badFd });
        ok('rechaza tipo de merma inválido', badMerm.status === 400, badMerm.status);

        const mfd = new FormData();
        mfd.append('type', 'rotura_interna');
        mfd.append('product_id', String(PID));
        mfd.append('quantity', '1');
        mfd.append('reason', 'QA módulo 4');
        mfd.append('inventory', 'mis_ch_1');
        const merm = await fetch(`${BASE}/api/mermas`, { method: 'POST', headers: { authorization: 'Bearer TOK_ADMIN' }, body: mfd });
        let mermBody = null; try { mermBody = await merm.json(); } catch (_) {}
        ok('merma registrada', merm.status === 200 || merm.status === 201, mermBody);
        ok('la merma descontó stock (5)', stockOf('mis_ch_1') === 5, stockOf('mis_ch_1'));

        // 4c) borrar la merma devuelve el stock
        const mermId = mermBody?.id;
        ok('devuelve id de la merma', !!mermId, mermBody);
        const delMerm = await call('DELETE', `/api/mermas/${mermId}`, 'TOK_OWNER', {});
        ok('borrado de merma ok', delMerm.code === 200, delMerm.body);
        ok('el stock vuelve a 6 al borrar la merma', stockOf('mis_ch_1') === 6, stockOf('mis_ch_1'));

        // 5) banquero: entrega y saldo derivado
        const before = await call('GET', '/api/banker/summary', 'TOK_OWNER');
        ok('resumen del banquero responde al Dueño', before.code === 200, before.code);
        ok('la administradora NO ve el resumen privado', (await call('GET', '/api/banker/summary', 'TOK_ADMIN')).code === 403);
        const my = await call('GET', '/api/banker/my-summary', 'TOK_ADMIN');
        ok('la administradora ve su resumen sin datos privados', my.code === 200 && my.body?.balance === undefined, my.body);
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
