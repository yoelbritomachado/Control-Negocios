#!/usr/bin/env node
// QA E2E: 3 modos de migración MNX (replace / merge / create)
// ⚠️ SANDBOX: este test NUNCA escribe en server/inventory.db.
//   - Lee el esquema REAL en modo readonly (solo sqlite_master) para crear la BD de prueba
//   - Levanta su PROPIO server en puerto 3999 con DB_PATH/BACKUP_DIR/UPLOAD_DIR aislados
//   - Genera un .mnx de prueba (ZIP con DB legacy POS: item/producto/transaccion/...)
//   - Mata su server y limpia el sandbox al final
//
// Uso: node qa/test_mnx_modes.test.js [--no-cleanup]
const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const ROOT = path.join(__dirname, '..');
const AdmZip = require(path.join(ROOT, 'server', 'node_modules', 'adm-zip'));
const Database = require(path.join(ROOT, 'server', 'node_modules', 'better-sqlite3'));

const PROD_DB = path.join(ROOT, 'server', 'inventory.db');
const SANDBOX_DIR = path.join(__dirname, 'tmp_sandbox_mnx');
const SANDBOX_DB = path.join(SANDBOX_DIR, 'inventory.db');
const SANDBOX_BACKUPS = path.join(SANDBOX_DIR, 'backups');
const SANDBOX_UPLOADS = path.join(SANDBOX_DIR, 'uploads');
const PORT = 3999;
const API = `http://127.0.0.1:${PORT}`;
const NO_CLEANUP = process.argv.includes('--no-cleanup');

const results = []; // {mode, pass, checks:[{name, pass, detail}]}
let serverProc = null;

function log(m) { console.log(m); }
function req(method, urlPath, body) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const r = http.request({
            method, hostname: '127.0.0.1', port: PORT, path: urlPath,
            headers: { 'Content-Type': 'application/json' }
        }, res => {
            let raw = '';
            res.on('data', c => raw += c);
            res.on('end', () => {
                let parsed = null;
                try { parsed = JSON.parse(raw); } catch (e) { parsed = { raw }; }
                resolve({ status: res.statusCode, body: parsed });
            });
        });
        r.on('error', reject);
        if (data) r.write(data);
        r.end();
    });
}
function assert(mode, name, cond, detail) {
    results.find(r => r.mode === mode).checks.push({ name, pass: !!cond, detail: detail || '' });
    log(`    ${cond ? '✅' : '❌'} ${name}  ${detail || ''}`);
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ---------- Setup sandbox ----------
function setupSandbox() {
    if (fs.existsSync(SANDBOX_DIR)) fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
    fs.mkdirSync(SANDBOX_DIR, { recursive: true });
    fs.mkdirSync(SANDBOX_BACKUPS, { recursive: true });
    fs.mkdirSync(SANDBOX_UPLOADS, { recursive: true });

    const dest = new Database(SANDBOX_DB);
    // Esquema real leído en SOLO LECTURA (prohibido escribir la DB de producción)
    const prod = new Database(PROD_DB, { readonly: true });
    const rows = prod.prepare("SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND type='table' AND name != 'sqlite_sequence'").all();
    prod.close();
    for (const r of rows) {
        try { dest.exec(r.sql); } catch (e) { log(`  (schema skip ${r.name}: ${e.message})`); }
    }
    // Usuario owner para getFallbackUser
    dest.prepare(`INSERT INTO users (username, email, pin, role, is_verified) VALUES ('qa_owner', 'qa@test.local', NULL, 'owner', 1)`).run();
    // Inventarios destino
    const insInv = dest.prepare('INSERT INTO inventories (id, name, code, icon, color, type) VALUES (?, ?, ?, ?, ?, ?)');
    insInv.run('mch1', 'MCH 1', 'MCH1', 'ph-storefront', '#a855f7', 'kiosk');
    insInv.run('mch2', 'MCH 2', 'MCH2', 'ph-storefront', '#a855f7', 'kiosk');
    dest.close();
    log(`  Sandbox creada: ${SANDBOX_DB} (${rows.length} tablas del esquema real)`);
}

// ---------- Seed de datos destino (pre-migración) ----------
function seedDestination() {
    const db = new Database(SANDBOX_DB);
    db.pragma('journal_mode = WAL');
    // Producto destino con costo/precio PROPIOS (10/20) para verificar que merge NO los pisa
    const p = db.prepare(`INSERT INTO products (name, quantity, cost_mx, sale_price_manual, description, code, image)
                          VALUES ('Producto QA', 5, 10, 20, 'Producto destino pre-migración', 'QA-001', NULL)`).run();
    const pid = p.lastInsertRowid;
    db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, 5)').run(pid, 'mch1');
    // Venta previa en mch1 (historial que merge conserva / replace borra)
    const s = db.prepare(`INSERT INTO sales (total, items_count, payment_method, cash_amount, transfer_amount, amount_received, change_amount, date, user_id, inventory_id)
                          VALUES (100, 1, 'cash', 100, 0, 100, 0, ?, 1, 'mch1')`).run(new Date().toISOString());
    db.prepare('INSERT INTO sale_items (sale_id, product_id, quantity, price, cost) VALUES (?, ?, 1, 100, 50)').run(s.lastInsertRowid, pid);
    // Merma previa en mch1
    db.prepare(`INSERT INTO losses (product_id, quantity, reason, type, inventory, user_id, date)
                VALUES (?, 2, 'Merma previa QA', 'rotura_interna', 'mch1', 1, ?)`).run(pid, new Date().toISOString());
    db.close();
    return { pid };
}

// ---------- Genera MNX de prueba (ZIP con DB legacy POS) ----------
function buildMnx(mnxPath) {
    const srcDir = path.join(SANDBOX_DIR, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const srcDbPath = path.join(srcDir, 'pruebas_mch1.db');
    const src = new Database(srcDbPath);
    src.exec(`
        CREATE TABLE item (id INTEGER PRIMARY KEY, nombre TEXT, clave TEXT, status INTEGER DEFAULT 1);
        CREATE TABLE producto (id INTEGER PRIMARY KEY, costo REAL, precio REAL, cantidad REAL, info TEXT);
        CREATE TABLE transaccion (id INTEGER PRIMARY KEY, tipo INTEGER, fecha TEXT, info TEXT);
        CREATE TABLE transaccion_item (transaccion INTEGER, item INTEGER, cantidad REAL, precio REAL, costo REAL);
        CREATE TABLE merma (id INTEGER PRIMARY KEY, producto INTEGER, fecha TEXT, cantidad REAL, costo REAL, info TEXT);
    `);
    // Item legacy que colisiona por nombre con el producto destino ("Producto QA")
    // y otro exclusivo del backup ("Producto Importado").
    src.prepare(`INSERT INTO item (id, nombre, clave, status) VALUES (1, 'Producto QA', 'LG-001', 1)`).run();
    src.prepare(`INSERT INTO item (id, nombre, clave, status) VALUES (2, 'Producto Importado', 'LG-002', 1)`).run();
    // Stock importado: 7 y 9. Costo/precio importados: 99/88 (para ver quién los pisa).
    src.prepare(`INSERT INTO producto VALUES (1, 99, 88, 7, '')`).run();
    src.prepare(`INSERT INTO producto VALUES (2, 99, 88, 9, '')`).run();
    // Una venta legacy (tipo=10) con 2 items
    const f = new Date().toISOString();
    src.prepare(`INSERT INTO transaccion (id, tipo, fecha, info) VALUES (100, 10, ?, 'Venta legacy')`).run(f);
    src.prepare(`INSERT INTO transaccion_item VALUES (100, 1, 2, 88, 99)`).run();
    src.prepare(`INSERT INTO transaccion_item VALUES (100, 2, 1, 88, 99)`).run();
    // Una merma legacy
    src.prepare(`INSERT INTO merma (producto, fecha, cantidad, costo, info) VALUES (1, ?, 3, 99, 'Merma importada')`).run(f);
    src.close();

    const zip = new AdmZip();
    zip.addLocalFile(srcDbPath, '', 'pruebas_mch1.db');
    zip.writeZip(mnxPath);
    fs.rmSync(srcDir, { recursive: true, force: true });
    log(`  MNX de prueba generado: ${mnxPath}`);
}

// ---------- Server lifecycle ----------
async function startServer() {
    serverProc = spawn('node', [path.join(ROOT, 'server', 'index.js')], {
        cwd: ROOT,
        env: {
            ...process.env,
            PORT: String(PORT),
            DB_PATH: SANDBOX_DB,
            BACKUP_DIR: SANDBOX_BACKUPS,
            UPLOAD_DIR: SANDBOX_UPLOADS,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    serverProc.stdout.on('data', d => out += d);
    serverProc.stderr.on('data', d => out += d);
    for (let i = 0; i < 60; i++) {
        try {
            const r = await req('GET', '/api/health').catch(() => null);
            if (r && r.status < 500) return;
        } catch (_) {}
        await sleep(500);
    }
    throw new Error('Server sandbox no arrancó en 30s:\n' + out.slice(-2000));
}
function stopServer() {
    if (!serverProc) return;
    try { execSync(`taskkill /PID ${serverProc.pid} /T /F`, { stdio: 'ignore' }); } catch (_) {}
    serverProc = null;
    // soltar WAL antes de las queries finales
    try {
        const db = new Database(SANDBOX_DB);
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.close();
    } catch (_) {}
}

// ---------- Ejecutar importación de un modo ----------
async function runImport(mode) {
    const body = {
        mnxPath: path.join(SANDBOX_DIR, 'test.mnx'),
        configs: [{
            dbFile: 'pruebas_mch1.db',
            importMode: mode,
            targetInventoryId: 'mch1',
            sourceName: 'Pruebas MCH1',
            importInventory: true,
            importSales: true,
            importLosses: true,
        }]
    };
    if (mode === 'create') body.configs[0].createInventoryName = 'QA Create';
    const r = await req('POST', '/api/admin/mnx/import-modular', body);
    if (r.status !== 200 || !r.body.success) {
        throw new Error(`import-modular (${mode}) falló: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 500)}`);
    }
    return r.body.summary;
}

// ---------- Consultas post-migración ----------
function snapshot(invId, latestVariant = false) {
    const db = new Database(SANDBOX_DB, { readonly: true });
    const prodSelect = latestVariant
        ? `SELECT id, cost_mx, sale_price_manual, description FROM products WHERE name = 'Producto QA' ORDER BY id DESC LIMIT 1`
        : `SELECT id, cost_mx, sale_price_manual, description FROM products WHERE name = 'Producto QA' ORDER BY id ASC LIMIT 1`;
    const qaProduct = db.prepare(prodSelect).get();
    const stock = db.prepare(`SELECT quantity FROM product_inventory WHERE inventory_id = ? AND product_id = ?`).get(invId, qaProduct.id)?.quantity ?? null;
    const importedProduct = db.prepare(`SELECT id, cost_mx, sale_price_manual, description FROM products WHERE name = 'Producto Importado'`).get();
    const sales = db.prepare(`SELECT COUNT(*) c FROM sales WHERE inventory_id = ?`).get(invId).c;
    const losses = db.prepare(`SELECT COUNT(*) c FROM losses WHERE inventory = ?`).get(invId).c;
    const inventories = db.prepare(`SELECT id, name FROM inventories WHERE id LIKE 'qa%' OR id = 'mch1'`).all();
    const globalCatalogCount = db.prepare(`SELECT COUNT(*) c FROM products WHERE name = 'Producto QA'`).c || db.prepare(`SELECT COUNT(*) c FROM products WHERE name = 'Producto QA'`).get().c;
    db.close();
    return { stock, qaProduct, importedProduct, sales, losses, inventories, globalCatalogCount };
}

// ================= MAIN =================
(async () => {
    log('\n=== QA E2E: Modos de migración MNX (replace / merge / create) ===');
    log('[1] Setup sandbox (esquema real, readonly)');
    setupSandbox();

    log('[2] Datos destino pre-migración');
    const seeded = seedDestination();
    log(`  Producto QA id=${seeded.pid}: stock mch1=5, costo=10, precio=20, 1 venta, 1 merma`);

    log('[3] MNX de prueba');
    buildMnx(path.join(SANDBOX_DIR, 'test.mnx'));

    log(`[4] Arrancando server sandbox en puerto ${PORT} (DB_PATH=${SANDBOX_DB})`);
    await startServer();
    log('  Server arriba ✅');

    // ---------- MODO MERGE ----------
    log('\n[5] MODO MERGE (importar a mch1 existente)');
    results.push({ mode: 'merge', checks: [] });
    {
        const before = snapshot('mch1');
        const summary = await runImport('merge');
        const after = snapshot('mch1');
        log(`  summary: products=${summary.processedInventories[0].productsImported} sales=${summary.processedInventories[0].salesImported} losses=${summary.processedInventories[0].lossesImported} cleared=${JSON.stringify(summary.processedInventories[0].cleared)}`);
        // stock = 5 destino + 7 importado = 12
        assert('merge', 'suma stock (5+7=12)', Number(after.stock) === 12, `stock antes=${before.stock} después=${after.stock}`);
        // conserva venta previa (1) + agrega la legacy (1) = 2
        assert('merge', 'conserva ventas previas y agrega las importadas (1+1=2)', before.sales === 1 && after.sales === 2, `ventas antes=${before.sales} después=${after.sales}`);
        // conserva mermas previas (1) + agrega la legacy (1) = 2
        assert('merge', 'conserva mermas previas y agrega las importadas (1+1=2)', before.losses === 1 && after.losses === 2, `mermas antes=${before.losses} después=${after.losses}`);
        // NO pisa costo/precio existentes (10/20)
        assert('merge', 'no pisa costo/precio del producto existente (10/20)', Number(after.qaProduct.cost_mx) === 10 && Number(after.qaProduct.sale_price_manual) === 20, `costo=${after.qaProduct.cost_mx} precio=${after.qaProduct.sale_price_manual}`);
        assert('merge', 'reutiliza el producto existente (no duplica "Producto QA" en catálogo)', after.globalCatalogCount === 1, `copias de 'Producto QA'=${after.globalCatalogCount}`);
    }

    // ---------- MODO REPLACE ----------
    log('\n[6] MODO REPLACE (pisar mch1)');
    results.push({ mode: 'replace', checks: [] });
    {
        // Re-seed estado destino para medir aislado: rearmamos stock=5 y ventas/mermas previas
        const db = new Database(SANDBOX_DB);
        db.prepare(`UPDATE product_inventory SET quantity = 5 WHERE product_id = (SELECT id FROM products WHERE name='Producto QA') AND inventory_id='mch1'`).run();
        db.prepare(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE inventory_id='mch1')`).run();
        db.prepare(`DELETE FROM sales WHERE inventory_id='mch1'`).run();
        db.prepare(`DELETE FROM losses WHERE inventory='mch1'`).run();
        const s = db.prepare(`INSERT INTO sales (total, items_count, payment_method, cash_amount, transfer_amount, amount_received, change_amount, date, user_id, inventory_id)
                              VALUES (100, 1, 'cash', 100, 0, 100, 0, ?, 1, 'mch1')`).run(new Date().toISOString());
        db.prepare(`INSERT INTO losses (product_id, quantity, reason, type, inventory, user_id, date) VALUES ((SELECT id FROM products WHERE name='Producto QA'), 2, 'Previa', 'rotura_interna', 'mch1', 1, ?)`).run(new Date().toISOString());
        db.close();
        const before = snapshot('mch1');
        const summary = await runImport('replace');
        const after = snapshot('mch1');
        log(`  summary: products=${summary.processedInventories[0].productsImported} sales=${summary.processedInventories[0].salesImported} cleared=${JSON.stringify(summary.processedInventories[0].cleared)}`);
        // reemplaza stock: pisa con el importado (7), no suma
        assert('replace', 'reemplaza stock con el importado (=7, no suma)', Number(after.stock) === 7, `stock antes=${before.stock} después=${after.stock}`);
        // borra ventas previas del destino y deja solo la importada (1)
        assert('replace', 'borra ventas previas del destino (queda 1, la importada)', before.sales === 1 && after.sales === 1, `ventas antes=${before.sales} después=${after.sales}`);
        // borra mermas previas y deja solo la importada (1)
        assert('replace', 'borra mermas previas del destino (queda 1, la importada)', before.losses === 1 && after.losses === 1, `mermas antes=${before.losses} después=${after.losses}`);
        // replace SÍ actualiza costo/precio con los del backup (99/88)
        assert('replace', 'pisa costo/precio del catálogo con los del backup (99/88)', Number(after.qaProduct.cost_mx) === 99 && Number(after.qaProduct.sale_price_manual) === 88, `costo=${after.qaProduct.cost_mx} precio=${after.qaProduct.sale_price_manual}`);
    }

    // ---------- MODO CREATE ----------
    log('\n[7] MODO CREATE (inventario nuevo aislado)');
    results.push({ mode: 'create', checks: [] });
    {
        const before = snapshot('mch1');
        const summary = await runImport('create');
        const newInvId = summary.processedInventories[0].targetInventoryId;
        const afterNew = snapshot(newInvId, true);
        log(`  summary: inventario nuevo id='${newInvId}' products=${summary.processedInventories[0].productsImported}`);
        assert('create', 'crea un inventario nuevo', !!newInvId && newInvId !== 'mch1', `id='${newInvId}'`);
        assert('create', 'el inventario nuevo tiene el stock importado completo (Producto QA = 7)', Number(afterNew.stock) === 7, `stock en '${newInvId}'=${afterNew.stock}`);
        assert('create', 'el stock de mch1 NO fue tocado', Number(before.stock) === 7 && Number(snapshot('mch1').stock) === 7, `mch1 stock antes=${before.stock} después=${snapshot('mch1').stock}`);
        assert('create', 'crea variante propia del producto (no reutiliza el catálogo global)', Number(afterNew.qaProduct.id) !== Number(before.qaProduct.id), `id producto en inventario nuevo=${afterNew.qaProduct.id} vs global=${before.qaProduct.id}`);
        // CREATE por diseño crea una variante aislada (fila nueva); lo que NO debe pasar
        // es que el inventario nuevo comparta la fila del catálogo global (id=1).
        const dbChk = new Database(SANDBOX_DB, { readonly: true });
        const invOfVariant = dbChk.prepare(`SELECT DISTINCT product_id FROM product_inventory WHERE inventory_id = ?`).all(newInvId).map(r => r.product_id);
        const invOfGlobal = dbChk.prepare(`SELECT product_id FROM product_inventory WHERE inventory_id = 'mch1' AND product_id = (SELECT MIN(id) FROM products WHERE name = 'Producto QA')`).get();
        dbChk.close();
        assert('create', 'aislación: inventario nuevo usa su propia fila de producto, NO la del catálogo global', !invOfVariant.includes(before.qaProduct.id) && !!invOfGlobal, `productos en '${newInvId}'=${JSON.stringify(invOfVariant)}; mch1 sigue con id=${before.qaProduct.id}`);
        assert('create', 'las ventas/mermas de mch1 siguen intactas', snapshot('mch1').sales === 1 && snapshot('mch1').losses === 1, `ventas mch1=${snapshot('mch1').sales} mermas mch1=${snapshot('mch1').losses}`);
    }

    // ---------- Reporte ----------
    log('\n================= REPORTE FINAL =================');
    let allPass = true;
    for (const r of results) {
        const pass = r.checks.every(c => c.pass);
        if (!pass) allPass = false;
        log(`\nMODO ${r.mode.toUpperCase()}: ${pass ? '✅ PASS' : '❌ FAIL'} (${r.checks.filter(c => c.pass).length}/${r.checks.length})`);
        for (const c of r.checks) log(`  ${c.pass ? '✅' : '❌'} ${c.name} ${c.detail}`);
    }
    log('\n=================================================');
    log(`RESULTADO GLOBAL: ${allPass ? '✅ PASS — los 3 modos funcionan según especificación' : '❌ FAIL — revisar checks marcados'}`);
    process.exitCode = allPass ? 0 : 1;

})().catch(e => {
    console.error('\n💥 ERROR FATAL:', e.message);
    process.exitCode = 1;
}).finally(() => {
    stopServer();
    if (!NO_CLEANUP) {
        try { fs.rmSync(SANDBOX_DIR, { recursive: true, force: true }); log('Sandbox limpiada.'); } catch (_) {}
    }
});

function countProductCopies(name) {
    const db = new Database(SANDBOX_DB, { readonly: true });
    const c = db.prepare(`SELECT COUNT(*) AS c FROM products WHERE name = ?`).get(name).c;
    db.close();
    return c;
}
