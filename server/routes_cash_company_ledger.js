'use strict';

/**
 * API versionada del ledger de efectivo por empresa (cash-control-company-ledger).
 *
 * Endpoints (SOLO LECTURA salvo traspaso owner):
 *   GET  /api/cash-company/v1/balances    — saldos por empresa/custodia/moneda (opcional)
 *   GET  /api/cash-company/v1/operations  — historial append-only filtrado por scope/custodia
 *   POST /api/cash-company/v1/transfers   — traspaso owner↔admin atómico (owner-only)
 *
 * NO expone appendLedgerOperation ni ningún write genérico (3.2 pendiente de reglas).
 * NO toca los endpoints legacy /api/cash-control*.
 *
 * Convención del repositorio: factory `({ db, app, logError, authenticate })` montada
 * desde server/index.js junto a las demás rutas, con la misma firma que
 * routes_cash_ledger.js. Los errores del servicio mapean: validación → 400,
 * autorización sin usuario → 401, autorización → 403 (con el status que el
 * servicio defina, p.ej. 404 empresa inexistente), resto → 500 logueado.
 */

module.exports = function routesCashCompanyLedger({ db, app, logError, authenticate }) {
    const {
        CashLedgerAuthorizationError,
        CashLedgerValidationError,
        CURRENCIES,
        getCashBalances,
        getCashPeriodSummary,
        registerCashOperation,
        adjustCashBalance,
        recordCashReconciliation,
        resolveCashCompanyScope,
        assertCashCustodyAccess,
        transferCashCustody,
    } = require('./cash_company_ledger_service');
    const {
        approveFxRequest,
        attestFxFunding,
        createFxRequest,
        listFxRequests,
    } = require('./cash_fx_service');

    const httpError = (status, message) => ({ error: message });

    // El metadata_json crudo de un custody_transfer embebe los ids de cuenta de
    // origen y destino (p.ej. la tesorería del dueño). Para roles que no ven esa
    // custodia se quitan esos dos campos del bloque transfer conservando el resto
    // de la información legítima de la operación; el owner conserva el metadata
    // completo. Devuelve también los ids redactados para sanear textos libres.
    function redactOperationMetadata(raw, role) {
        if (role === 'owner' || raw === null || raw === undefined) {
            return { metadata: raw, hiddenAccountIds: [] };
        }
        try {
            const parsed = JSON.parse(raw);
            const hiddenAccountIds = [];
            const transfer = parsed && typeof parsed === 'object' ? parsed.transfer : null;
            if (transfer && typeof transfer === 'object') {
                for (const key of ['sourceAccountId', 'destinationAccountId']) {
                    if (Object.prototype.hasOwnProperty.call(transfer, key)) {
                        if (transfer[key] !== null && transfer[key] !== undefined) {
                            hiddenAccountIds.push(String(transfer[key]));
                        }
                        delete transfer[key];
                    }
                }
            }
            return { metadata: JSON.stringify(parsed), hiddenAccountIds };
        } catch (_) {
            // metadata_json no era JSON válido: no se puede proyectar; se preserva
            // el texto crudo pero se sanitizan después los ids que el rol no ve.
            return { metadata: raw, hiddenAccountIds: [], invalid: true };
        }
    }

    // Redacta ids de cuenta sensibles dentro de textos libres (p.ej. reason) sin
    // romper el resto del mensaje. Solo aplica a roles no-owner.
    function sanitizeOperationText(value, role, accountIds) {
        if (value === null || value === undefined) return value;
        if (role === 'owner') return value;
        let text = String(value);
        // Redacta referencias por palabra clave a cuentas fuente/destino
        for (const key of ['sourceAccountId', 'destinationAccountId']) {
            text = text.replace(new RegExp('(^|[^A-Za-z0-9_])' + key + '(=[^0-9 ]+)?', 'g'), '$1[cuenta oculta]');
        }
        // Redacta los ids numéricos sensibles como token independiente (no parte de otro número).
        for (const accountId of new Set(accountIds || [])) {
            if (!/^\d+$/.test(accountId)) continue;
            text = text.replace(new RegExp('(^|[^0-9])' + accountId + '([^0-9]|$)', 'g'), '$1[cuenta oculta]$2');
        }
        return text;
    }

    // Mapeo de errores del servicio a respuestas HTTP. Nunca filtra stack ni
    // detalles internos: solo el mensaje del dominio y el status acotado.
    function serviceErrorResponse(res, err) {
        if (err instanceof CashLedgerValidationError) {
            return res.status(err.status || 400).json(httpError(err.status || 400, err.message));
        }
        if (err instanceof CashLedgerAuthorizationError) {
            const status = err.status || 403;
            return res.status(status).json(httpError(status, err.message));
        }
        // Errores de la capa (SQL, etc.): loguear con contexto, responder genérico.
        console.error('[cash-company-ledger]', err && err.stack ? err.stack : err);
        if (logError && typeof logError === 'function') {
            try { logError('cash-company-ledger', err); } catch (_) {}
        }
        if (Number.isInteger(err.status) && err.status >= 400 && err.status < 600) {
            return res.status(err.status).json(httpError(err.status, err.message));
        }
        return res.status(500).json(httpError(500, 'Error interno al procesar el ledger de caja.'));
    }

    /**
     * GET /api/cash-company/v1/balances?companyId=<int>&custody=owner_treasury|admin_fund[&currency=MN|USD|EUR|MXN|TRANSFER]
     *
     * Saldos derivados por empresa/custodia/moneda. `currency` opcional: sin él se
     * devuelven las cinco bolsas. Admin solo ve admin_fund; seller nunca ve saldos.
     */
    app.get('/api/cash-company/v1/balances', authenticate, (req, res) => {
        try {
            const { companyId, custody, currency } = req.query;
            if (currency !== undefined && currency !== null && String(currency).trim() !== ''
                && !CURRENCIES.includes(String(currency))) {
                return res.status(400).json(httpError(400, 'Moneda inválida.'));
            }
            const balances = getCashBalances({
                db,
                user: req.user,
                companyId,
                custody,
                currency: currency === undefined || currency === null || String(currency).trim() === ''
                    ? null
                    : String(currency),
            });
            return res.json({
                companyId: Number(companyId),
                custody,
                asOf: new Date().toISOString(),
                balances,
            });
        } catch (err) {
            return serviceErrorResponse(res, err);
        }
    });

    /**
     * GET /api/cash-company/v1/operations?companyId=<int>&custody=owner_treasury|admin_fund[&currency=...][&limit<=500][&offset>=0]
     *
     * Historial de operaciones (SOLO LECTURA) restringido por scope de empresa y
     * custodia exactamente como getCashBalances. NUNCA lista operaciones sin
     * companyId, ni expone tesorería owner al admin/seller.
     */
    app.get('/api/cash-company/v1/operations', authenticate, (req, res) => {
        try {
            const { companyId, custody, currency } = req.query;
            const limitRaw = req.query.limit === undefined ? 100 : Number(req.query.limit);
            const offsetRaw = req.query.offset === undefined ? 0 : Number(req.query.offset);
            const limit = Number.isInteger(limitRaw) && limitRaw >= 1 ? Math.min(limitRaw, 500) : 100;
            const offset = Number.isInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

            if (!['owner_treasury', 'admin_fund'].includes(custody)) {
                return res.status(400).json(httpError(400, 'Custodia inválida.'));
            }

            // Verifica empresa + identidad + permisos de custodia exactamente con las
            // funciones de autorización del servicio, sin depender de getCashBalances
            // (que también construye el arreglo de saldos).
            const scope = resolveCashCompanyScope({ db, user: req.user, requestedCompanyId: companyId });
            if (!['owner_treasury', 'admin_fund'].includes(custody)) {
                return res.status(400).json(httpError(400, 'Custodia inválida.'));
            }
            if (scope.role === 'seller') {
                return res.status(403).json(httpError(403, 'El vendedor solo puede consultar efectivo mediante su sesión.'));
            }
            if (scope.role === 'admin' && custody !== 'admin_fund') {
                return res.status(403).json(httpError(403, 'El administrador no puede acceder a la tesorería del dueño.'));
            }
            const scopeAccount = db.prepare('SELECT id FROM cash_accounts WHERE company_id = ? AND custody = ? AND status = \'active\' LIMIT 1').get(scope.companyId, custody);
            if (scopeAccount) assertCashCustodyAccess({ db, scope, accountId: scopeAccount.id, custody });
            else if (scope.role === 'admin' && custody !== 'admin_fund') {
                return res.status(403).json(httpError(403, 'El administrador no puede acceder a la tesorería del dueño.'));
            }

            const currencyFilter = currency !== undefined && currency !== null && String(currency).trim() !== '';
            let cur = null;
            if (currencyFilter) {
                cur = String(currency);
                if (!CURRENCIES.includes(cur)) {
                    return res.status(400).json(httpError(400, 'Moneda inválida.'));
                }
            }

            // El id de empresa viene normalizado del scope; el resto de parámetros
            // SQL se apoyan en esa misma referencia para no recalcularlo a mano.
            const scopedCompanyId = scope.companyId;

            // Custodias cuyos asientos puede ver el solicitante. El owner ve la
            // operación completa (ambas patas de una transferencia), pero el admin
            // SOLO las patas de su propio fondo: nunca la custodia del dueño, sus
            // ids de cuenta ni el id de cuenta origen de un traspaso.
            const visibleCustodies = scope.role === 'admin' ? ['admin_fund'] : ['owner_treasury', 'admin_fund'];

            // Predicado de filtrado de asiento (empresa + custodia solicitada [+ moneda]).
            // Se usa idéntico en el COUNT y en el CTE de páginas para que total y lista
            // sean coherentes, y los parámetros viajan en el MISMO orden que los `?`.
            const entryWhere = ['a.company_id = ?', 'a.custody = ?'].concat(currencyFilter ? ['a.currency = ?'] : []);
            const entryParams = [scopedCompanyId, custody].concat(currencyFilter ? [cur] : []);
            const entryPredicate = `e.operation_id = o.id AND e.company_id = ? AND a.custody = ? ${currencyFilter ? 'AND a.currency = ?' : ''}`;

            const total = db.prepare(
                `SELECT COUNT(*) AS n FROM (
                    SELECT e.operation_id FROM cash_entries e
                    JOIN cash_accounts a ON a.id = e.account_id
                    WHERE e.company_id = ? AND a.custody = ? ${currencyFilter ? 'AND a.currency = ?' : ''}
                    GROUP BY e.operation_id
                )`
            ).get(scopedCompanyId, custody, ...(currencyFilter ? [cur] : [])).n;

            // Paginar las operaciones que tienen al menos un entry en la custodia
            // solicitada, devolviendo TODOS los entries visibles para el solicitante
            // (así una transferencia conserva sus dos patas para el owner, pero el
            // admin solo recibe su propia pata).
            const pageIn = visibleCustodies.map(() => '?').join(', ');
            const rows = db.prepare(
                `SELECT o.id, o.company_id, o.operation_type, o.status, o.actor_user_id,
                        o.effective_at, o.captured_at, o.reason, o.idempotency_key,
                        o.metadata_json, o.related_operation_id,
                        e.id AS entry_id, e.account_id, a.custody, a.currency,
                        e.amount, e.session_id, e.currency_purchase_id, e.related_operation_id AS entry_related_operation_id
                 FROM cash_operations o
                 JOIN (
                    SELECT e.operation_id
                    FROM cash_entries e
                    JOIN cash_accounts a ON a.id = e.account_id
                    WHERE e.company_id = ? AND a.custody = ? ${currencyFilter ? 'AND a.currency = ?' : ''}
                    GROUP BY e.operation_id
                    ORDER BY max(e.id) DESC
                    LIMIT ? OFFSET ?
                 ) visible ON visible.operation_id = o.id
                 JOIN cash_entries e ON e.operation_id = o.id
                 JOIN cash_accounts a ON a.id = e.account_id AND a.custody IN (${pageIn})
                 ORDER BY o.effective_at DESC, o.id DESC, e.id ASC`
            ).all(scopedCompanyId, custody, ...(currencyFilter ? [cur] : []), limit, offset, ...visibleCustodies);

            const byOp = new Map();
            for (const r of rows) {
                const { metadata: projectedMetadata, hiddenAccountIds } = redactOperationMetadata(r.metadata_json, scope.role);
                const sanitizedReason = sanitizeOperationText(r.reason, scope.role, hiddenAccountIds);
                if (!byOp.has(r.id)) {
                    byOp.set(r.id, {
                        id: r.id,
                        operation_type: r.operation_type,
                        status: r.status,
                        actor_user_id: scope.role === 'owner' ? r.actor_user_id : null,
                        effective_at: r.effective_at,
                        captured_at: r.captured_at,
                        reason: sanitizedReason,
                        idempotency_key: r.idempotency_key,
                        metadata: projectedMetadata,
                        related_operation_id: r.related_operation_id,
                        entries: [],
                    });
                }
                byOp.get(r.id).entries.push({
                    id: r.entry_id,
                    account_id: r.account_id,
                    custody: r.custody,
                    currency: r.currency,
                    amount: r.amount,
                    session_id: r.session_id,
                    currency_purchase_id: r.currency_purchase_id,
                    related_operation_id: r.entry_related_operation_id,
                });
            }

            return res.json({
                companyId: scopedCompanyId,
                custody,
                total,
                limit,
                offset,
                operations: [...byOp.values()],
            });
        } catch (err) {
            return serviceErrorResponse(res, err);
        }
    });

    /** Control mensual: saldo inicial + ingresos − egresos = saldo esperado. */
    app.get('/api/cash-company/v1/period-summary', authenticate, (req, res) => {
        try {
            return res.json(getCashPeriodSummary({ db, user: req.user, companyId: req.query.companyId, custody: req.query.custody, period: req.query.period, startDate: req.query.startDate, endDate: req.query.endDate }));
        } catch (err) { return serviceErrorResponse(res, err); }
    });

    /** Registra ingreso extra/inyección, gasto/inversión o compra de divisas. */
    app.post('/api/cash-company/v1/operations', authenticate, (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            return res.status(201).json(registerCashOperation({ db, user: req.user, ...body }));
        } catch (err) { return serviceErrorResponse(res, err); }
    });

    /** Ajuste absoluto de saldo, permitido únicamente al dueño y auditable en el ledger. */
    app.post('/api/cash-company/v1/adjustments', authenticate, (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            return res.status(201).json(adjustCashBalance({ db, user: req.user, ...body }));
        } catch (err) { return serviceErrorResponse(res, err); }
    });

    /** Guarda el efectivo real contado y la diferencia del mes por cada bolsa. */
    app.post('/api/cash-company/v1/reconciliations', authenticate, (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            return res.status(201).json({ reconciliations: recordCashReconciliation({ db, user: req.user, ...body }) });
        } catch (err) { return serviceErrorResponse(res, err); }
    });

    /**
     * POST /api/cash-company/v1/transfers
     * body: { companyId, sourceAccountId, destinationAccountId, currency, amount, effectiveAt, reason, idempotencyKey }
     *
     * Traspaso atómico entre fondos con débito/crédito enlazados, validación de
     * empresa/moneda/saldo e idempotencia. El dueño puede ambos sentidos; el
     * administrador solo puede mover desde Fondo administración hacia Tesorería.
     */
    app.post('/api/cash-company/v1/transfers', authenticate, (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const result = transferCashCustody({
                db,
                user: req.user,
                companyId: body.companyId,
                sourceAccountId: body.sourceAccountId,
                destinationAccountId: body.destinationAccountId,
                currency: body.currency,
                amount: body.amount,
                effectiveAt: body.effectiveAt,
                reason: body.reason,
                idempotencyKey: body.idempotencyKey,
            });
            return res.json(result);
        } catch (err) {
            return serviceErrorResponse(res, err);
        }
    });

    app.post('/api/cash-company/v1/fx-requests', authenticate, (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            return res.status(201).json(createFxRequest({ db, user: req.user, ...body }));
        } catch (err) {
            return serviceErrorResponse(res, err);
        }
    });

    app.get('/api/cash-company/v1/fx-requests', authenticate, (req, res) => {
        try {
            const requests = listFxRequests({ db, user: req.user, companyId: req.query.companyId, status: req.query.status, sessionId: req.query.sessionId });
            return res.json({ companyId: Number(req.query.companyId), requests });
        } catch (err) {
            return serviceErrorResponse(res, err);
        }
    });

    app.post('/api/cash-company/v1/fx-requests/:id/attest', authenticate, (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            return res.json(attestFxFunding({ db, user: req.user, requestId: Number(req.params.id), ...body }));
        } catch (err) {
            return serviceErrorResponse(res, err);
        }
    });

    app.post('/api/cash-company/v1/fx-requests/:id/approve', authenticate, (req, res) => {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            return res.json(approveFxRequest({ db, user: req.user, requestId: Number(req.params.id), ...body }));
        } catch (err) {
            return serviceErrorResponse(res, err);
        }
    });
};