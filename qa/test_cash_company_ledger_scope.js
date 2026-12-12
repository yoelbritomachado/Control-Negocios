'use strict';

const assert = require('assert');
const path = require('path');
let Database;
for (const candidate of [path.join(__dirname, '..', 'server', 'node_modules', 'better-sqlite3'), 'better-sqlite3']) {
    try { Database = require(candidate); break; } catch (_) {}
}
if (!Database) throw new Error('Falta better-sqlite3 en server/node_modules.');
const { initCashCompanyLedgerSchema } = require('../server/cash_company_ledger_schema');
const { resolveCashCompanyScope, assertCashCustodyAccess, CashLedgerAuthorizationError } = require('../server/cash_company_ledger_service');

const db = new Database(':memory:');
let passed = 0;
function test(label, fn) { fn(); passed++; console.log(`✅ ${label}`); }
function denied(fn, status = 403) {
    assert.throws(fn, e => e instanceof CashLedgerAuthorizationError && e.status === status);
}
try {
    db.exec(`
        CREATE TABLE companies(id INTEGER PRIMARY KEY, name TEXT);
        CREATE TABLE users(id INTEGER PRIMARY KEY, role TEXT, inventory_id TEXT);
        CREATE TABLE inventories(id TEXT PRIMARY KEY, company_id INTEGER);
        CREATE TABLE sales_sessions(id INTEGER PRIMARY KEY, user_id INTEGER);
        INSERT INTO companies VALUES (1, 'A'), (2, 'B');
        INSERT INTO inventories VALUES ('a-admin', 1), ('b-admin', 2), ('unlinked', NULL);
        INSERT INTO users VALUES (10, 'admin', 'a-admin'), (11, 'seller', 'a-admin'), (12, 'admin', 'b-admin'), (13, 'admin', 'unlinked'), (1, 'owner', NULL), (14, 'admin', 'a-admin');
        INSERT INTO sales_sessions VALUES (101, 11), (102, 14), (103, 12);
    `);
    initCashCompanyLedgerSchema(db);
    db.prepare("INSERT INTO cash_accounts(company_id,custody,currency) VALUES(1,'admin_fund','MN'),(1,'owner_treasury','MN'),(2,'admin_fund','MN')").run();
    const aAdmin = { id: 10, role: 'admin', inventory_id: 'a-admin' };
    const seller = { id: 11, role: 'seller', inventory_id: 'a-admin' };
    const owner = { id: 1, role: 'owner', inventory_id: null };
    const scopeA = resolveCashCompanyScope({ db, user: aAdmin, requestedCompanyId: 1 });
    test('scope de admin solo para su empresa asignada', () => assert.equal(scopeA.companyId, 1));
    test('rechaza identidad sin usuario válido', () => denied(() => resolveCashCompanyScope({ db, user: null, requestedCompanyId: 1 }), 401));
    test('rechaza usuario inexistente aunque declare rol owner', () => denied(() => resolveCashCompanyScope({ db, user: { id: 999, role: 'owner', inventory_id: null }, requestedCompanyId: 1 }), 401));
    test('rechaza rol owner falsificado sobre identidad admin', () => denied(() => resolveCashCompanyScope({ db, user: { id: 10, role: 'owner', inventory_id: 'a-admin' }, requestedCompanyId: 2 })));
    test('rechaza sede falsificada para cruzar empresas', () => denied(() => resolveCashCompanyScope({ db, user: { id: 10, role: 'admin', inventory_id: 'b-admin' }, requestedCompanyId: 2 })));
    test('rechaza empresa omitida', () => denied(() => resolveCashCompanyScope({ db, user: aAdmin }), 400));
    test('rechaza empresa inexistente', () => denied(() => resolveCashCompanyScope({ db, user: aAdmin, requestedCompanyId: 99 }), 404));
    test('rechaza empresa solicitada distinta de la sede del usuario', () => denied(() => resolveCashCompanyScope({ db, user: aAdmin, requestedCompanyId: 2 })));
    test('rechaza sede sin empresa', () => denied(() => resolveCashCompanyScope({ db, user: { id: 13, role: 'admin', inventory_id: 'unlinked' }, requestedCompanyId: 1 })));
    test('owner puede resolver empresa exacta sin sede', () => assert.equal(resolveCashCompanyScope({ db, user: owner, requestedCompanyId: 2 }).companyId, 2));
    test('admin lee únicamente cuenta de fondo admin propia', () => assert.equal(assertCashCustodyAccess({ db, scope: scopeA, accountId: 1, custody: 'admin_fund' }).id, 1));
    test('admin no accede a tesorería owner', () => denied(() => assertCashCustodyAccess({ db, scope: scopeA, accountId: 2, custody: 'owner_treasury' })));
    test('seller no accede a tesorería owner', () => denied(() => assertCashCustodyAccess({ db, scope: resolveCashCompanyScope({ db, user: seller, requestedCompanyId: 1 }), accountId: 2, custody: 'owner_treasury' })));
    test('seller no puede escribir en el fondo admin', () => denied(() => assertCashCustodyAccess({ db, scope: resolveCashCompanyScope({ db, user: seller, requestedCompanyId: 1 }), accountId: 1, custody: 'admin_fund', write: true })));
    test('rechaza scope fabricado como owner con id de admin', () => denied(() => assertCashCustodyAccess({ db, scope: { companyId: 1, userId: 10, role: 'owner' }, accountId: 2, custody: 'owner_treasury' })));
    test('rechaza scope fabricado de otra empresa aun con cuenta coincidente', () => denied(() => assertCashCustodyAccess({ db, scope: { companyId: 2, userId: 10, role: 'admin' }, accountId: 3, custody: 'admin_fund' })));
    test('cuenta de empresa B no se acepta aunque se fuerce scope A', () => denied(() => assertCashCustodyAccess({ db, scope: scopeA, accountId: 3, custody: 'admin_fund' })));
    test('rechaza sesión de empresa distinta incluso con company_id scope A', () => denied(() => assertCashCustodyAccess({ db, scope: scopeA, accountId: 1, custody: 'admin_fund', sessionId: 103 })));
    test('admin no puede vincular sesión de otro usuario de su misma empresa', () => denied(() => assertCashCustodyAccess({ db, scope: scopeA, accountId: 1, custody: 'admin_fund', sessionId: 102 })));
    test('sesión propia se autoriza para seller solo en empresa asignada', () => assert.equal(assertCashCustodyAccess({ db, scope: resolveCashCompanyScope({ db, user: seller, requestedCompanyId: 1 }), accountId: 1, custody: 'admin_fund', sessionId: 101 }).id, 1));
    console.log(`\nResultado: ${passed} PASS / 0 FAIL`);
} finally { db.close(); }
