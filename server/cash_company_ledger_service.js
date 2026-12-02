'use strict';

const crypto = require('crypto');

const CURRENCIES = Object.freeze(['MN', 'USD', 'EUR', 'MXN', 'TRANSFER']);
const CUSTODIES = Object.freeze(['owner_treasury', 'admin_fund']);

class CashLedgerAuthorizationError extends Error {
    constructor(message, status = 403) {
        super(message);
        this.name = 'CashLedgerAuthorizationError';
        this.status = status;
    }
}

function deny(message, status) {
    throw new CashLedgerAuthorizationError(message, status);
}

function resolveCashCompanyScope({ db, user, requestedCompanyId }) {
    if (!db || typeof db.prepare !== 'function') throw new TypeError('Se requiere una conexión SQLite.');
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) {
        deny('Se requiere un usuario autenticado válido.', 401);
    }
    // El caller debe pasar req.user del middleware; la autoridad sigue siendo la fila del servidor.
    const principal = db.prepare('SELECT id, role, inventory_id FROM users WHERE id = ?').get(user.id);
    if (!principal || !['owner', 'admin', 'seller'].includes(principal.role)) {
        deny('Se requiere un usuario autenticado válido.', 401);
    }
    // No permitir un objeto con id auténtico pero rol o sede falsificados.
    if (user.role !== principal.role || user.inventory_id !== principal.inventory_id) {
        deny('La identidad autenticada no coincide con el usuario del servidor.', 403);
    }
    if (requestedCompanyId === undefined || requestedCompanyId === null || String(requestedCompanyId).trim() === '') {
        deny('La empresa es obligatoria.', 400);
    }
    const companyId = Number(requestedCompanyId);
    if (!Number.isSafeInteger(companyId) || companyId <= 0) deny('Empresa inválida.', 400);
    if (!db.prepare('SELECT id FROM companies WHERE id = ?').get(companyId)) deny('Empresa inexistente.', 404);

    if (principal.role !== 'owner') {
        if (principal.inventory_id === undefined || principal.inventory_id === null || principal.inventory_id === '') {
            deny('El usuario no tiene una sede asignada a una empresa.', 403);
        }
        const inventory = db.prepare('SELECT id, company_id FROM inventories WHERE id = ?').get(principal.inventory_id);
        if (!inventory || inventory.company_id === null || inventory.company_id === undefined) {
            deny('La sede del usuario no pertenece a una empresa.', 403);
        }
        if (Number(inventory.company_id) !== companyId) deny('Acceso denegado a otra empresa.', 403);
    }
    return Object.freeze({ companyId, userId: principal.id, role: principal.role });
}

function assertCashCustodyAccess({ db, scope, accountId, custody, write = false, sessionId = null }) {
    if (!scope || !Number.isSafeInteger(scope.companyId) || !Number.isSafeInteger(scope.userId) || !['owner', 'admin', 'seller'].includes(scope.role)) {
        deny('Scope de empresa inválido.', 403);
    }
    const principal = db.prepare('SELECT id, role, inventory_id FROM users WHERE id = ?').get(scope.userId);
    if (!principal || principal.role !== scope.role) deny('Scope de usuario inválido.', 403);
    resolveCashCompanyScope({ db, user: { ...principal }, requestedCompanyId: scope.companyId });
    if (!['owner_treasury', 'admin_fund'].includes(custody)) deny('Custodia inválida.', 400);
    if (scope.role === 'seller' && (write || custody !== 'admin_fund')) deny('El vendedor no puede operar el ledger.', 403);
    if (scope.role === 'admin' && write && custody !== 'admin_fund') deny('El administrador no puede modificar la tesorería del dueño.', 403);
    // El dueño puede registrar operaciones que afecten cualquiera de los dos fondos.
    // El administrador sigue limitado al suyo (regla anterior).

    const account = db.prepare('SELECT id, company_id, custody, currency, status FROM cash_accounts WHERE id = ?').get(accountId);
    if (!account || Number(account.company_id) !== scope.companyId || account.custody !== custody) {
        deny('La cuenta no pertenece a la empresa y custodia autorizadas.', 403);
    }
    if (account.status !== 'active') deny('La cuenta no está activa.', 403);

    if (sessionId !== null && sessionId !== undefined) {
        const session = db.prepare(`
            SELECT ss.id, ss.user_id, i.company_id
            FROM sales_sessions ss
            JOIN users u ON u.id = ss.user_id
            LEFT JOIN inventories i ON i.id = u.inventory_id
            WHERE ss.id = ?
        `).get(sessionId);
        if (!session || Number(session.company_id) !== scope.companyId) deny('La sesión no pertenece a la empresa autorizada.', 403);
        if (scope.role !== 'owner' && Number(session.user_id) !== scope.userId) deny('La sesión pertenece a otro usuario.', 403);
    }
    return account;
}

class CashLedgerValidationError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = 'CashLedgerValidationError';
        this.status = status;
    }
}

function invalid(message, status = 400) {
    throw new CashLedgerValidationError(message, status);
}

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') invalid(`${label} es obligatorio.`);
    return value.trim();
}

function validateCurrency(currency) {
    if (!CURRENCIES.includes(currency)) invalid('Moneda inválida.');
    return currency;
}

function payloadHash(payload) {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function operationResult(db, operationId, idempotent = false) {
    return {
        operation: db.prepare(`SELECT id, company_id, operation_type, status, actor_user_id, effective_at, captured_at, reason, idempotency_key, metadata_json, related_operation_id FROM cash_operations WHERE id = ?`).get(operationId),
        entries: db.prepare(`SELECT e.id, e.company_id, e.operation_id, e.account_id, e.amount, e.session_id, e.currency_purchase_id, e.related_operation_id, a.custody, a.currency FROM cash_entries e JOIN cash_accounts a ON a.id=e.account_id WHERE e.operation_id=? ORDER BY e.id`).all(operationId),
        idempotent,
    };
}

function ensureCashAccounts(db, companyId) {
    const insert = db.prepare(`INSERT OR IGNORE INTO cash_accounts(company_id,custody,currency,status) VALUES(?,?,?,'active')`);
    const run = db.transaction(() => {
        for (const custody of CUSTODIES) for (const currency of CURRENCIES) insert.run(companyId, custody, currency);
    });
    run();
}

function accountFor(db, companyId, custody, currency) {
    validateCurrency(currency);
    if (!CUSTODIES.includes(custody)) invalid('Custodia inválida.');
    ensureCashAccounts(db, companyId);
    const account = db.prepare(`SELECT id,company_id,custody,currency,status FROM cash_accounts
        WHERE company_id=? AND custody=? AND currency=? AND status='active'`).get(companyId, custody, currency);
    if (!account) invalid('No existe una bolsa activa para la empresa, fondo y moneda.', 409);
    return account;
}

function getCashBalances({ db, user, companyId, custody, currency = null }) {
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: companyId });
    if (!CUSTODIES.includes(custody)) invalid('Custodia inválida.');
    if (scope.role === 'seller') deny('El vendedor solo puede consultar efectivo mediante su sesión.', 403);
    if (scope.role === 'admin' && custody !== 'admin_fund') deny('El administrador no puede acceder a la tesorería del dueño.', 403);
    ensureCashAccounts(db, scope.companyId);
    const currencies = currency == null ? CURRENCIES : [validateCurrency(currency)];
    const statement = db.prepare(`SELECT a.id account_id,a.company_id,a.custody,a.currency,a.status,COALESCE(SUM(e.amount),0) balance FROM cash_accounts a LEFT JOIN cash_entries e ON e.account_id=a.id AND e.company_id=a.company_id WHERE a.company_id=? AND a.custody=? AND a.currency=? GROUP BY a.id`);
    return currencies.map(code => {
        const row = statement.get(scope.companyId, custody, code);
        assertCashCustodyAccess({ db, scope, accountId: row.account_id, custody });
        return row;
    });
}

function normalizeAppend(scope, input) {
    const normalized = {
        companyId: scope.companyId,
        operationType: requireText(input.operationType, 'El tipo de operación'),
        effectiveAt: requireText(input.effectiveAt, 'La fecha efectiva'),
        actorUserId: scope.userId,
        reason: requireText(input.reason, 'El motivo'),
        idempotencyKey: requireText(input.idempotencyKey, 'La clave de idempotencia'),
        status: input.status === undefined ? 'confirmed' : input.status,
        relatedOperationId: input.relatedOperationId === undefined ? null : input.relatedOperationId,
        metadata: input.metadata === undefined ? null : input.metadata,
    };
    if (!['pending', 'confirmed', 'rejected', 'cancelled'].includes(normalized.status)) invalid('Estado de operación inválido.');
    if (!Array.isArray(input.entries) || input.entries.length === 0) invalid('La operación requiere al menos un asiento.');
    if (normalized.relatedOperationId !== null && (!Number.isSafeInteger(normalized.relatedOperationId) || normalized.relatedOperationId <= 0)) invalid('Operación relacionada inválida.');
    normalized.entries = input.entries.map(entry => {
        if (!entry || !Number.isSafeInteger(entry.accountId) || entry.accountId <= 0) invalid('Cuenta inválida.');
        if (!Number.isFinite(entry.amount) || entry.amount === 0) invalid('El importe debe ser finito y distinto de cero.');
        validateCurrency(entry.currency);
        if (!CUSTODIES.includes(entry.custody)) invalid('Custodia inválida.');
        return { accountId: entry.accountId, amount: entry.amount, currency: entry.currency, custody: entry.custody, sessionId: entry.sessionId ?? null, currencyPurchaseId: entry.currencyPurchaseId ?? null, relatedOperationId: entry.relatedOperationId ?? null };
    });
    return normalized;
}

function appendLedgerOperation(input) {
    const { db, user, companyId } = input;
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: companyId });
    const normalized = normalizeAppend(scope, input);
    const fingerprint = payloadHash({ ...normalized, idempotencyKey: undefined });
    return db.transaction(() => {
        const existing = db.prepare('SELECT id,metadata_json FROM cash_operations WHERE company_id=? AND idempotency_key=?').get(scope.companyId, normalized.idempotencyKey);
        if (existing) {
            let stored; try { stored = JSON.parse(existing.metadata_json || '{}'); } catch (_) { stored = {}; }
            if (stored._ledgerPayloadHash !== fingerprint) invalid('La clave de idempotencia ya fue usada con otro payload.', 409);
            return operationResult(db, existing.id, true);
        }
        if (normalized.relatedOperationId !== null) {
            const linked = db.prepare('SELECT company_id FROM cash_operations WHERE id=?').get(normalized.relatedOperationId);
            if (!linked || Number(linked.company_id) !== scope.companyId) invalid('La operación relacionada no pertenece a la empresa.');
        }
        const seen = new Set();
        for (const entry of normalized.entries) {
            if (seen.has(entry.accountId)) invalid('La operación contiene más de un asiento para la misma cuenta.', 409);
            seen.add(entry.accountId);
            const account = assertCashCustodyAccess({ db, scope, accountId: entry.accountId, custody: entry.custody, write: true, sessionId: entry.sessionId });
            if (account.currency !== entry.currency) invalid('La moneda del asiento no coincide con la cuenta.');
            if (entry.relatedOperationId !== null) {
                const linked = Number.isSafeInteger(entry.relatedOperationId) && db.prepare('SELECT company_id FROM cash_operations WHERE id=?').get(entry.relatedOperationId);
                if (!linked || Number(linked.company_id) !== scope.companyId) invalid('El asiento referencia una operación inválida o de otra empresa.');
            }
        }
        const op = db.prepare(`INSERT INTO cash_operations(company_id,operation_type,status,actor_user_id,effective_at,reason,idempotency_key,metadata_json,related_operation_id) VALUES(?,?,?,?,?,?,?,?,?)`).run(scope.companyId, normalized.operationType, normalized.status, scope.userId, normalized.effectiveAt, normalized.reason, normalized.idempotencyKey, JSON.stringify({ _ledgerPayloadHash: fingerprint, value: normalized.metadata }), normalized.relatedOperationId);
        const insert = db.prepare('INSERT INTO cash_entries(company_id,operation_id,account_id,amount,session_id,currency_purchase_id,related_operation_id) VALUES(?,?,?,?,?,?,?)');
        for (const entry of normalized.entries) insert.run(scope.companyId, op.lastInsertRowid, entry.accountId, entry.amount, entry.sessionId, entry.currencyPurchaseId, entry.relatedOperationId);
        return operationResult(db, Number(op.lastInsertRowid));
    })();
}

function transferCashCustody(input) {
    const { db, user, companyId, sourceAccountId, destinationAccountId, currency, amount, effectiveAt, reason, idempotencyKey } = input;
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: companyId });
    if (scope.role === 'seller') deny('El vendedor no puede transferir entre custodias.', 403);
    validateCurrency(currency);
    if (!Number.isFinite(amount) || amount <= 0) invalid('El importe de transferencia debe ser finito y positivo.');
    if (!Number.isSafeInteger(sourceAccountId) || !Number.isSafeInteger(destinationAccountId) || sourceAccountId === destinationAccountId) invalid('Las cuentas de origen y destino son inválidas.');
    requireText(effectiveAt, 'La fecha efectiva'); requireText(reason, 'El motivo'); requireText(idempotencyKey, 'La clave de idempotencia');
    // El esquema usa REAL y todavía no existe una política aprobada de precisión/redondeo.
    // Se validan valores finitos, pero no se promete exactitud decimal financiera.
    const fingerprint = payloadHash({ companyId: scope.companyId, sourceAccountId, destinationAccountId, currency, amount, effectiveAt, reason, actorUserId: scope.userId });
    return db.transaction(() => {
        const existing = db.prepare('SELECT id,metadata_json FROM cash_operations WHERE company_id=? AND idempotency_key=?').get(scope.companyId, idempotencyKey);
        if (existing) {
            let stored; try { stored = JSON.parse(existing.metadata_json || '{}'); } catch (_) { stored = {}; }
            if (stored._ledgerPayloadHash !== fingerprint) invalid('La clave de idempotencia ya fue usada con otro payload.', 409);
            return operationResult(db, existing.id, true);
        }
        const accounts = db.prepare('SELECT id,company_id,custody,currency,status FROM cash_accounts WHERE id IN (?,?)').all(sourceAccountId, destinationAccountId);
        const source = accounts.find(a => a.id === sourceAccountId), destination = accounts.find(a => a.id === destinationAccountId);
        if (!source || !destination) invalid('Cuenta de transferencia inexistente.');
        if (Number(source.company_id) !== scope.companyId || Number(destination.company_id) !== scope.companyId) invalid('Las cuentas deben pertenecer a la empresa solicitada.');
        if (source.status !== 'active' || destination.status !== 'active') invalid('Las cuentas de transferencia deben estar activas.');
        if (source.currency !== currency || destination.currency !== currency) invalid('Las cuentas deben usar la misma moneda solicitada.');
        if (source.custody === destination.custody || !CUSTODIES.includes(source.custody) || !CUSTODIES.includes(destination.custody)) invalid('La transferencia debe conectar tesorería del dueño y fondo admin.');
        if (scope.role === 'admin' && (source.custody !== 'admin_fund' || destination.custody !== 'owner_treasury')) deny('El administrador solo puede transferir desde su fondo a la tesorería del dueño.', 403);
        const balance = db.prepare('SELECT COALESCE(SUM(amount),0) balance FROM cash_entries WHERE company_id=? AND account_id=?').get(scope.companyId, sourceAccountId).balance;
        if (!Number.isFinite(balance) || balance < amount) invalid('Saldo insuficiente en la cuenta de origen.', 409);
        const op = db.prepare(`INSERT INTO cash_operations(company_id,operation_type,status,actor_user_id,effective_at,reason,idempotency_key,metadata_json) VALUES(?,'custody_transfer','confirmed',?,?,?,?,?)`).run(scope.companyId, scope.userId, effectiveAt.trim(), reason.trim(), idempotencyKey.trim(), JSON.stringify({ _ledgerPayloadHash: fingerprint, transfer: { sourceAccountId, destinationAccountId, currency, amount } }));
        const insert = db.prepare('INSERT INTO cash_entries(company_id,operation_id,account_id,amount) VALUES(?,?,?,?)');
        insert.run(scope.companyId, op.lastInsertRowid, sourceAccountId, -amount);
        insert.run(scope.companyId, op.lastInsertRowid, destinationAccountId, amount);
        return operationResult(db, Number(op.lastInsertRowid));
    })();
}

function parsePeriod({ period, startDate, endDate }) {
    if (startDate != null || endDate != null) {
        const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
        if (!validDate(startDate) || !validDate(endDate)) invalid('Las fechas deben tener formato YYYY-MM-DD y ser válidas.');
        if (startDate > endDate) invalid('La fecha inicial debe ser anterior o igual a la fecha final.');
        return { period: `${startDate}_${endDate}`, periodStart: startDate, periodEnd: endDate, reconciliationStart: startDate === endDate ? startDate : `${startDate}_${endDate}`, reconciliationEnd: startDate === endDate ? startDate : `${startDate}_${endDate}`, start: `${startDate}T00:00:00.000Z`, end: `${endDate}T23:59:59.999Z` };
    }
    if (typeof period !== 'string' || !/^\d{4}-\d{2}$/.test(period)) invalid('Indique un período mensual o las fechas inicial y final.');
    const [year, month] = period.split('-').map(Number);
    if (month < 1 || month > 12) invalid('El período no es válido.');
    const start = `${period}-01T00:00:00.000Z`;
    const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)).toISOString();
    return { period, periodStart: period, periodEnd: period, reconciliationStart: period, reconciliationEnd: period, start, end };
}

function openingBalanceAt(db, companyId, accountId, before) {
    const adjustment = db.prepare(`SELECT o.id,o.effective_at,CAST(json_extract(o.metadata_json,'$.value.targetBalance') AS REAL) target
        FROM cash_entries e JOIN cash_operations o ON o.id=e.operation_id
        WHERE e.company_id=? AND e.account_id=? AND o.status='confirmed' AND o.operation_type='balance_adjustment' AND o.effective_at < ?
        ORDER BY o.effective_at DESC,o.id DESC LIMIT 1`).get(companyId, accountId, before);
    if (!adjustment) return Number(db.prepare(`SELECT COALESCE(SUM(e.amount),0) balance FROM cash_entries e JOIN cash_operations o ON o.id=e.operation_id WHERE e.company_id=? AND e.account_id=? AND o.status='confirmed' AND o.effective_at < ?`).get(companyId,accountId,before).balance || 0);
    const subsequent = db.prepare(`SELECT COALESCE(SUM(e.amount),0) balance FROM cash_entries e JOIN cash_operations o ON o.id=e.operation_id WHERE e.company_id=? AND e.account_id=? AND o.status='confirmed' AND o.effective_at > ? AND o.effective_at < ?`).get(companyId,accountId,adjustment.effective_at,before).balance;
    return Number(adjustment.target || 0) + Number(subsequent || 0);
}

function getCashPeriodSummary({ db, user, companyId, custody, period, startDate, endDate, trendCurrency = 'MN' }) {
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: companyId });
    if (!CUSTODIES.includes(custody)) invalid('Custodia inválida.');
    if (scope.role === 'seller') deny('El vendedor no puede consultar el control de efectivo.', 403);
    // Administración puede consultar ambos fondos para la lectura operativa;
    // las restricciones de modificación permanecen en assertCashCustodyAccess/write.
    const range = parsePeriod({ period, startDate, endDate });
    ensureCashAccounts(db, scope.companyId);
    const accountRows = CURRENCIES.map(currency => accountFor(db, scope.companyId, custody, currency));
    accountRows.forEach(account => assertCashCustodyAccess({ db, scope, accountId: account.id, custody }));
    const flows = db.prepare(`SELECT a.id account_id,a.currency,
        COALESCE(SUM(CASE WHEN o.effective_at >= ? AND o.effective_at <= ? AND e.amount > 0 THEN e.amount ELSE 0 END),0) income,
        COALESCE(SUM(CASE WHEN o.effective_at >= ? AND o.effective_at <= ? AND e.amount < 0 THEN e.amount ELSE 0 END),0) expenses
        FROM cash_accounts a LEFT JOIN cash_entries e ON e.account_id=a.id
        LEFT JOIN cash_operations o ON o.id=e.operation_id AND o.status='confirmed'
        WHERE a.company_id=? AND a.custody=? AND a.status='active'
        GROUP BY a.id,a.currency`).all(range.start, range.end, range.start, range.end, scope.companyId, custody);
    const byCurrency = new Map(flows.map(row => [row.currency, { ...row, opening: openingBalanceAt(db, scope.companyId, row.account_id, range.start) }]));
    const reconciliation = db.prepare(`SELECT r.currency,r.counted_amount countedAmount,r.expected_amount expectedAmount,r.difference,r.note,r.created_at createdAt
        FROM cash_reconciliations r JOIN cash_accounts a ON a.id=r.account_id
        WHERE r.company_id=? AND r.custody=? AND r.period_start=? AND r.period_end=?
        AND r.id IN (SELECT MAX(id) FROM cash_reconciliations WHERE company_id=? AND custody=? AND period_start=? AND period_end=? GROUP BY account_id)`)
        .all(scope.companyId, custody, range.periodStart, range.periodEnd, scope.companyId, custody, range.periodStart, range.periodEnd);
    const counts = new Map(reconciliation.map(row => [row.currency, row]));
    const balances = CURRENCIES.map(currency => {
        const row = byCurrency.get(currency) || {};
        const opening = Number(row.opening || 0), income = Number(row.income || 0), expenses = Math.abs(Number(row.expenses || 0));
        const expected = opening + income - expenses;
        return { currency, openingBalance: opening, income, expenses, expectedBalance: expected, reconciliation: counts.get(currency) || null };
    });
    const operations = db.prepare(`SELECT o.id,o.operation_type type,o.effective_at effectiveAt,o.reason,o.metadata_json metadata,
        a.currency,e.amount FROM cash_operations o JOIN cash_entries e ON e.operation_id=o.id JOIN cash_accounts a ON a.id=e.account_id
        WHERE o.company_id=? AND a.custody=? AND o.status='confirmed' AND o.effective_at>=? AND o.effective_at<=?
        ORDER BY o.effective_at DESC,o.id DESC,e.id ASC`).all(scope.companyId, custody, range.start, range.end);
    const recentTransactions = db.prepare(`SELECT o.id,o.operation_type type,o.effective_at effectiveAt,o.reason,
        a.currency,e.amount FROM cash_operations o JOIN cash_entries e ON e.operation_id=o.id JOIN cash_accounts a ON a.id=e.account_id
        WHERE o.company_id=? AND a.custody=? AND o.status='confirmed'
        ORDER BY o.effective_at DESC,o.id DESC,e.id ASC LIMIT 10`).all(scope.companyId, custody);
    const trend = db.prepare(`WITH RECURSIVE days(i,date) AS (
            SELECT 0,date('now','-13 days') UNION ALL SELECT i+1,date(date,'+1 day') FROM days WHERE i<13
        ), daily AS (
            SELECT substr(o.effective_at,1,10) date,SUM(e.amount) amount
            FROM cash_operations o JOIN cash_entries e ON e.operation_id=o.id JOIN cash_accounts a ON a.id=e.account_id
            WHERE o.company_id=? AND a.custody=? AND a.currency=? AND o.status='confirmed'
            AND o.effective_at < datetime('now','+1 day') GROUP BY substr(o.effective_at,1,10)
        ), opening AS (
            SELECT COALESCE(SUM(e.amount),0) amount FROM cash_operations o JOIN cash_entries e ON e.operation_id=o.id
            JOIN cash_accounts a ON a.id=e.account_id WHERE o.company_id=? AND a.custody=? AND a.currency=? AND o.status='confirmed'
            AND o.effective_at < datetime('now','-13 days')
        ) SELECT days.date, (SELECT amount FROM opening)+SUM(COALESCE(daily.amount,0)) OVER (ORDER BY days.i) balance
        FROM days LEFT JOIN daily ON daily.date=days.date ORDER BY days.i`).all(scope.companyId,custody,trendCurrency,scope.companyId,custody,trendCurrency);
    return { companyId: scope.companyId, custody, period: range.period, startDate: range.periodStart, endDate: range.periodEnd, balances, operations, recentTransactions, trend };
}

function registerCashOperation(input) {
    const { db, user, companyId } = input;
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: companyId });
    if (!['owner', 'admin'].includes(scope.role)) deny('No tiene permiso para registrar movimientos de efectivo.', 403);
    const kind = requireText(input.kind, 'El tipo de movimiento');
    if (!['income', 'expense', 'fx_purchase'].includes(kind)) invalid('Tipo de movimiento inválido.');
    const effectiveAt = requireText(input.effectiveAt, 'La fecha');
    const reason = requireText(input.reason, 'El concepto');
    const idempotencyKey = requireText(input.idempotencyKey, 'La clave de idempotencia');
    const sources = Array.isArray(input.sources) ? input.sources : [];
    const targetCurrency = input.targetCurrency == null ? null : validateCurrency(String(input.targetCurrency));
    const targetCustody = input.targetCustody == null ? null : String(input.targetCustody);
    const targetAmount = input.targetAmount == null ? null : Number(input.targetAmount);
    const directCustody = input.custody == null ? null : String(input.custody);
    const directCurrency = input.currency == null ? null : validateCurrency(String(input.currency));
    const directAmount = input.amount == null ? null : Number(input.amount);
    ensureCashAccounts(db, scope.companyId);
    const requireCustody = custody => {
        if (!CUSTODIES.includes(custody)) invalid('Fondo inválido.');
        if (scope.role === 'admin' && custody !== 'admin_fund') deny('El administrador no puede mover dinero de la tesorería del dueño.', 403);
    };
    let entries, metadata;
    if (kind === 'income') {
        requireCustody(directCustody);
        if (!Number.isFinite(directAmount) || directAmount <= 0) invalid('El ingreso debe ser mayor que cero.');
        const account = accountFor(db, scope.companyId, directCustody, directCurrency);
        entries = [{ accountId: account.id, custody: directCustody, currency: directCurrency, amount: directAmount }];
        metadata = { category: input.category || 'income_extra' };
    } else {
        if (!sources.length) invalid('Indique de qué fondo sale el dinero.');
        const grouped = new Map();
        for (const source of sources) {
            const custody = String(source?.custody || ''), currency = validateCurrency(String(source?.currency || ''));
            const amount = Number(source?.amount);
            requireCustody(custody);
            if (!Number.isFinite(amount) || amount <= 0) invalid('Cada salida debe tener un importe positivo.');
            const account = accountFor(db, scope.companyId, custody, currency);
            const key = account.id;
            grouped.set(key, { accountId: account.id, custody, currency, amount: (grouped.get(key)?.amount || 0) + amount });
        }
        entries = [...grouped.values()].map(row => ({ ...row, amount: -row.amount }));
        for (const debit of entries) {
            const balance = Number(db.prepare('SELECT COALESCE(SUM(amount),0) balance FROM cash_entries WHERE company_id=? AND account_id=?').get(scope.companyId, debit.accountId).balance || 0);
            if (balance + debit.amount < -0.000001) invalid(`Saldo insuficiente en ${debit.custody}/${debit.currency}.`, 409);
        }
        if (kind === 'fx_purchase') {
            requireCustody(targetCustody);
            if (!targetCurrency || !Number.isFinite(targetAmount) || targetAmount <= 0) invalid('La divisa destino y su cantidad son obligatorias.');
            const target = accountFor(db, scope.companyId, targetCustody, targetCurrency);
            entries.push({ accountId: target.id, custody: targetCustody, currency: targetCurrency, amount: targetAmount });
            metadata = { category: 'fx_purchase', targetCurrency, targetAmount, manualRate: input.manualRate == null ? null : Number(input.manualRate) };
        } else metadata = { category: input.category || 'expense' };
    }
    return appendLedgerOperation({ db, user, companyId: scope.companyId, operationType: kind, status: 'confirmed', effectiveAt, reason, idempotencyKey, metadata, entries });
}

function adjustCashBalance({ db, user, companyId, custody, currency, amount, effectiveAt, reason, idempotencyKey }) {
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: companyId });
    if (scope.role !== 'owner') deny('Solo el dueño puede ajustar saldos.', 403);
    if (!CUSTODIES.includes(custody)) invalid('Fondo inválido.');
    validateCurrency(currency);
    const target = Number(amount);
    if (!Number.isFinite(target) || target < 0) invalid('El saldo ajustado debe ser un importe no negativo.');
        const targetDate = requireText(effectiveAt, 'La fecha efectiva');
    const when = `${targetDate.slice(0, 10)}T23:59:59.999Z`;
    const why = requireText(reason, 'El motivo');
    const key = requireText(idempotencyKey, 'La clave de idempotencia');
    const account = accountFor(db, scope.companyId, custody, currency);
    const prior = db.prepare(`SELECT COALESCE(SUM(e.amount),0) balance FROM cash_entries e JOIN cash_operations o ON o.id=e.operation_id WHERE e.company_id=? AND e.account_id=? AND o.status='confirmed' AND (o.effective_at < ? OR (o.effective_at = ? AND o.operation_type='opening'))`).get(scope.companyId, account.id, when, when).balance;
    const difference = target - Number(prior || 0);
    if (Math.abs(difference) < 0.000001) invalid('El saldo ya coincide con el valor indicado.');
    return appendLedgerOperation({ db, user, companyId: scope.companyId, operationType: 'balance_adjustment', status: 'confirmed', effectiveAt: when, reason: why, idempotencyKey: key, metadata: { category: 'owner_balance_adjustment', custody, currency, targetBalance: target, previousBalance: Number(prior || 0), adjustmentAmount: difference }, entries: [{ accountId: account.id, custody, currency, amount: difference }] });
}

function recordCashReconciliation({ db, user, companyId, custody, period, startDate, endDate, counts, note = '' }) {
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: companyId });
    if (!['owner', 'admin'].includes(scope.role)) deny('No tiene permiso para registrar el conteo.', 403);
    if (!CUSTODIES.includes(custody)) invalid('Fondo inválido.');
    if (scope.role === 'admin' && custody !== 'admin_fund') deny('El administrador no puede contar la tesorería del dueño.', 403);
    if (!counts || typeof counts !== 'object') invalid('Ingrese los importes reales contados.');
    const summary = getCashPeriodSummary({ db, user, companyId: scope.companyId, custody, period, startDate, endDate });
    const range = parsePeriod({ period, startDate, endDate });
    return db.transaction(() => {
        const insert = db.prepare(`INSERT INTO cash_reconciliations(company_id,account_id,custody,currency,period_start,period_end,counted_amount,expected_amount,difference,actor_user_id,note)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
        const saved = [];
        for (const bag of summary.balances) {
            const counted = Number(counts[bag.currency]);
            if (!Number.isFinite(counted) || counted < 0) invalid(`El conteo ${bag.currency} no es válido.`);
            const account = accountFor(db, scope.companyId, custody, bag.currency);
            const difference = counted - bag.expectedBalance;
            const result = insert.run(scope.companyId, account.id, custody, bag.currency, range.reconciliationStart, range.reconciliationEnd, counted, bag.expectedBalance, difference, scope.userId, String(note || '').slice(0, 500));
            saved.push({ id: Number(result.lastInsertRowid), currency: bag.currency, countedAmount: counted, expectedAmount: bag.expectedBalance, difference });
        }
        return saved;
    })();
}

module.exports = { CURRENCIES, CashLedgerAuthorizationError, CashLedgerValidationError, resolveCashCompanyScope, assertCashCustodyAccess, ensureCashAccounts, getCashBalances, getCashPeriodSummary, appendLedgerOperation, registerCashOperation, recordCashReconciliation, adjustCashBalance, transferCashCustody };
