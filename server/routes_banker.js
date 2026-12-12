// --- EXCEL-10: Entrega de Divisas a banquero (custodio) ---
//
// Negocio: el admin acumula USD (divisas compradas en los quioscos, bolsa USD de
// Control de Efectivo). Al llegar a un umbral configurable (settings BANKER_THRESHOLD,
// default 1000) entrega el dinero a un banquero/custodio que lo protege FUERA del país.
//
// Dos saldos:
// - USD en caja del admin: bolsa USD de Control de Efectivo. computeBags (index.js) la
//   calcula como SUM(currency_purchases.amount_divisas WHERE currency='USD', histórico)
//   − pagos al admin en USD (wage_payments source='admin_period' status='paid'
//   currency='usd'). Al no poder tocar index.js (solo el require de este módulo),
//   replicamos EXACTAMENTE esa fórmula acá y sumamos el tercer egreso del mismo patrón:
//   las entregas al banquero (banker_deliveries), igual que EXCEL-09 descontó sus pagos.
//   Así el arqueo cuadra: Compras USD − Admin USD − Banquero USD = USD disponible.
// - USD en custodia del banquero: SUM(banker_deliveries.amount_usd). Solo entra dinero
//   (entregas); las devoluciones del banquero quedan para un Excel futuro.
//
// Gate: requireAdmin ve summary/historial; SOLO el DUEÑO (role='owner') confirma
// entregas (requireOwner, mismo patrón que routes_admin_period.js).

module.exports = function routesBanker({ db, app, logError, authenticate, requireAdmin }) {

    // --- Migración idempotente: tabla banker_deliveries ---
    try {
        db.exec(`CREATE TABLE IF NOT EXISTS banker_deliveries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            amount_usd REAL NOT NULL,
            delivered_by INTEGER,
            received_by TEXT,
            note TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);
    } catch (e) { console.warn("Migración EXCEL-10 (banker_deliveries):", e.message); }

    // FIX 2026-11-30: las devoluciones del banquero ya existen (antes "quedaban
    // para un Excel futuro"). Se marcan con kind='return' y amount_usd NEGATIVO,
    // así SUM(amount_usd) baja la custodia y sube el USD disponible en caja sin
    // tocar las dos fórmulas que ya estaban validadas.
    try {
        const cols = db.prepare("PRAGMA table_info(banker_deliveries)").all().map(c => c.name);
        if (!cols.includes('kind')) {
            db.exec("ALTER TABLE banker_deliveries ADD COLUMN kind TEXT DEFAULT 'delivery'");
            console.log("Migración EXCEL-10b: columna kind agregada a banker_deliveries");
        }
    } catch (e) { console.warn("Migración EXCEL-10b (kind):", e.message); }

    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

    const getSettingNum = (key, fallback) => {
        try {
            const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
            if (!row) return fallback;
            const v = parseFloat(row.value);
            return Number.isFinite(v) ? v : fallback;
        } catch (e) { return fallback; }
    };

    // --- Bolsa USD de caja (misma fórmula que computeBags de Control de Efectivo) ---
    function computeUsdBag() {
        // Ingreso: divisas USD compradas (histórico, sin scope de sede — consolidado)
        const compras = db.prepare(
            "SELECT COALESCE(SUM(amount_divisas), 0) AS t FROM currency_purchases WHERE currency = 'USD'"
        ).get()?.t || 0;
        // Egreso 1: pagos al administrador pagados en USD (EXCEL-09)
        let adminUsd = 0;
        try {
            adminUsd = db.prepare(`
                SELECT COALESCE(SUM(amount), 0) AS t FROM wage_payments
                WHERE source = 'admin_period' AND status = 'paid' AND currency = 'usd'
            `).get()?.t || 0;
        } catch (e) { /* wage_payments aún sin columnas EXCEL-09: 0 */ }
        // Egreso 2 (nuevo EXCEL-10): entregas al banquero
        const entregado = db.prepare(
            'SELECT COALESCE(SUM(amount_usd), 0) AS t FROM banker_deliveries'
        ).get()?.t || 0;
        return { compras: r2(compras), admin_usd: r2(adminUsd), entregado_banquero: r2(entregado) };
    }

    // USD disponible en caja = compras − admin − banquero (patrón computeBags: usd.saldo)
    const usdInCash = () => {
        const b = computeUsdBag();
        return { ...b, saldo: r2(b.compras - b.admin_usd - b.entregado_banquero) };
    };

    // Solo DUEÑO confirma entregas (mismo patrón que routes_admin_period.js)
    const requireOwner = (req, res, next) => {
        if (req.user.role !== 'owner') {
            return res.status(403).json({ error: 'Solo el Dueño puede entregar dinero al banquero.' });
        }
        next();
    };

    // ==========================================================================
    // GET /api/banker/summary — saldos + umbral
    // ==========================================================================
    // Saldo de la banca: EXCLUSIVO del Dueño (regla 13: el administrador no debe
    // conocer el total en custodia; solo su propia bolsa USD en caja).
    app.get('/api/banker/summary', authenticate, requireOwner, (req, res) => {
        try {
            const bag = usdInCash();
            const custody = db.prepare(
                'SELECT COALESCE(SUM(amount_usd), 0) AS t FROM banker_deliveries'
            ).get()?.t || 0;
            const threshold = getSettingNum('BANKER_THRESHOLD', 1000);
            res.json({
                success: true,
                usd_cash: bag.saldo,
                usd_cash_detail: bag,
                banker_custody: r2(custody),
                threshold,
                should_deliver: bag.saldo >= threshold
            });
        } catch (e) {
            logError("GET /api/banker/summary", e);
            res.status(500).json({ error: e.message });
        }
    });

    // ==========================================================================
    // GET /api/banker/my-summary — lo único que ve el administrador: su bolsa USD
    // en caja y el umbral de entrega. NUNCA el saldo acumulado de la banca.
    // ==========================================================================
    app.get('/api/banker/my-summary', authenticate, requireAdmin, (req, res) => {
        try {
            const bag = usdInCash();
            const threshold = getSettingNum('BANKER_THRESHOLD', 1000);
            const { entregado_banquero, ...bagSeguro } = bag; // el acumulado en banca no viaja al admin
            res.json({
                success: true,
                usd_cash: bag.saldo,
                usd_cash_detail: bagSeguro,
                threshold,
                should_deliver: bag.saldo >= threshold,
                custody_visible: false
            });
        } catch (e) {
            logError("GET /api/banker/my-summary", e);
            res.status(500).json({ error: e.message });
        }
    });

    // ==========================================================================
    // GET /api/banker/deliveries?from&to — historial con filtros por fecha
    // Historial completo de custodia: EXCLUSIVO del Dueño (revela el saldo acumulado).
    // ==========================================================================
    app.get('/api/banker/deliveries', authenticate, requireOwner, (req, res) => {
        try {
            const { from, to } = req.query;
            const dateOk = (s) => s && /^\d{4}-\d{2}-\d{2}$/.test(s);
            let rows;
            if (dateOk(from) && dateOk(to) && from <= to) {
                rows = db.prepare(`
                    SELECT bd.*, u.username AS delivered_by_name
                    FROM banker_deliveries bd
                    LEFT JOIN users u ON u.id = bd.delivered_by
                    WHERE bd.date >= ? AND bd.date <= ?
                    ORDER BY bd.date DESC, bd.id DESC
                `).all(from, to);
            } else if (dateOk(from)) {
                rows = db.prepare(`
                    SELECT bd.*, u.username AS delivered_by_name
                    FROM banker_deliveries bd
                    LEFT JOIN users u ON u.id = bd.delivered_by
                    WHERE bd.date >= ?
                    ORDER BY bd.date DESC, bd.id DESC
                `).all(from);
            } else if (dateOk(to)) {
                rows = db.prepare(`
                    SELECT bd.*, u.username AS delivered_by_name
                    FROM banker_deliveries bd
                    LEFT JOIN users u ON u.id = bd.delivered_by
                    WHERE bd.date <= ?
                    ORDER BY bd.date DESC, bd.id DESC
                `).all(to);
            } else {
                rows = db.prepare(`
                    SELECT bd.*, u.username AS delivered_by_name
                    FROM banker_deliveries bd
                    LEFT JOIN users u ON u.id = bd.delivered_by
                    ORDER BY bd.date DESC, bd.id DESC
                    LIMIT 500
                `).all();
            }
            res.json({ success: true, deliveries: rows.map(x => ({ ...x, amount_usd: r2(x.amount_usd) })) });
        } catch (e) {
            logError("GET /api/banker/deliveries", e);
            res.status(500).json({ error: e.message });
        }
    });

    // ==========================================================================
    // POST /api/banker/deliveries — el DUEÑO entrega USD al banquero (transaccional)
    // Valida monto ≤ USD disponible en caja (server-side, nunca confiar en el cliente),
    // inserta la entrega (que por construcción descuenta de la bolsa USD: computeUsdBag
    // resta banker_deliveries igual que computeBags resta los egresos).
    // ==========================================================================
    app.post('/api/banker/deliveries', authenticate, requireOwner, (req, res) => {
        try {
            const { amount_usd, received_by, note } = req.body || {};
            const amount = Number(amount_usd);
            if (!Number.isFinite(amount) || amount <= 0) {
                return res.status(400).json({ error: 'Monto inválido: indicá cuánto USD entregás.' });
            }
            const amountR = r2(amount);
            if (amountR <= 0) {
                return res.status(400).json({ error: 'Monto inválido: indicá cuánto USD entregás.' });
            }
            const receivedBy = String(received_by || '').trim();
            if (!receivedBy) {
                return res.status(400).json({ error: 'Indicá a qué banquero le entregás el dinero.' });
            }
            const noteTrim = String(note || '').trim() || null;

            // Fecha del día (YYYY-MM-DD, misma convención que el resto del sistema)
            const now = new Date();
            const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

            // Transaccional: validación + inserción atómica (evita doble entrega concurrente)
            let deliveryId;
            const tx = db.transaction(() => {
                const bag = usdInCash();
                if (amountR > bag.saldo) {
                    const err = new Error(
                        `No hay suficiente USD en caja: disponible ${bag.saldo} USD, pediste ${amountR} USD.`
                    );
                    err.clientMessage = err.message;
                    throw err;
                }
                const info = db.prepare(`
                    INSERT INTO banker_deliveries (date, amount_usd, delivered_by, received_by, note)
                    VALUES (?, ?, ?, ?, ?)
                `).run(date, amountR, req.user.id, receivedBy, noteTrim);
                deliveryId = info.lastInsertRowid;
            });
            try {
                tx();
            } catch (txErr) {
                if (txErr.clientMessage) {
                    return res.status(400).json({ error: txErr.clientMessage });
                }
                throw txErr;
            }

            const bag = usdInCash();
            const row = db.prepare(`
                SELECT bd.*, u.username AS delivered_by_name
                FROM banker_deliveries bd LEFT JOIN users u ON u.id = bd.delivered_by
                WHERE bd.id = ?
            `).get(deliveryId);

            res.json({
                success: true,
                message: `Entrega de ${amountR} USD a ${receivedBy} registrada.`,
                delivery: row,
                usd_cash: bag.saldo
            });
        } catch (e) {
            logError("POST /api/banker/deliveries", e);
            res.status(500).json({ error: e.message });
        }
    });

    // Mensaje correcto para devoluciones (el de entregas decía "entregar dinero").
    const requireReturnsOwner = (req, res, next) => {
        if (req.user.role !== 'owner') {
            return res.status(403).json({ error: 'Solo el Dueño puede registrar devoluciones del banquero.' });
        }
        next();
    };

    // ==========================================================================
    // POST /api/banker/returns — el banquero DEVUELVE USD a la caja
    // Inverso exacto de la entrega: amount_usd negativo → baja la custodia y
    // sube el USD disponible en caja (las dos fórmulas suman/restan amount_usd).
    // Solo el DUEÑO puede registrarla.
    // ==========================================================================
    app.post('/api/banker/returns', authenticate, requireReturnsOwner, (req, res) => {
        try {
            const { amount_usd, bank_name, note } = req.body || {};
            const amount = Number(amount_usd);
            if (!Number.isFinite(amount) || amount <= 0) {
                return res.status(400).json({ error: 'Monto inválido: indicá cuánto USD devuelve el banquero.' });
            }
            const amountR = r2(amount);
            if (amountR <= 0) {
                return res.status(400).json({ error: 'Monto inválido: indicá cuánto USD devuelve el banquero.' });
            }
            const bank = String(bank_name || '').trim() || 'Banquero';
            const noteTrim = String(note || '').trim() || null;

            const now = new Date();
            const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

            let returnId;
            const tx = db.transaction(() => {
                const custody = db.prepare(
                    'SELECT COALESCE(SUM(amount_usd), 0) AS t FROM banker_deliveries'
                ).get()?.t || 0;
                const custodyR = r2(custody);
                if (amountR > custodyR) {
                    const err = new Error(
                        `El banquero solo tiene ${custodyR} USD en custodia; pediste devolver ${amountR} USD.`
                    );
                    err.clientMessage = err.message;
                    throw err;
                }
                const info = db.prepare(`
                    INSERT INTO banker_deliveries (date, amount_usd, delivered_by, received_by, note, kind)
                    VALUES (?, ?, ?, ?, ?, 'return')
                `).run(date, -amountR, req.user.id, bank, noteTrim);
                returnId = info.lastInsertRowid;
            });
            try {
                tx();
            } catch (txErr) {
                if (txErr.clientMessage) {
                    return res.status(400).json({ error: txErr.clientMessage });
                }
                throw txErr;
            }

            const bag = usdInCash();
            const custody = db.prepare(
                'SELECT COALESCE(SUM(amount_usd), 0) AS t FROM banker_deliveries'
            ).get()?.t || 0;
            const row = db.prepare(`
                SELECT bd.*, u.username AS delivered_by_name
                FROM banker_deliveries bd LEFT JOIN users u ON u.id = bd.delivered_by
                WHERE bd.id = ?
            `).get(returnId);

            res.json({
                success: true,
                message: `Devolución de ${amountR} USD de ${bank} registrada.`,
                delivery: row,
                usd_cash: bag.saldo,
                banker_custody: r2(custody)
            });
        } catch (e) {
            logError("POST /api/banker/returns", e);
            res.status(500).json({ error: e.message });
        }
    });
};
