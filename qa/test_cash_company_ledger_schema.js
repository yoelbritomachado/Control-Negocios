#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let Database = null;
for (const candidate of [path.join(__dirname, '..', 'server', 'node_modules', 'better-sqlite3'), 'better-sqlite3']) {
    try {
        Database = require(candidate);
        break;
    } catch (_) {}
}
if (!Database) {
    console.error('❌ Falta better-sqlite3 en server/node_modules.');
    process.exit(1);
}

const {
    INDEX_NAMES,
    SCHEMA_SQL,
    TABLE_NAMES,
    initCashCompanyLedgerSchema,
} = require('../server/cash_company_ledger_schema');

const SERVER_INDEX = path.join(__dirname, '..', 'server', 'index.js');
const PROD_DB = path.join(__dirname, '..', 'server', 'inventory.db');
const SANDBOX_DIR = path.join(__dirname, 'tmp_cash_company_ledger_schema');
const SANDBOX_DB = path.join(SANDBOX_DIR, 'inventory.db');

let pass = 0;
const failures = [];

function assert(condition, label, details) {
    if (condition) {
        pass++;
        console.log(`  ✅ ${label}`);
        return;
    }
    failures.push(label);
    console.error(`  ❌ ${label}${details === undefined ? '' : ` → ${JSON.stringify(details)}`}`);
}

function sha256(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function quoteIdentifier(name) {
    return `"${String(name).replace(/"/g, '""')}"`;
}

function snapshotLegacy(db) {
    const excluded = new Set(TABLE_NAMES);
    const tables = db.prepare(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%'
        ORDER BY name
    `).all().map(row => row.name).filter(name => !excluded.has(name));

    const counts = {};
    for (const table of tables) {
        counts[table] = db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).get().count;
    }
    return counts;
}

function main() {
    if (!fs.existsSync(PROD_DB)) {
        throw new Error(`No existe la DB productiva esperada: ${PROD_DB}`);
    }

    const prodHashBefore = sha256(PROD_DB);
    let db = null;

    try {
        fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
        fs.mkdirSync(SANDBOX_DIR, { recursive: true });
        fs.copyFileSync(PROD_DB, SANDBOX_DB);

        db = new Database(SANDBOX_DB);
        const legacyBefore = snapshotLegacy(db);

        console.log('\n── Esquema aditivo ──');
        initCashCompanyLedgerSchema(db);
        const firstSchema = db.prepare(`
            SELECT type, name, tbl_name, sql
            FROM sqlite_master
            WHERE name IN (${[...TABLE_NAMES, ...INDEX_NAMES].map(() => '?').join(', ')})
            ORDER BY type, name
        `).all(...TABLE_NAMES, ...INDEX_NAMES);

        const actualTables = new Set(firstSchema.filter(row => row.type === 'table').map(row => row.name));
        const actualIndexes = new Set(firstSchema.filter(row => row.type === 'index').map(row => row.name));
        assert(TABLE_NAMES.every(name => actualTables.has(name)), 'existen las cinco tablas canónicas', [...actualTables]);
        assert(INDEX_NAMES.every(name => actualIndexes.has(name)), 'existen todos los índices clave', [...actualIndexes]);
        assert(db.prepare('SELECT COUNT(*) AS count FROM cash_rollout').get().count === 0, 'cash_rollout queda vacío: el modo implícito continúa legacy');
        assert(TABLE_NAMES.every(name => db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(name)}`).get().count === 0), 'la inicialización no inserta ni backfillea filas del ledger');

        console.log('\n── Idempotencia ──');
        const legacyAfterFirst = snapshotLegacy(db);
        initCashCompanyLedgerSchema(db);
        const legacyAfterSecond = snapshotLegacy(db);
        const secondSchema = db.prepare(`
            SELECT type, name, tbl_name, sql
            FROM sqlite_master
            WHERE name IN (${[...TABLE_NAMES, ...INDEX_NAMES].map(() => '?').join(', ')})
            ORDER BY type, name
        `).all(...TABLE_NAMES, ...INDEX_NAMES);
        assert(JSON.stringify(legacyAfterFirst) === JSON.stringify(legacyBefore), 'primera ejecución no altera conteos de tablas legacy');
        assert(JSON.stringify(legacyAfterSecond) === JSON.stringify(legacyBefore), 'segunda ejecución no duplica ni altera filas legacy');
        assert(JSON.stringify(secondSchema) === JSON.stringify(firstSchema), 'segunda ejecución deja idéntico el esquema del módulo');
        assert(TABLE_NAMES.every(name => db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(name)}`).get().count === 0), 'segunda ejecución no crea filas nuevas');

        console.log('\n── Restricciones y seguridad ──');
        const accountsSql = firstSchema.find(row => row.name === 'cash_accounts').sql;
        const rolloutSql = firstSchema.find(row => row.name === 'cash_rollout').sql;
        assert(/owner_treasury/.test(accountsSql) && /admin_fund/.test(accountsSql), 'cash_accounts restringe las dos custodias');
        assert(/'MN'/.test(accountsSql) && /'USD'/.test(accountsSql) && /'EUR'/.test(accountsSql) && /'MXN'/.test(accountsSql) && /'TRANSFER'/.test(accountsSql), 'cash_accounts restringe las cinco bolsas');
        assert(/DEFAULT\s+'legacy'/i.test(rolloutSql), 'cash_rollout declara legacy como default');
        assert(!/\b(DROP|ALTER|DELETE|UPDATE|INSERT|REPLACE|TRUNCATE)\b/i.test(SCHEMA_SQL), 'el SQL exportado contiene solo DDL aditivo no destructivo');
        const startupSource = fs.readFileSync(SERVER_INDEX, 'utf8');
        assert(/require\(['"]\.\/cash_company_ledger_schema['"]\)/.test(startupSource)
            && /initCashCompanyLedgerSchema\(db\)/.test(startupSource), 'server/index.js invoca el init canónico durante el startup');
    } finally {
        if (db) db.close();
        fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
    }

    const prodHashAfter = sha256(PROD_DB);
    console.log('\n── Producción ──');
    assert(prodHashAfter === prodHashBefore, 'inventory.db productiva conserva SHA-256 byte-idéntico', {
        before: prodHashBefore,
        after: prodHashAfter,
    });
    assert(!fs.existsSync(SANDBOX_DIR), 'sandbox eliminado en finally');

    console.log(`\nResultado: ${pass} PASS / ${failures.length} FAIL`);
    console.log(`SHA-256 producción: ${prodHashAfter}`);
    if (failures.length) {
        console.error(`Fallos: ${failures.join('; ')}`);
        process.exitCode = 1;
    }
}

try {
    main();
} catch (error) {
    try { fs.rmSync(SANDBOX_DIR, { recursive: true, force: true }); } catch (_) {}
    console.error(`❌ QA abortado: ${error.stack || error.message}`);
    process.exitCode = 1;
}
