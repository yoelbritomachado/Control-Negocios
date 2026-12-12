'use strict';

const assert = require('assert');
const path = require('path');
let Database;
for (const candidate of [path.join(__dirname, '..', 'server', 'node_modules', 'better-sqlite3'), 'better-sqlite3']) {
    try { Database = require(candidate); break; } catch (_) {}
}
if (!Database) throw new Error('Falta better-sqlite3 en server/node_modules.');
const { initCashCompanyLedgerSchema } = require('../server/cash_company_ledger_schema');
const {
    CashLedgerAuthorizationError,
    CashLedgerValidationError,
    appendLedgerOperation,
    getCashBalances,
    transferCashCustody,
} = require('../server/cash_company_ledger_service');

const db = new Database(':memory:');
let passed = 0;
function test(label, fn) { fn(); passed++; console.log(`✅ ${label}`); }
function fails(fn, status) {
    assert.throws(fn, error => (error instanceof CashLedgerAuthorizationError || error instanceof CashLedgerValidationError) && error.status === status);
}
function counts() {
    return {
        operations: db.prepare('SELECT COUNT(*) n FROM cash_operations').get().n,
        entries: db.prepare('SELECT COUNT(*) n FROM cash_entries').get().n,
    };
}

try {
    db.pragma('foreign_keys = ON');
    db.exec(`
        CREATE TABLE companies(id INTEGER PRIMARY KEY, name TEXT);
        CREATE TABLE users(id INTEGER PRIMARY KEY, role TEXT, inventory_id TEXT);
        CREATE TABLE inventories(id TEXT PRIMARY KEY, company_id INTEGER);
        CREATE TABLE sales_sessions(id INTEGER PRIMARY KEY, user_id INTEGER);
        CREATE TABLE currency_purchases(id INTEGER PRIMARY KEY);
        INSERT INTO companies VALUES(1,'A'),(2,'B');
        INSERT INTO inventories VALUES('a',1),('b',2);
        INSERT INTO users VALUES(1,'owner',NULL),(10,'admin','a'),(11,'seller','a'),(20,'admin','b');
        INSERT INTO sales_sessions VALUES(101,11);
    `);
    initCashCompanyLedgerSchema(db);
    const insertAccount = db.prepare('INSERT INTO cash_accounts(company_id,custody,currency,status) VALUES(?,?,?,?)');
    const ownerMN = Number(insertAccount.run(1, 'owner_treasury', 'MN', 'active').lastInsertRowid);
    const adminMN = Number(insertAccount.run(1, 'admin_fund', 'MN', 'active').lastInsertRowid);
    const ownerUSD = Number(insertAccount.run(1, 'owner_treasury', 'USD', 'active').lastInsertRowid);
    const adminUSD = Number(insertAccount.run(1, 'admin_fund', 'USD', 'active').lastInsertRowid);
    const otherAdminMN = Number(insertAccount.run(2, 'admin_fund', 'MN', 'active').lastInsertRowid);
    const otherOwnerMN = Number(insertAccount.run(2, 'owner_treasury', 'MN', 'active').lastInsertRowid);
    const inactiveAdminEUR = Number(insertAccount.run(1, 'admin_fund', 'EUR', 'inactive').lastInsertRowid);
    const owner = { id: 1, role: 'owner', inventory_id: null };
    const admin = { id: 10, role: 'admin', inventory_id: 'a' };
    const seller = { id: 11, role: 'seller', inventory_id: 'a' };
    const base = { db, user: owner, companyId: 1, operationType: 'opening', effectiveAt: '2026-10-16T10:00:00Z', reason: 'Apertura controlada', idempotencyKey: 'open-1', entries: [{ accountId: ownerMN, custody: 'owner_treasury', currency: 'MN', amount: 100 }] };

    const opening = appendLedgerOperation(base);
    test('append crea cabecera y asiento firmado', () => { assert.equal(opening.entries.length, 1); assert.equal(opening.entries[0].amount, 100); assert.equal(counts().operations, 1); });
    test('saldo se deriva por empresa/custodia/moneda', () => assert.equal(getCashBalances({ db, user: owner, companyId: 1, custody: 'owner_treasury', currency: 'MN' })[0].balance, 100));
    test('consulta completa devuelve las cinco bolsas sin fallback global', () => { const rows = getCashBalances({ db, user: owner, companyId: 2, custody: 'owner_treasury' }); assert.equal(rows.length, 5); assert(rows.every(row => row.company_id === 2 && row.balance === 0)); });
    test('admin solo consulta fondo admin', () => { assert.equal(getCashBalances({ db, user: admin, companyId: 1, custody: 'admin_fund', currency: 'MN' })[0].balance, 0); fails(() => getCashBalances({ db, user: admin, companyId: 1, custody: 'owner_treasury' }), 403); });
    test('seller no obtiene balances generales', () => fails(() => getCashBalances({ db, user: seller, companyId: 1, custody: 'admin_fund' }), 403));

    const repeated = appendLedgerOperation(base);
    test('reintento idempotente devuelve operación original', () => { assert.equal(repeated.operation.id, opening.operation.id); assert.equal(repeated.idempotent, true); assert.deepEqual(counts(), { operations: 1, entries: 1 }); });
    test('colisión de key con payload diferente responde 409', () => fails(() => appendLedgerOperation({ ...base, entries: [{ ...base.entries[0], amount: 101 }] }), 409));
    test('key igual en otra empresa no colisiona globalmente', () => { const result = appendLedgerOperation({ ...base, companyId: 2, user: { id: 1, role: 'owner', inventory_id: null }, entries: [{ accountId: otherOwnerMN, custody: 'owner_treasury', currency: 'MN', amount: 5 }] }); assert.equal(result.operation.company_id, 2); });
    test('append rechaza asientos vacíos', () => fails(() => appendLedgerOperation({ ...base, idempotencyKey: 'empty', entries: [] }), 400));
    test('append rechaza moneda inválida', () => fails(() => appendLedgerOperation({ ...base, idempotencyKey: 'bad-currency', entries: [{ ...base.entries[0], currency: 'BTC' }] }), 400));
    test('append rechaza cero y no finitos', () => { for (const amount of [0, NaN, Infinity]) fails(() => appendLedgerOperation({ ...base, idempotencyKey: `bad-${String(amount)}`, entries: [{ ...base.entries[0], amount }] }), 400); });
    test('append exige actor autenticado e idempotencia', () => { fails(() => appendLedgerOperation({ ...base, user: null }), 401); fails(() => appendLedgerOperation({ ...base, idempotencyKey: '' }), 400); });
    test('append valida cuenta/empresa/custodia/moneda exactas', () => { fails(() => appendLedgerOperation({ ...base, idempotencyKey: 'cross-company', entries: [{ accountId: otherAdminMN, custody: 'admin_fund', currency: 'MN', amount: 1 }] }), 403); fails(() => appendLedgerOperation({ ...base, idempotencyKey: 'wrong-currency', entries: [{ accountId: ownerUSD, custody: 'owner_treasury', currency: 'MN', amount: 1 }] }), 400); });
    test('owner no puede usar append genérico sobre fondo admin', () => fails(() => appendLedgerOperation({ ...base, idempotencyKey: 'owner-arbitrary-admin', entries: [{ accountId: adminMN, custody: 'admin_fund', currency: 'MN', amount: 1 }] }), 403));
    test('admin no puede usar append sobre tesorería owner', () => fails(() => appendLedgerOperation({ ...base, user: admin, idempotencyKey: 'admin-owner-write' }), 403));
    test('append valida operación relacionada existente y de empresa', () => fails(() => appendLedgerOperation({ ...base, idempotencyKey: 'bad-link', relatedOperationId: 999 }), 400));
    test('append previene colisión de cuenta dentro de operación', () => fails(() => appendLedgerOperation({ ...base, idempotencyKey: 'duplicate-account', entries: [base.entries[0], { ...base.entries[0], amount: -1 }] }), 409));

    const transfer = transferCashCustody({ db, user: owner, companyId: 1, sourceAccountId: ownerMN, destinationAccountId: adminMN, currency: 'MN', amount: 40, effectiveAt: '2026-10-16T11:00:00Z', reason: 'Fondo operativo', idempotencyKey: 'transfer-1' });
    test('transfer owner crea débito/crédito enlazados en una operación', () => { assert.equal(transfer.entries.length, 2); assert.deepEqual(transfer.entries.map(row => row.amount), [-40, 40]); assert(transfer.entries.every(row => row.operation_id === transfer.operation.id)); });
    test('transfer actualiza ambos saldos derivados', () => { assert.equal(getCashBalances({ db, user: owner, companyId: 1, custody: 'owner_treasury', currency: 'MN' })[0].balance, 60); assert.equal(getCashBalances({ db, user: owner, companyId: 1, custody: 'admin_fund', currency: 'MN' })[0].balance, 40); });
    test('transfer idempotente no duplica asientos', () => { const before = counts(); const retry = transferCashCustody({ db, user: owner, companyId: 1, sourceAccountId: ownerMN, destinationAccountId: adminMN, currency: 'MN', amount: 40, effectiveAt: '2026-10-16T11:00:00Z', reason: 'Fondo operativo', idempotencyKey: 'transfer-1' }); assert.equal(retry.operation.id, transfer.operation.id); assert.deepEqual(counts(), before); });
    test('transfer rechaza conflicto de idempotencia', () => fails(() => transferCashCustody({ db, user: owner, companyId: 1, sourceAccountId: ownerMN, destinationAccountId: adminMN, currency: 'MN', amount: 39, effectiveAt: '2026-10-16T11:00:00Z', reason: 'Fondo operativo', idempotencyKey: 'transfer-1' }), 409));
    test('transfer es owner-only', () => fails(() => transferCashCustody({ db, user: admin, companyId: 1, sourceAccountId: adminMN, destinationAccountId: ownerMN, currency: 'MN', amount: 1, effectiveAt: '2026-10-16', reason: 'No autorizado', idempotencyKey: 'admin-transfer' }), 403));
    test('transfer exige misma empresa, moneda, cuentas activas y saldo', () => { fails(() => transferCashCustody({ db, user: owner, companyId: 1, sourceAccountId: ownerMN, destinationAccountId: otherAdminMN, currency: 'MN', amount: 1, effectiveAt: '2026-10-16', reason: 'Cruce', idempotencyKey: 'cross-transfer' }), 400); fails(() => transferCashCustody({ db, user: owner, companyId: 1, sourceAccountId: ownerMN, destinationAccountId: adminUSD, currency: 'MN', amount: 1, effectiveAt: '2026-10-16', reason: 'Moneda', idempotencyKey: 'currency-transfer' }), 400); fails(() => transferCashCustody({ db, user: owner, companyId: 1, sourceAccountId: ownerUSD, destinationAccountId: inactiveAdminEUR, currency: 'USD', amount: 1, effectiveAt: '2026-10-16', reason: 'Inactiva', idempotencyKey: 'inactive-transfer' }), 400); fails(() => transferCashCustody({ db, user: owner, companyId: 1, sourceAccountId: ownerMN, destinationAccountId: adminMN, currency: 'MN', amount: 61, effectiveAt: '2026-10-16', reason: 'Sin saldo', idempotencyKey: 'insufficient-transfer' }), 409); });

    test('fallo inyectado en segundo asiento revierte operación y débito', () => {
        const before = counts();
        db.exec(`CREATE TRIGGER fail_admin_credit BEFORE INSERT ON cash_entries WHEN NEW.account_id=${adminMN} AND NEW.amount>0 BEGIN SELECT RAISE(ABORT,'fallo inyectado'); END;`);
        assert.throws(() => transferCashCustody({ db, user: owner, companyId: 1, sourceAccountId: ownerMN, destinationAccountId: adminMN, currency: 'MN', amount: 1, effectiveAt: '2026-10-16', reason: 'Atomicidad', idempotencyKey: 'atomic-fail' }), /fallo inyectado/);
        db.exec('DROP TRIGGER fail_admin_credit');
        assert.deepEqual(counts(), before);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM cash_operations WHERE idempotency_key='atomic-fail'").get().n, 0);
    });

    console.log(`\nResultado: ${passed} PASS / 0 FAIL`);
} finally {
    db.close();
}
