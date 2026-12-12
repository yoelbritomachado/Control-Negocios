'use strict';

const crypto = require('crypto');
const {
    CURRENCIES,
    CashLedgerAuthorizationError,
    CashLedgerValidationError,
    appendLedgerOperation,
    resolveCashCompanyScope,
} = require('./cash_company_ledger_service');

function invalid(message, status = 400) {
    throw new CashLedgerValidationError(message, status);
}

function deny(message, status = 403) {
    throw new CashLedgerAuthorizationError(message, status);
}

function positiveNumber(value, label) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) invalid(`${label} debe ser finito y mayor que cero.`);
    return number;
}

function requiredText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') invalid(`${label} es obligatorio.`);
    return value.trim();
}

function currency(value) {
    const normalized = String(value || '').toUpperCase();
    if (!CURRENCIES.includes(normalized)) invalid('Moneda inválida.');
    return normalized;
}

function hash(value) {
    return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function getSessionAvailableCash(db, sessionId) {
    const session = db.prepare('SELECT id, user_id, status, initial_cash FROM sales_sessions WHERE id = ?').get(sessionId);
    if (!session || session.status !== 'open') invalid('La sesión no existe o no está abierta.', 409);
    const cashSales = db.prepare('SELECT COALESCE(SUM(cash_amount),0) total FROM sales WHERE session_id=?').get(sessionId).total || 0;
    const cashExpenses = db.prepare("SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE session_id=? AND payment_method='cash'").get(sessionId).total || 0;
    const cashReturns = db.prepare("SELECT COALESCE(SUM(amount_returned),0) total FROM returns WHERE session_id=? AND payment_method='cash' AND status='approved'").get(sessionId).total || 0;
    const cashPurchases = db.prepare("SELECT COALESCE(SUM(amount_mn),0) total FROM currency_purchases WHERE session_id=? AND (status IS NULL OR status NOT IN ('pending_review','rejected','cancelled'))").get(sessionId).total || 0;
    const injections = db.prepare('SELECT COALESCE(SUM(amount),0) total FROM cash_injections WHERE session_id=?').get(sessionId).total || 0;
    return {
        session,
        available: (session.initial_cash || 0) + injections + cashSales - cashExpenses - cashReturns - cashPurchases,
    };
}

function accountFor(db, companyId, custody, accountCurrency) {
    const row = db.prepare("SELECT id, company_id, custody, currency, status FROM cash_accounts WHERE company_id=? AND custody=? AND currency=? AND status='active'").get(companyId, custody, accountCurrency);
    if (!row) invalid(`No existe una cuenta activa ${custody}/${accountCurrency} para la empresa.`, 409);
    return row;
}

function getRequest(db, companyId, id) {
    const request = db.prepare('SELECT * FROM fx_requests WHERE id=? AND company_id=?').get(id, companyId);
    if (!request) invalid('Solicitud FX no encontrada.', 404);
    return request;
}

function insertLegacyPurchase(db, request, actorUserId, reason, approvedRate) {
    if (!request.session_id) return null;
    if (request.source_currency !== 'MN') invalid('Las compras FX vinculadas a una sesión legacy deben tener MN como moneda de origen.');
    const existing = db.prepare('SELECT id FROM currency_purchases WHERE fx_request_id=?').get(request.id);
    if (existing) return Number(existing.id);
    const rate = approvedRate || (request.source_amount / request.target_amount);
    const result = db.prepare(`
        INSERT INTO currency_purchases
            (session_id,user_id,currency,amount_divisas,cost_per_divisa,amount_mn,payment_method,date,status,reason,fx_request_id)
        VALUES (?,?,?,?,?,?, 'cash', ?, 'approved', ?, ?)
    `).run(request.session_id, request.requested_by || actorUserId, request.target_currency,
        request.target_amount, rate, request.source_amount, request.created_at,
        reason || `Solicitud FX #${request.id}`, request.id);
    return Number(result.lastInsertRowid);
}

function serializeRequest(db, id, idempotent = false) {
    const request = db.prepare('SELECT * FROM fx_requests WHERE id=?').get(id);
    const purchaseColumns = new Set(db.prepare('PRAGMA table_info(currency_purchases)').all().map(column => column.name));
    if (!request) return { request, idempotent };
    let currencyPurchaseId = request.currency_purchase_id || null;
    if (!currencyPurchaseId && purchaseColumns.has('fx_request_id')) {
        const purchase = db.prepare('SELECT id FROM currency_purchases WHERE fx_request_id=?').get(id);
        if (purchase) currencyPurchaseId = Number(purchase.id);
    }
    return { request: { ...request, currency_purchase_id: currencyPurchaseId }, idempotent };
}
function createFxRequest(input) {
    const { db, user } = input;
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: input.companyId });
    const sourceCurrency = currency(input.sourceCurrency);
    const targetCurrency = currency(input.targetCurrency);
    if (sourceCurrency === targetCurrency) invalid('Las monedas de origen y destino deben ser distintas.');
    const sourceAmount = positiveNumber(input.sourceAmount, 'El importe de origen');
    const targetAmount = positiveNumber(input.targetAmount, 'El importe de destino');
    const manualRate = input.manualRate === undefined || input.manualRate === null || input.manualRate === ''
        ? null : positiveNumber(input.manualRate, 'La tasa manual');
    if (targetCurrency === 'MXN' && manualRate === null) invalid('La compra de MXN exige una tasa manual.');
    const idempotencyKey = requiredText(input.idempotencyKey, 'La clave de idempotencia');
    const effectiveAt = requiredText(input.effectiveAt, 'La fecha efectiva');
    const reason = requiredText(input.reason, 'El motivo');
    const sourceCustody = input.sourceCustody || (scope.role === 'owner' ? 'owner_treasury' : 'admin_fund');
    if (!['owner_treasury', 'admin_fund'].includes(sourceCustody)) invalid('Custodia de origen inválida.');
    if (scope.role === 'seller' && sourceCustody !== 'admin_fund') deny('El vendedor no puede usar la tesorería del dueño.');
    if (scope.role === 'admin' && sourceCustody !== 'admin_fund') deny('El administrador no puede usar la tesorería del dueño.');

    let sessionId = input.sessionId === undefined || input.sessionId === null ? null : Number(input.sessionId);
    let available = null;
    let deficit = 0;
    let session = null;
    if (scope.role === 'seller') {
        const open = db.prepare("SELECT id FROM sales_sessions WHERE user_id=? AND status='open'").get(scope.userId);
        if (!open) invalid('El vendedor necesita una sesión abierta.', 409);
        if (sessionId !== null && sessionId !== Number(open.id)) deny('El vendedor solo puede usar su sesión abierta.');
        sessionId = Number(open.id);
    }
    if (sessionId !== null) {
        if (!Number.isSafeInteger(sessionId) || sessionId <= 0) invalid('Sesión inválida.');
        if (sourceCurrency !== 'MN') invalid('Las compras FX vinculadas a una sesión legacy deben tener MN como moneda de origen.');
        session = getSessionAvailableCash(db, sessionId);
        if (!session) invalid('La sesión no existe o no está abierta.', 409);
        const reserved = db.prepare(`SELECT COALESCE(SUM(source_amount),0) total
            FROM fx_requests
            WHERE session_id=? AND status IN ('pending_funding','funded','pending_review')`).get(sessionId).total || 0;
        const sessionCompany = db.prepare('SELECT company_id FROM inventories WHERE id=(SELECT inventory_id FROM users WHERE id=?)').get(session.session.user_id);
        if (!sessionCompany || Number(sessionCompany.company_id) !== scope.companyId) deny('La sesión no pertenece a la empresa autorizada.');
        if (scope.role === 'seller' && Number(session.session.user_id) !== scope.userId) deny('La sesión pertenece a otro usuario.');
        available = session.available - reserved;
        deficit = Math.max(0, sourceAmount - available);
    } else if (scope.role === 'seller') {
        invalid('El vendedor necesita una sesión abierta.', 409);
    }

    const fingerprint = hash({ companyId: scope.companyId, sourceCurrency, targetCurrency, sourceAmount, targetAmount, manualRate, sessionId, sourceCustody, effectiveAt, reason, requestedBy: scope.userId });
    return db.transaction(() => {
        const existing = db.prepare('SELECT id,request_hash FROM fx_requests WHERE company_id=? AND idempotency_key=?').get(scope.companyId, idempotencyKey);
        if (existing) {
            if (existing.request_hash !== fingerprint) invalid('La clave de idempotencia ya fue usada con otro payload.', 409);
            return serializeRequest(db, existing.id, true);
        }
        const status = deficit > 0 ? 'pending_funding' : 'pending_review';
        const created = db.prepare(`INSERT INTO fx_requests
                (company_id,session_id,source_currency,target_currency,source_amount,target_amount,manual_rate,deficit_amount,status,requested_by,idempotency_key,request_hash,source_custody,effective_at,reason)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(scope.companyId, sessionId, sourceCurrency, targetCurrency, sourceAmount, targetAmount,
            manualRate, deficit, status, scope.userId, idempotencyKey, fingerprint, sourceCustody, effectiveAt, reason);
        const id = Number(created.lastInsertRowid);
        return serializeRequest(db, id);
    })();
}

function attestFxFunding(input) {
    const { db, user } = input;
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: input.companyId });
    if (scope.role !== 'admin') deny('Solo un administrador puede atestiguar el complemento físico.');
    const requestId = Number(input.requestId);
    if (!Number.isSafeInteger(requestId) || requestId <= 0) invalid('Solicitud FX inválida.');
    const amount = positiveNumber(input.amount, 'El complemento');
    const idempotencyKey = requiredText(input.idempotencyKey, 'La clave de idempotencia');
    const effectiveAt = requiredText(input.effectiveAt, 'La fecha efectiva');
    const reason = requiredText(input.reason, 'El motivo');

    return db.transaction(() => {
        const request = getRequest(db, scope.companyId, requestId);
        if (!request.session_id) invalid('La solicitud no está vinculada a una sesión.', 409);
        if (['approved', 'rejected', 'cancelled'].includes(request.status)) invalid('La solicitud ya fue procesada.', 409);
        const existing = db.prepare('SELECT id FROM cash_operations WHERE company_id=? AND idempotency_key=?').get(scope.companyId, idempotencyKey);
        if (existing) {
            const injection = db.prepare('SELECT fx_request_id,amount,funding_operation_id FROM cash_injections WHERE idempotency_key=?').get(idempotencyKey);
            if (!injection || Number(injection.fx_request_id) !== requestId || Number(injection.amount) !== amount || Number(injection.funding_operation_id) !== Number(existing.id)) invalid('La clave de idempotencia ya fue usada con otro payload.', 409);
            return { ...serializeRequest(db, requestId, true), operation_id: Number(existing.id) };
        }
        if (amount > request.deficit_amount) invalid('El complemento no puede superar el déficit pendiente.', 409);
        const source = accountFor(db, scope.companyId, 'admin_fund', 'MN');
        const sourceBalance = db.prepare('SELECT COALESCE(SUM(amount),0) balance FROM cash_entries WHERE company_id=? AND account_id=?').get(scope.companyId, source.id).balance;
        if (!Number.isFinite(sourceBalance) || sourceBalance < amount) invalid('Saldo insuficiente en el fondo del administrador.', 409);
        const operation = appendLedgerOperation({
            db, user, companyId: scope.companyId, operationType: 'fx_session_funding', status: 'confirmed',
            effectiveAt, reason, idempotencyKey,
            metadata: { fxRequestId: requestId, sessionId: request.session_id, attestedAmount: amount },
            entries: [{ accountId: source.id, custody: 'admin_fund', currency: 'MN', amount: -amount }],
        });
        db.prepare('UPDATE cash_entries SET session_id=? WHERE operation_id=?').run(request.session_id, operation.operation.id);
        operation.entries.forEach(entry => { entry.session_id = request.session_id; });
        db.prepare(`INSERT INTO cash_injections(session_id,user_id,amount,concept,created_at,fx_request_id,funding_operation_id,idempotency_key)
                    VALUES (?,?,?,?,?,?,?,?)`).run(request.session_id, request.requested_by, amount, `Complemento FX #${requestId} atestiguado por admin`, effectiveAt, requestId, operation.operation.id, idempotencyKey);
        const remaining = Math.max(0, request.deficit_amount - amount);
        const status = remaining === 0 ? 'pending_review' : 'pending_funding';
        db.prepare(`UPDATE fx_requests SET deficit_amount=?, attested_amount=attested_amount+?, status=?, funding_operation_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
            .run(remaining, amount, status, operation.operation.id, requestId);
        return { ...serializeRequest(db, requestId), operation };
    })();
}

function approveFxRequest(input) {
    const { db, user } = input;
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: input.companyId });
    if (!['owner', 'admin'].includes(scope.role)) deny('Solo dueño o administrador pueden aprobar una compra FX.');
    const requestId = Number(input.requestId);
    if (!Number.isSafeInteger(requestId) || requestId <= 0) invalid('Solicitud FX inválida.');
    const idempotencyKey = requiredText(input.idempotencyKey, 'La clave de idempotencia');
    const effectiveAt = requiredText(input.effectiveAt, 'La fecha efectiva');
    const reason = requiredText(input.reason, 'El motivo');

    return db.transaction(() => {
        let request = getRequest(db, scope.companyId, requestId);
        if (request.status === 'approved') {
            const operation = db.prepare('SELECT id FROM cash_operations WHERE id=?').get(request.approval_operation_id);
            return { ...serializeRequest(db, requestId, true), operation_id: operation ? Number(operation.id) : null };
        }
        if (request.status === 'pending_funding' || (request.attested_amount > 0 && request.deficit_amount > 0)) invalid('La compra no puede aprobarse hasta cubrir todo el déficit.', 409);
        if (request.status !== 'pending_review' && request.status !== 'funded') invalid('La solicitud no está disponible para aprobación.', 409);
        const manualRate = input.manualRate === undefined || input.manualRate === null || input.manualRate === ''
            ? request.manual_rate : positiveNumber(input.manualRate, 'La tasa manual');
        if (manualRate === null || manualRate === undefined) invalid('La aprobación exige una tasa manual.');
        const expectedRate = request.source_amount / request.target_amount;
        if (Math.abs(manualRate - expectedRate) > Math.max(1, Math.abs(expectedRate)) * 1e-9) {
            invalid('La tasa aprobada debe coincidir con importe de origen / importe de destino.');
        }
        if (request.target_currency === 'MXN' && !manualRate) invalid('La compra de MXN exige una tasa manual.');
        const custody = request.source_custody || (scope.role === 'owner' ? 'owner_treasury' : 'admin_fund');
        const sourceCustody = custody;
        const targetCustody = custody;
        if (scope.role === 'admin' && custody !== 'admin_fund') deny('El administrador no puede usar la tesorería del dueño.');
        const target = accountFor(db, scope.companyId, targetCustody, request.target_currency);
        if (request.session_id) {
            const available = getSessionAvailableCash(db, request.session_id).available;
            if (request.source_amount > available) invalid('Efectivo insuficiente al aprobar la solicitud FX.', 409);
        }
        const purchaseId = insertLegacyPurchase(db, request, scope.userId, reason, manualRate);
        const isSessionPurchase = request.session_id !== null && request.session_id !== undefined;
        let entries;
        let operationType;
        let metadata;
        if (isSessionPurchase) {
            operationType = 'session_fx_purchase';
            metadata = {
                fxRequestId: requestId,
                sessionId: Number(request.session_id),
                currencyPurchaseId: purchaseId,
                sourceDebitModel: 'legacy_currency_purchase',
                manualRate,
                sourceAmount: request.source_amount,
                targetAmount: request.target_amount,
            };
            entries = [{
                accountId: target.id,
                custody: targetCustody,
                currency: request.target_currency,
                amount: request.target_amount,
                sessionId: null,
                currencyPurchaseId: purchaseId,
            }];
        } else {
            const source = accountFor(db, scope.companyId, sourceCustody, request.source_currency);
            const sourceBalance = db.prepare('SELECT COALESCE(SUM(amount),0) balance FROM cash_entries WHERE company_id=? AND account_id=?')
                .get(scope.companyId, source.id).balance;
            if (!Number.isFinite(sourceBalance) || sourceBalance < request.source_amount) invalid('Saldo insuficiente en la cuenta de origen.', 409);
            operationType = 'fx_purchase';
            metadata = { fxRequestId: requestId, manualRate, sourceAmount: request.source_amount, targetAmount: request.target_amount };
            entries = [
                { accountId: source.id, custody: sourceCustody, currency: request.source_currency, amount: -request.source_amount, sessionId: null, currencyPurchaseId: null },
                { accountId: target.id, custody: targetCustody, currency: request.target_currency, amount: request.target_amount, sessionId: null, currencyPurchaseId: null },
            ];
        }
        const operation = appendLedgerOperation({
            db, user, companyId: scope.companyId, operationType, status: 'confirmed',
            effectiveAt, reason, idempotencyKey, metadata, entries,
        });
        db.prepare(`UPDATE fx_requests SET status='approved',manual_rate=?,currency_purchase_id=?,approval_operation_id=?,approved_by=?,approved_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
            .run(manualRate, purchaseId, operation.operation.id, scope.userId, requestId);
        request = getRequest(db, scope.companyId, requestId);
        return { request, operation, idempotent: operation.idempotent };
    })();
}

function listFxRequests(input) {
    const { db, user } = input;
    const scope = resolveCashCompanyScope({ db, user, requestedCompanyId: input.companyId });
    const params = [scope.companyId];
    let where = 'company_id=?';
    if (scope.role === 'seller') {
        where += ' AND requested_by=?';
        params.push(scope.userId);
    }
    if (input.status !== undefined && input.status !== null && String(input.status).trim() !== '') {
        where += ' AND status=?';
        params.push(String(input.status).trim());
    }
    if (input.sessionId !== undefined && input.sessionId !== null && String(input.sessionId).trim() !== '') {
        const sessionId = Number(input.sessionId);
        if (!Number.isSafeInteger(sessionId) || sessionId <= 0) invalid('Sesión inválida.');
        where += ' AND session_id=?';
        params.push(sessionId);
    }
    return db.prepare(`SELECT * FROM fx_requests WHERE ${where} ORDER BY id DESC`).all(...params);
}

module.exports = {
    approveFxRequest,
    attestFxFunding,
    createFxRequest,
    getSessionAvailableCash,
    listFxRequests,
};
