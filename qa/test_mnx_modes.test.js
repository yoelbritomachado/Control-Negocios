#!/usr/bin/env node
// QA: Test E2E de los 3 modos de migración MNX (replace / merge / create)
// Endpoint: POST /api/admin/mnx/import-modular (server/index.js ~1184)
//
// ⚠️ SANDBOX: este test NUNCA toca la DB de producción.
//   1) Copia server/inventory.db → qa/tmp_sandbox_mnx/
//   2) Levanta su PROPIO server (puerto 3999) con DB_PATH/BACKUP_DIR/UPLOAD_DIR aislados
//   3) Construye un MNX simulado (ZIP con una DB legacy con schema item/producto/
//      transaccion/transaccion_item/merma) apuntando con mnxPath custom
//   4) Corre los 3 modos contra inventarios de prueba (qa_merge / qa_repl / crear)
//   5) Mata su server, limpia el sandbox y verifica que producción quedó intacta
//
// Uso:  node qa/test_mnx_modes.test.js [--no-cleanup]
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const { createRequire } = require('module');
const serverRequire = createRequire(path.join(ROOT, 'server', 'package.json'));
const Database = serverRequire('better-sqlite3');
const PROD_DB = path.join(ROOT, 'server', 'inventory.db');
const SERVER_DIR = path.join(ROOT, 'server');
const SANDBOX_DIR = path.join(__dirname, 'tmp_sandbox_mnx');
const SANDBOX_DB = path.join(SANDBOX_DIR, 'inventory.db');
const SANDBOX_BACKUPS = path.join(SANDBOX_DIR, 'backups');
const SANDBOX_UPLOADS = path.join(SANDBOX_DIR, 'uploads');
const PORT = 3999;
const API = `http://127.0.0.1:${PORT}`;
const NO_CLEANUP = process.argv.includes('--no-cleanup');

function req(method, urlPath, body) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const options = {
            method,
            hostname: '127.0.0.1',
            port: PORT,
            path: urlPath,
            headers: {
                'Content-Type': 'application/json',
                // Sin token: el server cae a getFallbackUser (owner) → authenticateAdmin OK
            }
        };
        const r = http.request(options, res => {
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

function log(msg) { console.log(msg); }

const results = [];
function assert(cond, label, evidence) {
    const ev = evidence !== undefined ? ` | evidencia: ${JSON.stringify(evidence)}` : '';
    if (cond) { results.push({ label, pass: true }); log(`  ✅ PASS: ${label}${ev}`); return true; }
    results.push({ label, pass: false }); log(`  ❌ FAIL: ${label}${ev}`);
    process.exitCode = 1;
    return false;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitForServer(timeoutMs = 30000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
        try { await req('GET', '/api/health'); return true; } catch (e) {}
        await sleep(500);
    }
    return false;
}

// ============ DB legacy simulada (formato MNX origen) ============
// Schema mínimo que consume el endpoint:
//   item(id, nombre, clave, status) / producto(id, costo, precio, cantidad, info)
//   transaccion(id, fecha, info, tipo) [tipo 10=venta, 20=compra]
//   transaccion_item(transaccion, item, cantidad, precio, costo)
//   merma(producto, fecha, cantidad, costo, info)
function buildLegacySourceDb(dbPath, { prodName, stock, cost, price, withSale = true, withLoss = true }) {
    const sdb = new Database(dbPath);
    sdb.exec(`
        CREATE TABLE item (id INTEGER PRIMARY KEY, nombre TEXT, clave TEXT, status INTEGER);
        CREATE TABLE producto (id INTEGER PRIMARY KEY, costo REAL, precio REAL, cantidad REAL, info TEXT);
        CREATE TABLE transaccion (id INTEGER PRIMARY KEY, fecha TEXT, info TEXT, tipo INTEGER);
        CREATE TABLE transaccion_item (transaccion INTEGER, item INTEGER, cantidad REAL, precio REAL, costo REAL);
        CREATE TABLE merma (id INTEGER PRIMARY KEY, producto INTEGER, fecha TEXT, cantidad REAL, costo REAL, info TEXT);
    `);
    sdb.prepare('INSERT INTO item (id, nombre, clave, status) VALUES (1, ?, ?, 1)').run(prodName, 'CLV1');
    sdb.prepare('INSERT INTO producto (id, costo, precio, cantidad, info) VALUES (1, ?, ?, ?, ?)').run(cost, price, stock, 'origen');
    if (withSale) {
        sdb.prepare("INSERT INTO transaccion (id, fecha, info, tipo) VALUES (100, '2026-01-15', 'venta test', 10)").run();
        sdb.prepare('INSERT INTO transaccion_item (transaccion, item, cantidad, precio, costo) VALUES (100, 1, 2, ?, ?)').run(price, cost);
    }
    if (withLoss) {
        sdb.prepare("INSERT INTO merma (id, producto, fecha, cantidad, costo, info) VALUES (200, 1, '2026-01-20', 1, ?, 'merma test')").run(cost);
    }
    sdb.close();
}

async function runImport(mode, targetInventoryId, mnxPath, dbFile, extra = {}) {
    const body = {
        mnxPath,
        configs: [{
            dbFile,
            targetInventoryId,
            importMode: mode,
            importInventory: true,
            importSales: true,
            importLosses: true,
            ...extra
        }]
    };
    const res = await req('POST', '/api/admin/mnx/import-modular', body);
    log(`  → POST import-modular (${mode}, target=${targetInventoryId}) → HTTP ${res.status}`);
    return res;
}

async function main() {
    // --- SANDBOX setup: copia la DB producción, nunca la toca ---
    fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
    fs.mkdirSync(SANDBOX_DIR, { recursive: true });
    fs.copyFileSync(PROD_DB, SANDBOX_DB);
    fs.mkdirSync(SANDBOX_BACKUPS, { recursive: true });
    fs.mkdirSync(SANDBOX_UPLOADS, { recursive: true });
    log(`🔒 SANDBOX: DB copiada a ${SANDBOX_DB} (${fs.statSync(SANDBOX_DB).size} bytes)`);
    log(`🔒 Producción ${PROD_DB} NO será tocada (server aislado en :${PORT})\n`);

    // Baseline de producción para el check final de "producción intacta"
    const prodBaseline = new Database(PROD_DB, { readonly: true });
    const PROD_SALES_BEFORE = prodBaseline.prepare('SELECT COUNT(*) c FROM sales').get().c;
    const PROD_PRODUCTS_BEFORE = prodBaseline.prepare('SELECT COUNT(*) c FROM products').get().c;
    const PROD_INV_BEFORE = prodBaseline.prepare('SELECT COUNT(*) c FROM inventories').get().c;
    prodBaseline.close();
    log(`🔒 Baseline producción: products=${PROD_PRODUCTS_BEFORE}, sales=${PROD_SALES_BEFORE}, inventories=${PROD_INV_BEFORE}\n`);

    // --- Levantar server de sandbox ---
    const serverProc = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
        env: {
            ...process.env,
            PORT: String(PORT),
            DB_PATH: SANDBOX_DB,
            BACKUP_DIR: SANDBOX_BACKUPS,
            UPLOAD_DIR: SANDBOX_UPLOADS,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let serverOut = '';
    serverProc.stdout.on('data', d => serverOut += d);
    serverProc.stderr.on('data', d => serverOut += d);
    serverProc.on('exit', code => { if (code && code !== 0) log(`[server sandbox exit ${code}] ${serverOut.slice(-600)}`); });

    try {
        const up = await waitForServer();
        assert(up, `Server sandbox arriba en :${PORT}`);
        if (!up) throw new Error('sandbox no arrancó: ' + serverOut.slice(-400));

        const db = new Database(SANDBOX_DB);
        db.pragma('journal_mode = WAL');

        log('\n========== QA MNX IMPORT MODOS (SANDBOX :3999) ==========\n');

        // --- PASO 0: seed del destino + MNX simulado ---
        log('[0] Preparando destino (productos existentes) y origen MNX simulado...');
        const dbSeed = db.transaction(() => {
            const uid = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get()?.id || null;
            db.prepare(`INSERT OR IGNORE INTO inventories (id, name, code, type, business) VALUES ('qa_merge', 'QA Merge', 'QAM', 'kiosk', 'MCH')`).run();
            db.prepare(`INSERT OR IGNORE INTO inventories (id, name, code, type, business) VALUES ('qa_repl', 'QA Replace', 'QAR', 'kiosk', 'MCH')`).run();
            // Producto solapado con costo/precio propios del destino
            db.prepare(`INSERT INTO products (name, quantity, cost_mx, sale_price_manual, description) VALUES ('QA Producto Común', 10, 50, 100, 'destino')`).run();
            const pid = db.prepare(`SELECT id FROM products WHERE name = 'QA Producto Común'`).get().id;
            db.prepare(`INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, 'qa_merge', 10)`).run(pid);
            db.prepare(`INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, 'qa_repl', 10)`).run(pid);
            db.prepare(`UPDATE products SET quantity = 10 WHERE id = ?`).run(pid);
            // Venta y merma previas en qa_merge (merge debe conservarlas)
            db.prepare(`INSERT INTO sales (inventory_id, total, items_count, payment_method, date, user_id) VALUES ('qa_merge', 200, 1, 'cash', datetime('now'), ?)`).run(uid);
            const sid = db.prepare(`SELECT id FROM sales WHERE inventory_id = 'qa_merge' ORDER BY id DESC LIMIT 1`).get().id;
            db.prepare(`INSERT INTO sale_items (sale_id, product_id, quantity, price) VALUES (?, ?, 2, 100)`).run(sid, pid);
            db.prepare(`INSERT INTO losses (product_id, quantity, reason, type, inventory, user_id, date) VALUES (?, 1, 'merma previa QA', 'rotura_interna', 'qa_merge', ?, datetime('now'))`).run(pid, uid);
            // Venta y merma previas en qa_repl (replace debe BORRARLAS)
            db.prepare(`INSERT INTO sales (inventory_id, total, items_count, payment_method, date, user_id) VALUES ('qa_repl', 300, 1, 'cash', datetime('now'), ?)`).run(uid);
            const sid2 = db.prepare(`SELECT id FROM sales WHERE inventory_id = 'qa_repl' ORDER BY id DESC LIMIT 1`).get().id;
            db.prepare(`INSERT INTO sale_items (sale_id, product_id, quantity, price) VALUES (?, ?, 3, 100)`).run(sid2, pid);
            db.prepare(`INSERT INTO losses (product_id, quantity, reason, type, inventory, user_id, date) VALUES (?, 2, 'merma previa QA repl', 'rotura_interna', 'qa_repl', ?, datetime('now'))`).run(pid, uid);
            // Snapshot catálogo global para el check de 'create'
            db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('qa_prod_count_before', ?)`).run(
                String(db.prepare('SELECT COUNT(*) c FROM products').get().c));
        });
        dbSeed();

        const pid = db.prepare(`SELECT id FROM products WHERE name = 'QA Producto Común'`).get().id;
        const invCountBefore = db.prepare('SELECT COUNT(*) c FROM inventories').get().c;
        const prodCountBefore = db.prepare('SELECT COUNT(*) c FROM products').get().c;
        log(`  Destino sembrado: pid=${pid}, invCount=${invCountBefore}, prodCount=${prodCountBefore}`);
        assert(db.prepare(`SELECT quantity q FROM product_inventory WHERE product_id = ? AND inventory_id = 'qa_merge'`).get(pid).q === 10, 'Stock destino qa_merge antes = 10');
        assert(db.prepare(`SELECT COUNT(*) c FROM sales WHERE inventory_id = 'qa_merge'`).get().c === 1, 'Ventas previas qa_merge = 1');
        assert(db.prepare(`SELECT COUNT(*) c FROM losses WHERE inventory = 'qa_merge'`).get().c === 1, 'Mermas previas qa_merge = 1');

        // Construir el ZIP MNX simulado con 3 DBs origen (una por modo)
        const AdmZip = require(path.join(ROOT, 'server', 'node_modules', 'adm-zip'));
        const mnxPath = path.join(SANDBOX_DIR, 'simulated.mnx');
        const zip = new AdmZip();
        const srcMerge = path.join(SANDBOX_DIR, 'src_merge.db');
        const srcReplace = path.join(SANDBOX_DIR, 'src_replace.db');
        const srcCreate = path.join(SANDBOX_DIR, 'src_create.db');
        // Origen: mismo nombre de producto, stock 5, costo 99, precio 199 (destino tiene 50/100)
        buildLegacySourceDb(srcMerge, { prodName: 'QA Producto Común', stock: 5, cost: 99, price: 199 });
        buildLegacySourceDb(srcReplace, { prodName: 'QA Producto Común', stock: 5, cost: 99, price: 199 });
        buildLegacySourceDb(srcCreate, { prodName: 'QA Producto Común', stock: 7, cost: 99, price: 199 });
        zip.addLocalFile(srcMerge, '', 'qa_merge_src.db');
        zip.addLocalFile(srcReplace, '', 'qa_repl_src.db');
        zip.addLocalFile(srcCreate, '', 'qa_create_src.db');
        zip.writeZip(mnxPath);
        log(`  MNX simulado creado: ${mnxPath} (${fs.statSync(mnxPath).size} bytes)\n`);

        const before = {
            stockMerge: db.prepare(`SELECT quantity q FROM product_inventory WHERE product_id = ? AND inventory_id = 'qa_merge'`).get(pid).q,
            salesMerge: db.prepare(`SELECT COUNT(*) c FROM sales WHERE inventory_id = 'qa_merge'`).get().c,
            lossesMerge: db.prepare(`SELECT COUNT(*) c FROM losses WHERE inventory = 'qa_merge'`).get().c,
            costBefore: db.prepare('SELECT cost_mx c FROM products WHERE id = ?').get(pid).c,
            priceBefore: db.prepare('SELECT sale_price_manual p FROM products WHERE id = ?').get(pid).p,
            stockRepl: db.prepare(`SELECT quantity q FROM product_inventory WHERE product_id = ? AND inventory_id = 'qa_repl'`).get(pid).q,
            salesRepl: db.prepare(`SELECT COUNT(*) c FROM sales WHERE inventory_id = 'qa_repl'`).get().c,
            lossesRepl: db.prepare(`SELECT COUNT(*) c FROM losses WHERE inventory = 'qa_repl'`).get().c,
        };
        log(`  ANTES: ${JSON.stringify(before)}\n`);

        // ==================== MODO MERGE ====================
        log('[1] MODO MERGE: debe SUMAR stock (10+5=15), conservar ventas/mermas y NO pisar costo/precio');
        const rMerge = await runImport('merge', 'qa_merge', mnxPath, 'qa_merge_src.db');
        assert(rMerge.status === 200, 'POST merge responde 200', rMerge.body?.error || rMerge.body?.summary?.processedInventories?.[0]);
        const afterMerge = {
            stock: db.prepare(`SELECT quantity q FROM product_inventory WHERE product_id = ? AND inventory_id = 'qa_merge'`).get(pid).q,
            sales: db.prepare(`SELECT COUNT(*) c FROM sales WHERE inventory_id = 'qa_merge'`).get().c,
            losses: db.prepare(`SELECT COUNT(*) c FROM losses WHERE inventory = 'qa_merge'`).get().c,
            cost: db.prepare('SELECT cost_mx c FROM products WHERE id = ?').get(pid).c,
            price: db.prepare('SELECT sale_price_manual p FROM products WHERE id = ?').get(pid).p,
        };
        log(`  DESPUÉS merge: ${JSON.stringify(afterMerge)}`);
        assert(afterMerge.stock === before.stockMerge + 5, `merge suma stock: ${before.stockMerge} + 5 = ${before.stockMerge + 5} (got ${afterMerge.stock})`, { antes: before.stockMerge, despues: afterMerge.stock });
        assert(afterMerge.sales === before.salesMerge + 1, `merge conserva venta previa Y suma la importada: ${before.salesMerge} + 1 = ${before.salesMerge + 1} (got ${afterMerge.sales})`, { antes: before.salesMerge, despues: afterMerge.sales });
        assert(afterMerge.losses === before.lossesMerge + 1, `merge conserva merma previa Y suma la importada: ${before.lossesMerge} + 1 = ${before.lossesMerge + 1} (got ${afterMerge.losses})`, { antes: before.lossesMerge, despues: afterMerge.losses });
        assert(afterMerge.cost === before.costBefore && afterMerge.price === before.priceBefore, `merge NO pisa costo/precio del catálogo (cost ${before.costBefore}→${afterMerge.cost}, price ${before.priceBefore}→${afterMerge.price})`);

        // ==================== MODO REPLACE ====================
        log('\n[2] MODO REPLACE: debe PISAR stock (10→5), BORRAR ventas/mermas previas y pisar costo/precio');
        const rReplace = await runImport('replace', 'qa_repl', mnxPath, 'qa_repl_src.db');
        assert(rReplace.status === 200, 'POST replace responde 200', rReplace.body?.error || rReplace.body?.summary?.processedInventories?.[0]);
        const afterRepl = {
            stock: db.prepare(`SELECT quantity q FROM product_inventory WHERE product_id = ? AND inventory_id = 'qa_repl'`).get(pid).q,
            sales: db.prepare(`SELECT COUNT(*) c FROM sales WHERE inventory_id = 'qa_repl'`).get().c,
            losses: db.prepare(`SELECT COUNT(*) c FROM losses WHERE inventory = 'qa_repl'`).get().c,
            cost: db.prepare('SELECT cost_mx c FROM products WHERE id = ?').get(pid).c,
            price: db.prepare('SELECT sale_price_manual p FROM products WHERE id = ?').get(pid).p,
        };
        log(`  DESPUÉS replace: ${JSON.stringify(afterRepl)}`);
        assert(afterRepl.stock === 5, `replace pisa stock: 10 → 5 (got ${afterRepl.stock})`, { antes: before.stockRepl, despues: afterRepl.stock });
        assert(afterRepl.sales === 1, `replace borra ventas previas (1 previa) y deja solo la importada (got ${afterRepl.sales})`, { antes: before.salesRepl, despues: afterRepl.sales });
        assert(afterRepl.losses === 1, `replace borra mermas previas (2 previas) y deja solo la importada (got ${afterRepl.losses})`, { antes: before.lossesRepl, despues: afterRepl.losses });
        assert(afterRepl.cost === 99 && afterRepl.price === 199, `replace pisa costo/precio del catálogo con los del origen (99/199, got ${afterRepl.cost}/${afterRepl.price})`);

        // ==================== MODO CREATE ====================
        log('\n[3] MODO CREATE: crea inventario NUEVO aislado, producto variante nueva, NO toca catálogo global existente');
        const prodCountBeforeCreate = db.prepare('SELECT COUNT(*) c FROM products').get().c;
        // Snapshot costo/precio justo antes de create (el replace anterior pisa el costo compartido a 99/199)
        const costPreCreate = db.prepare('SELECT cost_mx c, sale_price_manual p FROM products WHERE id = ?').get(pid);
        const rCreate = await runImport('create', null, mnxPath, 'qa_create_src.db', { createInventoryName: 'QA Creado' });
        assert(rCreate.status === 200, 'POST create responde 200', rCreate.body?.error || rCreate.body?.summary?.processedInventories?.[0]);
        const newInvId = rCreate.body?.summary?.processedInventories?.[0]?.targetInventoryId;
        log(`  inventario nuevo creado: id=${newInvId}`);
        assert(!!newInvId && newInvId !== 'qa_merge' && newInvId !== 'qa_repl', `create genera id de inventario nuevo (${newInvId})`);
        assert(db.prepare('SELECT COUNT(*) c FROM inventories').get().c === invCountBefore + 1, `create agrega exactamente 1 inventario (${invCountBefore} → ${db.prepare('SELECT COUNT(*) c FROM inventories').get().c})`);
        const invRow = db.prepare('SELECT * FROM inventories WHERE id = ?').get(newInvId);
        assert(invRow && invRow.name === 'QA Creado', `inventario nuevo tiene name='QA Creado' (got ${invRow?.name})`);
        // Productos: create NO reutiliza el existente → crea variante con la misma descripción "Importado a inventario nuevo"
        const prodCountAfterCreate = db.prepare('SELECT COUNT(*) c FROM products').get().c;
        assert(prodCountAfterCreate === prodCountBeforeCreate + 1, `create crea 1 producto NUEVO (variante) sin tocar el existente: ${prodCountBeforeCreate} → ${prodCountAfterCreate}`);
        const existingProd = db.prepare('SELECT cost_mx, sale_price_manual, quantity FROM products WHERE id = ?').get(pid);
        assert(existingProd.cost_mx === costPreCreate.c && existingProd.sale_price_manual === costPreCreate.p, `catálogo global del producto original intacto tras create (cost ${costPreCreate.c}/price ${costPreCreate.p}, got ${existingProd.cost_mx}/${existingProd.sale_price_manual})`);
        // El producto original NO debe haber recibido stock del import create
        const origInNew = db.prepare(`SELECT quantity q FROM product_inventory WHERE product_id = ? AND inventory_id = ?`).get(pid, newInvId);
        assert(!origInNew, `create NO toca product_inventory del producto original en el inventario nuevo`);
        // La variante nueva sí tiene su stock 7 en el inventario nuevo
        const variant = db.prepare(`SELECT p.id, pi.quantity q FROM products p JOIN product_inventory pi ON pi.product_id = p.id AND pi.inventory_id = ? WHERE p.description LIKE 'Importado a inventario nuevo%'`).get(newInvId);
        assert(variant && variant.q === 7, `variante aislada creada con stock 7 en el inventario nuevo (got ${variant ? 'pid=' + variant.id + ' q=' + variant.q : 'null'})`);
        // Venta importada quedó en el inventario nuevo
        const newInvSales = db.prepare('SELECT COUNT(*) c FROM sales WHERE inventory_id = ?').get(newInvId).c;
        assert(newInvSales === 1, `create importa 1 venta al inventario nuevo (got ${newInvSales})`);

        // ==================== Verificación producción intacta ====================
        log('\n[4] Verificación: BD de producción intacta');
        const prodAfter = new Database(PROD_DB, { readonly: true });
        const PROD_SALES_AFTER = prodAfter.prepare('SELECT COUNT(*) c FROM sales').get().c;
        const PROD_PRODUCTS_AFTER = prodAfter.prepare('SELECT COUNT(*) c FROM products').get().c;
        const PROD_INV_AFTER = prodAfter.prepare('SELECT COUNT(*) c FROM inventories').get().c;
        prodAfter.close();
        assert(PROD_SALES_AFTER === PROD_SALES_BEFORE && PROD_PRODUCTS_AFTER === PROD_PRODUCTS_BEFORE && PROD_INV_AFTER === PROD_INV_BEFORE,
            `Producción intacta (products ${PROD_PRODUCTS_BEFORE}→${PROD_PRODUCTS_AFTER}, sales ${PROD_SALES_BEFORE}→${PROD_SALES_AFTER}, inventories ${PROD_INV_BEFORE}→${PROD_INV_AFTER})`);

        db.close();

        // --- Resumen final ---
        const passed = results.filter(r => r.pass).length;
        log('\n========== RESUMEN ==========');
        for (const r of results) log(`  ${r.pass ? 'PASS' : 'FAIL'} — ${r.label}`);
        log(`\nTOTAL: ${passed}/${results.length} PASS → ${passed === results.length ? '✅ TODO OK' : '❌ HAY FALLOS'}`);
    } finally {
        try { serverProc.kill(); } catch (e) {}
        await sleep(800);
        if (!NO_CLEANUP) {
            try { fs.rmSync(SANDBOX_DIR, { recursive: true, force: true }); } catch (e) {}
            log('\n🧹 Sandbox limpiado (qa/tmp_sandbox_mnx eliminado).');
        } else {
            log(`\n[--no-cleanup] Sandbox conservado en ${SANDBOX_DIR}`);
        }
    }
}

main().catch(e => { console.error('FAILED:', e.message); process.exit(1); });