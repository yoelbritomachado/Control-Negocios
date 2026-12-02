#!/usr/bin/env node
// ============================================================
// QA API — Ledger de efectivo por empresa (cash-control-company-ledger, tareas 3.1 + 3.3)
//
// ⚠️ NUNCA toca D:/mch_crm_full/server/inventory.db (producción).
//   1) Copia inventory.db → qa/tmp_sandbox_cash_company/ y SIEMBRA en la copia:
//      empresas, usuarios (session_token fijos tok-owner/tok-admin/tok-seller),
//      cuentas del ledger y datos mínimos de sesión/compras.
//   2) Levanta un server aislado (puerto 3217, DB_PATH/BACKUP_DIR/UPLOAD_DIR/LOGS_DIR
//      propios) con Node v24 (mejor-sqlite3 nativo).
//   3) Pega contra la API /api/cash-company/v1/*: balances, operations y transfers.
//   4) Verifica idempotencia, aislamiento de custodias, owner-only, códigos HTTP y
//      que la producción queda byte-idéntica (SHA-256 antes/después).
//   5) Mata el server y borra el sandbox SIEMPRE (finally).
//
// Uso: node qa/test_cash_company_ledger_api.js [--no-cleanup]
// ============================================================
'use strict';

const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

let Database = null;
for (const candidate of [path.join(__dirname, '..', 'server', 'node_modules', 'better-sqlite3'), 'better-sqlite3']) {
    try { Database = require(candidate); break; } catch (_) {}
}
if (!Database) {
    console.error('❌ Falta better-sqlite3 en server/node_modules.');
    process.exit(1);
}

const PROD_DB = path.join(__dirname, '..', 'server', 'inventory.db');
const SANDBOX_DIR = path.join(__dirname, 'tmp_sandbox_cash_company');
const SANDBOX_DB = path.join(SANDBOX_DIR, 'inventory.db');
const SANDBOX_BACKUPS = path.join(SANDBOX_DIR, 'backups');
const SANDBOX_UPLOADS = path.join(SANDBOX_DIR, 'uploads');
const SANDBOX_LOGS = path.join(SANDBOX_DIR, 'logs');
const PORT = 3217;
const NO_CLEANUP = process.argv.includes('--no-cleanup');

const TOK_OWNER = 'tok-owner';
const TOK_ADMIN = 'tok-admin';
const TOK_SELLER = 'tok-seller';

let PASS = 0;
const FAILS = [];
const log = (m) => console.log(m);
function assert(cond, label, extra) {
    if (cond) { PASS++; log(`  ✅ ${label}`); return true; }
    FAILS.push(label);
    log(`  ❌ FALLO: ${label}${extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`);
    return false;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function api(method, urlPath, { body, token } = {}) {
    return new Promise((resolve, reject) => {
        const data = body !== undefined ? JSON.stringify(body) : null;
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;
        if (data) headers['Content-Length'] = Buffer.byteLength(data);
        const r = http.request({ method, hostname: '127.0.0.1', port: PORT, path: urlPath, headers }, (res) => {
            let raw = '';
            res.on('data', (c) => raw += c);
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
        try { const r = await api('GET', '/api/health', { token: null }); if (r.status === 200) return true; } catch (_) {}
        await sleep(400);
    }
    return false;
}

function openSandbox() { return new Database(SANDBOX_DB); }

// Siembra PRE-START sobre la copia: empresa B + sedes (la empresa A puede no tener sedes en
// producción, así que se crea una en la copia). DEBE ejecutarse ANTES de spawnear el server:
// el auth resuelve inventory_id→company_id al arrancar; un inventory insertado después no
// se ve en el server.
function seedCompanies(db, ids) {
    if (!ids.invA) {
        ids.invA = 'qa_a';
        db.prepare(`INSERT INTO inventories (id, name, type, company_id, business) VALUES (?, 'QA Sede A', 'warehouse', ?, 'MCH')`).run(ids.invA, ids.companyA);
    }
    ids.companyB = Number(db.prepare(`INSERT INTO companies (name, is_default, created_at) VALUES ('QA Empresa B', 0, datetime('now'))`).run().lastInsertRowid);
    ids.invB = 'qa_b';
    db.prepare(`INSERT INTO inventories (id, name, type, company_id, business) VALUES (?, 'QA Sede B', 'kiosk', ?, 'MCH')`).run(ids.invB, ids.companyB);
}

// Siembra POST-START: usuarios (con token), cuentas del ledger y asientos de apertura.
function seed(db, ids) {
    // El módulo crea las diez cuentas al iniciar el server; vaciarlas en el sandbox
    // hace el fixture determinista y permite reservar IDs owner-only sintéticos.
    db.exec('DELETE FROM cash_reconciliations; DELETE FROM fx_requests; DELETE FROM cash_entries; DELETE FROM cash_operations; DELETE FROM cash_accounts;');
    const insUser = db.prepare(`INSERT INTO users (username,email,pin,role,can_edit,is_verified,authorized_to_work,two_factor_enabled,is_archived,inventory_id,session_token)
        VALUES (?,?,?,?,?,1,1,0,0,?,?)`);
    ids.ownerUser = Number(insUser.run('qa_cc_owner', 'qa_cc_owner@qa.local', '0000', 'owner', 1, null, TOK_OWNER).lastInsertRowid);
    ids.adminUser = Number(insUser.run('qa_cc_admin', 'qa_cc_admin@qa.local', '0000', 'admin', 1, ids.invA, TOK_ADMIN).lastInsertRowid);
    ids.sellerUser = Number(insUser.run('qa_cc_seller', 'qa_cc_seller@qa.local', '0000', 'seller', 0, ids.invA, TOK_SELLER).lastInsertRowid);
    ids.adminBUser = Number(insUser.run('qa_cc_admin_b', 'qa_cc_admin_b@qa.local', '0000', 'admin', 1, ids.invB, 'tok-admin-b').lastInsertRowid);

    // FKs mínimas para cash_entries (session/currency_purchase son opcionales, pero se siembran
    // por completitud del fixture).
    db.prepare(`INSERT INTO sales_sessions (user_id, start_time, status) VALUES (?, datetime('now'), 'open')`).run(ids.sellerUser);
    db.prepare(`INSERT INTO currency_purchases (amount_divisas, cost_per_divisa, amount_mn, date, status) VALUES (1, 1, 1, datetime('now'), 'pending_review')`).run();

    const insAccount = db.prepare(`INSERT INTO cash_accounts (company_id, custody, currency, status) VALUES (?,?,?,?)`);
    const maxFixtureId = db.prepare(`SELECT MAX(id) AS id FROM (
        SELECT id FROM cash_accounts UNION ALL SELECT id FROM cash_operations UNION ALL SELECT id FROM cash_entries
    )`).get().id || 0;
    // IDs owner-only bien alejados de IDs de operaciones/asientos para que el test
    // detecte una fuga serializada sin colisiones casuales con otros campos.
    ids.ownerMN = Number(maxFixtureId) + 1000000;
    db.prepare(`INSERT INTO cash_accounts (id, company_id, custody, currency, status) VALUES (?, ?, 'owner_treasury', 'MN', 'active')`).run(ids.ownerMN, ids.companyA);
    ids.ownerUSD = ids.ownerMN + 1;
    db.prepare(`INSERT INTO cash_accounts (id, company_id, custody, currency, status) VALUES (?, ?, 'owner_treasury', 'USD', 'active')`).run(ids.ownerUSD, ids.companyA);
    ids.adminMN = Number(insAccount.run(ids.companyA, 'admin_fund', 'MN', 'active').lastInsertRowid);
    ids.adminUSD = Number(insAccount.run(ids.companyA, 'admin_fund', 'USD', 'active').lastInsertRowid);
    ids.ownerEUR = Number(insAccount.run(ids.companyA, 'owner_treasury', 'EUR', 'active').lastInsertRowid);
    ids.bAdminMN = Number(insAccount.run(ids.companyB, 'admin_fund', 'MN', 'active').lastInsertRowid);

    // El saldo se DERIVA de cash_entries: sin apertura el saldo es 0 y cualquier
    // traspaso da "saldo insuficiente". Se abren las cuentas con un asiento de
    // apertura (operation_type 'opening') con su idempotency_key fija.
    const opening = (accountId, currency, amount, effectiveAt = null) => {
        const op = db.prepare(`INSERT INTO cash_operations
            (company_id, operation_type, status, actor_user_id, effective_at, captured_at, reason, idempotency_key)
            VALUES (?, 'opening', 'confirmed', ?, COALESCE(?, datetime('now')), datetime('now'), 'Apertura QA', ?)`).run(ids.companyA, ids.ownerUser, effectiveAt, `qa-opening-${currency}-${accountId}`);
        db.prepare(`INSERT INTO cash_entries
            (operation_id, company_id, account_id, amount, created_at)
            VALUES (?,?,?,?,datetime('now'))`).run(op.lastInsertRowid, ids.companyA, accountId, amount);
    };
    opening(ids.ownerMN, 'MN', 100);
    opening(ids.ownerUSD, 'USD', 500);
    opening(ids.adminMN, 'MN', 10, '2026-10-16T10:30:00Z');
}

async function main() {
    if (!fs.existsSync(PROD_DB)) throw new Error(`No existe la DB productiva esperada: ${PROD_DB}`);

    fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
    fs.mkdirSync(SANDBOX_DIR, { recursive: true });
    fs.mkdirSync(SANDBOX_BACKUPS, { recursive: true });
    fs.mkdirSync(SANDBOX_UPLOADS, { recursive: true });
    fs.mkdirSync(SANDBOX_LOGS, { recursive: true });

    const prodHashBefore = sha256(PROD_DB);
    log(`🔒 SHA-256 producción (antes): ${prodHashBefore}`);
    fs.copyFileSync(PROD_DB, SANDBOX_DB);

    // Identifica empresa A real de la copia y una sede suya para el admin de test.
    let ids;
    {
        const db = openSandbox();
        const companyA = db.prepare('SELECT id FROM companies ORDER BY id ASC LIMIT 1').get();
        if (!companyA) throw new Error('La copia no tiene empresas.');
        const invA = db.prepare('SELECT id FROM inventories WHERE company_id = ? ORDER BY id ASC LIMIT 1').get(companyA.id);
        ids = { companyA: companyA.id, invA: invA ? invA.id : null, invB: 'qa_b' };
        db.close();
    }
    // Empresas + sedes ANTES del spawn (el server cachea inventories al arrancar).
    {
        const db = openSandbox();
        seedCompanies(db, ids);
        db.close();
    }
    log(`🔒 Empresa A de la copia: ${ids.companyA} (sede admin: ${ids.invA})`);

    let serverProc = null;
    let serverOut = '';
    try {
        // ── Levantar server aislado ──
        serverProc = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
            env: {
                ...process.env,
                PORT: String(PORT),
                DB_PATH: SANDBOX_DB,
                BACKUP_DIR: SANDBOX_BACKUPS,
                UPLOAD_DIR: SANDBOX_UPLOADS,
                LOGS_DIR: SANDBOX_LOGS,
                FRONTEND_DIR: SANDBOX_DIR,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        serverProc.stdout.on('data', (d) => { serverOut += d; if (process.env.QA_DEBUG) process.stdout.write(d); });
        serverProc.stderr.on('data', (d) => { serverOut += d; if (process.env.QA_DEBUG) process.stderr.write(d); });
        serverProc.on('exit', (code) => { if (code && code !== 0) log(`[server sandbox exit ${code}] ${serverOut.slice(-500)}`); });

        const up = await waitForServer();
        assert(up, `Server sandbox arriba en :${PORT} (${probeMessage()})`);
        if (!up) throw new Error('sandbox no arrancó: ' + serverOut.slice(-600));
        log(`🔒 Server aislado listo (DB: ${SANDBOX_DB})\n`);

        {
            const db = openSandbox();
            seed(db, ids);
            db.close();
            log(`  ✅ Fixture sembrado (empresa B: ${ids.companyB})\n`);
        }

        // ── GET /balances ──
        log('── GET /api/cash-company/v1/balances ──');
        {
            const owner = await api('GET', `/api/cash-company/v1/balances?companyId=${ids.companyA}&custody=owner_treasury`, { token: TOK_OWNER });
            assert(owner.status === 200 && Array.isArray(owner.body.balances) && owner.body.balances.length === 5, 'owner ve 5 bolsas de su tesorería', { status: owner.status, n: owner.body && owner.body.balances && owner.body.balances.length });
            assert(owner.body.companyId === ids.companyA && owner.body.custody === 'owner_treasury' && typeof owner.body.asOf === 'string', 'respuesta trae companyId/custody/asOf');
            const mn = owner.body.balances.find((b) => b.currency === 'MN');
            assert(mn && mn.balance === 100 && mn.account_id !== null && mn.status === 'active', 'tesorería owner MN = 100 (apertura)', { mn });
        }
        {
            const admin = await api('GET', `/api/cash-company/v1/balances?companyId=${ids.companyA}&custody=admin_fund`, { token: TOK_ADMIN });
            assert(admin.status === 200 && admin.body.balances.length === 5 && admin.body.balances.every((b) => b.custody === 'admin_fund'), 'admin ve solo fondo admin (5 bolsas)');
            const adminOwner = await api('GET', `/api/cash-company/v1/balances?companyId=${ids.companyA}&custody=owner_treasury`, { token: TOK_ADMIN });
            assert(adminOwner.status === 403, 'admin NO ve tesorería owner (403)', adminOwner.body);
        }
        {
            const sellerBal = await api('GET', `/api/cash-company/v1/balances?companyId=${ids.companyA}&custody=admin_fund`, { token: TOK_SELLER });
            assert(sellerBal.status === 403, 'seller no obtiene balances (403)', sellerBal.body);
        }
        {
            const noCompany = await api('GET', `/api/cash-company/v1/balances?custody=admin_fund`, { token: TOK_OWNER });
            assert(noCompany.status === 400, 'companyId omitido → 400', noCompany.body);
            const unknown = await api('GET', `/api/cash-company/v1/balances?companyId=987654321&custody=admin_fund`, { token: TOK_OWNER });
            assert(unknown.status === 404, 'empresa inexistente → 404', unknown.body);
            const badCustody = await api('GET', `/api/cash-company/v1/balances?companyId=${ids.companyA}&custody=piggy_bank`, { token: TOK_OWNER });
            assert(badCustody.status === 400, 'custodia inválida → 400', badCustody.body);
        }
        {
            const filtered = await api('GET', `/api/cash-company/v1/balances?companyId=${ids.companyA}&custody=owner_treasury&currency=USD`, { token: TOK_OWNER });
            assert(filtered.status === 200 && filtered.body.balances.length === 1 && filtered.body.balances[0].currency === 'USD', 'filtro por currency devuelve una sola bolsa');
        }

        // ── POST /transfers (owner) ──
        log('\n── POST /api/cash-company/v1/transfers ──');
        let firstTransfer = null;
        {
            firstTransfer = await api('POST', '/api/cash-company/v1/transfers', {
                token: TOK_OWNER,
                body: {
                    companyId: ids.companyA,
                    sourceAccountId: ids.ownerMN,
                    destinationAccountId: ids.adminMN,
                    currency: 'MN',
                    amount: 40,
                    effectiveAt: '2026-10-16T11:00:00Z',
                    reason: `Fondo operativo QA sourceAccountId=${ids.ownerMN}`,
                    idempotencyKey: 'api-transfer-1',
                },
            });
            assert(firstTransfer.status === 200, 'transfer owner → 200', firstTransfer.body);
            assert(firstTransfer.body.operation && firstTransfer.body.entries && firstTransfer.body.entries.length === 2, 'resultado trae operation + 2 entries');
            assert(firstTransfer.body.operation.operation_type === 'custody_transfer' && firstTransfer.body.operation.status === 'confirmed', 'operación custody_transfer/confirmed');
            assert(firstTransfer.body.entries.find((e) => e.account_id === ids.ownerMN).amount === -40, 'débito -40 en tesorería owner');
            assert(firstTransfer.body.entries.find((e) => e.account_id === ids.adminMN).amount === 40, 'crédito +40 en fondo admin');
            const ent1 = firstTransfer.body.entries[0];
            assert(ent1 && typeof ent1.custody === 'string' && typeof ent1.currency === 'string', 'entries traen custody/currency (JOIN accounts)', ent1);
        }
        {
            const bal = await api('GET', `/api/cash-company/v1/balances?companyId=${ids.companyA}&custody=owner_treasury`, { token: TOK_OWNER });
            assert(bal.body.balances.find((b) => b.currency === 'MN').balance === 60, 'tesorería owner MN = 60 tras transferir 40');
            const balAdmin = await api('GET', `/api/cash-company/v1/balances?companyId=${ids.companyA}&custody=admin_fund`, { token: TOK_ADMIN });
            assert(balAdmin.body.balances.find((b) => b.currency === 'MN').balance === 50, 'admin ve fondo MN = 50 (apertura 10 + transferencia 40)');
        }
        {
            const retry = await api('POST', '/api/cash-company/v1/transfers', {
                token: TOK_OWNER,
                body: {
                    companyId: ids.companyA,
                    sourceAccountId: ids.ownerMN,
                    destinationAccountId: ids.adminMN,
                    currency: 'MN',
                    amount: 40,
                    effectiveAt: '2026-10-16T11:00:00Z',
                    reason: `Fondo operativo QA sourceAccountId=${ids.ownerMN}`,
                    idempotencyKey: 'api-transfer-1',
                },
            });
            assert(retry.status === 200 && retry.body.idempotent === true && retry.body.operation.id === firstTransfer.body.operation.id, 'reintento con misma idempotencyKey → misma operation id + idempotent:true', { status: retry.status, id: retry.body.operation && retry.body.operation.id });
            const db = openSandbox();
            const n = db.prepare(`SELECT COUNT(*) c FROM cash_entries WHERE company_id = ? AND operation_id = ?`).get(ids.companyA, firstTransfer.body.operation.id).c;
            db.close();
            assert(n === 2, 'no se duplican asientos (siguen 2)');
        }
        {
            const adminTransfer = await api('POST', '/api/cash-company/v1/transfers', {
                token: TOK_ADMIN,
                body: {
                    companyId: ids.companyA,
                    sourceAccountId: ids.ownerMN,
                    destinationAccountId: ids.adminMN,
                    currency: 'MN',
                    amount: 5,
                    effectiveAt: '2026-10-16T12:00:00Z',
                    reason: 'Intento admin',
                    idempotencyKey: 'api-transfer-admin',
                },
            });
            assert(adminTransfer.status === 403, 'transfer por admin → 403 (owner-only)', adminTransfer.body);
            const sellerTransfer = await api('POST', '/api/cash-company/v1/transfers', {
                token: TOK_SELLER,
                body: {
                    companyId: ids.companyA,
                    sourceAccountId: ids.ownerMN,
                    destinationAccountId: ids.adminMN,
                    currency: 'MN',
                    amount: 1,
                    effectiveAt: '2026-10-16T12:00:00Z',
                    reason: 'Intento seller',
                    idempotencyKey: 'api-transfer-seller',
                },
            });
            assert(sellerTransfer.status === 403, 'transfer por seller → 403 (owner-only)', sellerTransfer.body);
        }
        {
            const badAmount = await api('POST', '/api/cash-company/v1/transfers', {
                token: TOK_OWNER,
                body: {
                    companyId: ids.companyA,
                    sourceAccountId: ids.ownerMN,
                    destinationAccountId: ids.adminMN,
                    currency: 'MN',
                    amount: -5,
                    effectiveAt: '2026-10-16T12:00:00Z',
                    reason: 'Importe negativo',
                    idempotencyKey: 'api-transfer-neg',
                },
            });
            assert(badAmount.status === 400, 'amount <= 0 → 400', badAmount.body);
            const badCurrency = await api('POST', '/api/cash-company/v1/transfers', {
                token: TOK_OWNER,
                body: {
                    companyId: ids.companyA,
                    sourceAccountId: ids.ownerMN,
                    destinationAccountId: ids.adminUSD,
                    currency: 'BTC',
                    amount: 1,
                    effectiveAt: '2026-10-16T12:00:00Z',
                    reason: 'Moneda rara',
                    idempotencyKey: 'api-transfer-btc',
                },
            });
            assert(badCurrency.status === 400, 'currency inválida → 400', badCurrency.body);
        }
        {
            const crossCompany = await api('POST', '/api/cash-company/v1/transfers', {
                token: TOK_OWNER,
                body: {
                    companyId: ids.companyA,
                    sourceAccountId: ids.ownerMN,
                    destinationAccountId: ids.bAdminMN,
                    currency: 'MN',
                    amount: 1,
                    effectiveAt: '2026-10-16T12:00:00Z',
                    reason: 'Cruce de empresa',
                    idempotencyKey: 'api-transfer-cross',
                },
            });
            assert(crossCompany.status === 400, 'cuenta de otra empresa en transfer → 400', crossCompany.body);
            const noFunds = await api('POST', '/api/cash-company/v1/transfers', {
                token: TOK_OWNER,
                body: {
                    companyId: ids.companyA,
                    sourceAccountId: ids.ownerMN,
                    destinationAccountId: ids.adminMN,
                    currency: 'MN',
                    amount: 99999,
                    effectiveAt: '2026-10-16T12:00:00Z',
                    reason: 'Sin saldo',
                    idempotencyKey: 'api-transfer-nofunds',
                },
            });
            assert(noFunds.status === 409, 'saldo insuficiente → 409', noFunds.body);
        }

        // ── GET /operations (read-only) ──
        log('\n── GET /api/cash-company/v1/operations ──');
        {
            const ops = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=admin_fund`, { token: TOK_OWNER });
            assert(ops.status === 200 && ops.body.total === 2 && Array.isArray(ops.body.operations), 'owner lista las operaciones admin que coinciden con el filtro', { status: ops.status, total: ops.body.total });
            const transferOp = ops.body.operations && ops.body.operations.find((operation) => operation.operation_type === 'custody_transfer');
            assert(transferOp && transferOp.entries.length === 2 && transferOp.entries.some((entry) => entry.custody === 'admin_fund') && transferOp.entries.some((entry) => entry.custody === 'owner_treasury'), 'owner ve ambos legs de la transferencia al consultar admin_fund', transferOp && transferOp.entries);
            const ownerMeta = transferOp && (typeof transferOp.metadata === 'string' ? JSON.parse(transferOp.metadata) : transferOp.metadata);
            assert(ownerMeta && ownerMeta.transfer && ownerMeta.transfer.sourceAccountId === ids.ownerMN && transferOp.actor_user_id === ids.ownerUser, 'owner conserva sourceAccountId y actor de la transferencia', { metadata: ownerMeta, actor_user_id: transferOp && transferOp.actor_user_id });
        }
        {
            // Reproduce la fuga: el admin lista su propia custodia mientras una
            // transferencia está enlazada con una cuenta owner de ID identificable.
            const opsAdmin = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=admin_fund&limit=1&offset=0`, { token: TOK_ADMIN });
            assert(opsAdmin.status === 200 && opsAdmin.body.total === 2 && Array.isArray(opsAdmin.body.operations), 'admin lista dos operaciones scoped a admin_fund', { status: opsAdmin.status, total: opsAdmin.body.total });
            const transferAdmin = opsAdmin.body.operations && opsAdmin.body.operations.find((operation) => operation.operation_type === 'custody_transfer');
            assert(transferAdmin && transferAdmin.entries.length === 1 && transferAdmin.entries[0].custody === 'admin_fund' && transferAdmin.entries[0].account_id === ids.adminMN && transferAdmin.entries[0].amount === 40, 'admin ve SOLO el entry admin_fund de la transferencia', transferAdmin && transferAdmin.entries);
            const rawAdmin = JSON.stringify(opsAdmin.body);
            assert(!rawAdmin.includes(String(ids.ownerMN)) && !rawAdmin.includes('owner_treasury'), 'payload admin no incluye cuenta/entry owner_treasury');
            assert(!rawAdmin.includes('sourceAccountId') && !rawAdmin.includes('destinationAccountId'), 'metadata admin no incluye referencias de cuentas fuente/destino');
            assert(transferAdmin && transferAdmin.actor_user_id === null, 'admin no recibe actor_user_id owner', transferAdmin && transferAdmin.actor_user_id);
            assert(transferAdmin && !String(transferAdmin.reason).includes(String(ids.ownerMN)), 'reason admin no filtra el ID de cuenta owner', transferAdmin && transferAdmin.reason);
            const metaAdmin = transferAdmin && (typeof transferAdmin.metadata === 'string' ? JSON.parse(transferAdmin.metadata) : transferAdmin.metadata);
            assert(metaAdmin && metaAdmin.transfer && metaAdmin.transfer.currency === 'MN' && metaAdmin.transfer.amount === 40 && metaAdmin.transfer.sourceAccountId === undefined && metaAdmin.transfer.destinationAccountId === undefined, 'metadata admin mantiene detalles legítimos, elimina IDs de ambas cuentas', metaAdmin && metaAdmin.transfer);
            const adminPage2 = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=admin_fund&limit=1&offset=1`, { token: TOK_ADMIN });
            assert(adminPage2.status === 200 && adminPage2.body.total === 2 && adminPage2.body.operations.length === 1 && !JSON.stringify(adminPage2.body).includes(String(ids.ownerMN)), 'página 2 mantiene total scoped y no revela IDs owner', adminPage2.body);
        }
        {
            const opsOwner = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=owner_treasury`, { token: TOK_OWNER });
            const latestOp = opsOwner.body.operations && opsOwner.body.operations[0];
            const transferOp = opsOwner.body.operations && opsOwner.body.operations.find((o) => o.operation_type === 'custody_transfer');
            assert(opsOwner.status === 200 && opsOwner.body.total === 3 && latestOp && latestOp.operation_type === 'opening' && transferOp && transferOp.entries && transferOp.entries.length === 2, 'owner lista 3 operaciones (aperturas + transferencia completa con 2 entries)', { total: opsOwner.body.total, list: (opsOwner.body.operations || []).map((o) => ({ id: o.id, op: o.operation_type, eff: o.effective_at, nEntries: o.entries && o.entries.length })) });
            const adminOps = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=owner_treasury`, { token: TOK_ADMIN });
            assert(adminOps.status === 403, 'admin NO lista operaciones de tesorería (403)', adminOps.body);
            const sellerOps = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=admin_fund`, { token: TOK_SELLER });
            assert(sellerOps.status === 403, 'seller NO lista operaciones (403)', sellerOps.body);
            const noCompanyOps = await api('GET', `/api/cash-company/v1/operations?custody=admin_fund`, { token: TOK_OWNER });
            assert(noCompanyOps.status === 400, 'operations sin companyId → 400', noCompanyOps.body);
        }
        {
            const lim = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=admin_fund&limit=1&offset=0`, { token: TOK_OWNER });
            assert(lim.status === 200 && lim.body.operations.length === 1 && lim.body.limit === 1 && lim.body.offset === 0, 'limit/offset paginan y se devuelven en la respuesta', { n: lim.body.operations && lim.body.operations.length });
            const bigLimit = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=admin_fund&limit=5000`, { token: TOK_OWNER });
            assert(bigLimit.status === 200 && bigLimit.body.limit === 500, 'limit > 500 se acota a 500');
            const badLimit = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=admin_fund&limit=abc`, { token: TOK_OWNER });
            assert(badLimit.status === 200 && badLimit.body.limit === 100, 'limit no numérico cae al default 100', badLimit.body);
        }
        {
            const noUsd = await api('GET', `/api/cash-company/v1/operations?companyId=${ids.companyA}&custody=owner_treasury&currency=EUR`, { token: TOK_OWNER });
            assert(noUsd.status === 200 && noUsd.body.total === 0 && noUsd.body.operations.length === 0, 'operations sin movimientos en EUR devuelve lista vacía', { total: noUsd.body.total });
        }

        // ── Control mensual operativo: ingreso → compra divisa con dos fondos → arqueo ──
        log('\n── Control mensual / operaciones / conteo ──');
        {
            const period = '2026-10';
            const income = await api('POST', '/api/cash-company/v1/operations', {
                token: TOK_ADMIN,
                body: { companyId: ids.companyA, kind: 'income', custody: 'admin_fund', currency: 'MN', amount: 30, category: 'income_extra', reason: 'Inyección QA', effectiveAt: '2026-10-17T12:00:00Z', idempotencyKey: 'qa-monthly-income-1' },
            });
            assert(income.status === 201 && income.body.entries?.length === 1 && income.body.entries[0].amount === 30, 'admin registra ingreso extra MN → 201', income.body);
            const fx = await api('POST', '/api/cash-company/v1/operations', {
                token: TOK_OWNER,
                body: { companyId: ids.companyA, kind: 'fx_purchase', sources: [{ custody: 'owner_treasury', currency: 'MN', amount: 10 }, { custody: 'admin_fund', currency: 'MN', amount: 20 }], targetCustody: 'admin_fund', targetCurrency: 'USD', targetAmount: 0.05, manualRate: 600, reason: 'Compra USD QA con dos fondos', effectiveAt: '2026-10-17T12:05:00Z', idempotencyKey: 'qa-monthly-fx-1' },
            });
            assert(fx.status === 201 && fx.body.entries?.length === 3, 'owner compra divisa restando de dos fondos → 201', fx.body);
            const ownerSummary = await api('GET', `/api/cash-company/v1/period-summary?companyId=${ids.companyA}&custody=owner_treasury&period=${period}`, { token: TOK_OWNER });
            const adminSummary = await api('GET', `/api/cash-company/v1/period-summary?companyId=${ids.companyA}&custody=admin_fund&period=${period}`, { token: TOK_ADMIN });
            const ownerMN = ownerSummary.body.balances?.find((b) => b.currency === 'MN');
            const adminMN = adminSummary.body.balances?.find((b) => b.currency === 'MN');
            const adminUSD = adminSummary.body.balances?.find((b) => b.currency === 'USD');
            assert(ownerSummary.status === 200 && ownerMN && ownerMN.expenses >= 10, 'resumen owner calcula egreso MN del período', ownerMN);
            assert(adminSummary.status === 200 && adminMN && adminMN.income >= 30 && adminMN.expenses >= 20, 'resumen admin separa ingreso y egreso MN', adminMN);
            assert(adminUSD && adminUSD.income >= 0.05 && adminUSD.expectedBalance >= 0.05, 'resumen admin acredita la divisa comprada', adminUSD);
            const counts = Object.fromEntries((adminSummary.body.balances || []).map((row) => [row.currency, row.expectedBalance]));
            counts.MN = Number(counts.MN) - 2;
            const reconciliation = await api('POST', '/api/cash-company/v1/reconciliations', { token: TOK_ADMIN, body: { companyId: ids.companyA, custody: 'admin_fund', period, counts, note: 'Arqueo QA' } });
            assert(reconciliation.status === 201 && reconciliation.body.reconciliations?.length === 5 && reconciliation.body.reconciliations.find((r) => r.currency === 'MN')?.difference === -2, 'arqueo guarda diferencia real por moneda', reconciliation.body);
            const adminTreasuryVisible = await api('GET', `/api/cash-company/v1/period-summary?companyId=${ids.companyA}&custody=owner_treasury&period=${period}`, { token: TOK_ADMIN });
            assert(adminTreasuryVisible.status === 200 && adminTreasuryVisible.body.custody === 'owner_treasury', 'admin puede consultar tesorería owner en modo lectura', adminTreasuryVisible.body);
            const dateRange = 'startDate=2026-10-17&endDate=2026-10-17';
            const daySummary = await api('GET', `/api/cash-company/v1/period-summary?companyId=${ids.companyA}&custody=admin_fund&${dateRange}`, { token: TOK_ADMIN });
            assert(daySummary.status === 200 && daySummary.body.startDate === '2026-10-17' && daySummary.body.endDate === '2026-10-17', 'resumen acepta rango de fechas y devuelve límites exactos', daySummary.body);
            const dayMN = daySummary.body.balances?.find((b) => b.currency === 'MN');
            assert(dayMN?.income === 30 && dayMN?.expenses === 20, 'resumen diario filtra solo movimientos del día seleccionado', dayMN);
            const recentAdmin = daySummary.body.recentTransactions || [];
            assert(recentAdmin.some((tx) => tx.reason === 'Inyección QA' && Number(tx.amount) > 0) && recentAdmin.some((tx) => Number(tx.amount) < 0), 'resumen devuelve últimas transacciones positivas y negativas del fondo', recentAdmin);
            const trendAdmin = daySummary.body.trend || [];
            assert(trendAdmin.length === 14 && trendAdmin.every((point) => typeof point.date === 'string' && Number.isFinite(Number(point.balance))), 'resumen devuelve curva de 14 días para la moneda solicitada', trendAdmin);
            const rangeCounts = Object.fromEntries((daySummary.body.balances || []).map((row) => [row.currency, row.expectedBalance]));
            rangeCounts.MN -= 1;
            const dayReconciliation = await api('POST', '/api/cash-company/v1/reconciliations', { token: TOK_ADMIN, body: { companyId: ids.companyA, custody: 'admin_fund', startDate: '2026-10-17', endDate: '2026-10-17', counts: rangeCounts, note: 'Arqueo diario QA' } });
            assert(dayReconciliation.status === 201 && dayReconciliation.body.reconciliations?.find((r) => r.currency === 'MN')?.difference === -1, 'arqueo acepta el mismo rango y guarda diferencia', dayReconciliation.body);
            const invalidRange = await api('GET', `/api/cash-company/v1/period-summary?companyId=${ids.companyA}&custody=admin_fund&startDate=2026-10-18&endDate=2026-10-17`, { token: TOK_ADMIN });
            assert(invalidRange.status === 400, 'rango invertido es rechazado', invalidRange.body);
            const ownerAdjust = await api('POST', '/api/cash-company/v1/adjustments', { token: TOK_OWNER, body: { companyId: ids.companyA, custody: 'admin_fund', currency: 'MN', amount: 100, effectiveAt: '2026-10-17T18:00:00Z', reason: 'Ajuste absoluto QA', idempotencyKey: 'qa-adjust-owner-1' } });
            assert(ownerAdjust.status === 201 && ownerAdjust.body.operation.operation_type === 'balance_adjustment' && ownerAdjust.body.entries?.[0]?.amount === 40, 'dueño ajusta saldo absoluto y el ledger registra diferencia', ownerAdjust.body);
            const adminAdjust = await api('POST', '/api/cash-company/v1/adjustments', { token: TOK_ADMIN, body: { companyId: ids.companyA, custody: 'admin_fund', currency: 'MN', amount: 100, effectiveAt: '2026-10-17T19:00:00Z', reason: 'No permitido', idempotencyKey: 'qa-adjust-admin-1' } });
            assert(adminAdjust.status === 403, 'admin no puede crear ajuste de saldo', adminAdjust.body);
            const postAdjustment = await api('GET', `/api/cash-company/v1/period-summary?companyId=${ids.companyA}&custody=admin_fund&startDate=2026-10-18&endDate=2026-10-18`, { token: TOK_ADMIN });
            assert(postAdjustment.status === 200 && postAdjustment.body.balances.find((b) => b.currency === 'MN')?.openingBalance === 100, 'consultas posteriores parten del saldo ajustado por el dueño', postAdjustment.body.balances?.find((b) => b.currency === 'MN'));
        }

        // ── Producción intacta ──
        log('\n── Producción ──');
        const prodHashAfter = sha256(PROD_DB);
        assert(prodHashAfter === prodHashBefore, 'inventory.db productiva conserva SHA-256 byte-idéntico', { before: prodHashBefore, after: prodHashAfter });
    } finally {
        try { if (serverProc) serverProc.kill(); } catch (_) {}
        await sleep(800);
        if (!NO_CLEANUP) {
            try { fs.rmSync(SANDBOX_DIR, { recursive: true, force: true }); log('\n🧹 Sandbox eliminado'); } catch (e) { log(`(sandbox no limpiado: ${e.message})`); }
        } else {
            log(`\n(sandbox preservado en ${SANDBOX_DIR})`);
        }
    }

    log(`\nResultado: ${PASS} PASS / ${FAILS.length} FAIL`);
    log(`SHA-256 producción: ${sha256(PROD_DB)}`);
    if (FAILS.length) {
        console.error(`Fallos: ${FAILS.join('; ')}`);
        process.exit(1);
    }
    log('✅ QA API cash-company ledger OK (producción ilesa)');
}

function probeMessage() {
    return 'health-check superado';
}

main().catch((e) => {
    try { fs.rmSync(SANDBOX_DIR, { recursive: true, force: true }); } catch (_) {}
    console.error('❌ QA abortado:', e.stack || e.message);
    process.exit(1);
});