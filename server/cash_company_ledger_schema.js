'use strict';

const TABLE_NAMES = Object.freeze([
    'cash_accounts',
    'cash_operations',
    'cash_entries',
    'fx_requests',
    'cash_rollout',
    'cash_reconciliations',
]);

const INDEX_NAMES = Object.freeze([
    'idx_cash_accounts_company_custody_currency',
    'idx_cash_accounts_company_status',
    'idx_cash_operations_company_effective',
    'idx_cash_operations_company_status',
    'idx_cash_operations_company_idempotency',
    'idx_cash_entries_operation_account',
    'idx_cash_entries_company_account',
    'idx_cash_entries_session',
    'idx_fx_requests_company_status',
    'idx_fx_requests_company_idempotency',
    'idx_fx_requests_session',
    'idx_cash_reconciliations_company_custody_date',
    'idx_cash_reconciliations_account_date',
]);

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cash_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    custody TEXT NOT NULL CHECK (custody IN ('owner_treasury', 'admin_fund')),
    currency TEXT NOT NULL CHECK (currency IN ('MN', 'USD', 'EUR', 'MXN', 'TRANSFER')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (company_id) REFERENCES companies(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_accounts_company_custody_currency
    ON cash_accounts(company_id, custody, currency);
CREATE INDEX IF NOT EXISTS idx_cash_accounts_company_status
    ON cash_accounts(company_id, status);

CREATE TABLE IF NOT EXISTS cash_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    operation_type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled')),
    actor_user_id INTEGER,
    effective_at TEXT NOT NULL,
    captured_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reason TEXT,
    idempotency_key TEXT,
    metadata_json TEXT,
    related_operation_id INTEGER,
    FOREIGN KEY (company_id) REFERENCES companies(id),
    FOREIGN KEY (actor_user_id) REFERENCES users(id),
    FOREIGN KEY (related_operation_id) REFERENCES cash_operations(id)
);

CREATE INDEX IF NOT EXISTS idx_cash_operations_company_effective
    ON cash_operations(company_id, effective_at, id);
CREATE INDEX IF NOT EXISTS idx_cash_operations_company_status
    ON cash_operations(company_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_operations_company_idempotency
    ON cash_operations(company_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS cash_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    operation_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    amount REAL NOT NULL CHECK (amount <> 0),
    session_id INTEGER,
    currency_purchase_id INTEGER,
    related_operation_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (company_id) REFERENCES companies(id),
    FOREIGN KEY (operation_id) REFERENCES cash_operations(id),
    FOREIGN KEY (account_id) REFERENCES cash_accounts(id),
    FOREIGN KEY (session_id) REFERENCES sales_sessions(id),
    FOREIGN KEY (currency_purchase_id) REFERENCES currency_purchases(id),
    FOREIGN KEY (related_operation_id) REFERENCES cash_operations(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_entries_operation_account
    ON cash_entries(operation_id, account_id);
CREATE INDEX IF NOT EXISTS idx_cash_entries_company_account
    ON cash_entries(company_id, account_id, id);
CREATE INDEX IF NOT EXISTS idx_cash_entries_session
    ON cash_entries(session_id)
    WHERE session_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS fx_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    session_id INTEGER,
    source_currency TEXT NOT NULL
        CHECK (source_currency IN ('MN', 'USD', 'EUR', 'MXN', 'TRANSFER')),
    target_currency TEXT NOT NULL
        CHECK (target_currency IN ('MN', 'USD', 'EUR', 'MXN', 'TRANSFER')),
    source_amount REAL NOT NULL CHECK (source_amount > 0),
    target_amount REAL NOT NULL CHECK (target_amount > 0),
    manual_rate REAL CHECK (manual_rate IS NULL OR manual_rate > 0),
    deficit_amount REAL NOT NULL DEFAULT 0 CHECK (deficit_amount >= 0),
    attested_amount REAL NOT NULL DEFAULT 0 CHECK (attested_amount >= 0),
    status TEXT NOT NULL DEFAULT 'pending_funding'
        CHECK (status IN ('pending_funding', 'funded', 'pending_review', 'approved', 'rejected', 'cancelled')),
    requested_by INTEGER NOT NULL,
    idempotency_key TEXT,
    request_hash TEXT,
    source_custody TEXT NOT NULL DEFAULT 'admin_fund'
        CHECK (source_custody IN ('owner_treasury', 'admin_fund')),
    effective_at TEXT,
    reason TEXT,
    funding_operation_id INTEGER,
    approval_operation_id INTEGER,
    currency_purchase_id INTEGER,
    approved_by INTEGER,
    approved_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (source_currency <> target_currency),
    FOREIGN KEY (company_id) REFERENCES companies(id),
    FOREIGN KEY (session_id) REFERENCES sales_sessions(id),
    FOREIGN KEY (requested_by) REFERENCES users(id),
    FOREIGN KEY (funding_operation_id) REFERENCES cash_operations(id),
    FOREIGN KEY (approval_operation_id) REFERENCES cash_operations(id),
    FOREIGN KEY (currency_purchase_id) REFERENCES currency_purchases(id),
    FOREIGN KEY (approved_by) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_fx_requests_company_status
    ON fx_requests(company_id, status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fx_requests_company_idempotency
    ON fx_requests(company_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fx_requests_session
    ON fx_requests(session_id)
    WHERE session_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS cash_rollout (
    company_id INTEGER PRIMARY KEY,
    mode TEXT NOT NULL DEFAULT 'legacy'
        CHECK (mode IN ('legacy', 'shadow', 'active', 'paused')),
    cutoff_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (company_id) REFERENCES companies(id)
);

CREATE TABLE IF NOT EXISTS cash_reconciliations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    custody TEXT NOT NULL CHECK (custody IN ('owner_treasury', 'admin_fund')),
    currency TEXT NOT NULL CHECK (currency IN ('MN', 'USD', 'EUR', 'MXN', 'TRANSFER')),
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    counted_amount REAL NOT NULL CHECK (counted_amount >= 0),
    expected_amount REAL NOT NULL,
    difference REAL NOT NULL,
    actor_user_id INTEGER NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (company_id) REFERENCES companies(id),
    FOREIGN KEY (account_id) REFERENCES cash_accounts(id),
    FOREIGN KEY (actor_user_id) REFERENCES users(id),
    CHECK (period_end >= period_start)
);
CREATE INDEX IF NOT EXISTS idx_cash_reconciliations_company_custody_date
    ON cash_reconciliations(company_id, custody, period_end, id);
CREATE INDEX IF NOT EXISTS idx_cash_reconciliations_account_date
    ON cash_reconciliations(account_id, period_end, id);
`;

function initCashCompanyLedgerSchema(db) {
    if (!db || typeof db.exec !== 'function') {
        throw new TypeError('initCashCompanyLedgerSchema requiere una instancia de better-sqlite3.');
    }
    db.exec(SCHEMA_SQL);
    const fxColumns = new Set(db.prepare('PRAGMA table_info(fx_requests)').all().map(column => column.name));
    const additiveColumns = [
        ['attested_amount', 'REAL NOT NULL DEFAULT 0 CHECK (attested_amount >= 0)'],
        ['request_hash', 'TEXT'],
        ['source_custody', "TEXT NOT NULL DEFAULT 'admin_fund' CHECK (source_custody IN ('owner_treasury', 'admin_fund'))"],
        ['effective_at', 'TEXT'],
        ['reason', 'TEXT'],
        ['funding_operation_id', 'INTEGER REFERENCES cash_operations(id)'],
        ['approval_operation_id', 'INTEGER REFERENCES cash_operations(id)'],
        ['currency_purchase_id', 'INTEGER REFERENCES currency_purchases(id)'],
        ['approved_by', 'INTEGER REFERENCES users(id)'],
        ['approved_at', 'TEXT'],
    ];
    for (const [name, definition] of additiveColumns) {
        if (!fxColumns.has(name)) db.exec(`ALTER TABLE fx_requests ADD COLUMN ${name} ${definition}`);
    }
    const purchaseColumns = new Set(db.prepare('PRAGMA table_info(currency_purchases)').all().map(column => column.name));
    if (purchaseColumns.size > 0 && !purchaseColumns.has('fx_request_id')) {
        db.exec('ALTER TABLE currency_purchases ADD COLUMN fx_request_id INTEGER REFERENCES fx_requests(id)');
    }
    if (purchaseColumns.size > 0) {
        db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_currency_purchases_fx_request ON currency_purchases(fx_request_id) WHERE fx_request_id IS NOT NULL');
    }
    const injectionColumns = new Set(db.prepare('PRAGMA table_info(cash_injections)').all().map(column => column.name));
    for (const [name, definition] of [['fx_request_id', 'INTEGER'], ['funding_operation_id', 'INTEGER'], ['idempotency_key', 'TEXT']]) {
        if (injectionColumns.size > 0 && !injectionColumns.has(name)) db.exec(`ALTER TABLE cash_injections ADD COLUMN ${name} ${definition}`);
    }
    if (injectionColumns.size > 0) db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_injections_idempotency_key ON cash_injections(idempotency_key) WHERE idempotency_key IS NOT NULL');
}

module.exports = {
    INDEX_NAMES,
    SCHEMA_SQL,
    TABLE_NAMES,
    initCashCompanyLedgerSchema,
};
