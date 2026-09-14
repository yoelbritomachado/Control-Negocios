/**
 * EXCEL-12 — Gamificación + Bonos por hitos.
 *
 * Hitos (configurables en settings):
 *   - SELLER_BONUS_THRESHOLD (30000): ventas CUP acumuladas en el DÍA → bonus.
 *   - SELLER_BONUS_AMOUNT    (1000): monto del bonus sumado al salario del vendedor.
 *   - ADMIN_BONUS_THRESHOLD  (40000): salario CUP acumulado en el MES → bonus.
 *   - ADMIN_BONUS_AMOUNT     (5000): monto del bonus del admin.
 *
 * Tabla bonuses (migración idempotente): id, user_id, type, threshold, amount,
 * achieved_at, applied_to_wage_id (NULL hasta que se consolide en pago de salario),
 * period y session/day scope para no repetir el mismo hito.
 *
 * Post-venta: al crear una venta el servidor llama a checkBonusesAfterSale() y
 * devuelve flags (bonus_awarded, bonus_progress) en la respuesta para que el
 * cliente dispare la celebración. También hay GET /api/bonuses/status (progreso
 * actual del usuario: acumulado, umbral, % barra — verificación al abrir la app)
 * y endpoints de settings para el panel de admin.
 *
 * Al alcanzar un hito: se registra el bonus en `bonuses` y se suma al salario
 * acumulado del usuario reusando el patrón wage: los sesiones/salarios existentes
 * no se tocan; el bonus queda aplicable vía wage_payments (applied_to_wage_id NULL
 * hasta consolidarse) y se expone en /api/wages vía bonuses_earned. Para que el
 * dinero sea real e inmediato creamos además un wage_payment 'pending'
 * (source='bonus') que entra al flujo normal de pago de salarios.
 */

module.exports = function routesBonuses({ db, app, logError, authenticate, checkAdmin }) {

    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

    // --- Migración idempotente ---
    try {
        db.exec(`CREATE TABLE IF NOT EXISTS bonuses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            type TEXT NOT NULL,              -- 'seller_sales_day' | 'admin_wage_month'
            threshold REAL NOT NULL,
            amount REAL NOT NULL,
            period TEXT NOT NULL,            -- YYYY-MM
            day TEXT,                        -- YYYY-MM-DD (scope del hito de vendedor)
            achieved_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            applied_to_wage_id INTEGER,
            FOREIGN KEY(user_id) REFERENCES users(id)
        )`);
        console.log("Migración EXCEL-12: tabla bonuses verificada/creada");
    } catch (e) { console.warn("Migración EXCEL-12 (bonuses):", e.message); }

    // --- Settings con defaults ---
    const BONUS_SETTINGS = [
        { key: 'SELLER_BONUS_THRESHOLD', def: 30000 },
        { key: 'SELLER_BONUS_AMOUNT', def: 1000 },
        { key: 'ADMIN_BONUS_THRESHOLD', def: 40000 },
        { key: 'ADMIN_BONUS_AMOUNT', def: 5000 },
    ];
    const getBonusSetting = (key) => {
        const def = BONUS_SETTINGS.find(s => s.key === key)?.def ?? 0;
        const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
        const v = parseFloat(row?.value);
        return Number.isFinite(v) && v > 0 ? v : def;
    };
    const getBonusSettings = () => {
        const out = {};
        BONUS_SETTINGS.forEach(s => { out[s.key] = getBonusSetting(s.key); });
        return out;
    };

    // Salario acumulado del usuario en el mes (patrón wage: wage_payments pagados/pending
    // + bonuses previos + wage_amount de sesiones del mes, sin doble contabilizar bonus)
    const wageEarnedInMonth = (userId, period) => {
        const [y, m] = period.split('-').map(Number);
        const startIso = new Date(y, m - 1, 1).toISOString();
        const endIso = new Date(y, m, 0, 23, 59, 59, 999).toISOString();
        let sessionsWage = 0;
        try {
            const r = db.prepare(`
                SELECT COALESCE(SUM(ss.wage_amount), 0) AS t
                FROM sales_sessions ss
                WHERE ss.user_id = ? AND ss.start_time >= ? AND ss.start_time <= ?
            `).get(userId, startIso, endIso);
            sessionsWage = r?.t || 0;
        } catch (_) {}
        let bonusTotal = 0;
        try {
            const r = db.prepare(`
                SELECT COALESCE(SUM(amount), 0) AS t FROM bonuses
                WHERE user_id = ? AND period = ?
            `).get(userId, period);
            bonusTotal = r?.t || 0;
        } catch (_) {}
        return r2(sessionsWage + bonusTotal);
    };

    // Ventas CUP del usuario en el día (todas sus ventas, cualquier método de pago)
    const salesOfUserToday = (userId, dayIso) => {
        try {
            const r = db.prepare(`
                SELECT COALESCE(SUM(total), 0) AS t FROM sales
                WHERE user_id = ? AND date >= ? AND date <= ?
            `).get(userId, dayIso + 'T00:00:00.000Z', dayIso + 'T23:59:59.999Z');
            return r?.t || 0;
        } catch (_) { return 0; }
    };

    // ¿Ya existe un bonus de este tipo para el scope (usuario, tipo, período, día)?
    const bonusAlreadyGiven = (userId, type, period, day) =>
        !!db.prepare(`SELECT id FROM bonuses WHERE user_id = ? AND type = ? AND period = ? AND ${day ? 'day = ?' : 'day IS NULL'}`)
            .get(...(day ? [userId, type, period, day] : [userId, type, period]));

    const insertBonus = (userId, type, threshold, amount, period, day) => {
        const info = db.prepare(`
            INSERT INTO bonuses (user_id, type, threshold, amount, period, day, achieved_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(userId, type, threshold, amount, period, day, new Date().toISOString());
        return info.lastInsertRowid;
    };

    /**
     * Chequeo post-venta. Llamado desde el flujo de venta (index.js después de
     * crear la venta). Solo evalúa hitos de VENDEDOR (ventas del día).
     * Devuelve flags para la respuesta HTTP.
     */
    function checkBonusesAfterSale(userId, inventoryId) {
        const now = new Date();
        const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const day = now.toISOString().slice(0, 10);
        const s = getBonusSettings();
        const result = { bonus_awarded: false, bonus_amount: 0, bonus_type: null, bonus_progress: getProgress(userId, period) };

        const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId);
        if (!user) return result;

        const achieved = salesOfUserToday(userId, day);
        const threshold = s.SELLER_BONUS_THRESHOLD;

        result.bonus_progress = {
            ...result.bonus_progress,
            seller: {
                accumulated: r2(achieved),
                threshold,
                percent: threshold > 0 ? Math.min(100, Math.round((achieved / threshold) * 100)) : 0,
                achieved: achieved >= threshold
            }
        };

        if (achieved >= threshold && !bonusAlreadyGiven(userId, 'seller_sales_day', period, day)) {
            const amount = s.SELLER_BONUS_AMOUNT;
            const bonusId = insertBonus(userId, 'seller_sales_day', threshold, amount, period, day);
            // Sumar al salario acumulado: wage_payment pending con source='bonus'
            try {
                db.prepare(`
                    INSERT INTO wage_payments (user_id, session_id, amount, payment_method, status, requested_at, notes, source)
                    VALUES (?, NULL, ?, 'cash', 'pending', ?, ?, 'bonus')
                `).run(userId, amount, new Date().toISOString(), `Bonus EXCEL-12: ventas ${r2(achieved)}/${threshold} del ${day}`);
            } catch (e) { console.warn("EXCEL-12 wage_payment bonus:", e.message); }
            result.bonus_awarded = true;
            result.bonus_amount = amount;
            result.bonus_type = 'seller_sales_day';
            result.bonus_id = bonusId;
        }
        return result;
    }

    /**
     * Progreso actual del usuario (GET /api/bonuses/status): acumulado, umbral, % barra.
     * Verificación de hitos también al abrir la app (no solo al vender).
     */
    function getProgress(userId, period) {
        const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId);
        if (!user) return { role: null, seller: null, admin: null };
        const s = getBonusSettings();
        const role = (user.role || '').toLowerCase();
        const out = { role, seller: null, admin: null, bonus_history: [] };

        // Vendedor: ventas del día
        const now = new Date();
        const day = now.toISOString().slice(0, 10);
        const sales = salesOfUserToday(userId, day);
        out.seller = {
            accumulated: r2(sales),
            threshold: s.SELLER_BONUS_THRESHOLD,
            amount: s.SELLER_BONUS_AMOUNT,
            percent: s.SELLER_BONUS_THRESHOLD > 0 ? Math.min(100, Math.round((sales / s.SELLER_BONUS_THRESHOLD) * 100)) : 0,
            achieved: sales >= s.SELLER_BONUS_THRESHOLD,
            already_awarded: bonusAlreadyGiven(userId, 'seller_sales_day', period, day)
        };
        // Admin: salario acumulado del mes
        if (role === 'admin' || role === 'owner') {
            const wage = wageEarnedInMonth(userId, period);
            out.admin = {
                accumulated: wage,
                threshold: s.ADMIN_BONUS_THRESHOLD,
                amount: s.ADMIN_BONUS_AMOUNT,
                percent: s.ADMIN_BONUS_THRESHOLD > 0 ? Math.min(100, Math.round((wage / s.ADMIN_BONUS_THRESHOLD) * 100)) : 0,
                achieved: wage >= s.ADMIN_BONUS_THRESHOLD,
                already_awarded: bonusAlreadyGiven(userId, 'admin_wage_month', period, null)
            };
            // Al abrir la app también puede ganar el hito admin
            if (out.admin.achieved && !out.admin.already_awarded) {
                insertBonus(userId, 'admin_wage_month', out.admin.threshold, out.admin.amount, period, null);
                try {
                    db.prepare(`
                        INSERT INTO wage_payments (user_id, session_id, amount, payment_method, status, requested_at, notes, source)
                        VALUES (?, NULL, ?, 'cash', 'pending', ?, ?, 'bonus')
                    `).run(userId, out.admin.amount, new Date().toISOString(), `Bonus EXCEL-12: salario mes ${r2(wage)}/${out.admin.threshold}`);
                } catch (e) { console.warn("EXCEL-12 wage_payment bonus admin:", e.message); }
                out.admin.awarded_now = true;
                out.admin.already_awarded = true;
            }
        }
        try {
            out.bonus_history = db.prepare(
                'SELECT id, type, threshold, amount, period, day, achieved_at, applied_to_wage_id FROM bonuses WHERE user_id = ? ORDER BY achieved_at DESC LIMIT 20'
            ).all(userId);
        } catch (_) {}
        return out;
    }

    // --- Endpoints ---

    // Chequeo post-venta manual (por si el hook en /api/sales no cubre algún flujo)
    app.post('/api/bonuses/check', authenticate, (req, res) => {
        try {
            const userId = req.user?.id;
            const result = checkBonusesAfterSale(userId, req.body?.inventoryId || null);
            res.json({ success: true, ...result });
        } catch (e) {
            logError("Bonuses Check", e);
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/bonuses/status', authenticate, (req, res) => {
        try {
            const userId = req.user?.id;
            const now = new Date();
            const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            res.json({ success: true, period, ...getProgress(userId, period) });
        } catch (e) {
            logError("Bonuses Status", e);
            res.status(500).json({ error: e.message });
        }
    });

    // Panel de admin: ver y editar los 4 settings
    app.get('/api/bonuses/settings', checkAdmin, (req, res) => {
        try { res.json({ success: true, settings: getBonusSettings() }); }
        catch (e) { logError("Bonuses Settings Get", e); res.status(500).json({ error: e.message }); }
    });

    app.put('/api/bonuses/settings', checkAdmin, (req, res) => {
        try {
            const allowed = BONUS_SETTINGS.map(s => s.key);
            const updates = req.body?.settings || {};
            const applied = {};
            for (const key of allowed) {
                if (updates[key] === undefined) continue;
                const v = parseFloat(updates[key]);
                if (!Number.isFinite(v) || v < 0) continue;
                const rounded = r2(v);
                const existing = db.prepare('SELECT key FROM settings WHERE key = ?').get(key);
                if (existing) db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(rounded, key);
                else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, rounded);
                applied[key] = rounded;
            }
            res.json({ success: true, applied, settings: getBonusSettings() });
        } catch (e) {
            logError("Bonuses Settings Put", e);
            res.status(500).json({ error: e.message });
        }
    });

    // Exponer el hook para index.js (post-venta)
    app.excelBonusesAfterSale = checkBonusesAfterSale;
};
