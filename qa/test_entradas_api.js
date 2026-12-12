#!/usr/bin/env node
// ============================================================
// QA SANDBOX — Entradas (entry-docs) multiempresa / multialmacén
// Bloque 1 backend seguro — 2026-10-15
//
// ⚠️ NUNCA toca D:/mch_crm_full/server/inventory.db (producción).
//   1) Copia server/inventory.db → qa/tmp_sandbox_entradas/ (vía backup API)
//   2) Siembra datos QA (empresas, almacenes, kiosco, productos, stock,
//      una venta, docs legacy y un doc CRM pre-migración) en la COPIA
//   3) Levanta un server aislado (puerto 3199, DB_PATH/BACKUP_DIR/UPLOAD_DIR
//      propios) y pega contra la API real
//   4) Verifica invariantes de stock/empresa/almacén/idempotencia/reversión
//   5) Inyecta un ESPÍA de SQL (--require) en el server aislado y prueba, con
//      evidencia runtime + escaneo del código, que NINGUNA ruta hace hard delete
//      de entry_docs/entry_doc_items (sección O — invariante del Bloque 2.4):
//      DELETE de compatibilidad = void (applied) | archive soft (borrador) |
//      409 en legacy/archivado. El legacy YA NO se borra.
//   6) Mata el server, limpia el sandbox y confirma que producción no cambió
//
// Uso: node qa/test_entradas_api.js [--no-cleanup]
// Requiere: Node 24 (better-sqlite3 nativo). Ej:
//   /c/Users/Yoe_Laptop/AppData/Local/nvm/v24.16.0/node.exe qa/test_entradas_api.js
// ============================================================
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');

let Database = null;
let BETTER_SQLITE3_PATH = null;
for (const candidate of [path.join(__dirname, '..', 'server', 'node_modules', 'better-sqlite3'), 'better-sqlite3']) {
    try { Database = require(candidate); BETTER_SQLITE3_PATH = require.resolve(candidate); break; } catch (_) {}
}
if (!Database) {
    console.error('❌ Falta better-sqlite3. Corré el test desde server/ o con node_modules local.');
    process.exit(1);
}

const PROD_DB = path.join(__dirname, '..', 'server', 'inventory.db');
const SANDBOX_DIR = path.join(__dirname, 'tmp_sandbox_entradas');
const SANDBOX_DB = path.join(SANDBOX_DIR, 'inventory.db');
const SANDBOX_BACKUPS = path.join(SANDBOX_DIR, 'backups');
const SANDBOX_UPLOADS = path.join(SANDBOX_DIR, 'uploads');
const PORT = 3199;
const NO_CLEANUP = process.argv.includes('--no-cleanup');

const TOKEN_OWNER = 'QA_ENTRADAS_TOKEN_OWNER';
const TOKEN_SELLER = 'QA_ENTRADAS_TOKEN_SELLER';
const TOKEN_EDITOR_A = 'QA_ENTRADAS_TOKEN_EDITOR_A';

// ------------------------------------------------------------
// infra de test
// ------------------------------------------------------------
let PASS = 0;
let FAILS = [];
const log = (m) => console.log(m);
function assert(cond, label, extra) {
    if (cond) { PASS++; log(`  ✅ ${label}`); return true; }
    FAILS.push(label);
    log(`  ❌ FALLO: ${label}${extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`);
    return false;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function api(method, urlPath, { body, token = TOKEN_OWNER } = {}) {
    return new Promise((resolve, reject) => {
        const data = body !== undefined ? JSON.stringify(body) : null;
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;
        if (data) headers['Content-Length'] = Buffer.byteLength(data);
        const r = http.request({ method, hostname: '127.0.0.1', port: PORT, path: urlPath, headers }, res => {
            let raw = '';
            res.on('data', c => raw += c);
            res.on('end', () => {
                let parsed = null;
                try { parsed = JSON.parse(raw); } catch (_) { parsed = { raw }; }
                resolve({ status: res.statusCode, body: parsed });
            });
        });
        r.on('error', reject);
        if (data) r.write(data);
        r.end();
    });
}

async function waitForServer(timeoutMs = 30000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
        try { const r = await api('GET', '/api/health', { token: null }); if (r.status < 500) return true; } catch (_) {}
        await sleep(400);
    }
    return false;
}

// helpers de DB directa (sandbox)
function openSandbox() { return new Database(SANDBOX_DB); }
function readStock(pid, invId) {
    const db = openSandbox();
    try {
        const row = db.prepare('SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?').get(pid, invId);
        return row ? Number(row.quantity) : null;   // null = no existe la fila
    } finally { db.close(); }
}
function readDoc(id) {
    const db = openSandbox();
    try { return db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(id); } finally { db.close(); }
}
function readItems(id) {
    const db = openSandbox();
    try { return db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id = ? ORDER BY id').all(id); } finally { db.close(); }
}
function sandboxScalar(sql, ...args) {
    const db = openSandbox();
    try { const r = db.prepare(sql).get(...args); return r ? Object.values(r)[0] : null; } finally { db.close(); }
}
function sandboxRun(sql, ...args) {
    const db = openSandbox();
    try { return db.prepare(sql).run(...args); } finally { db.close(); }
}
function prodSnapshot() {
    const db = new Database(PROD_DB, { readonly: true });
    try {
        const t = (name) => db.prepare(`SELECT COUNT(*) c FROM ${name}`).get().c;
        return {
            entry_docs: t('entry_docs'), entry_doc_items: t('entry_doc_items'),
            product_inventory: t('product_inventory'), products: t('products'), sales: t('sales'),
        };
    } finally { db.close(); }
}
// Hash byte-a-byte del archivo de producción: la prueba más fuerte de que el QA
// no tocó inventory.db (no solo los conteos).
function prodHash() {
    return crypto.createHash('sha256').update(fs.readFileSync(PROD_DB)).digest('hex');
}

// ------------------------------------------------------------
// ESPÍA DE SQL DESTRUCTIVO (secciones M/O)
// Se inyecta en el proceso del server con --require: parchea
// better-sqlite3.prototype.prepare y deja constancia en un log de cada
// sentencia que toca entry_docs / entry_doc_items, marcando como 'dangerous'
// cualquier DELETE FROM sobre esas tablas. Así la prueba "ningún DELETE borra
// filas" es evidencia runtime real y no solo una lectura del código.
// ------------------------------------------------------------
const SERVER_ENTRY_DOCS = path.join(__dirname, '..', 'server', 'entry_docs.js');
const SPY_PRELOAD = path.join(SANDBOX_DIR, 'delete_spy.js');
const SPY_LOG = path.join(SANDBOX_DIR, 'delete_spy.log');
function writeSpyPreload() {
    fs.writeFileSync(SPY_PRELOAD, [
        "const fs = require('fs');",
        "const LOG = process.env.QA_SPY_LOG;",
        "const rec = (o) => { try { fs.appendFileSync(LOG, JSON.stringify(o) + '\\n'); } catch (_) {} };",
        'try {',
        '    const Database = require(process.env.QA_SPY_MODULE);',
        '    // 1) Toda sentencia EJECUTADA sobre entry_docs/entry_doc_items: si es un',
        '    //    DELETE FROM, queda registrada (prueba runtime de que no hay borrado).',
        "    const probe = new Database(':memory:');",
        '    const StatementProto = Object.getPrototypeOf(probe.prepare(\'SELECT 1\'));',
        '    const origRun = StatementProto.run;',
        "    if (typeof origRun !== 'function') throw new Error('Statement.prototype.run no disponible');",
        '    StatementProto.run = function () {',
        '        try {',
        "            const s = String(this.source || '');",
        "            if (/entry_doc/i.test(s) && /DELETE\\s+FROM/i.test(s)) rec({ type: 'exec_delete', sql: s.slice(0, 200) });",
        '        } catch (_) {}',
        '        return origRun.apply(this, arguments);',
        '    };',
        '    // 2) Cada prepare de SQL que toca esas tablas (cobertura del instrumento).',
        '    const origPrepare = Database.prototype.prepare;',
        '    Database.prototype.prepare = function (sql) {',
        '        try {',
        "            const s = typeof sql === 'string' ? sql : String(sql);",
        '            if (/entry_doc/i.test(s)) {',
        "                if (/DELETE\\s+FROM/i.test(s)) rec({ type: 'prepared_delete', sql: s.slice(0, 200) });",
        "                else rec({ type: 'probe' });",
        '            }',
        '        } catch (_) {}',
        '        return origPrepare.apply(this, arguments);',
        '    };',
        '    probe.close();',
        "    rec({ type: 'patch_ok' });",
        "} catch (e) { rec({ type: 'error', message: e.message }); }",
        '',
    ].join('\n'));
}
function readSpyLog() {
    const out = { patch_ok: false, probes: 0, prepared_deletes: [], exec_deletes: [], errors: [] };
    if (!fs.existsSync(SPY_LOG)) return out;
    for (const line of fs.readFileSync(SPY_LOG, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        let e = null;
        try { e = JSON.parse(line); } catch (_) { continue; }
        if (e.type === 'patch_ok') out.patch_ok = true;
        else if (e.type === 'probe') out.probes++;
        else if (e.type === 'prepared_delete') out.prepared_deletes.push(e.sql);
        else if (e.type === 'exec_delete') out.exec_deletes.push(e.sql);
        else if (e.type === 'error') out.errors.push(e.message);
    }
    return out;
}
// Código fuente SIN comentarios de línea: evita que la propia documentación
// ("NINGUNA ruta ejecuta DELETE FROM entry_docs") haga pasar/falsear el escaneo.
function entryDocsCodeWithoutComments() {
    const NL = String.fromCharCode(10);
    const CR = String.fromCharCode(13);
    return fs.readFileSync(SERVER_ENTRY_DOCS, 'utf8')
        .split(NL).map(l => l.split(CR).join('').replace(/\/\/.*$/, '')).join(NL);
}
function sandboxScalarStr(sql, ...args) {
    const db = openSandbox();
    try { const r = db.prepare(sql).get(...args); return r ? Object.values(r)[0] : null; } finally { db.close(); }
}

// ------------------------------------------------------------
// siembra de datos QA en la COPIA
// ------------------------------------------------------------
function seed(db) {
    const q = {};
    // --- usuario owner con token determinista ---
    const owner = db.prepare("SELECT id FROM users WHERE role IN ('owner','admin') AND is_archived = 0 ORDER BY id ASC LIMIT 1").get();
    if (owner) {
        db.prepare("UPDATE users SET session_token=?, role='owner', can_edit=1, is_archived=0, authorized_to_work=1 WHERE id=?")
            .run(TOKEN_OWNER, owner.id);
        q.ownerId = owner.id;
    } else {
        q.ownerId = Number(db.prepare("INSERT INTO users (username,email,pin,role,can_edit,is_verified,authorized_to_work,two_factor_enabled,is_archived,session_token) VALUES ('qa_owner_entradas','qa_owner_entradas@qa.local','0000','owner',1,1,1,0,0,?)").run(TOKEN_OWNER).lastInsertRowid);
    }
    // --- usuario seller SIN permiso de edición (403 esperado) ---
    db.prepare("INSERT INTO users (username,email,pin,role,can_edit,is_verified,authorized_to_work,two_factor_enabled,is_archived,session_token) VALUES ('qa_seller_entradas','qa_seller_entradas@qa.local','0000','seller',0,1,1,0,0,?)")
        .run(TOKEN_SELLER);
    // --- usuario editor CON permiso pero SCOPEADO al almacén de la empresa A:
    //     no debe ver ni tocar documentos de otra empresa ni el histórico sin empresa ---
    q.editorAId = Number(db.prepare("INSERT INTO users (username,email,pin,role,can_edit,is_verified,authorized_to_work,two_factor_enabled,is_archived,session_token,inventory_id) VALUES ('qa_editor_a','qa_editor_a@qa.local','0000','seller',1,1,1,0,0,?,'qa_alm_a')").run(TOKEN_EDITOR_A).lastInsertRowid);

    // --- empresas: Alfa (QA) y la existente como "otra empresa" ---
    q.companyA = Number(db.prepare("INSERT INTO companies (name, logo, is_default, created_at) VALUES ('QA Empresa Alfa', NULL, 0, datetime('now'))").run().lastInsertRowid);
    const other = db.prepare('SELECT id, name FROM companies WHERE id != ? ORDER BY id LIMIT 1').get(q.companyA);
    if (!other) throw new Error('No hay segunda empresa en la copia para probar cross-company');
    q.companyOther = other.id;

    // --- almacenes de la empresa A + kiosco + huérfano ---
    const insInv = db.prepare('INSERT INTO inventories (id, name, code, icon, color, type, company_id, business, created_at) VALUES (?,?,?,?,?,?,?,?,datetime(\'now\'))');
    insInv.run('qa_alm_a', 'QA ALMACEN A', 'QAALMA', 'ph-warehouse', '#22c55e', 'warehouse', q.companyA, '');
    insInv.run('qa_alm_c', 'QA ALMACEN C', 'QAALMC', 'ph-warehouse', '#0ea5e9', 'warehouse', q.companyA, 'MCH');
    insInv.run('qa_kiosk_a', 'QA KIOSCO A', 'QAKIOSKA', 'ph-storefront', '#f59e0b', 'kiosk', q.companyA, '');
    insInv.run('qa_alm_orphan', 'QA ALMACEN HUERFANO', 'QAALMH', 'ph-warehouse', '#64748b', 'warehouse', null, '');

    // almacén "externo" (de la otra empresa) para el test cross-company
    const otherInv = db.prepare("SELECT id FROM inventories WHERE company_id = ? AND type = 'warehouse' ORDER BY id LIMIT 1").get(q.companyOther);
    if (!otherInv) throw new Error('La otra empresa no tiene almacén para probar cross-company');
    q.invOther = otherInv.id;

    // --- productos + stock multi-almacén ---
    const insProd = db.prepare("INSERT INTO products (name, quantity, cost_mx, sale_price_manual, inventory_id, code) VALUES (?,?,?,?,?,?)");
    q.pA = Number(insProd.run('QA PROD ENTRADAS A', 0, 10, 30, 'qa_alm_a', 'QAPRODEA').lastInsertRowid);
    q.pB = Number(insProd.run('QA PROD ENTRADAS B', 0, 10, 30, 'qa_alm_a', 'QAPRODEB').lastInsertRowid);

    const insStock = db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity, updated_at) VALUES (?,?,?,CURRENT_TIMESTAMP)');
    insStock.run(q.pA, 'qa_alm_a', 10);
    insStock.run(q.pA, 'qa_alm_c', 5);
    insStock.run(q.pA, q.invOther, 3);
    insStock.run(q.pB, 'qa_alm_a', 0);

    // --- una venta real de pB (para la regla "no reducir por debajo de lo vendido") ---
    const saleId = Number(db.prepare("INSERT INTO sales (total, items_count, date, inventory_id) VALUES (30, 3, '2026-09-01', ?)").run(q.invOther).lastInsertRowid);
    db.prepare('INSERT INTO sale_items (sale_id, product_id, quantity, price, cost) VALUES (?,?,?,?,?)').run(saleId, q.pB, 3, 10, 5);

    // --- doc LEGACY del sistema viejo: NO se borra nunca (DELETE → 409) ---
    const legacyId = Number(db.prepare("INSERT INTO entry_docs (name, doc_date, source, business, notes) VALUES ('QA Legacy Conservado', '2026-08-01', 'legacy', 'MCH', 'qa')").run().lastInsertRowid);
    db.prepare('INSERT INTO entry_doc_items (entry_doc_id, product_id, name, quantity, cost_mx) VALUES (?,?,?,?,?)').run(legacyId, q.pA, 'QA PROD ENTRADAS A', 2, 10);
    db.prepare('INSERT INTO entry_doc_items (entry_doc_id, product_id, name, quantity, cost_mx) VALUES (?,?,?,?,?)').run(legacyId, null, 'Item suelto legacy', 1, 0);
    q.legacyId = legacyId;

    // --- doc CRM PRE-migración (sin inventory_id: movió stock pero no se sabe dónde) ---
    q.crmPreId = Number(db.prepare("INSERT INTO entry_docs (name, doc_date, source, business, notes) VALUES ('QA CRM pre-migracion', '2026-09-01', 'crm', 'MCH', 'qa')").run().lastInsertRowid);
    db.prepare('INSERT INTO entry_doc_items (entry_doc_id, product_id, name, quantity, cost_mx) VALUES (?,?,?,?,?)').run(q.crmPreId, q.pA, 'QA PROD ENTRADAS A', 4, 10);

    // --- docs legacy del sistema viejo (los reales, para verificar que NO se tocan) ---
    q.legacyCount = db.prepare("SELECT COUNT(*) c FROM entry_docs WHERE source = 'legacy'").get().c;
    return q;
}

// ------------------------------------------------------------
// MAIN
// ------------------------------------------------------------
(async () => {
    const prodBefore = prodSnapshot();
    const prodHashBefore = prodHash();

    // 1) sandbox
    fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
    fs.mkdirSync(SANDBOX_DIR, { recursive: true });
    fs.mkdirSync(SANDBOX_BACKUPS, { recursive: true });
    fs.mkdirSync(SANDBOX_UPLOADS, { recursive: true });
    {
        const src = new Database(PROD_DB, { readonly: true });
        try { await src.backup(SANDBOX_DB); } finally { src.close(); }
    }
    // Espía de SQL destructivo: preload que se inyecta al server aislado.
    writeSpyPreload();
    fs.rmSync(SPY_LOG, { force: true });
    log(`🔒 SANDBOX: copia de la DB en ${SANDBOX_DB}`);
    log(`🔒 Producción ${PROD_DB} NO se toca (server aislado en :${PORT})\n`);

    let q;
    {
        const db = openSandbox();
        try { q = seed(db); } finally { db.close(); }
    }
    log(`   Datos QA: empresa A=${q.companyA} / otra=${q.companyOther} | pA=${q.pA} pB=${q.pB} | legacy doc=${q.legacyId} | crm pre=${q.crmPreId}`);
    log('   Tokens QA: owner=[REDACTED] seller=[REDACTED] editorA=[REDACTED] (simulados, solo en el sandbox)\n');

    // 2) server aislado
    let serverProc = null;
    let serverOut = [];
    serverProc = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
        cwd: path.join(__dirname, '..', 'server'),
        env: {
            ...process.env, PORT: String(PORT), DB_PATH: SANDBOX_DB, BACKUP_DIR: SANDBOX_BACKUPS, UPLOAD_DIR: SANDBOX_UPLOADS, NODE_ENV: 'test',
            // el server carga el espía ANTES de su propio require de better-sqlite3
            NODE_OPTIONS: `--require=${SPY_PRELOAD.split(path.sep).join('/')}`,
            QA_SPY_LOG: SPY_LOG,
            QA_SPY_MODULE: BETTER_SQLITE3_PATH,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stdout.on('data', d => serverOut.push(String(d)));
    serverProc.stderr.on('data', d => serverOut.push(String(d)));

    const up = await waitForServer();
    if (!up) {
        log('❌ El server QA no arrancó. Últimas líneas:\n' + serverOut.join('').split('\n').slice(-40).join('\n'));
        try { serverProc.kill(); } catch (_) {}
        process.exitCode = 1;
        return;
    }
    log('🚀 Server QA arriba\n');

    try {
        // ========================================================
        log('── A. MIGRACIÓN IDEMPOTENTE ──');
        const dbm = openSandbox();
        const cols = dbm.prepare('PRAGMA table_info(entry_docs)').all().map(c => c.name);
        const idx = dbm.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND name='idx_entry_docs_idempotency'").get();
        const legacyRows = dbm.prepare("SELECT COUNT(*) c FROM entry_docs WHERE source='legacy'").get().c;
        const legacyStatus = dbm.prepare("SELECT DISTINCT stock_status FROM entry_docs WHERE source='legacy'").all().map(r => r.stock_status);
        dbm.close();
        for (const c of ['company_id', 'inventory_id', 'stock_status', 'applied_at', 'applied_by', 'idempotency_key', 'reversed_at', 'reversed_by']) {
            assert(cols.includes(c), `columna entry_docs.${c} existe`);
        }
        assert(!!idx && /UNIQUE/i.test(idx.sql) && /idempotency_key/i.test(idx.sql), 'índice UNIQUE parcial de idempotency_key existe', idx && idx.sql);
        assert(legacyRows === q.legacyCount, `docs legacy preservados sin cambios (${legacyRows})`);
        assert(legacyStatus.every(s => s === 'legacy'), 'docs legacy quedan stock_status=legacy', legacyStatus);
        const crmPre = readDoc(q.crmPreId);
        assert(crmPre.stock_status === 'applied', 'doc CRM pre-migración backfilleado a applied', crmPre && crmPre.stock_status);
        assert(crmPre.applied_at, 'backfill setea applied_at', crmPre && crmPre.applied_at);

        // ========================================================
        log('\n── B. AUTH / PERMISOS ──');
        let r = await api('GET', '/api/entry-docs', { token: null });
        assert(r.status === 401, 'GET sin token → 401', r.status);
        r = await api('GET', '/api/entry-docs');
        assert(r.status === 200 && Array.isArray(r.body), 'GET con owner → 200 lista', r.status);
        r = await api('POST', '/api/entry-docs', { token: TOKEN_SELLER, body: { name: 'x', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 1 }] } });
        assert(r.status === 403, 'POST con seller (can_edit=0) → 403', { s: r.status, b: r.body });
        r = await api('DELETE', `/api/entry-docs/${q.legacyId}`, { token: TOKEN_SELLER });
        assert(r.status === 403, 'DELETE con seller → 403', r.status);

        // ========================================================
        log('\n── C. VALIDACIONES DE CREACIÓN (sin efectos) ──');
        const stockA0 = readStock(q.pA, 'qa_alm_a');
        const stockC0 = readStock(q.pA, 'qa_alm_c');
        const stockOther0 = readStock(q.pA, q.invOther);
        const docsCount0 = sandboxScalar('SELECT COUNT(*) c FROM entry_docs');

        const base = { name: 'Entrada QA', doc_date: '2026-10-15', notes: 'qa' };
        const mk = (over) => ({ ...base, ...over });

        r = await api('POST', '/api/entry-docs', { body: mk({ inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 400, 'sin company_id → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 400, 'sin inventory_id → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: 987654, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 400, 'empresa inexistente → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, inventory_id: 'no_existe', items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 400, 'almacén inexistente → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, inventory_id: 'qa_kiosk_a', items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 422, 'destino kiosco (no warehouse) → 422', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, inventory_id: 'qa_alm_orphan', items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 422, 'almacén sin empresa → 422', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, inventory_id: q.invOther, items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 422, 'cross-company (almacén de otra empresa) → 422', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, business: 'HACKME', inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 201, 'payload con business manipulado se acepta pero se ignora', { s: r.status, e: r.body && r.body.error });
        if (r.status === 201) {
            assert(r.body.business !== 'HACKME', `business derivado del servidor (no 'HACKME') → ${r.body.business}`);
            await api('DELETE', `/api/entry-docs/${r.body.id}`);   // limpieza del doc de este check
        }
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ name: 'sin pid', quantity: 5 }] }) });
        assert(r.status === 422, 'ítem sin product_id → 422', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: 999999, quantity: 5 }] }) });
        assert(r.status === 422, 'ítem con product_id inexistente → 422', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 0 }] }) });
        assert(r.status === 422, 'ítem con cantidad 0 → 422', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs', { body: mk({ company_id: q.companyA, inventory_id: 'qa_alm_a', items: [] }) });
        assert(r.status === 400, 'sin ítems → 400', { s: r.status, e: r.body && r.body.error });

        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_docs WHERE stock_status != 'reversed'") === docsCount0, 'ningún POST inválido creó documento', sandboxScalar("SELECT COUNT(*) c FROM entry_docs WHERE stock_status != 'reversed'"));
        assert(readStock(q.pA, 'qa_alm_a') === stockA0, 'ningún POST inválido movió stock en qa_alm_a', readStock(q.pA, 'qa_alm_a'));

        // ========================================================
        log('\n── D. CREACIÓN VÁLIDA (transacción doc+ítems+stock) ──');
        r = await api('POST', '/api/entry-docs', {
            body: mk({
                name: 'Entrada QA principal', company_id: q.companyA, inventory_id: 'qa_alm_a', business: 'HACKME',
                items: [
                    { product_id: q.pA, name: 'QA PROD ENTRADAS A', quantity: 5, cost_mx: 10, sale_price_manual: 30 },
                    { product_id: q.pA, name: 'QA PROD ENTRADAS A (dup)', quantity: 1, cost_mx: 10 },
                ],
            }),
        });
        const doc1 = r.body;
        assert(r.status === 201, 'POST válido → 201', { s: r.status, e: r.body && r.body.error });
        assert(doc1.company_id === q.companyA, `doc.company_id persistido = ${q.companyA}`, doc1.company_id);
        assert(doc1.inventory_id === 'qa_alm_a', 'doc.inventory_id persistido = qa_alm_a', doc1.inventory_id);
        assert(doc1.stock_status === 'applied', 'doc nace stock_status=applied', doc1.stock_status);
        assert(doc1.business === 'QA_EMPRESA_ALFA', `business derivado de la empresa ('${doc1.business}')`, doc1.business);
        assert(!!doc1.applied_at, 'applied_at seteado', doc1.applied_at);
        assert(Number(doc1.applied_by) === Number(q.ownerId), 'applied_by = usuario autenticado', { got: doc1.applied_by, want: q.ownerId });
        assert(Array.isArray(doc1.items) && doc1.items.length === 2, 'la respuesta incluye los 2 ítems', doc1.items && doc1.items.length);
        assert(readStock(q.pA, 'qa_alm_a') === stockA0 + 6, `stock qa_alm_a ${stockA0} → ${stockA0 + 6} (5+1)`, readStock(q.pA, 'qa_alm_a'));
        assert(readStock(q.pA, 'qa_alm_c') === stockC0, 'stock qa_alm_c intacto (no es el destino)', readStock(q.pA, 'qa_alm_c'));
        assert(readStock(q.pA, q.invOther) === stockOther0, 'stock del almacén de OTRA empresa intacto', readStock(q.pA, q.invOther));

        r = await api('POST', '/api/entry-docs', { body: mk({ name: 'Entrada QA almacén C', company_id: q.companyA, inventory_id: 'qa_alm_c', items: [{ product_id: q.pA, quantity: 2 }] }) });
        const docC = r.body;
        assert(r.status === 201 && r.body.business === 'MCH', `business derivado del inventario ('${r.body && r.body.business}')`);
        assert(readStock(q.pA, 'qa_alm_c') === stockC0 + 2, 'stock qa_alm_c +2', readStock(q.pA, 'qa_alm_c'));

        // El historial debe quedar estrictamente acotado al almacén pedido.
        r = await api('GET', `/api/entry-docs?company_id=${q.companyA}&inventory_id=qa_alm_a`);
        assert(r.status === 200 && r.body.some(d => Number(d.id) === Number(doc1.id)) && !r.body.some(d => Number(d.id) === Number(docC.id)) && r.body.every(d => String(d.inventory_id) === 'qa_alm_a'), 'GET por almacén A devuelve solo documentos de A', r.body);
        r = await api('GET', `/api/entry-docs?company_id=${q.companyA}&inventory_id=qa_alm_c`);
        assert(r.status === 200 && r.body.some(d => Number(d.id) === Number(docC.id)) && !r.body.some(d => Number(d.id) === Number(doc1.id)) && r.body.every(d => String(d.inventory_id) === 'qa_alm_c'), 'GET por almacén C devuelve solo documentos de C', r.body);
        r = await api('GET', `/api/entry-docs?company_id=${q.companyA}&inventory_id=qa_kiosk_a`);
        assert(r.status === 422, 'GET con POS/kiosco como inventory_id → 422', { s: r.status, e: r.body && r.body.error });
        r = await api('GET', `/api/entry-docs?company_id=${q.companyA}&inventory_id=${'x'.repeat(256)}`);
        assert(r.status === 400, 'GET con inventory_id excesivamente largo → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('GET', `/api/entry-docs?company_id=${q.companyA}&inventory_id=does_not_exist`);
        assert(r.status === 400, 'GET con inventory_id inexistente → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('GET', `/api/entry-docs?inventory_id=${encodeURIComponent(q.invOther)}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 403, 'GET por almacén cross-company → 403', { s: r.status, e: r.body && r.body.error });
        if (docC && docC.id) await api('DELETE', `/api/entry-docs/${docC.id}`);

        // ========================================================
        log('\n── E. IDEMPOTENCIA ──');
        const stockBeforeIdem = readStock(q.pA, 'qa_alm_a');
        const idemPayload = { ...mk({ name: 'Entrada QA idempotente', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-idem-1', items: [{ product_id: q.pA, quantity: 4 }] }) };
        const idem1 = await api('POST', '/api/entry-docs', { body: idemPayload });
        assert(idem1.status === 201, 'POST con idempotency_key → 201', { s: idem1.status, e: idem1.body && idem1.body.error });
        const stockAfterIdem1 = readStock(q.pA, 'qa_alm_a');
        assert(stockAfterIdem1 === stockBeforeIdem + 4, 'stock +4 tras el primer POST idempotente', { stockAfterIdem1 });
        const idem2 = await api('POST', '/api/entry-docs', { body: idemPayload });
        assert(idem2.status === 200 && idem2.body.duplicate === true, 'replay mismo idempotency_key → 200 duplicate', { s: idem2.status, b: idem2.body && { id: idem2.body.id, duplicate: idem2.body.duplicate } });
        assert(idem2.body.id === idem1.body.id, 'replay devuelve el MISMO documento', { a: idem1.body.id, b: idem2.body.id });
        assert(readStock(q.pA, 'qa_alm_a') === stockAfterIdem1, 'replay NO duplica stock', readStock(q.pA, 'qa_alm_a'));
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_docs WHERE idempotency_key = 'qa-idem-1'") === 1, 'un solo doc con esa idempotency_key');
        const idem3 = await api('POST', '/api/entry-docs', { body: { ...idemPayload, inventory_id: 'qa_alm_c' } });
        assert(idem3.status === 409, 'misma key con otro almacén → 409', { s: idem3.status, e: idem3.body && idem3.body.error });
        // última barrera: el índice UNIQUE parcial rechaza el duplicado a nivel DB
        // (protege la carrera entre el SELECT y el INSERT de dos requests simultáneos)
        let uniqueFired = false;
        try { sandboxRun("INSERT INTO entry_docs (name, company_id, idempotency_key) VALUES ('QA dup directo', ?, 'qa-idem-1')", q.companyA); }
        catch (e) { uniqueFired = /UNIQUE|constraint/i.test(e.message); }
        assert(uniqueFired, 'el índice UNIQUE por empresa rechaza un duplicado a nivel DB (anti-carrera)');

        // ========================================================
        log('\n── F. INMUTABILIDAD DE APLICADOS + EDICIÓN NO DESTRUCTIVA ──');
        // F1. Un documento aplicado NO admite edición de líneas (409): su stock ya está
        // en el almacén y editarlo lo desincronizaría sin dejar movimiento auditado.
        const stockF0 = readStock(q.pA, 'qa_alm_a');
        const itemsF0 = readItems(doc1.id);
        const line1 = itemsF0.find(i => Number(i.quantity) === 5) || itemsF0[0];
        const movementsF0 = sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ?', doc1.id);
        assert(movementsF0 === itemsF0.length, `el POST compat registra un movimiento 'apply' por línea (${movementsF0}/${itemsF0.length})`, movementsF0);
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ? AND kind='apply'", doc1.id) === itemsF0.length, 'los movimientos del POST compat son kind=apply');
        r = await api('PUT', `/api/entry-docs/${doc1.id}/items`, {
            body: { name: doc1.name, doc_date: doc1.doc_date, notes: doc1.notes, items: [{ id: line1.id, product_id: q.pA, name: 'QA PROD ENTRADAS A', quantity: 2, cost_mx: 10, sale_price_manual: 30 }] },
        });
        assert(r.status === 409, 'PUT de un doc aplicado → 409 (edición destructiva bloqueada)', { s: r.status, e: r.body && r.body.error });
        assert(r.body && r.body.code === 'ENTRY_APPLIED_IMMUTABLE', 'devuelve code=ENTRY_APPLIED_IMMUTABLE', r.body && r.body.code);
        assert(readDoc(doc1.id).stock_status === 'applied', 'el doc sigue applied', readDoc(doc1.id).stock_status);
        assert(JSON.stringify(readItems(doc1.id)) === JSON.stringify(itemsF0), 'las líneas del doc aplicado NO cambiaron');
        assert(readStock(q.pA, 'qa_alm_a') === stockF0, 'el stock del almacén NO cambió', readStock(q.pA, 'qa_alm_a'));
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ?', doc1.id) === movementsF0, 'no se fabricaron movimientos de ajuste');

        // F2. Peores variantes del mismo ataque: borrar líneas / bajar cantidad a 0 / renombrar.
        r = await api('PUT', `/api/entry-docs/${doc1.id}/items`, { body: { items: [] } });
        assert(r.status === 409, 'PUT con items=[] sobre aplicado → 409 (no borra líneas)', { s: r.status });
        r = await api('PUT', `/api/entry-docs/${doc1.id}/items`, { body: { items: [{ id: line1.id, quantity: 0 }] } });
        assert(r.status === 409, 'PUT bajando la cantidad a 0 sobre aplicado → 409', { s: r.status });
        r = await api('PATCH', `/api/entry-docs/${doc1.id}`, { body: { name: 'renombrado QA' } });
        assert(r.status === 409, 'PATCH del encabezado de un aplicado → 409 (histórico inmutable)', { s: r.status, e: r.body && r.body.error });
        assert(JSON.stringify(readItems(doc1.id)) === JSON.stringify(itemsF0) && readStock(q.pA, 'qa_alm_a') === stockF0 && readDoc(doc1.id).name === doc1.name, 'ningún intento alteró líneas, stock ni encabezado');
        assert(readDoc(doc1.id).inventory_id === 'qa_alm_a' && Number(readDoc(doc1.id).company_id) === q.companyA, 'empresa/almacén siguen siendo los originales');

        // F3. El camino de corrección soportado: reversión auditada + entrada nueva.
        const docFix = (await api('POST', '/api/entry-docs', { body: mk({ name: 'Entrada QA corrección', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 3 }] }) })).body;
        const stockFix0 = readStock(q.pA, 'qa_alm_a');
        r = await api('DELETE', `/api/entry-docs/${docFix.id}`);
        assert(r.status === 200 && r.body.reversed === true, 'revertir el doc aplicado → 200 reversed (corrección auditada)', { s: r.status, b: r.body && r.body.reversed });
        assert(readStock(q.pA, 'qa_alm_a') === stockFix0 - 3, 'la reversión devuelve el stock exacto', readStock(q.pA, 'qa_alm_a'));
        const docFix2 = (await api('POST', '/api/entry-docs', { body: mk({ name: 'Entrada QA corrección (nueva)', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 7 }] }) })).body;
        assert(docFix2 && !!docFix2.id && readStock(q.pA, 'qa_alm_a') === stockFix0 - 3 + 7, 'la corrección se hace con una entrada NUEVA', readStock(q.pA, 'qa_alm_a'));
        await api('DELETE', `/api/entry-docs/${docFix2.id}`);

        // F4. Un BORRADOR sigue siendo editable: no mueve stock, no cambia destino y recalcula estado.
        const draftEditPayload = {
            name: 'Draft editable QA', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-draft-edit-1', metadata: {},
            items: [{ product_id: q.pA, name: 'Conocido', quantity: 4 }, { product_id: null, name: 'Pendiente', quantity: 1 }],
        };
        const draftEdit = (await api('POST', '/api/entry-docs/drafts', { body: draftEditPayload })).body;
        assert(draftEdit && draftEdit.stock_status === 'pending_review', 'draft de prueba nace pending_review', draftEdit && draftEdit.stock_status);
        const stockDraftEdit0 = readStock(q.pA, 'qa_alm_a');
        const draftItems0 = readItems(draftEdit.id);
        const lineOk = draftItems0.find(i => i.status === 'matched');
        const linePending = draftItems0.find(i => i.status === 'pending');
        r = await api('PUT', `/api/entry-docs/${draftEdit.id}/items`, { body: { name: 'Draft editable QA (editado)', items: [{ id: lineOk.id, product_id: q.pA, name: 'Conocido editado', quantity: 9 }, { id: linePending.id, name: 'Pendiente', quantity: 1 }] } });
        assert(r.status === 200, 'PUT sobre un borrador no aplicado → 200', { s: r.status, e: r.body && r.body.error });
        assert(readStock(q.pA, 'qa_alm_a') === stockDraftEdit0, 'editar un borrador NO mueve stock', readStock(q.pA, 'qa_alm_a'));
        assert(Number(readItems(draftEdit.id).find(i => i.id === lineOk.id).quantity) === 9, 'la edición se persiste en las líneas');
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ?', draftEdit.id) === 0, 'editar un borrador no crea movimientos de stock');
        r = await api('PUT', `/api/entry-docs/${draftEdit.id}/items`, { body: { inventory_id: 'qa_alm_c', items: [{ id: lineOk.id, product_id: q.pA, quantity: 9 }] } });
        assert(r.status === 409, 'cambiar el almacén destino de un borrador → 409', { s: r.status, e: r.body && r.body.error });
        r = await api('PUT', `/api/entry-docs/${draftEdit.id}/items`, { body: { company_id: q.companyOther, items: [{ id: lineOk.id, product_id: q.pA, quantity: 9 }] } });
        assert(r.status === 409, 'cambiar la empresa destino de un borrador → 409', { s: r.status, e: r.body && r.body.error });
        r = await api('PUT', `/api/entry-docs/${draftEdit.id}/items`, { body: { business: 'OTRO', items: [{ id: lineOk.id, product_id: q.pA, quantity: 9 }] } });
        assert(r.status === 409, 'cambiar el business de un borrador → 409', { s: r.status, e: r.body && r.body.error });
        assert(Number(readDoc(draftEdit.id).company_id) === q.companyA && readDoc(draftEdit.id).inventory_id === 'qa_alm_a', 'el borrador conserva empresa/almacén originales', { c: readDoc(draftEdit.id).company_id, i: readDoc(draftEdit.id).inventory_id });
        assert(readStock(q.pA, 'qa_alm_a') === stockDraftEdit0, 'ningún destino inmutable movió stock', readStock(q.pA, 'qa_alm_a'));
        const itemsDraftImm = JSON.stringify(readItems(draftEdit.id));
        r = await api('PUT', `/api/entry-docs/${draftEdit.id}/items`, { body: { items: [null] } });
        assert(r.status === 400, 'PUT con ítem no-objeto → 400 (nunca 500)', { s: r.status, e: r.body && r.body.error });
        r = await api('PUT', `/api/entry-docs/${draftEdit.id}/items`, { body: { items: 'no-array' } });
        assert(r.status === 400, 'PUT sin array de ítems → 400', { s: r.status, e: r.body && r.body.error });
        assert(JSON.stringify(readItems(draftEdit.id)) === itemsDraftImm, 'los payloads inválidos no alteraron el borrador');
        // recalcula estado al editar (sigue pendiente porque la línea desconocida quedó fuera)
        assert(readDoc(draftEdit.id).stock_status === 'pending_review', 'editar el borrador recalcula el estado (pending_review)', readDoc(draftEdit.id).stock_status);
        const stockDraft1 = readStock(q.pA, 'qa_alm_a');
        r = await api('POST', `/api/entry-docs/${draftEdit.id}/apply`);
        assert(r.status === 409, 'aplicar un borrador con pendientes → rechazado (no se aplica a medias)', { s: r.status, e: r.body && r.body.error });
        assert(readStock(q.pA, 'qa_alm_a') === stockDraft1, 'el apply rechazado no movió stock', readStock(q.pA, 'qa_alm_a'));
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ?', draftEdit.id) === 0, 'el apply rechazado no creó movimientos');
        assert(readDoc(draftEdit.id).stock_status === 'pending_review', 'el doc sigue en pending_review tras el apply rechazado', readDoc(draftEdit.id).stock_status);
        // resolvemos el pendiente y aplicamos: el flujo edit→apply sigue operativo
        const pendingLineEdit = readItems(draftEdit.id).find(i => i.status === 'pending');
        r = await api('PATCH', `/api/entry-docs/${draftEdit.id}/items/${pendingLineEdit.id}/resolve`, { body: { product_id: q.pB, note: 'vinculado QA' } });
        assert(r.status === 200 && r.body.stock_status === 'ready', 'resolver el pendiente → ready', { s: r.status, b: r.body && r.body.stock_status });
        const stockPBEdit0 = readStock(q.pB, 'qa_alm_a');
        r = await api('POST', `/api/entry-docs/${draftEdit.id}/apply`);
        assert(r.status === 200 && r.body.stock_status === 'applied', 'el borrador editado se aplica (flujo corregido)', { s: r.status, b: r.body && r.body.stock_status });
        assert(readStock(q.pA, 'qa_alm_a') === stockDraftEdit0 + 9 && readStock(q.pB, 'qa_alm_a') === stockPBEdit0 + 1, 'aplicar suma EXACTAMENTE lo editado (9 de pA + 1 de pB)', { a: readStock(q.pA, 'qa_alm_a'), b: readStock(q.pB, 'qa_alm_a') });
        r = await api('PUT', `/api/entry-docs/${draftEdit.id}/items`, { body: { items: [{ id: lineOk.id, product_id: q.pA, quantity: 1 }] } });
        assert(r.status === 409 && r.body.code === 'ENTRY_APPLIED_IMMUTABLE', 'una vez aplicado vuelve a ser inmutable → 409', { s: r.status, c: r.body && r.body.code });
        assert(readStock(q.pA, 'qa_alm_a') === stockDraftEdit0 + 9, 'el intento post-apply no movió stock', readStock(q.pA, 'qa_alm_a'));

        // F5. Legacy: sigue editable como historia compatible y NUNCA toca stock.
        const stockBeforeLegacyEdit = readStock(q.pA, 'qa_alm_a');
        const legacyItems = readItems(q.legacyId).filter(i => i.product_id);
        r = await api('PUT', `/api/entry-docs/${q.legacyId}/items`, { body: { items: [{ id: legacyItems[0].id, name: legacyItems[0].name, quantity: 9999, cost_mx: 10 }] } });
        assert(r.status === 200, 'PUT sobre doc legacy → 200 (compatibilidad)', { s: r.status, e: r.body && r.body.error });
        assert(readStock(q.pA, 'qa_alm_a') === stockBeforeLegacyEdit, 'doc legacy NO mueve stock al editar', readStock(q.pA, 'qa_alm_a'));
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ?', q.legacyId) === 0, 'editar legacy no crea movimientos de stock');
        assert(Number(readItems(q.legacyId).find(i => i.id === legacyItems[0].id).quantity) === 9999, 'la edición legacy se persiste (historia compatible)');

        // F6. Regla "no reducir por debajo de lo vendido" (ENTR-05) sigue vigente en no-aplicados.
        const draftSold = (await api('POST', '/api/entry-docs/drafts', { body: { name: 'Draft vendidos QA', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-draft-sold-1', metadata: {}, items: [{ product_id: q.pB, name: 'QA PROD ENTRADAS B', quantity: 5 }] } })).body;
        const soldLine = readItems(draftSold.id)[0];
        const stockSold0 = readStock(q.pB, 'qa_alm_a');
        r = await api('PUT', `/api/entry-docs/${draftSold.id}/items`, { body: { items: [{ id: soldLine.id, name: 'QA PROD ENTRADAS B', quantity: 1 }] } });
        assert(r.status === 400, 'reducir por debajo de lo vendido (3) → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('PUT', `/api/entry-docs/${draftSold.id}/items`, { body: { items: [{ id: soldLine.id, name: 'QA PROD ENTRADAS B', quantity: 3 }] } });
        assert(r.status === 200, 'reducir hasta lo vendido (3) → 200', { s: r.status, e: r.body && r.body.error });
        assert(readStock(q.pB, 'qa_alm_a') === stockSold0 && Number(readItems(draftSold.id)[0].quantity) === 3, 'ninguna de las dos ediciones movió stock', readStock(q.pB, 'qa_alm_a'));

        // F7. Doc aplicado de trabajo para la reversión exacta de la sección G.
        const stockA_doc2 = readStock(q.pA, 'qa_alm_a');
        const doc2 = (await api('POST', '/api/entry-docs', { body: mk({ name: 'Entrada QA reversión', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 4 }] }) })).body;
        assert(doc2 && !!doc2.id && readStock(q.pA, 'qa_alm_a') === stockA_doc2 + 4, 'doc2 aplicado +4 en su almacén (insumo de la reversión)', readStock(q.pA, 'qa_alm_a'));

        // ========================================================
        log('\n── G. DELETE: legacy 409 (historia conservada) / applied reversión ──');
        const legacyItemsG = readItems(q.legacyId);
        const stockG0 = readStock(q.pA, 'qa_alm_a');
        r = await api('DELETE', `/api/entry-docs/${q.legacyId}`);
        assert(r.status === 409 && r.body.code === 'LEGACY_DELETE_FORBIDDEN', 'DELETE doc legacy → 409 LEGACY_DELETE_FORBIDDEN (nunca hard delete)', { s: r.status, c: r.body && r.body.code, e: r.body && r.body.error });
        assert(r.body.hard_deleted !== true, 'la respuesta del 409 NO declara hard delete', r.body && r.body.hard_deleted);
        assert(!!readDoc(q.legacyId) && readDoc(q.legacyId).stock_status === 'legacy', 'el doc legacy SIGUE existiendo en la DB con stock_status=legacy');
        assert(JSON.stringify(readItems(q.legacyId)) === JSON.stringify(legacyItemsG), 'los ítems del legacy están intactos (no hubo borrado en cascada)', readItems(q.legacyId).length);
        assert(readStock(q.pA, 'qa_alm_a') === stockG0, 'el DELETE rechazado del legacy no movió stock', readStock(q.pA, 'qa_alm_a'));

        r = await api('DELETE', `/api/entry-docs/${q.crmPreId}`);
        assert(r.status === 409, 'DELETE doc CRM aplicado sin almacén conocido → 409 (no se borra)', { s: r.status, e: r.body && r.body.error });
        assert(!!readDoc(q.crmPreId), 'el doc CRM pre-migración sigue existiendo (auditoría)');

        const stockBeforeRev = readStock(q.pA, 'qa_alm_a');
        const stockC_beforeRev = readStock(q.pA, 'qa_alm_c');
        const docRev = doc2;   // doc2: pA 4 en qa_alm_a (aplicado y consistente)
        r = await api('DELETE', `/api/entry-docs/${docRev.id}`);
        assert(r.status === 200 && r.body.reversed === true && r.body.hard_deleted === false, 'DELETE doc aplicado → revierte (no hard delete)', { s: r.status, b: r.body && { reversed: r.body.reversed, hard: r.body.hard_deleted } });
        const docRevAfter = readDoc(docRev.id);
        assert(!!docRevAfter, 'el doc aplicado SIGUE existiendo tras el DELETE');
        assert(docRevAfter.stock_status === 'reversed', 'stock_status=reversed', docRevAfter && docRevAfter.stock_status);
        assert(!!docRevAfter.reversed_at && Number(docRevAfter.reversed_by) === Number(q.ownerId), 'reversed_at/reversed_by de auditoría seteados', { at: docRevAfter.reversed_at, by: docRevAfter.reversed_by });
        assert(readItems(docRev.id).length === 1, 'los ítems se conservan (auditoría)');
        assert(readStock(q.pA, 'qa_alm_a') === stockBeforeRev - 4, `stock revertido exacto en su almacén (${stockBeforeRev} → ${stockBeforeRev - 4})`, readStock(q.pA, 'qa_alm_a'));
        assert(readStock(q.pA, 'qa_alm_c') === stockC_beforeRev, 'la reversión no tocó otros almacenes');

        r = await api('DELETE', `/api/entry-docs/${docRev.id}`);
        assert(r.status === 200 && r.body.already_reversed === true, 'DELETE repetido → 200 already_reversed (idempotente)', { s: r.status, b: r.body });
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ? AND kind='reverse'", docRev.id) === 1, "la reversión registró UN movimiento 'reverse' auditado", sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ? AND kind='reverse'", docRev.id));
        assert(Number(sandboxScalar('SELECT SUM(delta) s FROM entry_stock_movements WHERE entry_doc_id = ?', docRev.id)) === 0, 'apply + reverse del doc suman delta 0 (ledger simétrico)', sandboxScalar('SELECT SUM(delta) s FROM entry_stock_movements WHERE entry_doc_id = ?', docRev.id));
        assert(Number(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ? AND actor_id IS NULL", docRev.id)) === 0, 'todos los movimientos del doc tienen actor_id (trazabilidad)');
        r = await api('DELETE', `/api/entry-docs/${docRev.id}`);
        assert(r.status === 200 && r.body.already_reversed === true, 'DELETE repetido → 200 already_reversed (idempotente, no duplica movimientos)', { s: r.status, b: r.body });
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ? AND kind='reverse'", docRev.id) === 1, 'el replay del DELETE NO duplica movimientos de reversión');

        const doc3 = (await api('POST', '/api/entry-docs', { body: mk({ name: 'Entrada QA no revertible', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 5 }] }) })).body;
        sandboxRun("UPDATE product_inventory SET quantity = 2 WHERE product_id = ? AND inventory_id = 'qa_alm_a'", q.pA);   // simula consumo fuera de banda
        r = await api('DELETE', `/api/entry-docs/${doc3.id}`);
        assert(r.status === 409, 'DELETE que dejaría stock negativo → 409', { s: r.status, e: r.body && r.body.error, d: r.body && r.body.details });
        assert(readStock(q.pA, 'qa_alm_a') === 2, 'stock intacto tras reversión fallida', readStock(q.pA, 'qa_alm_a'));
        assert(readDoc(doc3.id).stock_status === 'applied', 'el doc sigue applied (no se marcó reversed)', readDoc(doc3.id).stock_status);

        const docRev2 = (await api('POST', '/api/entry-docs', { body: mk({ name: 'Entrada QA revertida+edit', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 1 }] }) })).body;
        await api('DELETE', `/api/entry-docs/${docRev2.id}`);
        r = await api('PUT', `/api/entry-docs/${docRev2.id}/items`, { body: { items: [{ name: 'x', quantity: 1 }] } });
        assert(r.status === 409, 'editar ítems de un doc revertido → 409 (histórico inmutable)', { s: r.status, e: r.body && r.body.error });
        r = await api('PATCH', `/api/entry-docs/${docRev2.id}`, { body: { name: 'otro' } });
        assert(r.status === 409, 'PATCH encabezado de un doc revertido → 409', { s: r.status, e: r.body && r.body.error });

        // ========================================================
        log('\n── H. LECTURA / COMPATIBILIDAD ──');
        r = await api('GET', `/api/entry-docs/${doc1.id}`);
        assert(r.status === 200, 'GET /:id → 200', r.status);
        assert(['company_id', 'inventory_id', 'stock_status', 'applied_at', 'idempotency_key'].every(k => k in r.body), 'GET /:id expone los campos nuevos');
        assert(Array.isArray(r.body.items) && r.body.sold_map, 'GET /:id sigue devolviendo items + sold_map');
        r = await api('GET', '/api/entry-docs');
        const legacyInList = r.body.filter(d => d.source === 'legacy');
        assert(legacyInList.length === q.legacyCount, `el histórico legacy sigue listándose completo (${legacyInList.length})`, legacyInList.length);
        assert(legacyInList.every(d => d.stock_status === 'legacy'), 'los legacy siguen marcados legacy en la lista');
        assert(r.body.some(d => d.stock_status === 'reversed'), 'los revertidos aparecen en la lista con su estado');

        // ========================================================
        log('\n── I. BORRADOR / REVISIÓN / APPLY ATÓMICO ──');
        const stockDraft0 = readStock(q.pA, 'qa_alm_a');
        const draftPayload = {
            name: 'Borrador QA pendiente', company_id: q.companyA, inventory_id: 'qa_alm_a',
            idempotency_key: 'qa-draft-pending-1', metadata: { importer: 'qa', batch: 7 },
            items: [
                { product_id: q.pA, name: 'Conocido', quantity: 2 },
                { product_id: null, name: 'Desconocido', quantity: 3, original_code: 'X-404' },
            ],
        };
        r = await api('POST', '/api/entry-docs/drafts', { body: draftPayload });
        const draft = r.body;
        assert(r.status === 201, 'crear draft con pendiente → 201', { s: r.status, b: r.body });
        assert(draft.stock_status === 'pending_review' && Number(draft.pending_items_count) === 1, 'draft queda pending_review con conteo pendiente', draft);
        assert(readStock(q.pA, 'qa_alm_a') === stockDraft0, 'crear draft NO mueve stock', readStock(q.pA, 'qa_alm_a'));
        assert(readItems(draft.id).length === 2 && readItems(draft.id).some(i => i.product_id === null && i.status === 'pending'), 'persiste todas las líneas, incluida la desconocida');

        const draftReplay = await api('POST', '/api/entry-docs/drafts', { body: draftPayload });
        assert(draftReplay.status === 200 && draftReplay.body.id === draft.id && draftReplay.body.idempotent_replay, 'retry de draft devuelve el mismo documento');
        assert(readStock(q.pA, 'qa_alm_a') === stockDraft0, 'retry de draft no mueve stock');
        const draftCollision = await api('POST', '/api/entry-docs/drafts', { body: { ...draftPayload, items: [{ product_id: q.pA, name: 'Otro', quantity: 99 }] } });
        assert(draftCollision.status === 409, 'misma key de draft con payload distinto → 409', { s: draftCollision.status, b: draftCollision.body });

        const pendingLine = readItems(draft.id).find(i => i.status === 'pending');
        const stockPBBeforeResolve = readStock(q.pB, 'qa_alm_a');
        r = await api('PATCH', `/api/entry-docs/${draft.id}/items/${pendingLine.id}/resolve`, { body: { product_id: q.pB, note: 'vinculado QA' } });
        assert(r.status === 200 && r.body.stock_status === 'ready' && Number(r.body.pending_items_count) === 0, 'resolver pendiente → ready', { s: r.status, b: r.body });
        assert(readStock(q.pA, 'qa_alm_a') === stockDraft0 && readStock(q.pB, 'qa_alm_a') === stockPBBeforeResolve, 'resolver NO mueve stock (pA intacto; pB conserva su stock previo)');

        const stockPAApply0 = readStock(q.pA, 'qa_alm_a');
        const stockPBApply0 = readStock(q.pB, 'qa_alm_a');
        r = await api('POST', `/api/entry-docs/${draft.id}/apply`);
        assert(r.status === 200 && r.body.stock_status === 'applied' && r.body.applied === true, 'apply ready → applied', { s: r.status, b: r.body });
        assert(readStock(q.pA, 'qa_alm_a') === stockPAApply0 + 2 && readStock(q.pB, 'qa_alm_a') === stockPBApply0 + 3, 'apply suma todos los deltas en el warehouse exacto');
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=?', draft.id) === 2, 'apply registra un movimiento por línea activa');
        const stockAfterApplyA = readStock(q.pA, 'qa_alm_a');
        const stockAfterApplyB = readStock(q.pB, 'qa_alm_a');
        r = await api('POST', `/api/entry-docs/${draft.id}/apply`);
        assert(r.status === 200 && r.body.already_applied && r.body.idempotent_replay, 'retry apply → already_applied idempotente');
        assert(readStock(q.pA, 'qa_alm_a') === stockAfterApplyA && readStock(q.pB, 'qa_alm_a') === stockAfterApplyB, 'retry apply no duplica stock');
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=?', draft.id) === 2, 'retry apply no duplica movimientos');

        const draftDiscardPayload = {
            name: 'Borrador QA descarte', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-draft-discard-1',
            metadata: {}, items: [{ product_id: null, name: 'Basura importada', quantity: 1 }, { product_id: q.pA, name: 'Activo', quantity: 1 }],
        };
        const draftDiscard = (await api('POST', '/api/entry-docs/drafts', { body: draftDiscardPayload })).body;
        const discardLine = readItems(draftDiscard.id).find(i => i.status === 'pending');
        r = await api('PATCH', `/api/entry-docs/${draftDiscard.id}/items/${discardLine.id}/resolve`, { body: { discard: true, note: 'no corresponde al catálogo' } });
        assert(r.status === 200 && r.body.stock_status === 'ready' && Number(r.body.discarded_items_count) === 1, 'descartar pendiente explícitamente → ready sin stock');

        const draftDelete = (await api('POST', '/api/entry-docs/drafts', { body: { ...draftDiscardPayload, idempotency_key: 'qa-draft-delete-1', name: 'Borrador a archivar' } })).body;
        const stockBeforeDraftDelete = readStock(q.pA, 'qa_alm_a');
        const draftDeleteItemsBefore = readItems(draftDelete.id);
        const docsCountBeforeDraftDelete = sandboxScalar('SELECT COUNT(*) c FROM entry_docs');
        r = await api('DELETE', `/api/entry-docs/${draftDelete.id}`);
        assert(r.status === 200 && r.body.archived === true && r.body.hard_deleted === false && r.body.delete_compat === true, 'DELETE de draft no aplicado → ARCHIVO SOFT (nunca hard delete)', { s: r.status, b: r.body && { a: r.body.archived, h: r.body.hard_deleted, c: r.body.delete_compat } });
        assert(r.body.archive_reason === 'Archivo desde ruta compatible', 'el archivo desde DELETE usa el motivo de compatibilidad por defecto', r.body.archive_reason);
        const ddRow = readDoc(draftDelete.id);
        assert(!!ddRow && ddRow.stock_status === 'archived' && !!ddRow.archive_at && Number(ddRow.archive_by) === Number(q.ownerId) && ddRow.archive_reason === 'Archivo desde ruta compatible', 'el borrador SIGUE en la DB como archived con rastro (at/by/reason)', ddRow && { s: ddRow.stock_status, at: ddRow.archive_at, by: ddRow.archive_by, r: ddRow.archive_reason });
        assert(JSON.stringify(readItems(draftDelete.id)) === JSON.stringify(draftDeleteItemsBefore), 'las líneas del borrador archivado quedan intactas (no hubo cascade)', readItems(draftDelete.id).length);
        assert(readStock(q.pA, 'qa_alm_a') === stockBeforeDraftDelete, 'archivar el draft desde DELETE no toca stock');
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_docs') === docsCountBeforeDraftDelete, 'ninguna fila de entry_docs desapareció con el DELETE');
        r = await api('DELETE', `/api/entry-docs/${draftDelete.id}`);
        assert(r.status === 409 && r.body.code === 'ENTRY_ARCHIVED', 'DELETE repetido sobre lo ya archivado → 409 ENTRY_ARCHIVED (no hard delete)', { s: r.status, c: r.body && r.body.code });
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_docs') === docsCountBeforeDraftDelete && readDoc(draftDelete.id).stock_status === 'archived', 'el segundo DELETE no borró nada (idempotente-seguro)');
        r = await api('POST', `/api/entry-docs/${draftDelete.id}/archive`, { body: { reason: 'confirmación QA' } });
        assert(r.status === 200 && r.body.already_archived === true && r.body.idempotent_replay === true, 'POST /archive sobre lo archivado por DELETE → replay idempotente (misma semántica)', { s: r.status, b: r.body && r.body.already_archived });
        assert(readDoc(draftDelete.id).archive_reason === 'Archivo desde ruta compatible', 'el replay de /archive NO pisa el motivo original', readDoc(draftDelete.id).archive_reason);

        let kioskDraft = await api('POST', '/api/entry-docs/drafts', { body: { ...draftDiscardPayload, idempotency_key: 'qa-draft-kiosk', inventory_id: 'qa_kiosk_a' } });
        assert(kioskDraft.status === 422, 'draft hacia kiosco → 422', { s: kioskDraft.status, b: kioskDraft.body });
        let crossDraft = await api('POST', '/api/entry-docs/drafts', { body: { ...draftDiscardPayload, idempotency_key: 'qa-draft-cross', inventory_id: q.invOther } });
        assert(crossDraft.status === 422, 'draft hacia warehouse cross-company → 422', { s: crossDraft.status, b: crossDraft.body });

        const draftRollback = (await api('POST', '/api/entry-docs/drafts', { body: {
            name: 'Draft rollback', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-draft-rollback', metadata: {},
            items: [{ product_id: q.pA, name: 'Primera', quantity: 4 }, { product_id: q.pB, name: 'Segunda', quantity: 5 }],
        } })).body;
        const rbItems = readItems(draftRollback.id);
        // Falla inducida después del primer delta: colisión UNIQUE del segundo movimiento.
        sandboxRun("INSERT INTO entry_stock_movements (entry_doc_id,entry_doc_item_id,product_id,inventory_id,delta,kind) VALUES (?,?,?,?,?,'apply')",
            draftRollback.id, rbItems[1].id, q.pB, 'qa_alm_a', 5);
        const rbStockA0 = readStock(q.pA, 'qa_alm_a');
        const rbStockB0 = readStock(q.pB, 'qa_alm_a');
        r = await api('POST', `/api/entry-docs/${draftRollback.id}/apply`);
        assert(r.status === 409, 'fallo inducido durante apply → 409', { s: r.status, b: r.body });
        assert(readStock(q.pA, 'qa_alm_a') === rbStockA0 && readStock(q.pB, 'qa_alm_a') === rbStockB0, 'rollback completo: ningún delta de stock quedó aplicado');
        assert(readDoc(draftRollback.id).stock_status === 'draft' && readItems(draftRollback.id).every(i => i.status === 'matched'), 'rollback completo: doc e ítems siguen en draft/matched');

        r = await api('GET', `/api/entry-docs/${draftDiscard.id}`);
        assert(r.status === 200 && 'pending_items_count' in r.body && 'discarded_items_count' in r.body && 'active_items_count' in r.body, 'GET detalle expone conteos suficientes para UI');
        r = await api('GET', `/api/entry-docs?company_id=${q.companyA}`);
        assert(r.status === 200 && r.body.every(d => d.company_id === null || Number(d.company_id) === q.companyA), 'GET lista con company_id no filtra documentos de otra empresa');

        // ========================================================
        log('\n── K. AISLAMIENTO CROSS-COMPANY (editor scopeado a la empresa A) ──');
        console.log('');   // separador visual
        // doc aplicado de OTRA empresa, creado por el owner
        const foreignDoc = (await api('POST', '/api/entry-docs', { body: mk({ name: 'Entrada QA empresa B', company_id: q.companyOther, inventory_id: q.invOther, items: [{ product_id: q.pA, quantity: 2 }] }) })).body;
        assert(foreignDoc && !!foreignDoc.id && Number(foreignDoc.company_id) === q.companyOther, 'el owner creó un doc aplicado de la otra empresa', foreignDoc && foreignDoc.id);
        const foreignStock0 = readStock(q.pA, q.invOther);
        const foreignMovs0 = sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE inventory_id = ?', q.invOther);
        const foreignItems0 = JSON.stringify(readItems(foreignDoc.id));
        const docsCountScoped = sandboxScalar('SELECT COUNT(*) c FROM entry_docs');
        const stockA_scoped0 = readStock(q.pA, 'qa_alm_a');

        // --- lecturas: la lista del usuario scopeado NO filtra información ajena ---
        r = await api('GET', '/api/entry-docs', { token: TOKEN_EDITOR_A });
        assert(r.status === 200, 'GET lista con editor scopeado → 200', r.status);
        assert(r.body.every(d => Number(d.company_id) === q.companyA), 'la lista NO trae documentos de otra empresa', r.body.filter(d => Number(d.company_id) !== q.companyA).map(d => [d.id, d.company_id]));
        assert(!r.body.some(d => d.company_id === null), 'la lista NO trae el histórico sin empresa (solo owner/admin)', r.body.filter(d => d.company_id === null).map(d => d.id));
        assert(!r.body.some(d => Number(d.id) === Number(foreignDoc.id)), 'el doc de la otra empresa no aparece en la lista');
        r = await api('GET', `/api/entry-docs?company_id=${q.companyOther}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 403, 'pedir la otra empresa por query → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('GET', `/api/entry-docs/${foreignDoc.id}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 403, 'GET detalle de otra empresa → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('GET', `/api/entry-docs/${q.crmPreId}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 403, 'GET detalle de un doc SIN empresa (legacy) → 403 (fail-closed)', { s: r.status, e: r.body && r.body.error });
        r = await api('GET', `/api/entry-docs/${doc1.id}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 200, 'el editor SÍ ve el detalle de un doc de su empresa', r.status);
        r = await api('GET', `/api/entry-docs/${q.crmPreId}`);
        assert(r.status === 200, 'el owner SÍ ve el histórico sin empresa (compat)', r.status);

        // --- mutaciones cross-company: TODAS deben ser 403 y no dejar rastro ---
        r = await api('POST', '/api/entry-docs', { token: TOKEN_EDITOR_A, body: mk({ name: 'QA cross POST', company_id: q.companyOther, inventory_id: q.invOther, items: [{ product_id: q.pA, quantity: 1 }] }) });
        assert(r.status === 403, 'POST hacia otra empresa → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', '/api/entry-docs/drafts', { token: TOKEN_EDITOR_A, body: { name: 'QA cross draft', company_id: q.companyOther, inventory_id: q.invOther, idempotency_key: 'qa-draft-cross-scoped', metadata: {}, items: [{ product_id: q.pA, name: 'x', quantity: 1 }] } });
        assert(r.status === 403, 'draft hacia otra empresa → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('PATCH', `/api/entry-docs/${foreignDoc.id}`, { token: TOKEN_EDITOR_A, body: { name: 'hackeado' } });
        assert(r.status === 403, 'PATCH de otra empresa → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('PUT', `/api/entry-docs/${foreignDoc.id}/items`, { token: TOKEN_EDITOR_A, body: { items: [] } });
        assert(r.status === 403, 'PUT ítems de otra empresa → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', `/api/entry-docs/${foreignDoc.id}/apply`, { token: TOKEN_EDITOR_A });
        assert(r.status === 403, 'apply de otra empresa → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('DELETE', `/api/entry-docs/${foreignDoc.id}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 403, 'DELETE de otra empresa → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('DELETE', `/api/entry-docs/${q.crmPreId}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 403, 'DELETE de un doc sin empresa → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('PATCH', `/api/entry-docs/${q.crmPreId}/items/1/resolve`, { token: TOKEN_EDITOR_A, body: { product_id: q.pA } });
        assert(r.status === 403, 'resolve de un doc sin empresa → 403', { s: r.status, e: r.body && r.body.error });

        // --- invariantes: nada cambió en ninguna de las dos empresas ---
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_docs') === docsCountScoped, 'ninguna operación cross-company creó ni borró documentos');
        assert(readStock(q.pA, q.invOther) === foreignStock0, 'el stock de la otra empresa NO se movió', readStock(q.pA, q.invOther));
        assert(readStock(q.pA, 'qa_alm_a') === stockA_scoped0, 'el stock de la propia empresa tampoco', readStock(q.pA, 'qa_alm_a'));
        assert(JSON.stringify(readItems(foreignDoc.id)) === foreignItems0, 'las líneas del doc ajeno NO cambiaron');
        assert(readDoc(foreignDoc.id).stock_status === 'applied' && readDoc(foreignDoc.id).name === 'Entrada QA empresa B', 'el doc ajeno conserva estado y nombre', { s: readDoc(foreignDoc.id).stock_status, n: readDoc(foreignDoc.id).name });
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_docs WHERE company_id = ? AND idempotency_key = 'qa-draft-cross-scoped'", q.companyOther) === 0, 'no se creó el draft cross-company');
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE inventory_id = ?', q.invOther) === foreignMovs0, 'no se inventaron movimientos de stock en el almacén ajeno');

        // --- y el editor scopeado SÍ puede operar normalmente dentro de su empresa ---
        const ownDoc = (await api('POST', '/api/entry-docs', { token: TOKEN_EDITOR_A, body: mk({ name: 'QA doc propio del editor', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 1 }] }) })).body;
        assert(ownDoc && !!ownDoc.id && Number(ownDoc.company_id) === q.companyA, 'el editor SÍ crea entradas de su empresa', ownDoc && ownDoc.id);
        assert(readStock(q.pA, 'qa_alm_a') === stockA_scoped0 + 1, 'el stock de su empresa sí se movió (+1)', readStock(q.pA, 'qa_alm_a'));
        assert(Number(ownDoc.applied_by) === Number(q.editorAId), 'el movimiento quedó atribuido al usuario scopeado', { got: ownDoc.applied_by, want: q.editorAId });
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ? AND actor_id = ?', ownDoc.id, q.editorAId) === 1, 'el ledger registra al actor scopeado', sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id = ? AND actor_id = ?', ownDoc.id, q.editorAId));
        r = await api('GET', `/api/entry-docs/${ownDoc.id}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 200, 'el editor ve el detalle de su propio doc', r.status);
        r = await api('DELETE', `/api/entry-docs/${ownDoc.id}`, { token: TOKEN_EDITOR_A });
        assert(r.status === 200 && r.body.reversed === true, 'el editor revierte (auditado) su propio doc', { s: r.status, b: r.body && r.body.reversed });
        assert(readStock(q.pA, 'qa_alm_a') === stockA_scoped0, 'tras la reversión el stock propio vuelve al valor inicial', readStock(q.pA, 'qa_alm_a'));

        // ========================================================
        log('\n── L. VOID (anulación con motivo obligatorio) ──');
        // L1. Motivo OBLIGATORIO: sin reason, vacío o excesivo → 400 y sin efectos.
        const docVoidBase = readDoc(doc1.id);
        r = await api('POST', `/api/entry-docs/${doc1.id}/void`, { body: {} });
        assert(r.status === 400, 'void sin motivo → 400', { s: r.status, e: r.body && r.body.error });
        assert(r.body && r.body.code === 'REASON_REQUIRED', 'devuelve code=REASON_REQUIRED', r.body && r.body.code);
        r = await api('POST', `/api/entry-docs/${doc1.id}/void`, { body: { reason: '   ' } });
        assert(r.status === 400, 'void con motivo vacío/solo espacios → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', `/api/entry-docs/${doc1.id}/void`, { body: { reason: 42 } });
        assert(r.status === 400, 'void con motivo no-texto → 400', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', `/api/entry-docs/${doc1.id}/void`, { body: { reason: 'x'.repeat(501) } });
        assert(r.status === 400, 'void con motivo > 500 caracteres → 400', { s: r.status, e: r.body && r.body.error });
        assert(readDoc(doc1.id).stock_status === 'applied' && readDoc(doc1.id).reverse_reason === docVoidBase.reverse_reason, 'los void inválidos NO cambiaron el doc', readDoc(doc1.id).stock_status);
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", doc1.id) === 0, 'los void inválidos no dejaron movimientos de reversión');

        // L2. Void de un aplicado: revertir transaccional + movimiento 'reverse' con motivo.
        const stockVoid0 = readStock(q.pA, 'qa_alm_a');
        const docVoid = (await api('POST', '/api/entry-docs', { body: mk({ name: 'QA void aplicado', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 6, cost_mx: 10 }] }) })).body;
        assert(readStock(q.pA, 'qa_alm_a') === stockVoid0 + 6, 'doc para void aplicado +6 en su almacén', readStock(q.pA, 'qa_alm_a'));
        const REASON_VOID = 'Carga errónea del proveedor: factura duplicada';
        r = await api('POST', `/api/entry-docs/${docVoid.id}/void`, { body: { reason: REASON_VOID } });
        assert(r.status === 200 && r.body.voided === true && r.body.reversed === true && r.body.hard_deleted === false, 'void de un aplicado → 200 voided (no hard delete)', { s: r.status, b: r.body && { v: r.body.voided, r: r.body.reversed, h: r.body.hard_deleted } });
        assert(readStock(q.pA, 'qa_alm_a') === stockVoid0, 'el void devuelve el stock EXACTO al valor previo', readStock(q.pA, 'qa_alm_a'));
        const dv = readDoc(docVoid.id);
        assert(!!dv && dv.stock_status === 'reversed', 'el doc queda stock_status=reversed', dv && dv.stock_status);
        assert(dv.reverse_reason === REASON_VOID, 'reverse_reason persistido en el doc (auditoría)', dv && dv.reverse_reason);
        assert(!!dv.reversed_at && Number(dv.reversed_by) === Number(q.ownerId), 'reversed_at/reversed_by seteados con el actor', { at: dv.reversed_at, by: dv.reversed_by });
        assert(readItems(docVoid.id).length === 1, 'los ítems se conservan tras el void (auditoría)');
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", docVoid.id) === 1, "el void registró UN movimiento 'reverse'", sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", docVoid.id));
        assert(sandboxScalarStr("SELECT reason FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", docVoid.id) === REASON_VOID, 'el movimiento reverse guarda el motivo en el ledger', sandboxScalarStr("SELECT reason FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", docVoid.id));
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse' AND actor_id IS NULL", docVoid.id) === 0, 'el movimiento reverse tiene actor_id (trazabilidad)');
        assert(Number(sandboxScalar('SELECT SUM(delta) s FROM entry_stock_movements WHERE entry_doc_id=?', docVoid.id)) === 0, 'apply + reverse del doc suman delta 0 (ledger simétrico)');

        // L3. Retry idempotente del void: no duplica reversión ni stock.
        r = await api('POST', `/api/entry-docs/${docVoid.id}/void`, { body: { reason: REASON_VOID } });
        assert(r.status === 200 && r.body.already_reversed === true && r.body.idempotent_replay === true, 'void repetido → 200 already_reversed (idempotente)', { s: r.status, b: r.body && { a: r.body.already_reversed, i: r.body.idempotent_replay } });
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", docVoid.id) === 1, 'el replay del void NO duplica el movimiento reverse');
        assert(readStock(q.pA, 'qa_alm_a') === stockVoid0, 'el replay del void NO vuelve a mover stock', readStock(q.pA, 'qa_alm_a'));

        // L4. Void de un BORRADOR → 409 y me remite a /archive.
        const draftVoid = (await api('POST', '/api/entry-docs/drafts', { body: { name: 'QA draft para void', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-draft-void-1', metadata: {}, items: [{ product_id: q.pA, name: 'x', quantity: 1, cost_mx: 10 }] } })).body;
        assert(draftVoid && !['applied', 'reversed'].includes(draftVoid.stock_status), 'borrador de prueba en estado no aplicado', draftVoid && draftVoid.stock_status);
        r = await api('POST', `/api/entry-docs/${draftVoid.id}/void`, { body: { reason: 'no aplica' } });
        assert(r.status === 409 && r.body.code === 'ENTRY_NOT_APPLIED', 'void de un borrador → 409 (usá /archive)', { s: r.status, c: r.body && r.body.code });
        assert(readDoc(draftVoid.id).stock_status !== 'reversed', 'el borrador NO quedó revertido');

        // L5. Void 404 / legacy 409 / scope cross-company 403.
        r = await api('POST', '/api/entry-docs/999999/void', { body: { reason: 'x' } });
        assert(r.status === 404, 'void de un doc inexistente → 404', r.status);
        const legacyVoidId = Number(sandboxRun("INSERT INTO entry_docs (name, doc_date, source, business, notes, stock_status) VALUES ('QA legacy void', '2026-08-02', 'legacy', 'MCH', 'qa', 'legacy')").lastInsertRowid);
        r = await api('POST', `/api/entry-docs/${legacyVoidId}/void`, { body: { reason: 'x' } });
        assert(r.status === 409 && r.body.code === 'ENTRY_LEGACY_INERT', 'void de un legacy → 409 (no movió stock)', { s: r.status, c: r.body && r.body.code });
        r = await api('POST', `/api/entry-docs/${foreignDoc.id}/void`, { token: TOKEN_EDITOR_A, body: { reason: 'x' } });
        assert(r.status === 403, 'void cross-company (editor scopeado) → 403', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', `/api/entry-docs/${doc1.id}/void`, { token: TOKEN_SELLER, body: { reason: 'x' } });
        assert(r.status === 403, 'void con seller sin can_edit → 403', r.status);

        // L6. Void impide dejar stock negativo (409 y el doc sigue applied).
        const docVoidNeg = (await api('POST', '/api/entry-docs', { body: mk({ name: 'QA void negativo', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 8 }] }) })).body;
        sandboxRun("UPDATE product_inventory SET quantity = 2 WHERE product_id = ? AND inventory_id = 'qa_alm_a'", q.pA);   // consumo fuera de banda
        r = await api('POST', `/api/entry-docs/${docVoidNeg.id}/void`, { body: { reason: 'intento que dejaría negativo' } });
        assert(r.status === 409, 'void que dejaría stock negativo → 409', { s: r.status, e: r.body && r.body.error, d: r.body && r.body.details });
        assert(readStock(q.pA, 'qa_alm_a') === 2, 'stock intacto tras el void fallido', readStock(q.pA, 'qa_alm_a'));
        assert(readDoc(docVoidNeg.id).stock_status === 'applied', 'el doc sigue applied (no se marcó reversed)');
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", docVoidNeg.id) === 0, 'el void fallido no inventó movimiento reverse');
        sandboxRun("UPDATE product_inventory SET quantity = ? WHERE product_id = ? AND inventory_id = 'qa_alm_a'", stockVoid0, q.pA);   // restaura la línea base del sandbox

        // L7. El editor scopeado SÍ anula su propio doc, y queda atribuido a él.
        const stockOwnVoid0 = readStock(q.pA, 'qa_alm_a');
        const ownVoidDoc = (await api('POST', '/api/entry-docs', { token: TOKEN_EDITOR_A, body: mk({ name: 'QA void propio del editor', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 2 }] }) })).body;
        r = await api('POST', `/api/entry-docs/${ownVoidDoc.id}/void`, { token: TOKEN_EDITOR_A, body: { motivo: 'error propio del editor' } });
        assert(r.status === 200 && r.body.voided === true, 'el editor scopeado anula su propio doc (alias motivo) → 200', { s: r.status, b: r.body && r.body.voided });
        assert(readStock(q.pA, 'qa_alm_a') === stockOwnVoid0, 'el void propio devuelve el stock exacto', readStock(q.pA, 'qa_alm_a'));
        assert(Number(sandboxScalar("SELECT actor_id FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", ownVoidDoc.id)) === Number(q.editorAId), 'el reverse queda atribuido al editor scopeado');
        assert(sandboxScalarStr("SELECT reason FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", ownVoidDoc.id) === 'error propio del editor', 'el alias motivo también llega al ledger');

        // ========================================================
        log('\n── M. DELETE SIN HARD DELETE (ninguna ruta borra filas) ──');
        // M1. Un borrador CON movimientos de stock ya registrados se ARCHIVA: el
        // ledger y sus líneas quedan intactos y la fila NO se borra en duro.
        const docProtected = (await api('POST', '/api/entry-docs/drafts', { body: { name: 'QA draft con movimiento', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-draft-protected-1', metadata: {}, items: [{ product_id: q.pA, name: 'x', quantity: 1, cost_mx: 10 }] } })).body;
        const protectedLine = readItems(docProtected.id)[0];
        sandboxRun("INSERT INTO entry_stock_movements (entry_doc_id, entry_doc_item_id, product_id, inventory_id, delta, kind, actor_id) VALUES (?,?,?,?,?,'apply',?)", docProtected.id, protectedLine.id, q.pA, 'qa_alm_a', 1, q.ownerId);
        const docsCountM = sandboxScalar('SELECT COUNT(*) c FROM entry_docs');
        const itemsCountM = sandboxScalar('SELECT COUNT(*) c FROM entry_doc_items');
        const protectedItemsM = JSON.stringify(readItems(docProtected.id));
        r = await api('DELETE', `/api/entry-docs/${docProtected.id}`);
        assert(r.status === 200 && r.body.archived === true && r.body.hard_deleted === false, 'DELETE de un borrador con movimientos → archivo soft (nunca hard delete)', { s: r.status, b: r.body && { a: r.body.archived, h: r.body.hard_deleted } });
        assert(!!readDoc(docProtected.id) && readDoc(docProtected.id).stock_status === 'archived', 'el doc con movimientos SIGUE existiendo (no se destruyó el ledger)');
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=?', docProtected.id) === 1, 'sus movimientos siguen intactos');
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_docs') === docsCountM && sandboxScalar('SELECT COUNT(*) c FROM entry_doc_items') === itemsCountM, 'ni entry_docs ni entry_doc_items perdieron filas con el DELETE');
        // M2. Ya archivado: el DELETE responde 409 y NO borra nada, ni con motivo.
        r = await api('DELETE', `/api/entry-docs/${docProtected.id}`);
        assert(r.status === 409 && r.body.code === 'ENTRY_ARCHIVED', 'DELETE de un archivado → 409 (soft delete, nunca hard delete)', { s: r.status, c: r.body && r.body.code });
        assert(JSON.stringify(readItems(docProtected.id)) === protectedItemsM, 'el 409 del archivado deja las líneas intactas');
        r = await api('DELETE', `/api/entry-docs/${docProtected.id}?reason=${encodeURIComponent('achicar la base')}`);
        assert(r.status === 409 && sandboxScalar('SELECT COUNT(*) c FROM entry_docs') === docsCountM, 'DELETE con motivo sobre un archivado tampoco borra');
        // M3. applied → reversión auditada (jamás DELETE FROM).
        const stockM3 = readStock(q.pA, 'qa_alm_a');
        const docM3 = (await api('POST', '/api/entry-docs', { body: mk({ name: 'QA DELETE aplicado', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 3 }] }) })).body;
        const REASON_DEL = 'corrección desde la UI vieja';
        r = await api('DELETE', `/api/entry-docs/${docM3.id}?reason=${encodeURIComponent(REASON_DEL)}`);
        assert(r.status === 200 && r.body.reversed === true && r.body.hard_deleted === false, 'DELETE de un aplicado → reversión auditada (no hard delete)', { s: r.status, b: r.body && { r: r.body.reversed, h: r.body.hard_deleted } });
        const dm3 = readDoc(docM3.id);
        assert(!!dm3 && dm3.stock_status === 'reversed' && dm3.reverse_reason === REASON_DEL, 'el aplicado queda reversed con el motivo del DELETE (auditoría)', dm3 && { s: dm3.stock_status, r: dm3.reverse_reason });
        assert(readStock(q.pA, 'qa_alm_a') === stockM3, 'la reversión por DELETE devuelve el stock exacto al valor previo', readStock(q.pA, 'qa_alm_a'));
        assert(sandboxScalar("SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=? AND kind='reverse'", docM3.id) === 1, "el DELETE del aplicado dejó UN movimiento 'reverse' en vez de un borrado");
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_docs') === docsCountM + 1, 'el DELETE del aplicado sumó un doc (reversed), no lo borró');
        // M4. Ni siquiera el motivo del DELETE puede forzar un borrado físico.
        r = await api('DELETE', `/api/entry-docs/${q.legacyId}?reason=${encodeURIComponent('limpiar el histórico')}`);
        assert(r.status === 409 && r.body.code === 'LEGACY_DELETE_FORBIDDEN', 'DELETE con motivo sobre un legacy → 409 LEGACY_DELETE_FORBIDDEN', { s: r.status, c: r.body && r.body.code });

        // ========================================================
        log('\n── N. ARCHIVE (soft delete de borradores, auditoría preservada) ──');
        // N1. Archivar un borrador: estado archived + sello de auditoría, sin borrar nada.
        const stockArch0 = readStock(q.pA, 'qa_alm_a');
        const draftArch = (await api('POST', '/api/entry-docs/drafts', { body: { name: 'QA draft archivable', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-draft-arch-1', metadata: {}, items: [{ product_id: q.pA, name: 'x', quantity: 2, cost_mx: 10 }] } })).body;
        const archItems0 = JSON.stringify(readItems(draftArch.id));
        const REASON_ARCH = 'Carga duplicada del importador';
        r = await api('POST', `/api/entry-docs/${draftArch.id}/archive`, { body: { reason: REASON_ARCH } });
        assert(r.status === 200 && r.body.archived === true && r.body.hard_deleted === false, 'archive de un borrador → 200 (soft)', { s: r.status, b: r.body && r.body });
        const da = readDoc(draftArch.id);
        assert(!!da && da.stock_status === 'archived', 'stock_status=archived', da && da.stock_status);
        assert(!!da.archive_at && Number(da.archive_by) === Number(q.ownerId), 'archive_at/archive_by seteados (auditoría)', { at: da.archive_at, by: da.archive_by });
        assert(da.archive_reason === REASON_ARCH, 'archive_reason persistido', da && da.archive_reason);
        assert(!!readDoc(draftArch.id), 'el borrador archivado NO se borró (soft delete)');
        assert(JSON.stringify(readItems(draftArch.id)) === archItems0, 'las líneas del borrador archivado se conservan intactas');
        assert(readStock(q.pA, 'qa_alm_a') === stockArch0, 'archivar NO movió stock', readStock(q.pA, 'qa_alm_a'));
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_stock_movements WHERE entry_doc_id=?', draftArch.id) === 0, 'archivar no crea movimientos de stock');
        r = await api('POST', `/api/entry-docs/${draftArch.id}/archive`, { body: { reason: 'otra vez' } });
        assert(r.status === 200 && r.body.already_archived === true && r.body.idempotent_replay === true, 'rearchivar → 200 already_archived (idempotente)', { s: r.status, b: r.body && r.body.already_archived });
        assert(readDoc(draftArch.id).archive_reason === REASON_ARCH, 'el replay NO pisa el archive_reason original', readDoc(draftArch.id).archive_reason);

        // N2. Un archivado queda congelado: no editable, no aplicable, no anulable.
        r = await api('PUT', `/api/entry-docs/${draftArch.id}/items`, { body: { items: [] } });
        assert(r.status === 409, 'editar las líneas de un archivado → 409', { s: r.status, e: r.body && r.body.error });
        r = await api('PATCH', `/api/entry-docs/${draftArch.id}`, { body: { name: 'x' } });
        assert(r.status === 409, 'PATCH del encabezado de un archivado → 409', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', `/api/entry-docs/${draftArch.id}/apply`);
        assert(r.status === 409, 'aplicar un archivado → 409 (no revive stock)', { s: r.status, e: r.body && r.body.error });
        r = await api('POST', `/api/entry-docs/${draftArch.id}/void`, { body: { reason: 'x' } });
        assert(r.status === 409 && r.body.code === 'ENTRY_ARCHIVED', 'anular un archivado → 409', { s: r.status, c: r.body && r.body.code });
        assert(readItems(draftArch.id).length > 0 && readStock(q.pA, 'qa_alm_a') === stockArch0, 'ningún intento alteró líneas ni stock del archivado');

        // N3. Archive rechaza applied / reversed / legacy.
        r = await api('POST', `/api/entry-docs/${doc1.id}/archive`, { body: { reason: 'x' } });
        assert(r.status === 409 && r.body.code === 'ENTRY_APPLIED_IMMUTABLE', 'archivar un aplicado → 409', { s: r.status, c: r.body && r.body.code });
        assert(readDoc(doc1.id).stock_status === 'applied' && !readDoc(doc1.id).archive_at, 'el aplicado sigue applied y sin archive_at');
        r = await api('POST', `/api/entry-docs/${docVoid.id}/archive`, { body: {} });
        assert(r.status === 409 && r.body.code === 'ENTRY_REVERSED_IMMUTABLE', 'archivar un revertido → 409', { s: r.status, c: r.body && r.body.code });
        r = await api('POST', `/api/entry-docs/${legacyVoidId}/archive`, { body: {} });
        assert(r.status === 409 && r.body.code === 'ENTRY_LEGACY_INERT', 'archivar un legacy → 409', { s: r.status, c: r.body && r.body.code });

        // N4. Archive 404 / permisos / scope cross-company.
        r = await api('POST', '/api/entry-docs/999999/archive', { body: {} });
        assert(r.status === 404, 'archive de un doc inexistente → 404', r.status);
        r = await api('POST', `/api/entry-docs/${doc1.id}/archive`, { token: TOKEN_SELLER, body: {} });
        assert(r.status === 403, 'archive con seller sin can_edit → 403', r.status);
        r = await api('POST', `/api/entry-docs/${foreignDoc.id}/archive`, { token: TOKEN_EDITOR_A, body: {} });
        assert(r.status === 403, 'archive cross-company → 403', { s: r.status, e: r.body && r.body.error });
        const ownDraft = (await api('POST', '/api/entry-docs/drafts', { token: TOKEN_EDITOR_A, body: { name: 'QA draft propio del editor', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-draft-own-editor', metadata: {}, items: [{ product_id: q.pA, name: 'x', quantity: 1, cost_mx: 10 }] } })).body;
        r = await api('POST', `/api/entry-docs/${ownDraft.id}/archive`, { token: TOKEN_EDITOR_A, body: {} });
        assert(r.status === 200 && r.body.archived === true, 'el editor scopeado archiva su propio borrador → 200', { s: r.status, b: r.body && r.body.archived });
        assert(Number(readDoc(ownDraft.id).archive_by) === Number(q.editorAId), 'el archivado queda atribuido al editor (archive_by)');

        // N5. Invariantes de aislamiento tras void/archive.
        assert(readStock(q.pA, 'qa_alm_c') === stockC_beforeRev, 'el almacén C no se movió por void/archive', readStock(q.pA, 'qa_alm_c'));
        assert(readStock(q.pA, q.invOther) === foreignStock0, 'el almacén de la otra empresa no se movió por void/archive', readStock(q.pA, q.invOther));
        assert(readDoc(foreignDoc.id).stock_status === 'applied' && !readDoc(foreignDoc.id).archive_at, 'el doc ajeno sigue aplicado y sin archivar');
        r = await api('GET', '/api/entry-docs');
        assert(r.status === 200 && r.body.some(d => Number(d.id) === Number(draftArch.id) && d.stock_status === 'archived'), 'el archivado sigue listándose con su estado (auditoría visible)');

        // ========================================================
        log('\n── O. INVARIANTE 2.4: NINGUNA RUTA HACE HARD DELETE (fuente + runtime) ──');
        // O1. Evidencia RUNTIME por ruta: el espía vive DENTRO del proceso del server,
        //     así que podemos contar los DELETE FROM ejecutados antes/después de cada
        //     llamada destructiva. Ninguna debe sumar uno.
        const spyDocApplied = (await api('POST', '/api/entry-docs', { body: mk({ name: 'QA spy DELETE aplicado', company_id: q.companyA, inventory_id: 'qa_alm_a', items: [{ product_id: q.pA, quantity: 1 }] }) })).body;
        const spyDraft = (await api('POST', '/api/entry-docs/drafts', { body: { name: 'QA spy DELETE draft', company_id: q.companyA, inventory_id: 'qa_alm_a', idempotency_key: 'qa-spy-delete-draft', metadata: {}, items: [{ product_id: q.pA, name: 'x', quantity: 1, cost_mx: 10 }] } })).body;
        let spyExec = readSpyLog().exec_deletes.length;
        r = await api('DELETE', `/api/entry-docs/${spyDocApplied.id}`);
        assert(r.status === 200 && r.body.reversed === true, 'el doc applied de control se revirtió por DELETE', { s: r.status, b: r.body && r.body.reversed });
        const spyAfterApplied = readSpyLog().exec_deletes.length;
        assert(spyAfterApplied === spyExec, `DELETE de un applied NO ejecutó ningún DELETE FROM (runtime): ${spyAfterApplied - spyExec}`, { before: spyExec, after: spyAfterApplied });
        r = await api('DELETE', `/api/entry-docs/${spyDraft.id}`);
        assert(r.status === 200 && r.body.archived === true, 'el borrador de control se archivó por DELETE', { s: r.status, b: r.body && r.body.archived });
        r = await api('DELETE', `/api/entry-docs/${q.legacyId}`);
        assert(r.status === 409 && r.body.code === 'LEGACY_DELETE_FORBIDDEN', 'el legacy de control sigue rechazando el DELETE', { s: r.status, c: r.body && r.body.code });
        r = await api('DELETE', `/api/entry-docs/${spyDraft.id}`);
        assert(r.status === 409 && r.body.code === 'ENTRY_ARCHIVED', 'el archivado de control sigue rechazando el DELETE', { s: r.status, c: r.body && r.body.code });
        spyExec = readSpyLog();
        assert(spyExec.exec_deletes.length === spyAfterApplied, `ninguna de las 4 rutas DELETE ejecutó un DELETE FROM (runtime): ${spyExec.exec_deletes.length - spyAfterApplied}`, spyExec.exec_deletes);
        assert(spyExec.exec_deletes.filter(s => /DELETE\s+FROM\s+entry_docs\b/i.test(s)).length === 0, 'NINGUNA sentencia DELETE FROM entry_docs se ejecutó en toda la suite (runtime, proceso aislado)', spyExec.exec_deletes);
        assert(spyExec.prepared_deletes.length > 0 && spyExec.prepared_deletes.every(s => !/DELETE\s+FROM\s+entry_docs\b/i.test(s)), 'control positivo del instrumento: el espía SÍ ve los DELETE de líneas (y ninguno es sobre entry_docs)', spyExec.prepared_deletes);
        assert(spyExec.exec_deletes.length > 0, 'control positivo del instrumento: el espía detectó al menos un DELETE realmente EJECUTADO (el 0 sobre entry_docs es evidencia, no un instrumento muerto)', spyExec.exec_deletes);
        assert(spyExec.exec_deletes.every(s => /WHERE\s+id\s*=\s*\?\s+AND\s+entry_doc_id\s*=\s*\?/i.test(s)), 'los DELETE ejecutados sobre entry_doc_items están scopeados a (id, entry_doc_id), como el reemplazo de líneas del PUT', spyExec.exec_deletes);
        assert(spyExec.patch_ok, 'el espía de SQL quedó inyectado en el server de QA (self-check del instrumento)', spyExec.errors);
        assert(spyExec.probes > 0, 'el espía registró consultas reales sobre entry_docs/entry_doc_items (cobertura del instrumento)', spyExec.probes);

        // O2. Escaneo del CÓDIGO de producción (sin comentarios, para no auto-engañarse):
        //     ningún DELETE FROM entry_docs y todo DELETE de ítems scopeado al documento.
        const codeSrc = entryDocsCodeWithoutComments();
        const docTableDeletes = codeSrc.match(/DELETE\s+FROM\s+entry_docs\b/gi) || [];
        assert(docTableDeletes.length === 0, 'el código de producción NO contiene ningún DELETE FROM entry_docs', docTableDeletes);
        const itemDeleteHits = [];
        const reItemDel = /DELETE\s+FROM\s+entry_doc_items/gi;
        let mItem;
        while ((mItem = reItemDel.exec(codeSrc)) !== null) itemDeleteHits.push(codeSrc.slice(mItem.index, mItem.index + 150));
        assert(itemDeleteHits.length > 0, 'existe el borrado de líneas reemplazadas (PUT /items) y su scope se puede auditar', itemDeleteHits.length);
        assert(itemDeleteHits.every(s => /WHERE\s+id\s*=\s*\?\s+AND\s+entry_doc_id\s*=\s*\?/i.test(s)), 'todo DELETE FROM entry_doc_items del código está scopeado a (id, entry_doc_id)', itemDeleteHits);
        const dIdx = codeSrc.indexOf("app.delete('/api/entry-docs/:id'");
        assert(dIdx > 0, 'la ruta DELETE de compatibilidad de UI sigue existiendo');
        const dBlock = codeSrc.slice(dIdx, codeSrc.indexOf('\n});', dIdx));
        assert(dBlock.length > 200, 'el handler DELETE se pudo aislar para auditarlo', dBlock.length);
        assert(!/DELETE\s+FROM/i.test(dBlock), 'el handler DELETE no prepara NINGUNA sentencia DELETE FROM', (dBlock.match(/DELETE\s+FROM/gi) || []));
        assert(/LEGACY_DELETE_FORBIDDEN/.test(dBlock) && /archived/.test(dBlock), 'el handler DELETE documenta explícitamente el 409 legacy y el archivo soft');

        // O3. Ningún documento alcanzado por una ruta destructiva desapareció.
        const destructiveTargets = [
            ['legacy (DELETE → 409)', q.legacyId],
            ['crm pre-migración (DELETE → 409)', q.crmPreId],
            ['otra empresa (DELETE → 403)', foreignDoc.id],
            ['propio del editor (DELETE → reversed)', ownDoc.id],
            ['draft archivado por DELETE', draftDelete.id],
            ['draft con ledger archivado por DELETE', docProtected.id],
            ['archivado por POST /archive', draftArch.id],
            ['anulado por void', docVoid.id],
            ['void rechazado por stock negativo', docVoidNeg.id],
            ['anulado propio del editor', ownVoidDoc.id],
            ['revertido por DELETE aplicado', docM3.id],
            ['legacy de void', legacyVoidId],
            ['applied de control del espía', spyDocApplied.id],
            ['draft de control del espía', spyDraft.id],
        ];
        const missingDocs = destructiveTargets.filter(([, id]) => !readDoc(id));
        assert(missingDocs.length === 0, 'todos los documentos que pasaron por void/archive/DELETE siguen en la DB (nadie se borró)', missingDocs);
        assert(readDoc(q.legacyId).stock_status === 'legacy', 'el legacy conserva fila y estado (historia compatible)');
        assert(sandboxScalar('SELECT COUNT(*) c FROM entry_docs') >= docsCountM, 'el total de entry_docs nunca bajó por una ruta destructiva', { now: sandboxScalar('SELECT COUNT(*) c FROM entry_docs'), piso: docsCountM });

        // ========================================================
        log('\n── J. AISLAMIENTO ──');
        const prodAfter = prodSnapshot();
        assert(JSON.stringify(prodAfter) === JSON.stringify(prodBefore), 'la DB de PRODUCCIÓN no cambió', { before: prodBefore, after: prodAfter });
        assert(prodHash() === prodHashBefore, 'HASH sha256 de la DB de producción intacto (no se tocó inventory.db)', { before: prodHashBefore.slice(0, 16), after: prodHash().slice(0, 16) });
    } catch (e) {
        FAILS.push('excepción no controlada: ' + e.message);
        log('\n💥 Excepción durante los tests: ' + e.stack);
        log('Últimas líneas del server QA:\n' + serverOut.join('').split('\n').slice(-25).join('\n'));
    } finally {
        try { serverProc.kill(); } catch (_) {}
        await sleep(600);
        if (!NO_CLEANUP) { try { fs.rmSync(SANDBOX_DIR, { recursive: true, force: true }); log('\n🧹 Sandbox limpiado.'); } catch (_) {} }
        else log(`\n📂 Sandbox conservado en ${SANDBOX_DIR}`);
    }

    log('\n' + '='.repeat(58));
    log(`RESULTADO: ${PASS} OK / ${FAILS.length} FALLOS`);
    if (FAILS.length) { log('Fallos:'); FAILS.forEach(f => log('  - ' + f)); }
    log('='.repeat(58));
    process.exitCode = FAILS.length ? 1 : 0;
})();
