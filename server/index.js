const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const Database = require('better-sqlite3');
const archiver = require('archiver');
const nodemailer = require('nodemailer');
const sharp = require('sharp');
const crypto = require('crypto');
const { initCashCompanyLedgerSchema } = require('./cash_company_ledger_schema');

// Logger global de errores
const logError = (context, error) => {
    try {
        const errorLog = `[${new Date().toISOString()}] ${context}: ${error.message}\nStack: ${error.stack}\n\n`;
        fs.appendFileSync(path.join(__dirname, 'error.log'), errorLog);
        writeAppLog('ERROR', context, error.message, { stack: error.stack });
    } catch (_) {}
    console.error(`❌ [${context}]`, error);
};

const app = express();
const port = process.env.PORT || 3002;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'yoelbritomachado@gmail.com';

// Database path - use Railway's persistent storage or local
// DB_PATH: override para tests (NUNCA apuntar tests a la DB de producción)
const dbPath = process.env.DB_PATH
    ? process.env.DB_PATH
    : process.env.RAILWAY_VOLUME_MOUNT_PATH
    ? path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'inventory.db')
    : path.join(__dirname, 'inventory.db');

// Ensure directories exist
const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
const backupDir = process.env.BACKUP_DIR || path.join(__dirname, 'backups');
const logsDir = process.env.LOGS_DIR || path.join(__dirname, 'logs');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });

// Sistema de Logging Unificado (Backend & Frontend) - EVENT LOG v2 (2026-09-22)
// Formato JSON-lines: {ts, level, ctx, msg, cid, session, user, path, details}
// Rotacion: app.log > 5MB -> app-AAAA-MM-DD-HH-MM-SS.log (se purgan rotados > 30 dias)
const LOG_MAX_BYTES = 5 * 1024 * 1024;
const rotateAppLogIfNeeded = () => {
    try {
        const p = path.join(logsDir, 'app.log');
        if (!fs.existsSync(p)) return;
        if (fs.statSync(p).size < LOG_MAX_BYTES) return;
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        fs.renameSync(p, path.join(logsDir, 'app-' + stamp + '.log'));
        const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
        for (const f of fs.readdirSync(logsDir)) {
            if (/^app-\d{4}-\d{2}-\d{2}/.test(f)) {
                const fp = path.join(logsDir, f);
                try { if (fs.statSync(fp).mtimeMs < cutoff) fs.unlinkSync(fp); } catch (_) {}
            }
        }
    } catch (_) {}
};
const writeAppLog = (level, context, message, details = null) => {
    try {
        rotateAppLogIfNeeded();
        const d = (details && typeof details === 'object') ? details
            : (details != null ? { raw: String(details) } : {});
        const { cid = null, session = null, user = null, path: reqPath = null, ...rest } = d;
        const entry = {
            ts: new Date().toISOString(),
            level: String(level || 'info').toUpperCase(),
            ctx: String(context || 'APP'),
            msg: typeof message === 'string' ? message : JSON.stringify(message),
            cid: cid, session: session, user: user, path: reqPath,
            details: rest
        };
        fs.appendFileSync(path.join(logsDir, 'app.log'), JSON.stringify(entry) + '\n');
    } catch (_) {}
};

// Initialize Database FIRST (before any middleware that uses it)
const db = new Database(dbPath);
console.log('Database initialized at:', dbPath);

// FONDO DE VENDEDORA (reglas §18/§25): esquema idempotente en cada arranque.
try {
    const { ensureFundSchema } = require('./fund_schema');
    ensureFundSchema(db);
} catch (e) { console.warn('ensureFundSchema:', e.message); }
try {
    const { ensureDivisasAuditSchema } = require('./divisas_audit');
    ensureDivisasAuditSchema(db);
} catch (e) { console.warn('ensureDivisasAuditSchema:', e.message); }

// FIX 2026-12-01: `products.quantity` es un espejo legado del stock real, que vive
// por sede en `product_inventory`. Las ventas solo tocaban product_inventory, así
// que el espejo se quedaba congelado y divergía (29 productos al momento del fix).
// Estas dos funciones son la única forma correcta de mantenerlo: RECALCULAR, no
// incrementar sobre un valor que puede estar viejo.
function recalcProductQty(productId) {
    try {
        db.prepare(`UPDATE products SET quantity = (
            SELECT COALESCE(SUM(quantity), 0) FROM product_inventory WHERE product_id = ?
        ) WHERE id = ?`).run(productId, productId);
    } catch (e) { console.warn('recalcProductQty:', e.message); }
}
function recalcAllProductQty() {
    try {
        // FIX QA-15: solo tocar filas cuyo espejo realmente cambió. Antes el UPDATE masivo
        // disparaba el trigger trg_products_updated_at en TODOS los productos en cada
        // arranque, así que /api/products/sync devolvía el catálogo completo (1810) tras
        // cada reinicio y el delta-sync (POS offline) quedaba inútil.
        db.exec(`UPDATE products SET quantity = (
            SELECT COALESCE(SUM(quantity), 0) FROM product_inventory WHERE product_id = products.id
        ) WHERE quantity IS NOT (
            SELECT COALESCE(SUM(quantity), 0) FROM product_inventory WHERE product_id = products.id
        )`);
    } catch (e) { console.warn('recalcAllProductQty:', e.message); }
}

// NEXUS persistence: fuente real para la vista /nexus.
db.exec(`
  CREATE TABLE IF NOT EXISTS nexus_nodes (
    id TEXT PRIMARY KEY, company_id INTEGER DEFAULT 1, type TEXT NOT NULL,
    name TEXT NOT NULL, status TEXT DEFAULT 'online', description TEXT DEFAULT '',
    metrics TEXT DEFAULT '{}', parent_id TEXT, parent_ids TEXT DEFAULT '[]', children TEXT DEFAULT '[]',
    position_x REAL DEFAULT 0, position_y REAL DEFAULT 0, archived_at TEXT,
    archived_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS nexus_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, node_id TEXT NOT NULL, action TEXT NOT NULL,
    actor_user_id INTEGER, payload TEXT DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);
try { db.exec("ALTER TABLE nexus_nodes ADD COLUMN parent_ids TEXT DEFAULT '[]'"); } catch (e) {}
try { db.exec("ALTER TABLE nexus_nodes ADD COLUMN is_manual INTEGER DEFAULT 0"); } catch (e) {} // FIX NEXUS-DUP 2026-09-27

// CICLO DE VIDA NEXUS 2026-09-27: lista interna de nodos eliminados (tombstones).
// El sync respeta esta tabla: un node_id aquí presente no se regenera jamás.
db.exec(`
  CREATE TABLE IF NOT EXISTS nexus_deleted_nodes (
    node_id TEXT PRIMARY KEY,
    node_type TEXT,
    label TEXT,
    snapshot_json TEXT,
    deleted_at TEXT DEFAULT (datetime('now','localtime')),
    deleted_by INTEGER,
    previous_state TEXT DEFAULT 'archived'
  );
`);

// KANB-E: Solicitudes de pago de salario por período (vendedor sugiere, admin aprueba)
db.exec(`
  CREATE TABLE IF NOT EXISTS wage_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id INTEGER NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    notes TEXT DEFAULT '',
    status TEXT DEFAULT 'pending',
    reviewed_by INTEGER,
    reviewed_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

// --- MIGRACIÓN FASE A: Control de Efectivo REAL híbrido (por negocio MCH / M&R) ---
// Idempotente: se ejecuta al arranque; si la columna/row ya existe, no hace nada.
const BUSINESS_VALUES = ['MCH', 'M&R'];
// PUENTE DETERMINISTA (Yoe 14/09): BUSINESS_VALUES se amplía dinámicamente
// con un código por cada empresa real no-default (ej: "Leo" → LEO).
const { getAllowedBusinesses, ensureCompanyForNode, normalizeBusinessCode, repairBacklog } = require('./company_bridge');
const allowedBusinesses = () => { try { return getAllowedBusinesses(); } catch (_) { return BUSINESS_VALUES; } };

// Mapa sede → negocio: sedes MCH históricas → MCH; M&R → M&R.
// alm (Almacén MCH) → MCH, alm_mr (Almacén M&R) → M&R.
const DEFAULT_BUSINESS_BY_INVENTORY = {
    'mr1': 'M&R',
    'mr2': 'M&R',
    'alm_mr': 'M&R',
    // Alias usados por el Centro de Importación (makeInventoryId normaliza el
    // nombre de la sede origen). Si el nombre empieza por MR → M&R.
    'mr_almacen': 'M&R',
    'mr_kiosco_1': 'M&R',
    'mr_kiosco_2': 'M&R',
    'mr_kiosco_3': 'M&R',
    'mr_kiosco_4': 'M&R'
};
const businessOfInventory = (invId) => {
    if (!invId) return 'MCH';                       // sin sede → MCH (histórico)
    const key = String(invId);
    if (DEFAULT_BUSINESS_BY_INVENTORY[key]) return DEFAULT_BUSINESS_BY_INVENTORY[key];
    if (key === 'alm') return 'MCH';                // Almacén MCH
    if (key === '1.0') return 'MCH';                // sesiones sin sede (import histórico)
    return 'MCH';                                   // mch1/mch2/cualquier sede MCH → MCH
};
const isValidBusiness = (b) => allowedBusinesses().includes(String(b));
// Regla dura del negocio: el ALMACÉN no vende. No tiene POS, solo entradas, compras y traslados.
const WAREHOUSE_INVENTORY_IDS = new Set(['almacen', 'alm', 'alm_mr', 'mr_almacen', 'mr_almacen_1']);
const isWarehouseInventory = (invId) => {
    if (!invId) return false;
    const key = String(invId).toLowerCase();
    if (WAREHOUSE_INVENTORY_IDS.has(key)) return true;
    try {
        const row = db.prepare('SELECT type FROM inventories WHERE id = ?').get(invId);
        return String(row?.type || '').toLowerCase() === 'warehouse';
    } catch (_) { return false; }
};
const { computeWage } = require('./wage_rules');

// --- QA-CAJA-04 (auditoría ChatGPT, 02/12/2026) ---
// Una sola fuente de verdad para el arqueo de una sesión y para validar importes.
// Antes la fórmula del efectivo estaba copiada en /sessions/available-cash,
// /currency-purchase, /sessions/close, /sessions/send-for-review y el auto-cierre de
// medianoche; cualquier divergencia mostraba dos cifras del mismo turno y, en el
// auto-cierre, ignoraba la parte en efectivo de los gastos mixtos.
class MoneyError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; this.expose = true; }
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// Acepta números o texto numérico ("1200", "1200.5"); rechaza NaN/Infinity,
// negativos, booleanos y objetos ANTES de cualquier escritura.
const parseMoney = (value, field, { required = false } = {}) => {
    if (value === undefined || value === null || value === '') {
        if (required) throw new MoneyError(`Falta ${field}.`);
        return null;
    }
    if (typeof value === 'boolean' || typeof value === 'object') {
        throw new MoneyError(`${field} debe ser un número.`);
    }
    const n = typeof value === 'number' ? value : Number(String(value).trim().replace(',', '.'));
    if (!Number.isFinite(n)) throw new MoneyError(`${field} debe ser un número finito.`);
    if (n < 0) throw new MoneyError(`${field} no puede ser negativo.`);
    if (Math.abs(n) > 1e12) throw new MoneyError(`${field} fuera de rango.`);
    return r2(n);
};

// Redondeo estricto a centenas (100 en 100). Se usa en salarios y precios masivos.
const roundToHundreds = (value) => Math.round((Number(value) || 0) / 100) * 100;

// Arqueo canónico de una sesión: fondo + inyecciones + ventas efectivo
// − gastos efectivo − devoluciones − compras de divisas.
const computeSessionCash = (session) => {
    if (!session) throw new MoneyError('Sesión inválida.');
    const sales = db.prepare(`
        SELECT COALESCE(SUM(cash_amount), 0) AS cash,
               COALESCE(SUM(transfer_amount), 0) AS transfer
        FROM sales WHERE session_id = ?
    `).get(session.id) || {};
    const expenses = db.prepare(`
        SELECT COALESCE(SUM(COALESCE(amount_cash, CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END)), 0) AS cash,
               COALESCE(SUM(COALESCE(amount_transfer, CASE WHEN payment_method = 'transfer' THEN amount ELSE 0 END)), 0) AS transfer
        FROM expenses WHERE session_id = ?
    `).get(session.id) || {};
    const cashReturns = db.prepare("SELECT COALESCE(SUM(amount_returned),0) AS t FROM returns WHERE session_id = ? AND payment_method = 'cash' AND status = 'approved'").get(session.id)?.t || 0;
    const currencyPurchases = db.prepare("SELECT COALESCE(SUM(amount_mn),0) AS t FROM currency_purchases WHERE session_id = ?").get(session.id)?.t || 0;
    const injections = db.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM cash_injections WHERE session_id = ?").get(session.id)?.t || 0;

    const breakdown = {
        initial_cash: r2(session.initial_cash || 0),
        injections: r2(injections),
        cash_sales: r2(sales.cash || 0),
        cash_expenses: r2(expenses.cash || 0),
        cash_returns: r2(cashReturns),
        currency_purchases: r2(currencyPurchases),
        transfer_sales: r2(sales.transfer || 0),
        transfer_expenses: r2(expenses.transfer || 0),
    };
    breakdown.available = r2(breakdown.initial_cash + breakdown.injections + breakdown.cash_sales
        - breakdown.cash_expenses - breakdown.cash_returns - breakdown.currency_purchases);
    breakdown.transfer_available = r2(breakdown.transfer_sales - breakdown.transfer_expenses);
    return breakdown;
};


try {
    const invCols = db.prepare("PRAGMA table_info(inventories)").all().map(c => c.name);
    if (!invCols.includes('business')) {
        db.exec("ALTER TABLE inventories ADD COLUMN business TEXT NOT NULL DEFAULT 'MCH'");
        console.log("Migración Fase A: columna business agregada a inventories (default MCH)");
    }
} catch (e) { console.warn("Migración Fase A (inventories.business):", e.message); }

try {
    const cpcCols = db.prepare("PRAGMA table_info(cash_physical_counts)").all().map(c => c.name);
    if (!cpcCols.includes('business')) {
        db.exec("ALTER TABLE cash_physical_counts ADD COLUMN business TEXT NOT NULL DEFAULT 'MCH'");
        console.log("Migración Fase A: columna business agregada a cash_physical_counts (default MCH)");
    }
} catch (e) { console.warn("Migración Fase A (cash_physical_counts.business):", e.message); }

// --- MIGRACIONES FASE B: Inventario valorizado + Rebajas/Aumentos ---
// Idempotentes (mismo patrón que Fase A).
try {
    db.exec(`CREATE TABLE IF NOT EXISTS price_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT,
        business TEXT,
        location_id TEXT,
        product_id INTEGER,
        sku TEXT,
        name TEXT,
        old_price REAL,
        new_price REAL,
        diff REAL,
        change_type TEXT,
        user TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    console.log("Migración Fase B: tabla price_changes verificada/creada");
} catch (e) { console.warn("Migración Fase B (price_changes):", e.message); }

try {
    db.exec(`CREATE TABLE IF NOT EXISTS inventory_counts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT,
        business TEXT,
        location_id TEXT,
        expected_value REAL,
        counted_value REAL,
        diff REAL,
        note TEXT,
        user TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    console.log("Migración Fase B: tabla inventory_counts verificada/creada");
} catch (e) { console.warn("Migración Fase B (inventory_counts):", e.message); }

// --- EXCEL-04: Etiquetas de productos (tags) ---
// Idempotente: mismo patrón que Fase A/B (PRAGMA + CREATE TABLE IF NOT EXISTS).
try {
    db.exec(`CREATE TABLE IF NOT EXISTS product_tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        business TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS product_tag_map (
        product_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        PRIMARY KEY (product_id, tag_id),
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
        FOREIGN KEY (tag_id) REFERENCES product_tags(id) ON DELETE CASCADE
    )`);
    // Etiqueta por defecto "Misceláneas": los productos sin etiqueta hacen fallback a esta.
    const miscTag = db.prepare("SELECT id FROM product_tags WHERE name = ?").get('Misceláneas');
    if (!miscTag) {
        db.prepare("INSERT INTO product_tags (name, business) VALUES (?, NULL)").run('Misceláneas');
        console.log("Migración EXCEL-04: etiqueta por defecto 'Misceláneas' creada");
    }
    console.log("Migración EXCEL-04: tablas product_tags / product_tag_map verificadas/creadas");
} catch (e) { console.warn("Migración EXCEL-04 (product_tags):", e.message); }

// Log automático de cambios de precio (Fase B). old_price = valor previo en DB.
// Solo registra cuando old != new. change_type: 'rebaja' (new<old) | 'aumento' (new>old).
const logPriceChange = (existing, newPrice, req) => {
    try {
        const oldPrice = Number(existing.sale_price_manual) || 0;
        const newP = Number(newPrice);
        if (!Number.isFinite(newP) || oldPrice === newP) return;
        const inv = db.prepare('SELECT id, business FROM inventories WHERE id = ?').get(existing.inventory_id);
        const business = inv ? (isValidBusiness(inv.business) ? inv.business : businessOfInventory(inv.id)) : 'MCH';
        db.prepare(`INSERT INTO price_changes (date, business, location_id, product_id, sku, name, old_price, new_price, diff, change_type, user)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(
                new Date().toISOString().slice(0, 10),
                business,
                inv ? String(inv.id) : null,
                existing.id,
                existing.code || null,
                existing.name,
                oldPrice,
                newP,
                newP - oldPrice,
                newP < oldPrice ? 'rebaja' : 'aumento',
                (req && req.user && (req.user.name || req.user.email)) || null
            );
        } catch (e) { console.warn('logPriceChange:', e.message); }
};

// INSERTAR sedes M&R si no existen (respeta el shape de inventories)
// Solo UNA VEZ en la vida del sistema: flag en settings que el factory-reset NO borra
// (settings es intocado por el reset). Así tras un Reset de Fábrica no reaparecen sedes.
try {
    const migFlag = db.prepare(`SELECT value FROM settings WHERE key = 'seed_mr_inventories_done'`).get();
    if (!migFlag) {
        const insertMrInventory = db.prepare(`
            INSERT INTO inventories (id, name, code, icon, color, type, business)
            VALUES (?, ?, ?, ?, ?, ?, 'M&R')
        `);
        const MR_INVENTORIES = [
            ['mr1',   'M&R 1',       'MR1',   'ph-storefront',   '#f778ba', 'kiosk'],
            ['mr2',   'M&R 2',       'MR2',   'ph-shopping-bag', '#bc8cff', 'kiosk'],
            ['alm_mr','Almacén M&R', 'ALM_MR','ph-warehouse',    '#ff7b72', 'warehouse']
        ];
        for (const [id, name, code, icon, color, type] of MR_INVENTORIES) {
            const exists = db.prepare('SELECT id FROM inventories WHERE id = ?').get(id);
            if (!exists) {
                insertMrInventory.run(id, name, code, icon, color, type);
                console.log(`Migración Fase A: sede M&R insertada (${id} - ${name})`);
            }
        }
        db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('seed_mr_inventories_done', '1')`).run();
    }
} catch (e) { console.warn("Migración Fase A (sedes M&R):", e.message); }

// NUEVAS TABLAS Fase A
db.exec(`
  CREATE TABLE IF NOT EXISTS cash_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT,
    business TEXT,
    currency TEXT,
    amount REAL,
    note TEXT,
    source TEXT DEFAULT 'manual',
    session_id TEXT,
    created_at TEXT
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS external_income (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT,
    business TEXT,
    currency TEXT,
    amount REAL,
    description TEXT,
    created_at TEXT
  )
`);
try { db.exec("CREATE INDEX IF NOT EXISTS idx_cash_deliveries_business ON cash_deliveries(business, date)"); } catch (e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_external_income_business ON external_income(business, date)"); } catch (e) {}
console.log("Migración Fase A: tablas cash_deliveries y external_income listas");

// CORS Configuration
const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    // FIX 2026-11-30: el propio CRM servido desde el backend (y por Tailscale)
    // no estaba en la lista y generaba un warning falso por cada petición.
    'http://localhost:3002',
    'http://127.0.0.1:3002',
    'https://laptop-yoe.tail86c2a0.ts.net:10000',
    process.env.FRONTEND_URL
].filter(Boolean);

// QA Módulo 6 (2026-12-12): antes, cualquier origen desconocido se ACEPTABA igual
// (callback(null,true)) y solo se escribía un warning: la lista no servía de nada y
// el log se llenaba de "permitido en desarrollo". Ahora se reconocen las familias
// legítimas (localhost, 127.0.0.1, *.ts.net de Tailscale y la red CGNAT 100.x) y se
// deniega el resto. Los orígenes denegados no reciben cabeceras CORS.
const isAllowedOrigin = (origin) => {
    if (!origin) return true;                       // mismo origen / curl
    if (allowedOrigins.includes(origin)) return true;
    if (process.env.FRONTEND_URL === '*') return true;
    try {
        const host = new URL(origin).hostname;
        if (host === 'localhost' || host === '127.0.0.1') return true;
        if (/\.ts\.net$/i.test(host)) return true;
        if (/^100\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    } catch (_) { return false; }
    return false;
};

app.use(cors({
    origin: function(origin, callback) {
        if (isAllowedOrigin(origin)) return callback(null, true);
        console.warn('CORS: origen denegado:', origin);
        callback(null, false);
    },
    credentials: true
}));
app.use(express.json({ limit: '50mb' })); // Increased limit for large backups

// FIX QA-17 (2026-12-01): un JSON malformado devolvía una página HTML con stack
// trace completo. Ahora responde 400 JSON sin filtrar rutas del servidor.
app.use((err, req, res, next) => {
    if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError) && 'body' in err) {
        return res.status(400).json({ error: 'JSON malformado en el cuerpo de la petición.' });
    }
    return next(err);
});

// IP real del cliente detras del tunel Cloudflare (2026-09-26): el tunel termina en local
// asi que req.ip siempre es 127.0.0.1. Prioridad: CF-Connecting-IP > primer valor de x-forwarded-for > socket.
function getClientIp(req) {
    const cf = req.headers['cf-connecting-ip'];
    if (cf && String(cf).trim()) return String(cf).trim().split(',')[0].trim();
    const xff = req.headers['x-forwarded-for'];
    if (xff && String(xff).trim()) return String(xff).trim().split(',')[0].trim();
    return (req.socket && req.socket.remoteAddress) || '127.0.0.1';
}

// EVENT LOG v2 (2026-09-22): correlation-id + registro de cada peticion /api/*.
// El cliente envia x-correlation-id por request (axios); si falta, se genera aqui.
// Permite encadenar: clic (frontend) -> peticion (frontend) -> procesamiento (backend) -> error.
app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) return next();
    const cid = req.headers['x-correlation-id'] || crypto.randomUUID();
    req.cid = cid;
    res.setHeader('x-correlation-id', cid);
    const start = Date.now();
    res.on('finish', () => {
        try {
            const ms = Date.now() - start;
            const lvl = res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO';
            writeAppLog(lvl, 'HTTP', req.method + ' ' + req.originalUrl + ' -> ' + res.statusCode + ' (' + ms + 'ms)', {
                cid: cid,
                user: (req.user && (req.user.id || req.user.username)) || null,
                ip: getClientIp(req),
                ua: req.headers['user-agent'] || null,
                status: res.statusCode,
                ms: ms
            });
        } catch (_) {}
    });
    next();
});
app.use(express.urlencoded({ limit: '50mb', extended: true }));
// Custom middleware for /uploads with adaptive quality & fallback placeholder
app.use('/uploads', (req, res, next) => {
    const rawPath = decodeURIComponent(req.path);
    let filePath = path.join(__dirname, 'uploads', rawPath);
    
    // Check adaptive quality request from headers or query params:
    // Header Save-Data (Chrome/Android data saver) or ECT (Effective Connection Type: 2g, 3g, slow-2g)
    const isSaveData = req.headers['save-data'] === 'on';
    const ect = (req.headers['ect'] || '').toLowerCase();
    const isSlowConn = isSaveData || ect === '2g' || ect === 'slow-2g' || ect === '3g' || req.query.quality === 'low' || req.query.quality === 'thumb';
    const isMedConn = req.query.quality === 'med' || req.query.quality === 'medium';

    // If client requested low quality or has slow network, serve smaller variant if available
    if (isSlowConn || isMedConn) {
        const parsed = path.parse(filePath);
        const name = parsed.name; // e.g. prod_123_test_orig or prod_123_test_med
        
        let candidateNames = [];
        if (req.query.quality === 'thumb') {
            candidateNames = [
                name.replace(/_(orig|med|sm)$/, '') + '_thumb',
                name.replace(/_(orig|med)$/, '') + '_sm',
                name
            ];
        } else if (isSlowConn) {
            candidateNames = [
                name.replace(/_(orig|med|thumb)$/, '') + '_sm',
                name.replace(/_(orig|med)$/, '') + '_thumb',
                name
            ];
        } else if (isMedConn) {
            candidateNames = [
                name.replace(/_(orig|sm|thumb)$/, '') + '_med',
                name
            ];
        }

        for (const cName of candidateNames) {
            const candidatePath = path.join(parsed.dir, cName + parsed.ext);
            if (fs.existsSync(candidatePath)) {
                filePath = candidatePath;
                break;
            }
        }
    }

    // Check if file exists
    if (fs.existsSync(filePath)) {
        res.setHeader('Vary', 'Save-Data, ECT');
        return res.sendFile(filePath);
    }
    
    // File doesn't exist - serve dynamic SVG placeholder
    const fileName = path.basename(req.path, path.extname(req.path));
    const initials = fileName.substring(0, 2).toUpperCase();
    
    // Generate SVG placeholder with gradient background
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="400" height="400" viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg">
    <defs>
        <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" style="stop-color:#1e293b;stop-opacity:1" />
            <stop offset="100%" style="stop-color:#0f172a;stop-opacity:1" />
        </linearGradient>
    </defs>
    <rect width="400" height="400" fill="url(#grad)"/>
    <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" 
          font-family="system-ui, -apple-system, sans-serif" font-size="120" font-weight="bold" fill="#475569">
        ${initials}
    </text>
    <text x="50%" y="75%" dominant-baseline="middle" text-anchor="middle" 
          font-family="system-ui, -apple-system, sans-serif" font-size="24" fill="#64748b">
        Sin imagen
    </text>
</svg>`;
    
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=3600'); // Cache for 1 hour
    res.send(svg);
});

// --- PERMISSION HELPERS (defined before routes) ---
// FIX E17 (2026-09-20): alinear con requireAdmin; el owner tambien pasa checkAdmin
// (antes POST /api/users devolvia 403 al owner).
const checkAdmin = (req, res, next) => {
    // VIEW-AS: con rol efectivo activo se cierra el bypass por ADMIN_EMAIL
    // (si no, el dueno "viendo como vendedor" seguiria pasando por su email).
    const emailBypass = req.user.email === ADMIN_EMAIL && !isViewAsActive(req);
    if (req.user.role !== 'admin' && req.user.role !== 'owner' && !emailBypass) {
        return res.status(403).json({ error: 'Requiere permisos de administrador.' });
    }
    next();
};

const checkEditor = (req, res, next) => {
    // VIEW-AS: idem checkAdmin, cerrar bypass por email con rol efectivo activo.
    const emailBypass = req.user.email === ADMIN_EMAIL && !isViewAsActive(req);
    if (req.user.role !== 'admin' && !emailBypass && req.user.can_edit !== 1) {
        return res.status(403).json({ error: 'No tienes permisos para editar el inventario.' });
    }
    next();
};


const requireAdmin = (req, res, next) => {
    if (req.user.role !== 'admin' && req.user.role !== 'owner') {
        return res.status(403).json({ error: 'Requiere permisos de administrador o dueño.' });
    }
    next();
};

const requireEditor = (req, res, next) => {
    if (req.user.role !== 'admin' && req.user.role !== 'owner' && req.user.can_edit !== 1) {
        return res.status(403).json({ error: 'No tienes permisos para editar.' });
    }
    next();
};

// --- VIEW-AS (2026-09-27): rol efectivo por sesion, solo para el dueno ---
// Mapa en memoria: session_token -> rol efectivo ('admin' | 'seller').
// NO persiste en la DB: si el backend reinicia, el mapa se pierde y todo
// vuelve al rol real (fail-closed). users.role nunca se modifica.
// Nexus siempre usa el rol REAL (req.user.real_role), no el efectivo.
const viewAsRoleByToken = new Map();
const VIEW_AS_ALLOWED = new Set(['admin', 'seller']);
const normalizeRoleId = (r) => {
    const s = String(r || '').toLowerCase().trim();
    if (['owner', 'dueño', 'dueno'].includes(s)) return 'owner';
    if (['admin', 'administrador'].includes(s)) return 'admin';
    if (['seller', 'vendedor'].includes(s)) return 'seller';
    return s || 'seller';
};
const isViewAsActive = (req) => !!(
    req && req.user && req.user.effective_role && req.user.real_role &&
    req.user.effective_role !== req.user.real_role
);
// Aplica el rol efectivo sobre el user recien leido de la DB.
// Sin view-as activo, user.role queda intacto (comportamiento identico al anterior).
// Siempre deja user.real_role (rol de la DB) y user.effective_role.
const applyEffectiveRole = (req, token, user) => {
    user.real_role = normalizeRoleId(user.role);
    const eff = viewAsRoleByToken.get(token);
    if (eff && VIEW_AS_ALLOWED.has(eff)) user.role = eff;
    user.effective_role = normalizeRoleId(user.role);
    req.user = user;
};

// --- AUTHENTICATION MIDDLEWARE ---
const getFallbackUser = () => {
    try {
        const ownerOrAdmin = db.prepare("SELECT * FROM users WHERE role IN ('owner', 'admin') AND is_archived = 0 ORDER BY id ASC LIMIT 1").get();
        if (ownerOrAdmin) return ownerOrAdmin;
        const anyUser = db.prepare("SELECT * FROM users WHERE is_archived = 0 ORDER BY id ASC LIMIT 1").get();
        if (anyUser) return anyUser;
    } catch (e) {
        console.error("Error finding fallback user:", e);
    }
    return { id: 4, username: 'yoelbritomachado', role: 'owner', email: 'owner@misschulerias.cu', can_edit: 1 };
};

const authenticate = (req, res, next) => {
    // Allow public access to login/register/auth
    if (req.path.startsWith('/api/login') || req.path.startsWith('/api/register') || req.path.startsWith('/api/auth') || req.path === '/api/health') {
        return next();
    }
    // Allow public access to uploads
    if (req.path.startsWith('/uploads')) {
        return next();
    }

    // FIX E18 (2026-09-20): el frontend estatico (PWA) debe cargar sin header
    // Authorization: el navegador nunca lo envia al navegar. Exigirlo devolvia
    // 401 JSON en / y en todas las rutas del SPA. La API (/api/*) sigue exigiendo token.
    if (!req.path.startsWith('/api')) {
        return next();
    }

    // If req.user ya existe, usarlo
    if (req.user && req.user.id) {
        return next();
    }

    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    // FIX E1 (2026-09-20): sin token -> 401. El fallback silencioso al owner
    // permitia escribir en la API sin autenticacion. El frontend ya maneja
    // 401/403 limpiando la sesion y mostrando el login (api.js).
    if (!token) { return res.status(401).json({ error: 'No autenticado. Inicia sesion.' }); }
    const user = db.prepare('SELECT * FROM users WHERE session_token = ?').get(token);
    if (!user) {
        // QA FIX (seguridad/integridad): un token INVÁLIDO nunca debe caer al usuario
        // fallback. Antes, cualquier request con token vencido (p.ej. el mismo usuario
        // abrió sesión en otro dispositivo y el token se rotó) terminaba atribuyendo
        // ventas/gastos/compras al owner real en silencio. Rechazar con 401.
        return res.status(401).json({ error: 'Sesión inválida o expirada. Volvé a iniciar sesión.' });
    }

    // FIX F4-D2 (2026-09-26): cuenta archivada o desactivada no puede operar,
    // aunque conserve un token válido (p.ej. de otro dispositivo).
    if (user.is_archived === 1 || user.authorized_to_work === 0) {
        return res.status(403).json({ error: 'Cuenta desactivada. Contacta al Dueño.' });
    }

    applyEffectiveRole(req, token, user);
    next();
};

// Apply authentication middleware
app.use(authenticate);

// Global middleware to set default user if no authentication
// This allows the system to work without login
app.use((req, res, next) => {
    // Skip for login/register/auth endpoints
    if (req.path.startsWith('/api/login') || req.path.startsWith('/api/register') || req.path.startsWith('/api/auth') || req.path === '/api/health') {
        return next();
    }

    // FIX E18 (2026-09-20): el frontend estatico (PWA) debe cargar sin header
    // Authorization: el navegador nunca lo envia al navegar. Exigirlo devolvia
    // 401 JSON en / y en todas las rutas del SPA. La API (/api/*) sigue exigiendo token.
    if (!req.path.startsWith('/api')) {
        return next();
    }

    // If req.user is not set (no auth middleware applied yet), set default user
    if (!req.user || !req.user.id) {
        const authHeader = req.headers['authorization'];
        const token = authHeader && authHeader.split(' ')[1];

        if (!token) { return res.status(401).json({ error: 'No autenticado. Inicia sesion.' }); } // FIX E1
        else {
            const user = db.prepare('SELECT * FROM users WHERE session_token = ?').get(token);
            // QA FIX (consistencia con authenticate): token presente pero inválido → 401,
            // nunca fallback al owner real (atribución silenciosa de movimientos).
            if (!user) return res.status(401).json({ error: 'Sesión inválida o expirada. Volvé a iniciar sesión.' });
            // FIX F4-D2 (2026-09-26): cuenta archivada o desactivada no puede operar.
            if (user.is_archived === 1 || user.authorized_to_work === 0) {
                return res.status(403).json({ error: 'Cuenta desactivada. Contacta al Dueño.' });
            }
            applyEffectiveRole(req, token, user);
        }
    }
    next();
});

// Multer Storage for MNX files
const mnxStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = path.join(__dirname, 'uploads');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        cb(null, 'backup_upload_' + Date.now() + '.mnx');
    }
});
const mnxUpload = multer({ storage: mnxStorage });

// Multer Storage for Product Images (20MB per file; request total guards memory use without capping photo count)
const productImageStorage = multer.memoryStorage();
const productImageMaxRequestBytes = Number(process.env.PRODUCT_IMAGE_MAX_REQUEST_BYTES) || 200 * 1024 * 1024;
const enforceProductImageRequestSize = (req, res, next) => {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > productImageMaxRequestBytes) {
        return res.status(413).json({
            error: `La carga total de imágenes supera el máximo de ${Math.floor(productImageMaxRequestBytes / (1024 * 1024))} MB.`
        });
    }
    next();
};
const productImageUpload = multer({ 
    storage: productImageStorage,
    limits: { fileSize: 20 * 1024 * 1024 }, // 20MB limit
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/')) {
            cb(null, true);
        } else {
            cb(new Error('Solo se permiten archivos de imagen'), false);
        }
    }
});

// Image Processing Function - Creates 4 versions of each image
// Capa máxima de resolución y compresión inteligente (evita inflar fotos pequeñas con withoutEnlargement: true)
async function processProductImage(buffer, filename) {
    const uploadDir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    
    const baseName = path.parse(filename).name;
    const timestamp = Date.now();
    
    // Generate unique filenames for each version
    const versions = {
        original: `prod_${timestamp}_${baseName}_orig.jpg`,
        medium: `prod_${timestamp}_${baseName}_med.jpg`,    // Max 1200x1200 (sin forzar ampliación)
        small: `prod_${timestamp}_${baseName}_sm.jpg`,      // Max 512x512
        thumbnail: `prod_${timestamp}_${baseName}_thumb.jpg` // 120x120
    };
    
    // Process "original" (Alta fidelidad acotada: máximo 1600x1600 para web, sin agrandar si es menor)
    await sharp(buffer)
        .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 85, progressive: true, mozjpeg: true })
        .toFile(path.join(uploadDir, versions.original));
    
    // Process medium (1200x1200, fit inside, sin agrandar)
    await sharp(buffer)
        .resize(1000, 1000, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80, progressive: true, mozjpeg: true })
        .toFile(path.join(uploadDir, versions.medium));
    
    // Process small (512x512, para conexiones lentas)
    await sharp(buffer)
        .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 75, progressive: true, mozjpeg: true })
        .toFile(path.join(uploadDir, versions.small));
    
    // Process thumbnail (120x120, para listas e iconos)
    await sharp(buffer)
        .resize(120, 120, { fit: 'cover' })
        .jpeg({ quality: 70, progressive: true })
        .toFile(path.join(uploadDir, versions.thumbnail));
    
    // Return URLs for all versions
    return {
        original: `/uploads/${versions.original}`,
        medium: `/uploads/${versions.medium}`,
        small: `/uploads/${versions.small}`,
        thumbnail: `/uploads/${versions.thumbnail}`
    };
}

// --- MNX UPLOAD AND EXTRACTION ---
// Helper to authenticate admin requests (for routes defined before auth middleware)
const authenticateAdmin = (req, res) => {
    // El middleware global ya resolvió req.user. En modo desarrollo puede
    // existir el usuario administrativo predeterminado aunque no haya login.
    // No exigir un token adicional acá: eso dejaba la interfaz visible pero
    // rompía todos los botones de Migración con 401.
    if (req.user && req.user.id) {
        if (req.user.role !== 'admin' && req.user.role !== 'owner') {
            res.status(403).json({ error: 'Solo administradores pueden acceder.' });
            return null;
        }
        return req.user;
    }

    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) {
        res.status(401).json({ error: 'Acceso denegado. Token faltante.' });
        return null;
    }

    const user = db.prepare('SELECT * FROM users WHERE session_token = ?').get(token);
    if (!user) {
        res.status(403).json({ error: 'Token inválido o expirado.' });
        return null;
    }
    // FIX F4-D2 (2026-09-26): cuenta archivada o desactivada no puede operar.
    if (user.is_archived === 1 || user.authorized_to_work === 0) {
        res.status(403).json({ error: 'Cuenta desactivada. Contacta al Dueño.' });
        return null;
    }
    if (user.role !== 'admin' && user.role !== 'owner') {
        res.status(403).json({ error: 'Solo administradores pueden acceder.' });
        return null;
    }
    return user;
};

// Endpoint legacy (deprecated)
app.post('/api/admin/upload-mnx-old', mnxUpload.single('file'), (req, res) => {
    // Authenticate manually
    const user = authenticateAdmin(req, res);
    if (!user) return;

    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No se subió ningún archivo' });
        }

        const mnxPath = req.file.path;
        const extractDir = path.join(__dirname, 'uploads', 'temp_mnx');

        // Clean and create extraction directory
        if (fs.existsSync(extractDir)) {
            fs.rmSync(extractDir, { recursive: true });
        }
        fs.mkdirSync(extractDir, { recursive: true });

        // Extract ZIP (MNX is a renamed ZIP)
        const AdmZip = require('adm-zip');
        const zip = new AdmZip(mnxPath);
        zip.extractAllTo(extractDir, true);

        // Find the database file (usually named like bd_*.db or controller.fn*)
        const files = fs.readdirSync(extractDir);
        const dbFile = files.find(f => (f.endsWith('.db') && f.startsWith('bd_')) || f.startsWith('controller.'));

        if (!dbFile) {
            return res.status(400).json({ error: 'No se encontró base de datos en el archivo' });
        }

        // Rename to backup_legacy.db
        const dbPath = path.join(extractDir, dbFile);
        const legacyPath = path.join(__dirname, 'uploads', 'backup_legacy.db');
        fs.copyFileSync(dbPath, legacyPath);

        // Clean up uploaded MNX file
        fs.unlinkSync(mnxPath);

        console.log(`MNX extracted successfully. DB: ${dbFile}, Images: ${files.filter(f => f.endsWith('.jpg') || f.endsWith('.png')).length}`);

        res.json({
            success: true,
            message: 'Archivo extraído correctamente',
            dbFile: dbFile,
            totalFiles: files.length
        });

    } catch (e) {
        console.error('MNX Upload Error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Endpoint para escanear archivos CSV en la carpeta local de Historial
app.get('/api/admin/csv-historial/status', authenticate, requireAdmin, (req, res) => {
    try {
        const csvDir = path.join("D:\\J work\\Documentos\\Miss Chulerías\\Historial Mi Negocio");
        if (!fs.existsSync(csvDir)) {
            return res.json({ exists: false, message: 'No se encontró la carpeta Historial Mi Negocio en D:\\J work' });
        }

        const filesFound = {
            alm_inv: fs.existsSync(path.join(csvDir, 'Almacen', 'inventario (Almacen).csv')),
            alm_entradas: fs.existsSync(path.join(csvDir, 'Almacen', 'Historial de entradas(Almacen).csv')),
            mch1_inv: fs.existsSync(path.join(csvDir, 'MCH 1', 'inventario (MCH1).csv')),
            mch1_ventas: fs.existsSync(path.join(csvDir, 'MCH 1', 'Historial de ventas (MCH1).csv')),
            mch1_compras: fs.existsSync(path.join(csvDir, 'MCH 1', 'Historial de compras (MCH1).csv')),
            mch2_inv: fs.existsSync(path.join(csvDir, 'MCH 2', 'inventario (MCH2).csv')),
            mch2_ventas: fs.existsSync(path.join(csvDir, 'MCH 2', 'Historial de ventas (MCH2).csv')),
            mch2_compras: fs.existsSync(path.join(csvDir, 'MCH 2', 'Historial de compras (MCH2).csv')),
        };

        res.json({
            exists: true,
            path: csvDir,
            files: filesFound
        });
    } catch (e) {
        logError("GET /api/admin/csv-historial/status", e);
        res.status(500).json({ error: e.message });
    }
});

// Función auxiliar para parsear CSV simple respetando comillas
function parseSimpleCSV(filePath) {
    if (!fs.existsSync(filePath)) return [];
    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) return [];

    // Parse header
    const headers = parseCSVLine(lines[0]);
    const results = [];

    for (let i = 1; i < lines.length; i++) {
        const values = parseCSVLine(lines[i]);
        if (values.length === 0) continue;
        const row = {};
        headers.forEach((h, idx) => {
            if (h) row[h.trim()] = values[idx] !== undefined ? values[idx].trim() : '';
        });
        results.push(row);
    }
    return results;
}

function parseCSVLine(text) {
    const result = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (char === '"') {
            if (inQuotes && text[i + 1] === '"') {
                cur += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (char === ',' && !inQuotes) {
            result.push(cur);
            cur = '';
        } else {
            cur += char;
        }
    }
    result.push(cur);
    return result;
}

// Endpoint para importar datos desde los CSV de Historial Mi Negocio
app.post('/api/admin/csv-historial/import', authenticate, requireAdmin, (req, res) => {
    try {
        const {
            importInventories = true,
            importSales = true,
            importPurchases = true
        } = req.body;

        const csvDir = path.join("D:\\J work\\Documentos\\Miss Chulerías\\Historial Mi Negocio");
        if (!fs.existsSync(csvDir)) {
            return res.status(404).json({ error: 'Carpeta Historial Mi Negocio no encontrada' });
        }

        // Backup de seguridad previo
        const safetyBackupPath = path.join(backupDir, `pre-csv-import-${Date.now()}.db`);
        db.pragma('wal_checkpoint(FULL)');
        fs.copyFileSync(dbPath, safetyBackupPath);

        const adminUser = db.prepare('SELECT id FROM users LIMIT 1').get();
        const defaultUserId = adminUser ? adminUser.id : 1;

        const summary = {
            inventoriesUpdated: 0,
            productsCreated: 0,
            salesImported: 0,
            purchasesImported: 0,
            safetyBackup: path.basename(safetyBackupPath)
        };

        db.exec('BEGIN TRANSACTION');

        // 1. IMPORTAR INVENTARIOS (Almacen, MCH 1, MCH 2)
        if (importInventories) {
            const invConfigs = [
                { id: 'alm', file: path.join(csvDir, 'Almacen', 'inventario (Almacen).csv') },
                { id: 'mch1', file: path.join(csvDir, 'MCH 1', 'inventario (MCH1).csv') },
                { id: 'mch2', file: path.join(csvDir, 'MCH 2', 'inventario (MCH2).csv') }
            ];

            const getProductByName = db.prepare('SELECT id, quantity FROM products WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))');
            const insertProduct = db.prepare(`
                INSERT INTO products (name, quantity, cost_mx, sale_price_manual, description, code)
                VALUES (?, ?, ?, ?, ?, ?)
            `);
            const updateProductGlobalQty = db.prepare('UPDATE products SET quantity = ? WHERE id = ?');
            const getInvRow = db.prepare('SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?');
            const upsertInvRow = db.prepare(`
                INSERT INTO product_inventory (product_id, inventory_id, quantity)
                VALUES (?, ?, ?)
                ON CONFLICT(product_id, inventory_id) DO UPDATE SET quantity = excluded.quantity
            `);

            for (const inv of invConfigs) {
                if (!fs.existsSync(inv.file)) continue;
                const rows = parseSimpleCSV(inv.file);

                for (const row of rows) {
                    const rawName = row['Nombre'] || row['Nombre del Producto'] || '';
                    const name = rawName.trim();
                    if (!name) continue;

                    const qty = parseFloat(row['Cantidad'] || '0') || 0;
                    const price = parseFloat(row['Precio'] || '0') || 0;
                    const cost = parseFloat(row['Costo'] || row['Costo Promedio'] || '0') || 0;
                    const code = (row['Clave'] || '').trim();

                    let existing = getProductByName.get(name);
                    let productId;

                    if (!existing) {
                        const result = insertProduct.run(name, qty, cost, price, '', code);
                        productId = result.lastInsertRowid;
                        summary.productsCreated++;
                    } else {
                        productId = existing.id;
                    }

                    // Actualizar o insertar en product_inventory
                    upsertInvRow.run(productId, inv.id, qty);
                    summary.inventoriesUpdated++;

                    // Recalcular cantidad global sumando todos los almacenes/kioscos
                    const totalQtyRow = db.prepare('SELECT SUM(quantity) as total FROM product_inventory WHERE product_id = ?').get(productId);
                    if (totalQtyRow && totalQtyRow.total !== null) {
                        updateProductGlobalQty.run(totalQtyRow.total, productId);
                    }
                }
            }
        }

        // 2. IMPORTAR HISTORIAL DE VENTAS (MCH 1, MCH 2)
        if (importSales) {
            const salesConfigs = [
                { invId: 'mch1', file: path.join(csvDir, 'MCH 1', 'Historial de ventas (MCH1).csv') },
                { invId: 'mch2', file: path.join(csvDir, 'MCH 2', 'Historial de ventas (MCH2).csv') }
            ];

            const insertSale = db.prepare(`
                INSERT INTO sales (total, items_count, payment_method, date, user_id, inventory_id, cash_amount, transfer_amount, amount_received, change_amount)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);

            for (const sc of salesConfigs) {
                if (!fs.existsSync(sc.file)) continue;
                const rows = parseSimpleCSV(sc.file);

                for (const row of rows) {
                    const total = parseFloat(row['Total'] || '0') || 0;
                    const date = row['Fecha'] || fmtLocal(Date.now());
                    const paymentMethod = (row['Forma Pago'] || 'Efectivo').trim() || 'Efectivo';
                    const payments = parseFloat(row['Pagos'] || total.toString()) || total;

                    insertSale.run(
                        total,
                        1, // items_count estimado
                        paymentMethod,
                        date,
                        defaultUserId,
                        sc.invId,
                        payments,
                        0,
                        payments,
                        0
                    );
                    summary.salesImported++;
                }
            }
        }

        // 3. IMPORTAR HISTORIAL DE ENTRADAS / COMPRAS
        if (importPurchases) {
            const purchaseConfigs = [
                { file: path.join(csvDir, 'Almacen', 'Historial de entradas(Almacen).csv') },
                { file: path.join(csvDir, 'MCH 1', 'Historial de compras (MCH1).csv') },
                { file: path.join(csvDir, 'MCH 2', 'Historial de compras (MCH2).csv') }
            ];

            const insertPurchase = db.prepare(`
                INSERT INTO purchases (supplier, total, date, user_id, notes, currency, exchange_rate, payment_method)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `);

            for (const pc of purchaseConfigs) {
                if (!fs.existsSync(pc.file)) continue;
                const rows = parseSimpleCSV(pc.file);

                for (const row of rows) {
                    const total = parseFloat(row['Total'] || '0') || 0;
                    const date = row['Fecha'] || fmtLocal(Date.now());
                    const supplier = (row['Proveedor'] || row['Información Adicional'] || 'Proveedor General').trim() || 'Proveedor General';
                    const notes = (row['Información Adicional'] || row['Etiquetas'] || '').trim();

                    insertPurchase.run(
                        supplier,
                        total,
                        date,
                        defaultUserId,
                        notes,
                        'CUP',
                        1,
                        row['Forma Pago'] || 'Efectivo'
                    );
                    summary.purchasesImported++;
                }
            }
        }

        db.exec('COMMIT');

        res.json({
            success: true,
            message: `Importación CSV completada con éxito.`,
            summary
        });

    } catch (e) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        logError("POST /api/admin/csv-historial/import", e);
        res.status(500).json({ error: e.message });
    }
});

// ==============================================================================
// INSPECTOR E IMPORTADOR MODULAR MNX AVANZADO
// ==============================================================================

// Función auxiliar para inspeccionar un archivo MNX (buffer o ruta)
function inspectMnxFile(mnxPath) {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(mnxPath);
    const entries = zip.getEntries();

    const dbEntries = entries.filter(e => {
        if (e.isDirectory) return false;
        const name = e.entryName.toLowerCase();
        return name.endsWith('.db') || name.startsWith('controller.') || name.includes('/controller.');
    });
    const imageCount = entries.filter(e => (e.entryName.toLowerCase().endsWith('.jpg') || e.entryName.toLowerCase().endsWith('.png')) && !e.isDirectory).length;

    const sources = [];

    // Carpeta temporal para inspección
    const tempInspectDir = path.join(__dirname, 'uploads', 'temp_inspect');
    if (!fs.existsSync(tempInspectDir)) {
        fs.mkdirSync(tempInspectDir, { recursive: true });
    }

    for (const dbEntry of dbEntries) {
        let tempDbPath = null;
        let tempDb = null;
        try {
            const safeBaseName = path.basename(dbEntry.entryName);
            tempDbPath = path.join(tempInspectDir, `insp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}_${safeBaseName}`);
            fs.writeFileSync(tempDbPath, dbEntry.getData());

            tempDb = new Database(tempDbPath, { readonly: true });

            // Obtener nombre del negocio desde tabla json id=20
            let bizName = safeBaseName;
            try {
                const jsonRow = tempDb.prepare('SELECT info FROM json WHERE id = 20').get();
                if (jsonRow && jsonRow.info) {
                    const parsed = JSON.parse(jsonRow.info);
                    if (parsed.negocio) bizName = parsed.negocio.trim();
                }
            } catch (errJson) {
                console.error("Error leyendo json id=20:", errJson.message);
            }

            // Contar productos/items
            let productCount = 0;
            try {
                const prRow = tempDb.prepare('SELECT count(*) as count FROM item WHERE status = 1').get();
                productCount = prRow ? prRow.count : 0;
            } catch (_) {}

            // Contar ventas y líneas de venta (tipo 10 en sistema legacy)
            let salesCount = 0;
            let salesItemsCount = 0;
            try {
                const sRow = tempDb.prepare('SELECT count(*) as count FROM transaccion WHERE tipo = 10').get();
                salesCount = sRow ? sRow.count : 0;

                const siRow = tempDb.prepare(`
                    SELECT count(ti.id) as count 
                    FROM transaccion t 
                    JOIN transaccion_item ti ON t.id = ti.transaccion 
                    WHERE t.tipo = 10
                `).get();
                salesItemsCount = siRow ? siRow.count : 0;
            } catch (_) {}

            // Contar compras y líneas de compra (tipo 20 en sistema legacy)
            let purchasesCount = 0;
            let purchasesItemsCount = 0;
            try {
                const pRow = tempDb.prepare('SELECT count(*) as count FROM transaccion WHERE tipo = 20').get();
                purchasesCount = pRow ? pRow.count : 0;

                const piRow = tempDb.prepare(`
                    SELECT count(ti.id) as count 
                    FROM transaccion t 
                    JOIN transaccion_item ti ON t.id = ti.transaccion 
                    WHERE t.tipo = 20
                `).get();
                purchasesItemsCount = piRow ? piRow.count : 0;
            } catch (_) {}

            // Contar mermas
            let lossesCount = 0;
            try {
                const mRow = tempDb.prepare('SELECT count(*) as count FROM merma').get();
                lossesCount = mRow ? mRow.count : 0;
            } catch (_) {}

            // Clasificación por empresa y tipo de inventario
            // Acepta nombres reales del backup: MCH.1/MCH.2/MSH.1/MSH.2, MR1/MR2 y Almacén MR.
            const bizLower = bizName.toLowerCase();
            const normalizedBiz = bizLower
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]+/g, ' ')
                .trim();
            const compactBiz = normalizedBiz.replace(/\s+/g, '');
            let company = 'MCH';
            let suggestedTarget = 'mch1';
            let isWarehouse = false;

            const hasMch = /(^|\s)(mch|msh)(\s|$|[12])/.test(normalizedBiz) || compactBiz.includes('mch') || compactBiz.includes('msh') || normalizedBiz.includes('chuler');
            const hasMr = /(^|\s)mr(\s|$|[12])/.test(normalizedBiz) || compactBiz.includes('mr');
            const hasWarehouse = normalizedBiz.includes('almacen') || normalizedBiz.includes('warehouse') || normalizedBiz.includes('alm ');
            const hasTwo = /(^|\s|\D)2($|\s|\D)/.test(normalizedBiz) || compactBiz.endsWith('2');

            if (hasWarehouse) {
                isWarehouse = true;
                company = hasMr && !hasMch ? 'MR' : 'MCH';
                suggestedTarget = 'alm';
            } else if (hasMr && !hasMch) {
                company = 'MR';
                suggestedTarget = hasTwo ? 'mch2' : 'mch1';
            } else {
                company = 'MCH';
                suggestedTarget = hasTwo ? 'mch2' : 'mch1';
            }

            sources.push({
                dbFile: dbEntry.entryName,
                name: bizName,
                company: company,
                isWarehouse: isWarehouse,
                suggestedTarget: suggestedTarget,
                stats: {
                    products: productCount,
                    sales: salesCount,
                    salesItems: salesItemsCount,
                    purchases: purchasesCount,
                    purchasesItems: purchasesItemsCount,
                    losses: lossesCount
                }
            });

        } catch (err) {
            console.error(`Error inspeccionando ${dbEntry.entryName}:`, err);
        } finally {
            if (tempDb) {
                try { tempDb.close(); } catch (_) {}
            }
            if (tempDbPath && fs.existsSync(tempDbPath)) {
                try { fs.unlinkSync(tempDbPath); } catch (_) {}
            }
        }
    }

    return {
        totalDbFiles: dbEntries.length,
        totalImages: imageCount,
        sources: sources
    };
}

// 1. Endpoint para verificar e inspeccionar MNX local
app.get('/api/admin/check-mnx', (req, res) => {
    const user = authenticateAdmin(req, res);
    if (!user) return;
    try {
        const possiblePaths = [
            path.join(__dirname, '..', 'backup.mnx'),
            path.join(__dirname, 'backup.mnx'),
            path.join(__dirname, 'uploads', 'backup.mnx'),
            path.join(os.homedir(), 'Downloads', 'backup.mnx'),
            path.join(os.homedir(), 'Downloads', 'Telegram Desktop', 'backup.mnx')
        ];

        let mnxPath = null;
        for (const p of possiblePaths) {
            if (fs.existsSync(p)) {
                mnxPath = p;
                break;
            }
        }

        if (!mnxPath) {
            return res.json({ exists: false, message: 'No se encontró archivo MNX' });
        }

        const stats = fs.statSync(mnxPath);
        const inspection = inspectMnxFile(mnxPath);

        res.json({
            exists: true,
            path: mnxPath,
            filename: path.basename(mnxPath),
            size: (stats.size / 1024 / 1024).toFixed(2) + ' MB',
            mtime: stats.mtime,
            ...inspection
        });

    } catch (e) {
        logError("GET /api/admin/check-mnx", e);
        res.status(500).json({ error: e.message });
    }
});

// Alias para mnx/status
app.get('/api/admin/mnx/status', (req, res) => {
    const user = authenticateAdmin(req, res);
    if (!user) return;
    try {
        const possiblePaths = [
            path.join(__dirname, '..', 'backup.mnx'),
            path.join(__dirname, 'backup.mnx'),
            path.join(__dirname, 'uploads', 'backup.mnx'),
            path.join(os.homedir(), 'Downloads', 'backup.mnx'),
            path.join(os.homedir(), 'Downloads', 'Telegram Desktop', 'backup.mnx')
        ];

        let mnxPath = null;
        for (const p of possiblePaths) {
            if (fs.existsSync(p)) {
                mnxPath = p;
                break;
            }
        }

        if (!mnxPath) {
            return res.json({ exists: false, message: 'No se encontró archivo MNX' });
        }

        const stats = fs.statSync(mnxPath);
        const inspection = inspectMnxFile(mnxPath);

        res.json({
            exists: true,
            path: mnxPath,
            filename: path.basename(mnxPath),
            size: (stats.size / 1024 / 1024).toFixed(2) + ' MB',
            mtime: stats.mtime,
            ...inspection
        });

    } catch (e) {
        logError("GET /api/admin/mnx/status", e);
        res.status(500).json({ error: e.message });
    }
});

// 2. Endpoint para subir e inspeccionar un nuevo archivo MNX
app.post('/api/admin/mnx/upload-inspect', mnxUpload.single('file'), (req, res) => {
    const user = authenticateAdmin(req, res);
    if (!user) return;

    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No se subió ningún archivo' });
        }

        const mnxPath = req.file.path;
        const stats = fs.statSync(mnxPath);
        const inspection = inspectMnxFile(mnxPath);

        // Guardar como backup.mnx permanente en uploads
        const targetMnx = path.join(__dirname, 'uploads', 'backup.mnx');
        fs.copyFileSync(mnxPath, targetMnx);

        res.json({
            success: true,
            filename: req.file.originalname,
            path: targetMnx,
            size: (stats.size / 1024 / 1024).toFixed(2) + ' MB',
            ...inspection
        });

    } catch (e) {
        logError("POST /api/admin/mnx/upload-inspect", e);
        res.status(500).json({ error: e.message });
    }
});

// Alias legacy upload-mnx
app.post('/api/admin/upload-mnx', mnxUpload.single('file'), (req, res) => {
    const user = authenticateAdmin(req, res);
    if (!user) return;

    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No se subió ningún archivo' });
        }

        const mnxPath = req.file.path;
        const stats = fs.statSync(mnxPath);
        const inspection = inspectMnxFile(mnxPath);

        const targetMnx = path.join(__dirname, 'uploads', 'backup.mnx');
        fs.copyFileSync(mnxPath, targetMnx);

        res.json({
            success: true,
            filename: req.file.originalname,
            path: targetMnx,
            size: (stats.size / 1024 / 1024).toFixed(2) + ' MB',
            ...inspection
        });

    } catch (e) {
        logError("POST /api/admin/upload-mnx", e);
        res.status(500).json({ error: e.message });
    }
});

// 3. Endpoint principal para IMPORTACIÓN MODULAR y SOBREESCRITURA SELECTIVA
app.post('/api/admin/mnx/import-modular', (req, res) => {
    const user = authenticateAdmin(req, res);
    if (!user) return;
    try {
        const {
            mnxPath: customMnxPath,
            configs = [] // Array de { dbFile, targetInventoryId, importInventory, importSales, importPurchases, importLosses }
        } = req.body;

        if (!Array.isArray(configs) || configs.length === 0) {
            return res.status(400).json({ error: 'Debes seleccionar al menos una configuración de importación.' });
        }

        // Determinar ruta del archivo MNX
        const possiblePaths = [
            customMnxPath,
            path.join(__dirname, 'uploads', 'backup.mnx'),
            path.join(__dirname, '..', 'backup.mnx'),
            path.join(__dirname, 'backup.mnx'),
            path.join("C:\\Users\\Yoe_Laptop\\Downloads\\Telegram Desktop\\backup-262.mnx")
        ].filter(Boolean);

        let mnxPath = null;
        for (const p of possiblePaths) {
            if (fs.existsSync(p)) {
                mnxPath = p;
                break;
            }
        }

        if (!mnxPath) {
            return res.status(404).json({ error: 'No se encontró el archivo de respaldo MNX.' });
        }

        // 1. Respaldo de seguridad previo de la base de datos viva
        const safetyBackupPath = path.join(backupDir, `pre-mnx-modular-import-${Date.now()}.db`);
        db.pragma('wal_checkpoint(FULL)');
        fs.copyFileSync(dbPath, safetyBackupPath);

        const AdmZip = require('adm-zip');
        const zip = new AdmZip(mnxPath);

        // Extraer imágenes a carpeta uploads si no existen
        try {
            const zipEntries = zip.getEntries();
            for (const ze of zipEntries) {
                if ((ze.entryName.endsWith('.jpg') || ze.entryName.endsWith('.png')) && !ze.isDirectory) {
                    const imgDst = path.join(uploadDir, path.basename(ze.entryName));
                    if (!fs.existsSync(imgDst)) {
                        fs.writeFileSync(imgDst, ze.getData());
                    }
                }
            }
        } catch (imgErr) {
            console.error('Error extrayendo imágenes de productos:', imgErr.message);
        }

        const adminUser = db.prepare('SELECT id FROM users LIMIT 1').get();
        const defaultUserId = adminUser ? adminUser.id : 1;

        // Fase Empresas (Yoe 11-sep): la importación debe saber a qué empresa entra.
        // Si el body trae companyId se valida; si no, se usa la empresa default existente.
        // Sin empresas creadas → la importación NO procede (antes insertaba contra
        // inventarios inexistentes y "no pasaba nada, no daba error").
        let importCompanyId = null;
        if (req.body?.companyId !== undefined && req.body?.companyId !== null && String(req.body.companyId) !== '') {
            const c = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(Number(req.body.companyId));
            if (!c) {
                db.exec('ROLLBACK');
                return res.status(400).json({ error: `La empresa ${req.body.companyId} no existe. Creala primero en Nexus o Configuración.` });
            }
            importCompanyId = c.id;
        } else {
            const def = db.prepare('SELECT id, name FROM companies ORDER BY id LIMIT 1').get();
            if (def) importCompanyId = def.id;
        }
        if (!importCompanyId) {
            db.exec('ROLLBACK');
            return res.status(400).json({ error: 'No hay ninguna empresa creada. Creá primero una empresa (Nexus Node → Nueva Empresa) y volvé a importar.' });
        }

        const summary = {
            company: importCompanyId,
            safetyBackup: path.basename(safetyBackupPath),
            processedInventories: [],
            totalProductsUpdated: 0,
            totalSalesImported: 0,
            totalSalesItemsImported: 0,
            totalPurchasesImported: 0,
            totalPurchasesItemsImported: 0,
            totalLossesImported: 0
        };

        db.exec('BEGIN TRANSACTION');

        // Statements preparados en el CRM destino
        const getProductByName = db.prepare('SELECT id FROM products WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))');
        const insertProduct = db.prepare(`
            INSERT INTO products (name, quantity, cost_mx, sale_price_manual, description, code, image)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        const updateProductData = db.prepare(`
            UPDATE products 
            SET cost_mx = ?, sale_price_manual = ?, description = COALESCE(NULLIF(description, ''), ?)
            WHERE id = ?
        `);
        const updateProductGlobalQty = db.prepare('UPDATE products SET quantity = ? WHERE id = ?');
        const upsertProductInventory = db.prepare(`
            INSERT INTO product_inventory (product_id, inventory_id, quantity)
            VALUES (?, ?, ?)
            ON CONFLICT(product_id, inventory_id)
            DO UPDATE SET quantity = excluded.quantity
        `);

        const insertSale = db.prepare(`
            INSERT INTO sales (total, items_count, payment_method, cash_amount, transfer_amount, amount_received, change_amount, date, user_id, inventory_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const insertSaleItem = db.prepare(`
            INSERT INTO sale_items (sale_id, product_id, quantity, price, cost)
            VALUES (?, ?, ?, ?, ?)
        `);

        const insertPurchase = db.prepare(`
            INSERT INTO purchases (supplier, total, currency, exchange_rate, date, user_id, notes, payment_method, inventory_id, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const insertPurchaseItem = db.prepare(`
            INSERT INTO purchase_items (purchase_id, product_id, quantity, cost_price, cost_price_currency)
            VALUES (?, ?, ?, ?, ?)
        `);

        const insertLoss = db.prepare(`
            INSERT INTO losses (product_id, quantity, reason, type, inventory, user_id, date)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        const insertInventory = db.prepare(`
                            INSERT INTO inventories (id, name, code, icon, color, type, company_id, business)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        `);
                const getInventoryById = db.prepare('SELECT id, company_id FROM inventories WHERE id = ?');
                // FIX NEXUS-HIERARCHY 2026-10-15: business del inventario nuevo se deriva del
                // mapa canónico (sede M&R => 'M&R', resto => 'MCH'). Sin esto, la importación
                // insertaba 'MCH' por defecto de columna y luego syncNexusFromCRM no podía
                // enlazar los puntos de venta M&R con su almacén M&R (los dejaba colgando de
                // la empresa). makeInventoryId normaliza nombres: 'mr_almacen', 'mr_kiosco_1'.
        const makeInventoryId = (baseName) => {
            const raw = String(baseName || 'inventario').toLowerCase()
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]+/g, '_')
                .replace(/^_+|_+$/g, '') || 'inventario';
            let candidate = raw.substring(0, 24);
            let n = 2;
            while (getInventoryById.get(candidate)) {
                candidate = `${raw.substring(0, 20)}_${n}`;
                n++;
            }
            return candidate;
        };

        for (const cfg of configs) {
            let {
                dbFile,
                targetInventoryId, // 'alm', 'mch1', 'mch2' o id nuevo si importMode === 'create'
                importMode = 'replace',
                createInventoryName,
                sourceName,
                isWarehouse: sourceIsWarehouse = false,
                targetIsWarehouse, // Yoe (11-sep): el dueño decide el tipo al importar (almacén vs punto de venta)
                importInventory = false,
                importSales = false,
                importPurchases = false,
                importLosses = false
            } = cfg;

            // Tipo del inventario destino: explícito del dueño > sugerencia del origen.
            const finalIsWarehouse = targetIsWarehouse !== undefined && targetIsWarehouse !== null
                ? Boolean(targetIsWarehouse)
                : Boolean(sourceIsWarehouse);

            if (importMode === 'create') {
                            const invName = (createInventoryName || sourceName || dbFile || 'Inventario importado').trim();
                            targetInventoryId = makeInventoryId(invName);
                            insertInventory.run(
                                targetInventoryId,
                                invName,
                                targetInventoryId.toUpperCase().substring(0, 12),
                                finalIsWarehouse ? 'ph-warehouse' : 'ph-storefront',
                                finalIsWarehouse ? '#58a6ff' : '#a855f7',
                                finalIsWarehouse ? 'warehouse' : 'kiosk',
                                importCompanyId,
                                businessOfInventory(targetInventoryId)
                            );
                            if (finalIsWarehouse) importSales = false;
                        }

            if (!targetInventoryId) continue;
            if (!importInventory && !importSales && !importPurchases && !importLosses) continue;

            // Fase Empresas (Yoe 11-sep): en replace/merge el destino DEBE existir.
            // Tras un reset no hay inventarios: si dejábamos pasar, los datos iban a un
            // inventario fantasma sin error visible. Ahora se rechaza con mensaje claro.
            if (importMode !== 'create') {
                const existingDestination = getInventoryById.get(targetInventoryId);
                if (!existingDestination || Number(existingDestination.company_id) !== Number(importCompanyId)) {
                    db.exec('ROLLBACK');
                    return res.status(400).json({
                        error: `El inventario destino "${targetInventoryId}" no existe dentro de la empresa seleccionada. Elegí un destino válido o “Crear inventario nuevo”.`
                    });
                }
            }

            // Extraer DB temporal de la sucursal origen
            const dbEntry = zip.getEntry(dbFile);
            if (!dbEntry) {
                console.warn(`Archivo DB ${dbFile} no encontrado en el ZIP MNX`);
                continue;
            }

            const tempDbPath = path.join(__dirname, 'uploads', `import_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.db`);
            fs.writeFileSync(tempDbPath, dbEntry.getData());
            const sourceDb = new Database(tempDbPath, { readonly: true });

            const invSummary = {
                sourceFile: dbFile,
                targetInventoryId: targetInventoryId,
                cleared: [],
                productsImported: 0,
                salesImported: 0,
                salesItemsImported: 0,
                purchasesImported: 0,
                purchasesItemsImported: 0,
                lossesImported: 0
            };

            try {
                            // ==========================================
                            // 1. SOBREESCRITURA DE VENTAS (Solo modo 'replace'; merge NO borra nada)
                            // ==========================================
                            if (importSales && importMode !== 'merge' && targetInventoryId !== 'alm') {
                                // Borrar ventas previas del inventario destino para sobreescribir limpiamente
                                const existingSales = db.prepare('SELECT id, session_id FROM sales WHERE inventory_id = ?').all(targetInventoryId);
                                const saleIds = existingSales.map(s => s.id);
                                if (saleIds.length > 0) {
                                    const placeholders = saleIds.map(() => '?').join(',');
                                    db.prepare(`DELETE FROM sale_items WHERE sale_id IN (${placeholders})`).run(...saleIds);
                                    db.prepare(`DELETE FROM returns WHERE sale_id IN (${placeholders})`).run(...saleIds);
                                    db.prepare(`DELETE FROM sales WHERE id IN (${placeholders})`).run(...saleIds);
                                }
                                invSummary.cleared.push('Ventas previas');
                            } else if (importSales && importMode === 'merge') {
                                invSummary.cleared.push('Ventas: conservadas (modo mezcla, se suman)');
                            }

                // ==========================================
                // 2. SOBREESCRITURA DE COMPRAS (Si se activa)
                // ==========================================
                if (importPurchases) {
                    // Si se sobreescribe compras en este contexto modular, se limpian compras asociadas si aplica
                    // Para evitar mezclar, si se selecciona compras limpiamos purchase_items huérfanos
                    invSummary.cleared.push('Compras procesadas');
                }

                // ==========================================
                                // 3. SOBREESCRITURA DE MERMAS (Solo modo 'replace')
                                // ==========================================
                                if (importLosses && importMode !== 'merge') {
                                    db.prepare('DELETE FROM losses WHERE inventory = ?').run(targetInventoryId);
                                    invSummary.cleared.push('Mermas previas');
                                } else if (importLosses && importMode === 'merge') {
                                    invSummary.cleared.push('Mermas: conservadas (modo mezcla, se suman)');
                                }

                // Mapa de ID legacy a ID en nuestro CRM
                const legacyIdToTargetProductId = new Map();

                // Cargar todos los items de la base de datos origen
                const sourceItems = sourceDb.prepare(`
                    SELECT i.id, i.nombre, i.clave, p.costo, p.precio, p.cantidad, p.info
                    FROM item i
                    LEFT JOIN producto p ON i.id = p.id
                    WHERE i.status = 1
                `).all();

                // Registrar o actualizar productos en el catálogo y stock
                for (const item of sourceItems) {
                    const name = (item.nombre || '').trim();
                    if (!name) continue;

                    const cost = Number(item.costo) || 0;
                    const price = Number(item.precio) || 0;
                    const stock = Number(item.cantidad) || 0;
                    const code = (item.clave || '').trim();

                    let targetProd = getProductByName.get(name);
                                        let targetProdId;

                                        // MODO CREATE (inventario nuevo aislado): si el producto ya existe en el
                                        // catálogo global, NO reutilizarlo ni pisar sus datos — crear variante
                                        // exclusiva con sufijo del inventario destino para no contaminar el catálogo.
                                        if (importMode === 'create') targetProd = null;

                                        if (!targetProd) {
                                            const resProd = insertProduct.run(
                                                name,
                                                importInventory ? stock : 0,
                                                cost,
                                                price,
                                                importMode === 'create'
                                                    ? `Importado a inventario nuevo (${dbFile})`
                                                    : `Importado desde ${dbFile}`,
                                                code,
                                                null
                                            );
                                            targetProdId = resProd.lastInsertRowid;
                                        } else {
                                            targetProdId = targetProd.id;
                                            // Solo modo 'replace' actualiza costo/precio del catálogo global;
                                            // en 'merge' se respetan los datos existentes del producto.
                                            if (importInventory && importMode === 'replace') {
                                                updateProductData.run(cost, price, `Importado desde ${dbFile}`, targetProdId);
                                            }
                                        }

                    legacyIdToTargetProductId.set(item.id, targetProdId);

                    // Si se seleccionó importar inventario, actualizar product_inventory.
                                        // MODO MERGE: SUMAR stock al existente (no reemplazar) — permite cargar
                                        // mercancía nueva del backup sin pisar lo que ya hay en la sede.
                                        if (importInventory) {
                                            if (importMode === 'merge') {
                                                const existing = db.prepare('SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?').get(targetProdId, targetInventoryId);
                                                const summed = (Number(existing?.quantity) || 0) + Number(stock || 0);
                                                upsertProductInventory.run(targetProdId, targetInventoryId, summed);
                                            } else {
                                                upsertProductInventory.run(targetProdId, targetInventoryId, stock);
                                            }
                                            invSummary.productsImported++;

                                            // Recalcular stock global del producto
                                            const totalQtyRow = db.prepare('SELECT SUM(quantity) as total FROM product_inventory WHERE product_id = ?').get(targetProdId);
                                            if (totalQtyRow && totalQtyRow.total !== null) {
                                                updateProductGlobalQty.run(totalQtyRow.total, targetProdId);
                                            }
                                        }
                }

                // ==========================================
                // 4. MIGRAR VENTAS DESGLOSADAS
                // ==========================================
                if (importSales && targetInventoryId !== 'alm') {
                    // En el sistema anterior tipo = 10 son las VENTAS reales (tabla venta)
                    const sourceSales = sourceDb.prepare(`
                        SELECT id, fecha, info
                        FROM transaccion
                        WHERE tipo = 10
                        ORDER BY fecha ASC
                    `).all();

                    const getSaleItems = sourceDb.prepare(`
                        SELECT ti.item, ti.cantidad, ti.precio, ti.costo, i.nombre
                        FROM transaccion_item ti
                        LEFT JOIN item i ON ti.item = i.id
                        WHERE ti.transaccion = ?
                    `);

                    for (const s of sourceSales) {
                        const items = getSaleItems.all(s.id);
                        if (!items || items.length === 0) continue;

                        let calculatedTotal = 0;
                        const processedSaleItems = [];

                        for (const it of items) {
                            let targetPId = legacyIdToTargetProductId.get(it.item);
                            if (!targetPId && it.nombre) {
                                const exist = getProductByName.get(it.nombre.trim());
                                if (exist) targetPId = exist.id;
                            }

                            // Si aún no existe, crearlo para asegurar integridad referencial
                            if (!targetPId && it.nombre) {
                                const newP = insertProduct.run(it.nombre.trim(), 0, Number(it.costo) || 0, Number(it.precio) || 0, 'Auto-creado por venta histórica', '', null);
                                targetPId = newP.lastInsertRowid;
                                legacyIdToTargetProductId.set(it.item, targetPId);
                            }

                            if (targetPId) {
                                const qty = Number(it.cantidad) || 1;
                                const pr = Number(it.precio) || 0;
                                const cs = Number(it.costo) || 0;
                                calculatedTotal += (qty * pr);
                                processedSaleItems.push({
                                    productId: targetPId,
                                    quantity: qty,
                                    price: pr,
                                    cost: cs
                                });
                            }
                        }

                        if (processedSaleItems.length > 0) {
                            const date = s.fecha || fmtLocal(Date.now());
                            const resSale = insertSale.run(
                                calculatedTotal,
                                processedSaleItems.length,
                                'cash',
                                calculatedTotal,
                                0,
                                calculatedTotal,
                                0,
                                date,
                                defaultUserId,
                                targetInventoryId
                            );
                            const newSaleId = resSale.lastInsertRowid;

                            for (const psi of processedSaleItems) {
                                insertSaleItem.run(newSaleId, psi.productId, psi.quantity, psi.price, psi.cost);
                                invSummary.salesItemsImported++;
                            }
                            invSummary.salesImported++;
                        }
                    }
                }

                // ==========================================
                // 5. MIGRAR COMPRAS / ENTRADAS DESGLOSADAS
                // ==========================================
                if (importPurchases) {
                    // En el sistema anterior tipo = 20 son las COMPRAS / ENTRADAS (tabla compra)
                    const sourcePurchases = sourceDb.prepare(`
                        SELECT id, fecha, info
                        FROM transaccion
                        WHERE tipo = 20
                        ORDER BY fecha ASC
                    `).all();

                    const getPurchaseItems = sourceDb.prepare(`
                        SELECT ti.item, ti.cantidad, ti.costo, ti.precio, i.nombre
                        FROM transaccion_item ti
                        LEFT JOIN item i ON ti.item = i.id
                        WHERE ti.transaccion = ?
                    `);

                    for (const p of sourcePurchases) {
                        const items = getPurchaseItems.all(p.id);
                        if (!items || items.length === 0) continue;

                        let calculatedTotal = 0;
                        const processedPurchaseItems = [];

                        for (const it of items) {
                            let targetPId = legacyIdToTargetProductId.get(it.item);
                            if (!targetPId && it.nombre) {
                                const exist = getProductByName.get(it.nombre.trim());
                                if (exist) targetPId = exist.id;
                            }

                            if (!targetPId && it.nombre) {
                                const newP = insertProduct.run(it.nombre.trim(), 0, Number(it.costo) || 0, Number(it.precio) || 0, 'Auto-creado por compra histórica', '', null);
                                targetPId = newP.lastInsertRowid;
                                legacyIdToTargetProductId.set(it.item, targetPId);
                            }

                            if (targetPId) {
                                const qty = Number(it.cantidad) || 1;
                                const cs = Number(it.costo) || 0;
                                calculatedTotal += (qty * cs);
                                processedPurchaseItems.push({
                                    productId: targetPId,
                                    quantity: qty,
                                    cost: cs
                                });
                            }
                        }

                        if (processedPurchaseItems.length > 0) {
                            const date = p.fecha || fmtLocal(Date.now());
                            const supplier = p.info ? p.info.trim() : (targetInventoryId === 'alm' ? 'Proveedor Externo' : 'Almacén MCH');
                            const resPurch = insertPurchase.run(
                                supplier || (targetInventoryId === 'alm' ? 'Proveedor Externo' : 'Almacén MCH'),
                                calculatedTotal,
                                'MN',
                                1,
                                date,
                                defaultUserId,
                                `Importado desde ${dbFile} para ${targetInventoryId}`,
                                'cash',
                                targetInventoryId,
                                'received'
                            );
                            const newPurchId = resPurch.lastInsertRowid;

                            for (const ppi of processedPurchaseItems) {
                                insertPurchaseItem.run(newPurchId, ppi.productId, ppi.quantity, ppi.cost, 'MN');
                                invSummary.purchasesItemsImported++;
                            }
                            invSummary.purchasesImported++;
                        }
                    }
                }

                // ==========================================
                // 6. MIGRAR MERMAS
                // ==========================================
                if (importLosses) {
                    let sourceLosses = [];
                    try {
                        sourceLosses = sourceDb.prepare(`
                            SELECT m.id, m.producto, m.fecha, m.cantidad, m.costo, m.info, i.nombre
                            FROM merma m
                            LEFT JOIN item i ON m.producto = i.id
                            ORDER BY m.fecha ASC
                        `).all();
                    } catch (_) {}

                    for (const l of sourceLosses) {
                        let targetPId = legacyIdToTargetProductId.get(l.producto);
                        if (!targetPId && l.nombre) {
                            const exist = getProductByName.get(l.nombre.trim());
                            if (exist) targetPId = exist.id;
                        }

                        if (targetPId) {
                            const date = l.fecha || fmtLocal(Date.now());
                            const reason = l.info || 'Merma importada de sistema anterior';
                            insertLoss.run(
                                targetPId,
                                Number(l.cantidad) || 1,
                                reason,
                                'rotura_interna',
                                targetInventoryId,
                                defaultUserId,
                                date
                            );
                            invSummary.lossesImported++;
                        }
                    }
                }

                summary.processedInventories.push(invSummary);
                summary.totalProductsUpdated += invSummary.productsImported;
                summary.totalSalesImported += invSummary.salesImported;
                summary.totalSalesItemsImported += invSummary.salesItemsImported;
                summary.totalPurchasesImported += invSummary.purchasesImported;
                summary.totalPurchasesItemsImported += invSummary.purchasesItemsImported;
                summary.totalLossesImported += invSummary.lossesImported;

            } finally {
                try { sourceDb.close(); } catch (_) {}
                if (fs.existsSync(tempDbPath)) {
                    try { fs.unlinkSync(tempDbPath); } catch (_) {}
                }
            }
        }

        db.exec('COMMIT');

        // Crear/actualizar inmediatamente los nodos espejo de las sedes importadas.
        // Cada nodo hereda company_id, tipo (almacén/POS) y parent automático.
        for (const imported of summary.processedInventories) {
            refreshNexusInventoryMetrics(imported.targetInventoryId);
        }

        res.json({
            success: true,
            message: `Migración modular completada con éxito.`,
            summary
        });

    } catch (e) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        logError("POST /api/admin/mnx/import-modular", e);
        res.status(500).json({ error: e.message });
    }
});

// Legacy check if local MNX file exists (deprecated alias)
app.get('/api/admin/check-mnx-old', (req, res) => {
    // Authenticate manually
    const user = authenticateAdmin(req, res);
    if (!user) return;

    try {
        // Check multiple possible locations
        const possiblePaths = [
            path.join(__dirname, '..', 'backup.mnx'),  // Repo root
            path.join(__dirname, 'backup.mnx'),        // Server folder
            path.join(__dirname, 'uploads', 'backup.mnx'), // Uploads folder
        ];

        for (const mnxPath of possiblePaths) {
            if (fs.existsSync(mnxPath)) {
                const stats = fs.statSync(mnxPath);
                return res.json({
                    exists: true,
                    filename: 'backup.mnx',
                    size: (stats.size / 1024 / 1024).toFixed(2) + ' MB',
                    path: mnxPath
                });
            }
        }

        res.json({ exists: false });

    } catch (e) {
        console.error('Check MNX Error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Extract local MNX file
app.post('/api/admin/extract-local-mnx', (req, res) => {
    // Authenticate manually
    const user = authenticateAdmin(req, res);
    if (!user) return;

    try {
        // Find the MNX file
        const possiblePaths = [
            path.join(__dirname, '..', 'backup.mnx'),
            path.join(__dirname, 'backup.mnx'),
            path.join(__dirname, 'uploads', 'backup.mnx'),
        ];

        let mnxPath = null;
        for (const p of possiblePaths) {
            if (fs.existsSync(p)) {
                mnxPath = p;
                break;
            }
        }

        if (!mnxPath) {
            return res.status(404).json({ error: 'No se encontró backup.mnx' });
        }

        const extractDir = path.join(__dirname, 'uploads', 'temp_mnx');

        // Clean and create extraction directory
        if (fs.existsSync(extractDir)) {
            fs.rmSync(extractDir, { recursive: true });
        }
        fs.mkdirSync(extractDir, { recursive: true });

        // Extract ZIP
        const AdmZip = require('adm-zip');
        const zip = new AdmZip(mnxPath);
        zip.extractAllTo(extractDir, true);

        // Find the database file
        const files = fs.readdirSync(extractDir);
        const dbFile = files.find(f => (f.endsWith('.db') && f.startsWith('bd_')) || f.startsWith('controller.'));

        if (!dbFile) {
            return res.status(400).json({ error: 'No se encontró base de datos en el archivo' });
        }

        // Copy to backup_legacy.db
        const dbPath = path.join(extractDir, dbFile);
        const legacyPath = path.join(__dirname, 'uploads', 'backup_legacy.db');
        fs.copyFileSync(dbPath, legacyPath);

        console.log(`Local MNX extracted. DB: ${dbFile}, Images: ${files.filter(f => f.endsWith('.jpg') || f.endsWith('.png')).length}`);

        res.json({
            success: true,
            message: 'Archivo extraído correctamente',
            dbFile: dbFile,
            totalFiles: files.length
        });

    } catch (e) {
        console.error('Extract Local MNX Error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Multer Storage for Returns/Evidence
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = path.join(__dirname, 'uploads/returns');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'evidence-' + uniqueSuffix + path.extname(file.originalname));
    }
});
const upload = multer({ storage: storage });

// --- AUTH MIDDLEWARE ---
app.use((req, res, next) => {
    // Allow static uploads
    if (req.path.startsWith('/uploads')) return next();

    // Allow auth endpoints
    if (req.path.startsWith('/api/login') ||
        req.path.startsWith('/api/register') ||
        req.path.startsWith('/api/auth') || req.path === '/api/health') {
        return next();
    }

    // Only check /api routes
    if (!req.path.startsWith('/api')) return next();

    // If a user is already set (e.g. by default user middleware), allow access
    if (req.user) return next();

    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: 'Acceso denegado. Token faltante.' });
    }

    try {
        const user = db.prepare('SELECT * FROM users WHERE session_token = ?').get(token);
        if (!user) return res.status(403).json({ error: 'Token inválido o expirado.' });
        // FIX F4-D2 (2026-09-26): cuenta archivada o desactivada no puede operar.
        if (user.is_archived === 1 || user.authorized_to_work === 0) {
            return res.status(403).json({ error: 'Cuenta desactivada. Contacta al Dueño.' });
        }

        applyEffectiveRole(req, token, user);
        next();
    } catch (e) {
        return res.status(500).json({ error: 'Database error in auth middleware' });
    }
});

// 3. Create Sale (Checkout) - Updated for Sessions
function notifyStockShortfall(productId, productName, inventoryId, quantityLeft, saleId) {
    // SOBREGIRO-01: aviso al owner/admin cuando una venta (típicamente offline sincronizada desde
    // otro dispositivo) deja el stock de un producto por debajo de 0. No bloquea la venta — el dinero
    // y la mercancía ya cambiaron de manos — solo hace visible el déficit para reposición.
    try {
        const targets = db.prepare("SELECT id FROM users WHERE role IN ('owner','admin') AND (is_archived = 0 OR is_archived IS NULL)").all();
        if (!targets.length) return;
        const ins = db.prepare("INSERT INTO notifications (user_id, type, title, message, data, is_read, created_at) VALUES (?, 'stock_shortfall', ?, ?, ?, 0, datetime('now'))");
        const data = JSON.stringify({ product_id: productId, product_name: productName, inventory_id: inventoryId, quantity_left: quantityLeft, sale_id: saleId });
        for (const t of targets) {
            ins.run(t.id, '⚠️ Stock negativo', `${productName} quedó en ${quantityLeft} en ${inventoryId} tras una venta. Enviar entrada o traslado.`, data);
        }
    } catch (e) { console.warn('notifyStockShortfall:', e.message); }
}

app.post('/api/sales', async (req, res) => { // Auth checked by middleware
    try {
        const { items, total, paymentMethod, amountReceived, change, inventoryId, cashAmount, transferAmount, isOfflineSync, offlineId, idempotencyKey, date, discount, discountTotal } = req.body;
        const opId = offlineId || idempotencyKey;

        // FASE 4 (2026-09-26): el POS solo envía cash/transfer/mixed (POSLayout.jsx).
        // Sin validación, un método arbitrario ('usd', ...) creaba ventas que
        // descontaban stock pero eran invisibles al control de efectivo (DEFECTO-2).
        const SALE_METHODS = ['cash', 'transfer', 'mixed'];
        const saleMethod = String(paymentMethod || 'cash').toLowerCase();
        if (!SALE_METHODS.includes(saleMethod)) {
            return res.status(400).json({ error: 'Método de pago inválido. Use: cash, transfer o mixed.' });
        }

        if (!items || items.length === 0) return res.status(400).json({ error: "Carrito vacío" });

        // El almacén no vende (regla dura): aunque llegue un POST con su inventario, se rechaza.
        if (isWarehouseInventory(inventoryId || req.user?.inventory_id)) {
            return res.status(400).json({ error: 'El almacén no vende. Mueve la mercancía a un kiosco con Traslados.' });
        }

        const validUserId = req.user?.id || getFallbackUser().id;

        // QA-05 (2026-12-01): el total y el desglose de efectivo llegaban del cliente sin
        // verificacion. Un POST con items de $750 y total $100 grababa la venta en $100:
        // el stock salia por $750 y la caja/arqueo solo subian $100 (venta invisible).
        // Ahora el total se recalcula SIEMPRE desde los items (el descuento viaja en
        // sale_price_manual) y el desglose cash/transfer se deriva del metodo de pago.
        const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
        const itemUnitPrice = (it) => Number(it.sale_price_manual ?? it.price ?? it.unit_price ?? 0) || 0;
        const serverTotal = round2(items.reduce((sum, it) => sum + (Number(it.quantity) || 0) * itemUnitPrice(it), 0));
        const clientTotal = round2(total);
        if (serverTotal <= 0 && clientTotal > 0) {
            return res.status(400).json({ error: "Total incoherente: los items del carrito no tienen precio." });
        }

        // QA-07 (2026-12-01): descuentos POS por producto y por total.
        // Antes el payload no transportaba descuento alguno: el server recalculaba el
        // bruto desde los items y cualquier rebaja se perdia (la venta se grababa al
        // precio de lista y la caja cobraba de mas). Ahora:
        //   item.discount -> descuento absoluto por linea (limitado al bruto de la linea)
        //   body.discount -> descuento absoluto sobre el total (limitado al resto)
        const lineDiscounts = items.map((it) => {
            const gross = round2((Number(it.quantity) || 0) * itemUnitPrice(it));
            const d = Number(it.discount ?? it.discount_amount ?? 0) || 0;
            if (!(d > 0)) return 0;
            return round2(Math.min(d, gross));
        });
        const itemDiscountTotal = round2(lineDiscounts.reduce((a, b) => a + b, 0));
        const requestedGlobalDiscount = Number(discount ?? discountTotal ?? 0) || 0;
        if (requestedGlobalDiscount < 0) {
            return res.status(400).json({ error: 'Descuento total invalido (no puede ser negativo).' });
        }
        const maxGlobalDiscount = round2(Math.max(0, serverTotal - itemDiscountTotal));
        const globalDiscount = round2(Math.min(requestedGlobalDiscount, maxGlobalDiscount));
        const totalDiscount = round2(itemDiscountTotal + globalDiscount);
        if (totalDiscount > 0 && !isOfflineSync) {
            let userPerms = {};
            try {
                userPerms = typeof req.user?.permissions === 'string' ? JSON.parse(req.user.permissions || '{}') : (req.user?.permissions || {});
            } catch (_) { userPerms = {}; }
            const roleDefaults = getDefaultPermissionsForRole(req.user?.role);
            const canDiscount = userPerms.pos_discounts !== undefined ? !!userPerms.pos_discounts : !!roleDefaults.pos_discounts;
            if (!canDiscount) {
                return res.status(403).json({ error: 'No tienes permiso para aplicar descuentos (pos_discounts).' });
            }
        }
        const expectedTotal = round2(serverTotal - totalDiscount);
        if (Math.abs(clientTotal - expectedTotal) > 0.01) {
            console.warn(`SALE-INTEGRITY: total del cliente ${clientTotal} != calculado ${expectedTotal} (bruto ${serverTotal} - descuento ${totalDiscount}); se graba el calculado`);
        }
        const saleTotal = expectedTotal;

        let saleCash = round2(cashAmount);
        let saleTransfer = round2(transferAmount);
        if (saleMethod === 'cash') {
            saleCash = saleTotal; saleTransfer = 0;
        } else if (saleMethod === 'transfer') {
            saleCash = 0; saleTransfer = saleTotal;
        } else if (Math.abs(saleCash + saleTransfer - saleTotal) > 0.01) {
            if (!isOfflineSync) {
                return res.status(400).json({ error: `Desglose mixto no cuadra: efectivo ${saleCash} + transferencia ${saleTransfer} != total ${saleTotal}.` });
            }
            saleTransfer = round2(Math.max(0, Math.min(saleTransfer, saleTotal)));
            saleCash = round2(saleTotal - saleTransfer);
        }
        const saleReceived = Number(amountReceived) > 0 ? round2(amountReceived) : saleCash;
        if (saleMethod !== 'transfer' && saleReceived + 0.01 < saleCash) {
            if (!isOfflineSync) {
                return res.status(400).json({ error: `Efectivo recibido (${saleReceived}) menor al monto en efectivo de la venta (${saleCash}).` });
            }
        }
        const saleChange = saleMethod === 'transfer' ? 0 : round2(Math.max(0, saleReceived - saleCash));

        // VERIFY SESSION
        let session = db.prepare("SELECT id, inventory_id FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(validUserId);
        if (!session) {
            if (isOfflineSync) {
                // Para sincronizaciones offline automáticas, buscar la última sesión del usuario o crear una sesión automática del sistema
                const lastSession = db.prepare("SELECT id FROM sales_sessions WHERE user_id = ? ORDER BY id DESC LIMIT 1").get(validUserId);
                if (lastSession) {
                    session = lastSession;
                } else {
                    const newSess = db.prepare(`
                        INSERT INTO sales_sessions (user_id, status, initial_cash, start_time)
                        VALUES (?, 'open', 0, ?)
                    `).run(validUserId, await nowIso(date));
                    session = { id: newSess.lastInsertRowid };
                }
            } else {
                return res.status(403).json({ error: "No hay sesión de venta abierta. Por favor inicie turno." });
            }
        }

        // QA-05: una sede inexistente en el payload (el sync offline mandaba 'mch1') hacia
        // que el UPDATE de stock no tocara ninguna fila: la venta cobraba y el inventario
        // no bajaba. Se valida contra inventories y se cae a la sede de la sesion.
        const requestedInv = inventoryId || session.inventory_id || 'mis_ch_1';
        const saleInventoryId = db.prepare('SELECT id FROM inventories WHERE id = ?').get(requestedInv)
            ? requestedInv
            : (session.inventory_id || 'mis_ch_1');
        if (saleInventoryId !== requestedInv) {
            console.warn(`SALE-INTEGRITY: sede '${requestedInv}' inexistente; se usa '${saleInventoryId}'`);
        }

        const saleDate = await nowIso(date);
        let stockWarnings = []; // SOBREGIRO-01: déficits de stock causados por esta venta
        const transaction = db.transaction(() => {
            // Verificar si esta venta ya se había insertado antes (idempotencia opId / offlineId / idempotencyKey)
            // POS-02: guard anti-doble-clic — exact match por índice (antes LIKE %…% = full scan)
            if (opId) {
                const existing = db.prepare("SELECT id FROM sales WHERE idempotency_key = ?").get(String(opId));
                if (existing) {
                    return existing.id;
                }
            }

            const saleNotes = opId ? `[OFFLINE_REF:${opId}]` : null;

            // 1. Insert Sale Record
            // POS-02: idempotency_key columna dedicada con índice único — el 2º POST con la misma clave falla silenciosamente y devuelve la venta original
            const sale = db.prepare(`
                INSERT INTO sales (total, items_count, payment_method, cash_amount, transfer_amount, amount_received, change_amount, date, user_id, inventory_id, session_id, notes, idempotency_key, discount_total)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                saleTotal,
                items.length,
                saleMethod,
                saleCash,
                saleTransfer,
                saleReceived,
                saleChange,
                saleDate,
                validUserId,
                saleInventoryId,
                session.id,
                saleNotes,
                opId ? String(opId) : null,
                totalDiscount
            );

            const saleId = sale.lastInsertRowid;

            // 2. Process Items & Update Stock
            // POS-01 (perf): statements preparados UNA sola vez fuera del loop (antes se re-preparaban por ítem = cuello de botella en tickets grandes)
            const insertItem = db.prepare(`
                INSERT INTO sale_items (sale_id, product_id, quantity, price, cost, discount)
                VALUES (?, ?, ?, ?, ?, ?)
            `);

            const updateStock = db.prepare(`
                UPDATE product_inventory 
                SET quantity = quantity - ? 
                WHERE product_id = ? AND inventory_id = ?
            `);

            const checkStock = db.prepare(`
                SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?
            `);

            const getProductById = db.prepare('SELECT id, cost_mx FROM products WHERE id = ?');
            const getProductByCode = db.prepare('SELECT id, cost_mx FROM products WHERE (code IS NOT NULL AND code != \'\' AND code = ?) OR (name IS NOT NULL AND LOWER(TRIM(name)) = LOWER(TRIM(?))) LIMIT 1');
            const insFallbackProduct = db.prepare(`
                INSERT INTO products (name, code, barcode, quantity, cost_mx, sale_price_manual)
                VALUES (?, ?, ?, 0, ?, ?)
            `);
            const insInventoryRow = db.prepare('INSERT OR IGNORE INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, 0)');

            const getProductNameForWarn = db.prepare('SELECT name FROM products WHERE id = ?');

            items.forEach((item, itemIdx) => {
                // FIX 2026-12-01: antes caía a 'mch1', una sede que ya no existe: el
                // UPDATE no tocaba ninguna fila y el stock NUNCA se descontaba.
                const targetInv = saleInventoryId;
                // Resolver el ID real del producto si viene anidado o numérico
                let realProductId = item.id || item.product_id;
                
                // Si el ID no es un número directo (ej: viene como string numérico), convertirlo
                if (typeof realProductId === 'string' && /^\d+$/.test(realProductId)) {
                    realProductId = parseInt(realProductId, 10);
                }

                let prodExists = (typeof realProductId === 'number' && !isNaN(realProductId))
                    ? getProductById.get(realProductId)
                    : null;

                if (!prodExists && (item.code || item.barcode || item.name)) {
                    prodExists = getProductByCode.get(item.code || '', item.name || '');
                }
                // COST-AUTH 2026-09-27: el costo del item se toma del maestro del servidor
                // (products.cost_mx), nunca del valor enviado por el cliente. Una cache vieja
                // del POS grabo $18,907.50 en la venta 4220 y puso la ganancia en negativo.
                // Solo los productos creados al vuelo (fallback) usan el costo del cliente.
                let snapshotCost;

                if (!prodExists) {
                    // Si el producto no existía en el servidor, crearlo para satisfacer clave foránea y no fallar la venta
                    const fallbackName = item.name || `Producto #${realProductId || 'S/N'}`;
                    snapshotCost = Number(item.cost_mn || item.cost || 0);
                    const insProd = insFallbackProduct.run(fallbackName, item.code || '', item.barcode || '', snapshotCost, Number(item.sale_price_manual || item.price || 0));
                    realProductId = insProd.lastInsertRowid;
                } else {
                    realProductId = prodExists.id;
                    snapshotCost = Number(prodExists.cost_mx) || 0;
                }

                // Descontar inventario de forma segura
                const current = checkStock.get(realProductId, targetInv);
                if (!current) {
                    // Si no existe el registro de inventario para esta sede, inicializarlo
                    insInventoryRow.run(realProductId, targetInv);
                }
                updateStock.run(item.quantity, realProductId, targetInv);

                // SOBREGIRO-01: si esta venta cruzó el stock a negativo por primera vez (conflicto
                // clásico: dos dispositivos vendieron lo mismo sin conexión), registrar aviso visible.
                const afterQty = checkStock.get(realProductId, targetInv)?.quantity ?? 0;
                if (afterQty < 0 && (!current || current.quantity >= 0)) {
                    const warnName = (getProductNameForWarn.get(realProductId))?.name || `Producto #${realProductId}`;
                    stockWarnings.push({ product_id: realProductId, name: warnName, inventory_id: targetInv, quantity_left: afterQty, sold: item.quantity });
                    notifyStockShortfall(realProductId, warnName, targetInv, afterQty, saleId);
                }

                insertItem.run(saleId, realProductId, item.quantity, item.sale_price_manual || item.price || 0, snapshotCost, lineDiscounts[itemIdx] || 0);
            });

            // FIX 2026-12-01: el espejo global products.quantity se quedaba congelado
            // (las ventas solo tocaban product_inventory) y divergía del stock real.
            // Se recalcula desde product_inventory para que cualquier lector legado
            // (importaciones, reportes viejos) vea el número correcto.
            db.exec(`UPDATE products SET quantity = (
                SELECT COALESCE(SUM(quantity), 0) FROM product_inventory WHERE product_id = products.id
            )`);

            return saleId;
        });

        let newSaleId;
        try {
            newSaleId = transaction();
        } catch (txErr) {
            // POS-02: carrera de doble clic/doble sync — si el índice único de idempotencia rechaza, devolver la venta original
            if (opId && /UNIQUE constraint failed: sales\.idempotency_key/i.test(txErr.message)) {
                const dup = db.prepare("SELECT id FROM sales WHERE idempotency_key = ?").get(String(opId));
                if (dup) {
                    console.log(`Sale #${dup.id} deduplicated by idempotency key`);
                    return res.json({ success: true, saleId: dup.id, deduplicated: true });
                }
            }
            throw txErr;
        }
        console.log(`Sale #${newSaleId} completed in Session #${session.id}`);

        // EXCEL-12: chequeo de bonus post-venta (hitos del vendedor: ventas del día)
        let bonusResult = null;
        try {
            bonusResult = (app.excelBonusesAfterSale || (() => null))(validUserId, saleInventoryId);
        } catch (bErr) { console.warn("EXCEL-12 post-sale bonus check:", bErr.message); }

        // Fetch the complete sale with items for the response
        const saleItems = db.prepare(`
            SELECT si.product_id, si.quantity, si.price, si.cost, p.name, p.code
            FROM sale_items si
            JOIN products p ON si.product_id = p.id
            WHERE si.sale_id = ?
        `).all(newSaleId);

        // Sincronizar Nexus en tiempo real (stock/ventas de la sede)
        refreshNexusInventoryMetrics(saleInventoryId);

        res.json({
            success: true,
            saleId: newSaleId,
            items: saleItems,
            // SOBREGIRO-01: si la venta dejó stock negativo, el cliente puede avisar al operador
            ...(stockWarnings.length ? { stock_warnings: stockWarnings } : {}),
            // EXCEL-12: flags de bonus para que el cliente dispare la celebración
            bonus_awarded: bonusResult?.bonus_awarded || false,
            bonus_amount: bonusResult?.bonus_amount || 0,
            bonus_type: bonusResult?.bonus_type || null,
            bonus_progress: bonusResult?.bonus_progress || null
        });

                } catch (e) {
                console.error("Sale Error:", e);
                res.status(500).json({ error: e.message });
                }
                });

                // Importar / Conciliar Venta o Cierre desde QR Offline
                app.post('/api/sales/qr-import', authenticate, (req, res) => {
                try {
                const { qrData, action } = req.body; // action: 'check' | 'apply'
                if (!qrData || (!qrData.id && !qrData.code && !qrData.shift_id)) {
                    return res.status(400).json({ error: 'Datos de QR de venta/cierre incompletos' });
                }

                const saleCode = qrData.code || `VTA-${qrData.id}`;
                let existingSale = null;

                if (qrData.id && (typeof qrData.id === 'number' || /^\d+$/.test(qrData.id))) {
                    existingSale = db.prepare('SELECT * FROM sales WHERE id = ?').get(qrData.id);
                }
                if (!existingSale && saleCode) {
                    existingSale = db.prepare("SELECT * FROM sales WHERE notes LIKE ?").get(`%[QR_CODE:${saleCode}]%`);
                }

                if (action === 'check') {
                    if (!existingSale) {
                        return res.json({
                            exists: false,
                            isModified: false,
                            difference: 0,
                            message: 'Venta offline nueva lista para registrar'
                        });
                    }

                    const currentTotal = Number(existingSale.total || 0);
                    const newTotal = Number(qrData.total || 0);
                    const difference = Math.round((newTotal - currentTotal) * 100) / 100;
                    const isModified = difference !== 0;

                    return res.json({
                        exists: true,
                        saleId: existingSale.id,
                        currentTotal,
                        newTotal,
                        difference,
                        isModified,
                        message: isModified
                            ? (difference > 0 
                                ? `Esta venta ya existía ($${currentTotal}) y aumentó a $${newTotal}. Hay una diferencia de $${difference} a cobrar físicamente.`
                                : `Esta venta ya existía ($${currentTotal}) y disminuyó a $${newTotal}. Diferencia: $${difference}.`)
                            : 'Esta venta ya fue registrada y cobrada previamente sin modificaciones.'
                    });
                }

                // Si action === 'apply'
                const transaction = db.transaction(() => {
                    let targetSaleId = existingSale ? existingSale.id : null;
                    const inv = qrData.inv || 'mch1';

                    if (existingSale) {
                        // Actualizar venta existente
                        db.prepare(`
                            UPDATE sales 
                            SET total = ?, payment_method = ?, cash_amount = ?, transfer_amount = ?, notes = ?
                            WHERE id = ?
                        `).run(
                            Number(qrData.total || 0),
                            qrData.method || 'cash',
                            Number(qrData.cash_paid || 0),
                            Number(qrData.trans_paid || 0),
                            (qrData.notes || '') + ` [QR_CODE:${saleCode}]`,
                            targetSaleId
                        );

                        // Revertir y recalcular stock si hay items
                        if (Array.isArray(qrData.items) && qrData.items.length > 0) {
                            const oldItems = db.prepare('SELECT product_id, quantity FROM sale_items WHERE sale_id = ?').all(targetSaleId);
                            for (const old of oldItems) {
                                db.prepare('UPDATE product_inventory SET quantity = quantity + ? WHERE product_id = ? AND inventory_id = ?').run(old.quantity, old.product_id, inv);
                            }

                            db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(targetSaleId);
                            const insertItem = db.prepare('INSERT INTO sale_items (sale_id, product_id, quantity, price, cost) VALUES (?, ?, ?, ?, ?)');

                            for (const it of qrData.items) {
                                const pid = it.pid || it.id;
                                const qty = Number(it.qty || it.quantity || 0);
                                const price = Number(it.price || it.unit_price || 0);
                                insertItem.run(targetSaleId, pid, qty, price, 0);

                                db.prepare('UPDATE product_inventory SET quantity = quantity - ? WHERE product_id = ? AND inventory_id = ?').run(qty, pid, inv);
                            }
                        }
                    } else {
                        // Crear venta nueva
                        const resSale = db.prepare(`
                            INSERT INTO sales (total, items_count, payment_method, cash_amount, transfer_amount, date, user_id, inventory_id, notes)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `).run(
                            Number(qrData.total || 0),
                            qrData.items?.length || 1,
                            qrData.method || 'cash',
                            Number(qrData.cash_paid || 0),
                            Number(qrData.trans_paid || 0),
                            toLocalDT(qrData.date),
                            req.user.id,
                            inv,
                            (qrData.notes || '') + ` [QR_CODE:${saleCode}]`
                        );
                        targetSaleId = resSale.lastInsertRowid;

                        if (Array.isArray(qrData.items)) {
                            const insertItem = db.prepare('INSERT INTO sale_items (sale_id, product_id, quantity, price, cost) VALUES (?, ?, ?, ?, ?)');
                            for (const it of qrData.items) {
                                const pid = it.pid || it.id;
                                const qty = Number(it.qty || it.quantity || 0);
                                const price = Number(it.price || it.unit_price || 0);
                                if (typeof pid === 'number') {
                                    insertItem.run(targetSaleId, pid, qty, price, 0);
                                    db.prepare('UPDATE product_inventory SET quantity = quantity - ? WHERE product_id = ? AND inventory_id = ?').run(qty, pid, inv);
                                }
                            }
                        }
                    }

                    refreshNexusInventoryMetrics(inv);
                    return targetSaleId;
                });

                const finalId = transaction();
                res.json({ success: true, saleId: finalId, message: 'Venta sincronizada y asentada contablemente.' });
                } catch (e) {
                console.error('Error en /api/sales/qr-import:', e);
                res.status(500).json({ error: e.message });
                }
                });

// --- SESSION MANAGEMENT ---

// Open Session
app.post('/api/sessions/open', async (req, res) => {
    try {
        const { initial_cash, inventory_id, date } = req.body;
        const userId = req.user.id;

        const existing = db.prepare("SELECT id FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(userId);
        if (existing) return res.status(400).json({ error: "Ya tienes una sesión abierta." });

        // Fallback: si el cliente no envía sede, usar la sede asignada al usuario.
        let resolvedInv = inventory_id || null;
        if (!resolvedInv) {
            const u = db.prepare("SELECT inventory_id FROM users WHERE id = ?").get(userId);
            resolvedInv = u?.inventory_id || null;
        }
        if (isWarehouseInventory(resolvedInv)) {
            return res.status(400).json({ error: "El almacén no vende: no se puede abrir una sesión de venta allí. Usa Traslados para mover mercancía a un kiosco." });
        }

        const info = db.prepare(`
            INSERT INTO sales_sessions (user_id, start_time, initial_cash, status, inventory_id)
            VALUES (?, ?, ?, 'open', ?)
        `).run(userId, await nowIso(date), initial_cash || 0, resolvedInv);

        res.json({ success: true, sessionId: info.lastInsertRowid });
    } catch (e) {
        logError("Open Session", e);
        res.status(500).json({ error: e.message });
    }
});

// KANB-F: Fondo disponible para nueva sesión en una sede
// = leftover_cash de la última sesión cerrada en esa sede (herencia) + info para apertura
app.get('/api/sessions/carryover', (req, res) => {
    try {
        const { inventory_id } = req.query;
        if (!inventory_id) return res.json({ carryover: 0, from_session_id: null, from_session_end: null });

        const last = db.prepare(`
            SELECT id, end_time, leftover_cash
            FROM sales_sessions
            WHERE inventory_id = ? AND status = 'closed' AND leftover_cash > 0
            ORDER BY end_time DESC, id DESC
            LIMIT 1
        `).get(inventory_id);

        // Si el último cierre ya fue "consumido" por una sesión posterior (aunque sea de otro día), no hereda dos veces.
        // Regla: hereda solo si NO existe ninguna sesión posterior (open o closed) para esa sede.
        if (last) {
            const consumed = db.prepare(`
                SELECT COUNT(*) AS c FROM sales_sessions
                WHERE inventory_id = ? AND id > ? AND status IN ('open', 'closed')
            `).get(inventory_id, last.id).c;
            if (consumed > 0) return res.json({ carryover: 0, from_session_id: null, from_session_end: null });
            return res.json({ carryover: last.leftover_cash || 0, from_session_id: last.id, from_session_end: last.end_time });
        }
        res.json({ carryover: 0, from_session_id: null, from_session_end: null });
    } catch (e) {
        logError("GET /api/sessions/carryover", e);
        res.status(500).json({ error: e.message });
    }
});

// Cash Injection: aporte de dinero durante el turno (no es venta)
app.post('/api/sessions/inject-cash', (req, res) => {
    try {
        const { amount, concept } = req.body;
        const userId = req.user.id;
        if (!amount || amount <= 0) return res.status(400).json({ error: "El monto debe ser mayor a 0." });

        const session = db.prepare("SELECT id FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(userId);
        if (!session) return res.status(400).json({ error: "No hay sesión abierta." });

        const info = db.prepare(`
            INSERT INTO cash_injections (session_id, user_id, amount, concept)
            VALUES (?, ?, ?, ?)
        `).run(session.id, userId, amount, concept || 'Inyección de fondo');

        const total = db.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM cash_injections WHERE session_id = ?").get(session.id).t;

        res.json({ success: true, injectionId: info.lastInsertRowid, session_injections_total: total });
    } catch (e) {
        logError("Inject Cash", e);
        res.status(500).json({ error: e.message });
    }
});

// Get injections of the current session
app.get('/api/sessions/injections', (req, res) => {
    try {
        const session = db.prepare("SELECT id FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(req.user.id);
        if (!session) return res.json({ success: true, injections: [], total: 0 });
        const injections = db.prepare("SELECT * FROM cash_injections WHERE session_id = ? ORDER BY id DESC").all(session.id);
        const total = injections.reduce((a, i) => a + i.amount, 0);
        res.json({ success: true, injections, total });
    } catch (e) {
        logError("Get Injections", e);
        res.status(500).json({ error: e.message });
    }
});

// Close Session & Calculate Wages
app.post('/api/sessions/close', async (req, res) => {
    try {
        const { notes, date } = req.body;
        const sessionTime = await nowIso(date);
        const userId = req.user.id;

        const session = db.prepare("SELECT * FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(userId);
        if (!session) return res.status(400).json({ error: "No hay sesión abierta." });

        // QA-CAJA-04 (auditoría ChatGPT): validación monetaria ANTES de cualquier escritura.
        // Un valor NaN/Infinity/negativo/malformado ya no puede llegar a un INSERT.
        const declaredCash = parseMoney(req.body.declared_cash, 'declared_cash');
        const declaredLeftoverInput = parseMoney(req.body.leftover_cash, 'leftover_cash');
        const requestedDelivery = parseMoney(req.body.cash_delivered, 'cash_delivered');
        const registerDeficit = req.body.register_deficit === true;

        // Calculate Sales Totals
        const salesData = db.prepare(`
            SELECT 
                COALESCE((SELECT SUM(total) FROM sales WHERE session_id = ?), 0) as total_sales,
                COALESCE((SELECT SUM(si.quantity * si.cost) FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.session_id = ?), 0) as total_cost
            `).get(session.id, session.id);

        // Calculate Expenses Totals
        const expensesData = db.prepare(`
            SELECT 
                COALESCE(SUM(amount), 0) as total_expenses
            FROM expenses
            WHERE session_id = ?
        `).get(session.id);

        const totalProfit = r2(salesData.total_sales - salesData.total_cost);
        // Fórmula del Excel (§15): ventas del corte × margen × (5% MCH / 3% M&R), redondeado a centenas.
        const wageCalc = computeWage(db, { business: businessOfInventory(session.inventory_id), salesTotal: salesData.total_sales });
        const wage = wageCalc.wage;

        // QA-CAJA-04: arqueo desde la única fuente de verdad (misma cifra que
        // /api/sessions/available-cash, /metrics y el envío a revisión).
        const cash = computeSessionCash(session);
        const cashSales = cash.cash_sales;
        const transferSales = cash.transfer_sales;
        const cashExpenses = cash.cash_expenses;
        const transferExpenses = cash.transfer_expenses;
        const totalInjections = cash.injections;
        const finalCash = cash.available;
        const finalTransfer = cash.transfer_available;

        // QA-CAJA-04: un efectivo negativo no se puede "ocultar" entregando cero.
        // El cierre ordinario se bloquea; con register_deficit:true se asienta el déficit
        // explícitamente en las notas y en la respuesta (queda auditable).
        if (finalCash < 0 && !registerDeficit) {
            return res.status(409).json({
                error: `El efectivo calculado es negativo (${finalCash.toFixed(2)}). Regulariza la caja o registra el déficit explícitamente (register_deficit: true).`,
                deficit: Math.abs(finalCash),
                calculated_cash: finalCash
            });
        }

        // SES-02: si pidió liquidar el salario, validar contra el efectivo disponible (server-side, nunca confiar en el cliente)
        // Salario liquidable = salario de esta sesión + acumulado pendiente de sesiones previas ya cerradas/aprobadas
        const { wage_withdrawal } = req.body || {};
        const wantWageWithdrawal = !!wage_withdrawal;
        const prevPending = db.prepare(`
            SELECT COALESCE(SUM(wage_amount), 0) as total
            FROM sales_sessions
            WHERE user_id = ? AND id != ? AND status = 'closed'
                AND wage_payment_id IS NULL
        `).get(userId, session.id).total || 0;
        const withdrawableWage = r2(wage + Math.max(0, prevPending));

        // QA-CAJA-04: la liquidación se CALCULA acá y se ESCRIBE dentro de la transacción del
        // cierre. Antes escribía antes del UPDATE de la sesión, así que un fallo posterior
        // dejaba pagos de salario registrados sin cierre (o al revés).
        let wageSettled = 0;   // pagado desde el efectivo de esta sesión
        let wageDeferred = 0;  // diferido a caja central (queda pendiente como hoy)
        let wagePaymentId = null;
        let settledPrev = [];
        let currentSettled = 0;
        let prevUnpaid = [];
        if (wantWageWithdrawal && withdrawableWage > 0) {
            // Nunca liquidar más que el efectivo disponible en caja
            const availableForWage = Math.max(0, finalCash);
            const settleTarget = Math.min(withdrawableWage, availableForWage);

            // QA-T19 (2026-12-01): antes el cierre liquidaba el salario ACUMULADO (sesiones
            // previas + actual) en UN solo wage_payment atado a la sesion que cierra. Las
            // sesiones previas quedaban con wage_payment_id NULL, asi que su salario seguia
            // contando como "pendiente" para siempre (riesgo de pago doble y arqueo inflado).
            // Ahora se salda sesion por sesion, de la mas vieja a la mas nueva.
            prevUnpaid = db.prepare(`
                SELECT id, wage_amount FROM sales_sessions
                WHERE user_id = ? AND id != ? AND status = 'closed'
                  AND wage_payment_id IS NULL AND wage_amount > 0
                ORDER BY id ASC
            `).all(userId, session.id);

            let remainingWage = settleTarget;
            for (const ps of prevUnpaid) {
                const amt = r2(ps.wage_amount || 0);
                if (amt > 0 && amt <= remainingWage + 0.005) {
                    remainingWage = r2(remainingWage - amt);
                    settledPrev.push({ id: ps.id, amount: amt });
                }
            }
            currentSettled = Math.min(wage, Math.max(0, remainingWage));
            wageSettled = r2(settledPrev.reduce((a, s) => a + s.amount, 0) + currentSettled);
            wageDeferred = r2(withdrawableWage - wageSettled);
        }

        // Calculate ACCUMULATED WAGE (all unpaid sessions) BEFORE updating this session
        const accumulatedWages = db.prepare(`
            SELECT 
                COALESCE(SUM(wage_amount), 0) as total_pending_wage,
                COUNT(*) as pending_sessions
            FROM sales_sessions 
            WHERE user_id = ?
                AND (status = 'closed' OR status = 'pending_review')
                AND wage_payment_id IS NULL
                AND wage_amount > 0
        `).get(userId);

        // KANB-F: el efectivo total es calculado y JAMÁS editable; la liquidación del salario
        // es un desglose del destino: se resta de lo que el admin recibe, no del total en caja.
        // QA-CAJA-03/04 (auditoría ChatGPT): una sola fuente de verdad para el reparto del cajón.
        // Orden obligatorio: primero sale el salario liquidado, después la entrega (redondeada a
        // centenas) y el remanente se deriva de lo que sobra. Así nunca puede aparecer más dinero
        // repartido que el efectivo calculado, y el redondeo no se come plata.
        const declaredLeftover = declaredLeftoverInput != null && declaredLeftoverInput > 0 ? declaredLeftoverInput : 0;
        const cashAfterWage = r2(Math.max(0, finalCash - wageSettled));
        let deliveredCash;
        if (declaredLeftover > 0) {
            const desiredLeftover = Math.min(declaredLeftover, cashAfterWage);
            deliveredCash = r2(Math.max(0, cashAfterWage - desiredLeftover));
        } else if (requestedDelivery != null) {
            deliveredCash = r2(Math.min(requestedDelivery, cashAfterWage));
        } else {
            deliveredCash = cashAfterWage;
        }

        // SES-04: el redondeo a centenas aplica al importe que se entrega, pero NUNCA puede
        // asentar más dinero del que existe en el cajón (auditoría: 60 en caja asentaba 100).
        // Si el redondeo excede el efectivo disponible, se entrega el efectivo exacto.
        const roundedCash = r2(Math.min(roundToHundreds(deliveredCash), cashAfterWage));
        const roundingAdjustment = r2(roundedCash - deliveredCash);
        // El remanente SIEMPRE se deriva del importe ya redondeado: el remanente declarado es una
        // intención, no un dato contable. Cuadre exigido: salario + entregado + remanente = efectivo.
        const leftoverFinal = r2(Math.max(0, finalCash - wageSettled - roundedCash));
        const deficit = finalCash < 0 ? r2(Math.abs(finalCash)) : 0;
        const notesFinal = deficit > 0
            ? `${notes ? String(notes).trim() + ' ' : ''}[Déficit de caja registrado: $${deficit.toFixed(2)}]`
            : (notes || '');

        // FASE A: settlement automático de la ENTREGA de efectivo kiosco→caja por divisa.
        // La sesión vive en una sede (inventory_id) que pertenece a un negocio (inventories.business);
        // alm (Almacén MCH) → MCH, alm_mr (Almacén M&R) → M&R. El settlement source='auto' es el
        // movimiento REAL; NO es doble contabilización (no se suma como ingreso extra: ya está en
        // ventas del período).
        const sessionInv = db.prepare('SELECT business FROM inventories WHERE id = ?')
            .get(session.inventory_id || '');
        const sessionBusiness = sessionInv?.business || businessOfInventory(session.inventory_id);
        const autoDeliveries = [];

        // QA-CAJA-04 (auditoría ChatGPT): TODO el cierre —liquidación de salario, asiento de
        // entrega y UPDATE de la sesión— ocurre en UNA transacción. Antes, si algo fallaba
        // después de insertar el salario, quedaba un pago registrado sin cierre (o al revés).
        const closeTx = db.transaction(() => {
            if (wantWageWithdrawal && (wageSettled > 0 || wageDeferred > 0)) {
                const userRow = db.prepare('SELECT username FROM users WHERE id = ?').get(userId);
                const insPaid = db.prepare(`
                    INSERT INTO wage_payments (user_id, session_id, amount, paid_at, paid_by, notes, paid_from_session)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                `);
                const markPaid = db.prepare(`UPDATE wage_payments SET payment_method = 'cash', status = 'paid', source = 'session_close' WHERE id = ?`);
                const linkSession = db.prepare('UPDATE sales_sessions SET wage_payment_id = ? WHERE id = ?');

                // 1) Saldo de sesiones anteriores incluido en esta liquidación
                for (const ps of settledPrev) {
                    const insP = insPaid.run(userId, ps.id, ps.amount, sessionTime, req.user.id,
                        `Liquidado en cierre de sesion #${session.id} (saldo de sesion #${ps.id})`, session.id);
                    markPaid.run(insP.lastInsertRowid);
                    linkSession.run(insP.lastInsertRowid, ps.id);
                }

                // 2) Salario de la sesión que se cierra (insert + update en dos pasos: con el
                // INSERT de 10 columnas, better-sqlite3 v12 disparaba un FK espurio).
                if (currentSettled > 0) {
                    const insW = insPaid.run(userId, session.id, currentSettled, sessionTime, req.user.id,
                        `Liquidado en cierre de sesion #${session.id}`, session.id);
                    markPaid.run(insW.lastInsertRowid);
                    wagePaymentId = insW.lastInsertRowid;
                    linkSession.run(wagePaymentId, session.id);
                }
                // QA-SAL-02 (auditoría ChatGPT): la deuda diferida conserva SIEMPRE su sesión de
                // origen. Antes se creaba un único pago pendiente atado a la sesión que cierra
                // mientras las sesiones anteriores seguían sin vincular: su salario se podía
                // reclamar otra vez (duplicación). Ahora cada sesión impaga recibe su propio
                // pago pendiente y queda ligada a él, así que /api/wages/request la rechaza.
                const insPending = db.prepare(`
                    INSERT INTO wage_payments (user_id, session_id, amount, payment_method, status, source)
                    VALUES (?, ?, ?, 'cash', 'pending', 'session_close')
                `);
                for (const ps of prevUnpaid) {
                    if (settledPrev.some(s => s.id === ps.id)) continue;
                    const amount = r2(ps.wage_amount || 0);
                    if (amount <= 0) continue;
                    const insD = insPending.run(userId, ps.id, amount);
                    linkSession.run(insD.lastInsertRowid, ps.id);
                }
                const deferredCurrent = r2(Math.max(0, wage - currentSettled));
                if (deferredCurrent > 0) {
                    const insC = insPending.run(userId, session.id, deferredCurrent);
                    if (!wagePaymentId) {
                        wagePaymentId = insC.lastInsertRowid;
                        linkSession.run(wagePaymentId, session.id);
                    }
                }

                const adminsW = db.prepare("SELECT id FROM users WHERE role = 'admin' OR role = 'owner'").all();
                const insNotif = db.prepare(`
                    INSERT INTO notifications (user_id, type, title, message, data)
                    VALUES (?, 'wage_request', ?, ?, ?)
                `);
                for (const a of adminsW) {
                    let msg;
                    if (wageSettled > 0 && wageDeferred > 0) {
                        msg = `${userRow?.username || 'Vendedor'}: $${wageSettled.toFixed(2)} liquidados del turno y $${wageDeferred.toFixed(2)} diferidos a caja central`;
                    } else if (wageSettled > 0) {
                        msg = `${userRow?.username || 'Vendedor'}: $${wageSettled.toFixed(2)} liquidados del efectivo del turno #${session.id}`;
                    } else {
                        msg = `${userRow?.username || 'Vendedor'}: $${wageDeferred.toFixed(2)} diferidos a caja central (sin saldo en el turno)`;
                    }
                    insNotif.run(a.id, 'Liquidacion de salario en cierre', msg,
                        JSON.stringify({ session_id: session.id, settled: wageSettled, deferred: wageDeferred, wage_payment_id: wagePaymentId, settled_previous_sessions: settledPrev }));
                }
            }

            // QA-T19 (2026-12-01): el asiento de entrega kiosco→caja registraba deliveredCash
            // (antes del redondeo) mientras la sesión guardaba rounded_cash: la caja central
            // quedaba descuadrada por el ajuste. Se asienta el efectivo REALMENTE entregado.
            if (roundedCash > 0) {
                db.prepare(`
                    INSERT INTO cash_deliveries (date, business, currency, amount, note, source, session_id, created_at)
                    VALUES (?, ?, ?, ?, ?, 'auto', ?, ?)
                `).run(sessionTime, sessionBusiness, 'mn', roundedCash,
                    `Settlement automático cierre sesión #${session.id} (efectivo entregado kiosco→caja)`,
                    String(session.id), sessionTime);
                autoDeliveries.push({ currency: 'mn', amount: roundedCash });
            }
            // Nota: las transferencias del cierre van a la bolsa 'transfer' del negocio (no son
            // entrega física de caja); el flujo del cierre no maneja efectivo USD, por eso solo 'mn'.

            db.prepare(`
                UPDATE sales_sessions
                SET end_time = ?,
                    declared_cash = ?,
                    total_sales = ?,
                    total_cost = ?,
                    total_profit = ?,
                    wage_amount = ?,
                    status = 'closed',
                    notes = ?,
                    leftover_cash = ?,
                    cash_delivered = ?,
                    wage_settled = ?,
                    wage_deferred = ?,
                    rounded_cash = ?,
                    rounding_adjustment = ?
                WHERE id = ?
            `).run(
                sessionTime,
                declaredCash ?? 0,
                salesData.total_sales,
                salesData.total_cost,
                totalProfit,
                wage,
                notesFinal,
                leftoverFinal,
                roundedCash,
                wageSettled,
                wageDeferred,
                roundedCash,
                roundingAdjustment,
                session.id
            );
        });
        closeTx();

        // FONDO DE VENDEDORA: si el cierre deja efectivo en el kiosco, queda una posición
        // en CARRY_PENDING a nombre de quien lo dejó. Quien abra mañana tiene que confirmarla;
        // si no confirma, la responsabilidad sigue en la vendedora anterior (reglas §18/§25).
        let fundCreatedId = null;
        try {
            if (leftoverFinal > 0 && fundRoutes?.createFundFromSessionClose) {
                fundCreatedId = fundRoutes.createFundFromSessionClose({
                    session, inventoryId: session.inventory_id,
                    business: sessionBusiness, userId, amount: leftoverFinal, companyId: null
                });
            }
        } catch (fundErr) {
            logError('createFundFromSessionClose', fundErr);
        }

        res.json({ 
            success: true, 
            session_id: session.id,
            fund_id: fundCreatedId,
            wage: wage,
            wage_settlement: {
                requested: wantWageWithdrawal,
                settled: wageSettled,
                deferred: wageDeferred,
                wage_payment_id: wagePaymentId,
                cash_delivered: roundedCash
            },
            // QA-T19: arqueo explicito - lo contado por el cajero contra lo calculado por el sistema
            arqueo: {
                declared_cash: declaredCash,
                calculated_cash: finalCash,
                difference: declaredCash != null ? r2(declaredCash - finalCash) : null,
                wage_settled: wageSettled,
                wage_deferred: wageDeferred,
                cash_delivered: roundedCash,
                leftover_cash: leftoverFinal,
                deficit
            },
            business_settlement: {
                business: sessionBusiness,
                deliveries: autoDeliveries
            },
            rounding: {
                base_cash: deliveredCash,
                rounded_cash: roundedCash,
                adjustment: roundingAdjustment
            },
            accumulated: {
                current_session_wage: wage,
                previous_sessions_wage: accumulatedWages.total_pending_wage,
                total_pending_wage: Math.max(0, accumulatedWages.total_pending_wage + wage - wageSettled),
                pending_sessions_count: accumulatedWages.pending_sessions + (wage > 0 ? 1 : 0)
            },
            summary: {
                sales: {
                    total: salesData.total_sales,
                    cash: cashSales,
                    transfer: transferSales
                },
                cost: {
                    total: salesData.total_cost
                },
                expenses: {
                    total: expensesData.total_expenses,
                    cash: cashExpenses,
                    transfer: transferExpenses
                },
                injections: {
                    total: totalInjections
                },
                session_fund: session.initial_cash || 0,
                final: {
                    cash: finalCash,
                    transfer: finalTransfer,
                    total: finalCash + finalTransfer,
                    leftover_cash: leftoverFinal,
                    cash_delivered: roundedCash
                }
            }
        });

    } catch (e) {
        logError("Close Session", e);
        res.status(e.status || 500).json({ error: e.message });
    }
});

// Send Session for Review (Seller)
app.post('/api/sessions/send-for-review', async (req, res) => {
    try {
        const { notes, date } = req.body;
        const reviewTime = await nowIso(date);
        const userId = req.user.id;
        const username = req.user.username || 'Vendedor';

        const session = db.prepare("SELECT * FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(userId);
        if (!session) return res.status(400).json({ error: "No hay sesión abierta." });

        // QA-CAJA-04: validación monetaria antes de escribir.
        const declaredCash = parseMoney(req.body.declared_cash, 'declared_cash');

        // Calculate Sales Totals
        const salesData = db.prepare(`
            SELECT 
                COALESCE((SELECT SUM(total) FROM sales WHERE session_id = ?), 0) as total_sales,
                COALESCE((SELECT SUM(si.quantity * si.cost) FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.session_id = ?), 0) as total_cost
            `).get(session.id, session.id);

        // Calculate Expenses Totals
        const expensesData = db.prepare(`
            SELECT 
                COALESCE(SUM(amount), 0) as total_expenses
            FROM expenses
            WHERE session_id = ?
        `).get(session.id);

        const totalProfit = r2(salesData.total_sales - salesData.total_cost);
        const wageCalc = computeWage(db, { business: businessOfInventory(session.inventory_id), salesTotal: salesData.total_sales });
        const wage = wageCalc.wage;

        // QA-CAJA-04: arqueo desde la única fuente de verdad. El envío a revisión debe dar
        // EXACTAMENTE lo mismo que el modal del POS (available-cash) y que el cierre.
        const cash = computeSessionCash(session);
        const cashSales = cash.cash_sales;
        const transferSales = cash.transfer_sales;
        const cashExpenses = cash.cash_expenses;
        const transferExpenses = cash.transfer_expenses;
        const finalCash = cash.available;
        const finalTransfer = cash.transfer_available;

        // Calculate ACCUMULATED WAGE (all unpaid sessions) BEFORE updating this session
        const accumulatedWages = db.prepare(`
            SELECT 
                COALESCE(SUM(wage_amount), 0) as total_pending_wage,
                COUNT(*) as pending_sessions
            FROM sales_sessions 
            WHERE user_id = ? 
                AND (status = 'closed' OR status = 'pending_review')
                AND wage_payment_id IS NULL
                AND wage_amount > 0
        `).get(userId);

        // Update session status to 'pending_review'
        db.prepare(`
            UPDATE sales_sessions 
            SET end_time = ?, 
                declared_cash = ?, 
                total_sales = ?, 
                total_cost = ?, 
                total_profit = ?, 
                wage_amount = ?, 
                status = 'pending_review',
                notes = ?
            WHERE id = ?
        `).run(
            reviewTime,
            declaredCash ?? 0,
            salesData.total_sales,
            salesData.total_cost,
            totalProfit,
            wage,
            notes || '',
            session.id
        );

        // Create notification for all admins
        const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' OR role = 'owner'").all();
        const notificationData = JSON.stringify({
            session_id: session.id,
            seller_id: userId,
            seller_name: username,
            total_sales: salesData.total_sales,
            wage: wage
        });

        const insertNotification = db.prepare(`
            INSERT INTO notifications (user_id, type, title, message, data)
            VALUES (?, 'session_pending', ?, ?, ?)
        `);

        for (const admin of admins) {
            insertNotification.run(
                admin.id,
                'Sesión pendiente de revisión',
                `${username} ha enviado la sesión #${session.id} para revisión. Total: $${salesData.total_sales.toFixed(2)}`,
                notificationData
            );
        }

        res.json({ 
            success: true, 
            message: 'Sesión enviada para revisión',
            session_id: session.id,
            wage: wage,
            accumulated: {
                current_session_wage: wage,
                previous_sessions_wage: accumulatedWages.total_pending_wage,
                total_pending_wage: accumulatedWages.total_pending_wage + wage,
                pending_sessions_count: accumulatedWages.pending_sessions + (wage > 0 ? 1 : 0)
            },
            summary: {
                sales: {
                    total: salesData.total_sales,
                    cash: cashSales,
                    transfer: transferSales
                },
                cost: {
                    total: salesData.total_cost
                },
                expenses: {
                    total: expensesData.total_expenses,
                    cash: cashExpenses,
                    transfer: transferExpenses
                },
                final: {
                    cash: finalCash,
                    transfer: finalTransfer,
                    total: finalCash + finalTransfer
                }
            }
        });

    } catch (e) {
        logError("Send Session for Review", e);
        res.status(e.status || 500).json({ error: e.message });
    }
});

// Approve Session (Admin/Owner)
app.post('/api/sessions/:id/approve', authenticate, requireAdmin, (req, res) => {
    try {
        const sessionId = req.params.id;
        const adminId = req.user.id;
        const adminName = req.user.username || 'Administrador';

        const session = db.prepare("SELECT * FROM sales_sessions WHERE id = ?").get(sessionId);
        if (!session) return res.status(404).json({ error: "Sesión no encontrada." });
        if (session.status !== 'pending_review') return res.status(400).json({ error: "La sesión no está pendiente de revisión." });

        // Update session to closed
        db.prepare("UPDATE sales_sessions SET status = 'closed', approved_by = ? WHERE id = ?")
            .run(adminId, sessionId);

        // Create notification for seller
        db.prepare(`
            INSERT INTO notifications (user_id, type, title, message, data)
            VALUES (?, 'session_approved', ?, ?, ?)
        `).run(
            session.user_id,
            'Sesión aprobada',
            `Tu sesión #${sessionId} ha sido revisada y aprobada por ${adminName}`,
            JSON.stringify({ session_id: sessionId, approved_by: adminId })
        );

        res.json({ success: true, message: 'Sesión aprobada correctamente' });

    } catch (e) {
        logError("Approve Session", e);
        res.status(500).json({ error: e.message });
    }
});

// --- WAGE/SALARY ENDPOINTS ---

// Get seller's wage summary (current accumulated)
app.get('/api/wages/my-summary', (req, res) => {
    try {
        const userId = req.user.id;
        
        // Get all sessions with pending or paid wages for this seller
        const sessions = db.prepare(`
            SELECT 
                id,
                start_time,
                end_time,
                total_sales,
                total_cost,
                total_profit,
                wage_amount,
                status,
                wage_payment_id
            FROM sales_sessions 
            WHERE user_id = ? AND wage_amount > 0
            ORDER BY start_time DESC
        `).all(userId);

        // Calculate totals
        const totalEarned = sessions.reduce((sum, s) => sum + (s.wage_amount || 0), 0);
        const totalPaid = sessions.filter(s => s.wage_payment_id).reduce((sum, s) => sum + (s.wage_amount || 0), 0);
        const pendingAmount = totalEarned - totalPaid;

        // Get pending payment requests
        const pendingRequests = db.prepare(`
            SELECT * FROM wage_payments 
            WHERE user_id = ? AND status = 'pending'
            ORDER BY requested_at DESC
        `).all(userId);

        res.json({
            sessions: sessions,
            summary: {
                total_earned: totalEarned,
                total_paid: totalPaid,
                pending_amount: pendingAmount,
                pending_requests: pendingRequests.length
            }
        });

    } catch (e) {
        logError("Get Wage Summary", e);
        res.status(500).json({ error: e.message });
    }
});

// Request wage payment (Seller)
app.post('/api/wages/request', (req, res) => {
    try {
        const userId = req.user.id;
        const { session_id, amount, payment_method } = req.body;

        // Verify the session belongs to this user and has wage
        const session = db.prepare(`
            SELECT * FROM sales_sessions 
            WHERE id = ? AND user_id = ? AND wage_amount > 0
        `).get(session_id, userId);

        if (!session) {
            return res.status(400).json({ error: "Sesión no válida o sin salario pendiente." });
        }

        // Check if already requested
        if (session.wage_payment_id) {
            return res.status(400).json({ error: "El salario de esta sesión ya fue solicitado." });
        }

        // QA-SAL-01 (auditoría ChatGPT): el monto NO lo decide el cliente. Se usa el salario
        // persistido de la sesión (importe pendiente exacto). El redondeo a centenas del salario
        // es una política que se resuelve en el módulo 3, no en este parche de seguridad.
        const requestedAmount = parseMoney(amount, 'amount');
        const maxWage = r2(session.wage_amount || 0);
        const payableAmount = maxWage;
        if (requestedAmount != null && requestedAmount > maxWage + 0.005) {
            return res.status(400).json({
                error: `El monto solicitado ($${requestedAmount.toFixed(2)}) supera el salario pendiente ($${maxWage.toFixed(2)}).`,
                max_wage: maxWage,
                payable_amount: payableAmount
            });
        }
        // QA-SAL-02: una sesión no puede tener dos solicitudes (aunque el vínculo se haya perdido).
        const pendingDup = db.prepare("SELECT id FROM wage_payments WHERE session_id = ? AND status = 'pending'").get(session_id);
        if (pendingDup) {
            return res.status(400).json({ error: "El salario de esta sesión ya tiene una solicitud pendiente.", wage_payment_id: pendingDup.id });
        }
        const method = payment_method === 'transfer' ? 'transfer' : 'cash';

        // Create payment request + link, atomically.
        const requestTx = db.transaction(() => {
            const result = db.prepare(`
                INSERT INTO wage_payments (user_id, session_id, amount, payment_method, status)
                VALUES (?, ?, ?, ?, 'pending')
            `).run(userId, session_id, payableAmount, method);
            db.prepare(`UPDATE sales_sessions SET wage_payment_id = ? WHERE id = ?`)
                .run(result.lastInsertRowid, session_id);
            return result.lastInsertRowid;
        });
        const paymentId = requestTx();

        // Create notification for admins
        const user = db.prepare('SELECT username FROM users WHERE id = ?').get(userId);
        const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' OR role = 'owner'").all();
        
        const insertNotification = db.prepare(`
            INSERT INTO notifications (user_id, type, title, message, data)
            VALUES (?, 'wage_request', ?, ?, ?)
        `);

        for (const admin of admins) {
            insertNotification.run(
                admin.id,
                'Solicitud de pago de salario',
                `${user?.username || 'Vendedor'} solicita pago de $${payableAmount.toFixed(2)}`,
                JSON.stringify({ 
                    wage_payment_id: paymentId,
                    session_id: session_id,
                    seller_id: userId,
                    amount: payableAmount
                })
            );
        }

        res.json({ 
            success: true, 
            message: 'Solicitud de pago enviada',
            wage_payment_id: paymentId,
            amount: payableAmount
        });

    } catch (e) {
        logError("Request Wage Payment", e);
        res.status(e.status || 500).json({ error: e.message });
    }
});

// Process wage payment (Admin/Owner)
app.post('/api/wages/:id/pay', checkAdmin, (req, res) => {
    try {
        const paymentId = req.params.id;
        const adminId = req.user.id;
        const adminName = req.user.username || 'Administrador';
        const { notes } = req.body;

        const payment = db.prepare('SELECT * FROM wage_payments WHERE id = ?').get(paymentId);
        if (!payment) return res.status(404).json({ error: "Solicitud de pago no encontrada." });
        if (payment.status !== 'pending') return res.status(400).json({ error: "Esta solicitud ya fue procesada." });

        // FIX 2026-12-01 (DINERO): pagar un salario no movía la caja. El reporte solo
        // resta los wage_payments con source='admin_period', pero el DEFAULT de la tabla
        // es source='central' y las solicitudes del vendedor nacen así: el dinero salía
        // de la bolsa física y el sistema seguía mostrándolo. Ahora:
        //  - si ya se liquidó con el efectivo del turno (paid_from_session), se respeta;
        //    ese dinero ya se descontó de la sesión al cerrar.
        //  - si no, sale de la caja central → source='central' (el reporte resta ambos).
        const alreadySettled = !!payment.paid_from_session;
        db.prepare(`
            UPDATE wage_payments 
            SET status = 'paid', paid_at = ?, paid_by = ?, notes = ?,
                source = CASE WHEN ? THEN source ELSE 'central' END,
                currency = COALESCE(currency, 'mn')
            WHERE id = ?
        `).run(fmtLocal(Date.now()), adminId, notes || '', alreadySettled ? 1 : 0, paymentId);

        // Create notification for seller
        db.prepare(`
            INSERT INTO notifications (user_id, type, title, message, data)
            VALUES (?, 'wage_paid', ?, ?, ?)
        `).run(
            payment.user_id,
            'Pago de salario realizado',
            `Se te ha pagado $${payment.amount.toFixed(2)} - ${payment.payment_method === 'cash' ? 'Efectivo' : 'Transferencia'}`,
            JSON.stringify({ 
                wage_payment_id: paymentId,
                amount: payment.amount,
                paid_by: adminId
            })
        );

        res.json({ success: true, message: 'Pago procesado correctamente' });

    } catch (e) {
        logError("Process Wage Payment", e);
        res.status(500).json({ error: e.message });
    }
});

// Get all pending wage payments (Admin/Owner)
// KANB-E: Solicitudes de pago por período (vendedor sugiere, admin aprueba)
// Vendedor crea solicitud de pago para un período
app.post('/api/wage-requests', (req, res) => {
    try {
        const { period_start, period_end, amount, notes } = req.body || {};
        if (!period_start || !period_end || amount == null) {
            return res.status(400).json({ error: 'period_start, period_end y amount son obligatorios.' });
        }
        const result = db.prepare(`
            INSERT INTO wage_requests (seller_id, period_start, period_end, amount, notes)
            VALUES (?, ?, ?, ?, ?)
        `).run(req.user.id, period_start, period_end, amount, notes || '');
        res.json({ success: true, id: result.lastInsertRowid });
    } catch (e) {
        logError("POST /api/wage-requests", e);
        res.status(500).json({ error: e.message });
    }
});

// Listar solicitudes: vendedor ve las propias, admin/owner ve todas (filtros: seller_id, status)
app.get('/api/wage-requests', (req, res) => {
    try {
        const { seller_id, status } = req.query;
        const isBoss = req.user.role === 'admin' || req.user.role === 'owner';
        const conditions = [];
        const params = [];

        if (!isBoss) {
            conditions.push("wr.seller_id = ?");
            params.push(req.user.id);
        } else if (seller_id) {
            conditions.push("wr.seller_id = ?");
            params.push(seller_id);
        }
        if (status) {
            conditions.push("wr.status = ?");
            params.push(status);
        }

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT wr.*, u.username as seller_name
            FROM wage_requests wr
            LEFT JOIN users u ON u.id = wr.seller_id
            ${where}
            ORDER BY wr.created_at DESC
        `).all(...params);
        res.json(rows);
    } catch (e) {
        logError("GET /api/wage-requests", e);
        res.status(500).json({ error: e.message });
    }
});

// Contador de solicitudes pendientes (badge para admin/owner)
app.get('/api/wage-requests/pending-count', requireAdmin, (req, res) => {
    try {
        const row = db.prepare("SELECT COUNT(*) as count FROM wage_requests WHERE status = 'pending'").get();
        res.json({ count: row.count });
    } catch (e) {
        logError("GET /api/wage-requests/pending-count", e);
        res.status(500).json({ error: e.message });
    }
});

// KANB-D: Contador y lista de sesiones pendientes de revisión (admin/owner)
app.get('/api/sessions/pending-count', authenticate, requireAdmin, (req, res) => {
    try {
        const row = db.prepare("SELECT COUNT(*) as count FROM sales_sessions WHERE status = 'pending_review'").get();
        res.json({ count: row.count });
    } catch (e) {
        logError("GET /api/sessions/pending-count", e);
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/sessions/pending-review', authenticate, requireAdmin, (req, res) => {
    try {
        const rows = db.prepare(`
            SELECT s.*, u.username as seller_name
            FROM sales_sessions s
            LEFT JOIN users u ON u.id = s.user_id
            WHERE s.status = 'pending_review'
            ORDER BY s.end_time DESC, s.id DESC
        `).all();
        res.json(rows);
    } catch (e) {
        logError("GET /api/sessions/pending-review", e);
        res.status(500).json({ error: e.message });
    }
});

// Aprobar / rechazar (solo admin/owner)
app.patch('/api/wage-requests/:id/review', requireAdmin, (req, res) => {
    try {
        const { status } = req.body || {};
        if (!['approved', 'rejected'].includes(status)) {
            return res.status(400).json({ error: "status debe ser 'approved' o 'rejected'." });
        }
        const wr = db.prepare("SELECT * FROM wage_requests WHERE id = ?").get(req.params.id);
        if (!wr) return res.status(404).json({ error: 'Solicitud no encontrada.' });
        db.prepare(`
            UPDATE wage_requests
            SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(status, req.user.id, req.params.id);
        res.json({ success: true });
    } catch (e) {
        logError("PATCH /api/wage-requests/:id/review", e);
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/wages/pending', checkAdmin, (req, res) => {
    try {
        const payments = db.prepare(`
            SELECT 
                wp.*,
                u.username as seller_name,
                ss.start_time as session_date
            FROM wage_payments wp
            JOIN users u ON wp.user_id = u.id
            LEFT JOIN sales_sessions ss ON wp.session_id = ss.id
            WHERE wp.status = 'pending'
            ORDER BY wp.requested_at DESC
        `).all();

        res.json({ payments });

    } catch (e) {
        logError("Get Pending Wages", e);
        res.status(500).json({ error: e.message });
    }
});

// --- FASE A: AUDITORÍA DE SALARIOS (formulado vs pagado) ---
// GET /api/wages/diff?period=YYYY-MM → por pago de salario del período:
// {worker, business, sales_corte, formula (5% de ventas del corte), paid_cash, diff=paid_cash-formula}
// business: si wage_payments no tiene business, se deriva del usuario/sede (users.inventory_id).
// QA Módulo 5 (2026-12-12): este reporte expone salarios de todos los trabajadores;
// estaba sin ninguna barrera (un vendedor, o cualquiera con sesión, veía la nómina entera).
app.get('/api/wages/diff', authenticate, checkAdmin, (req, res) => {
    try {
        const { period } = req.query;
        if (!period || !/^\d{4}-\d{2}$/.test(period)) {
            return res.status(400).json({ error: "period YYYY-MM obligatorio." });
        }
        const [year, month] = period.split('-').map(Number);
        const startIso = fmtLocal(new Date(year, month - 1, 1).getTime()); // formato local (era ISO: hueco de 4h)
        const endIso = fmtLocal(new Date(year, month, 0, 23, 59, 59, 999).getTime()); // formato local

        // Pagos de salario del período (paid o pending pero del período; paid_at/requested_at en formato local)
        const payments = db.prepare(`
            SELECT wp.*, u.username as seller_name, u.inventory_id as user_inventory_id
            FROM wage_payments wp
            JOIN users u ON wp.user_id = u.id
            WHERE COALESCE(wp.paid_at, wp.requested_at) >= ? AND COALESCE(wp.paid_at, wp.requested_at) <= ?
            ORDER BY COALESCE(wp.paid_at, wp.requested_at) ASC
        `).all(startIso, endIso);

        const r2v = (v) => Math.round((Number(v) || 0) * 100) / 100;
        // Fase Empresas: scope por empresa (company_id) — filtra por sede del trabajador.
        // Empresa sin sedes (ej. Leo) → items vacío (no se muestran salarios de otra empresa).
        const companyIdQ = req.query.company_id;
        const companyId = companyIdQ !== undefined && String(companyIdQ) !== '' && !Number.isNaN(Number(companyIdQ))
            ? Number(companyIdQ) : null;
        // La sede del trabajador se atribuye por businessOfInventory (legado: 'alm'→MCH);
        // el salario pertenece a la empresa si su negocio es de la empresa.
        const companyBusinessesW = companyId !== null
            ? [...new Set(db.prepare('SELECT business FROM inventories WHERE company_id = ?').all(companyId)
                .map(r => r.business).filter(b => b != null && String(b).trim() !== ''))]
            : null;
        const items = payments.map(wp => {
            if (companyBusinessesW && !companyBusinessesW.includes(businessOfInventory(wp.user_inventory_id))) return null;
            // Ventas del corte (sesión) del vendedor en el período
            let salesCorte = 0;
            if (wp.session_id) {
                const sess = db.prepare('SELECT total_sales FROM sales_sessions WHERE id = ?').get(wp.session_id);
                salesCorte = sess?.total_sales || 0;
            }
            if (!salesCorte && wp.user_id) {
                // Fallback: ventas del vendedor en el período
                const s = db.prepare(`
                    SELECT COALESCE(SUM(total), 0) AS t FROM sales
                    WHERE user_id = ? AND date >= ? AND date <= ?
                `).get(wp.user_id, startIso, endIso);
                salesCorte = s?.t || 0;
            }
            // Fórmula del Excel (§15): ventas del corte × margen × (5% MCH / 3% M&R), a centenas.
            const biz = businessOfInventory(wp.user_inventory_id);
            const formula = r2v(computeWage(db, { business: biz, salesTotal: salesCorte }).wage);
            const paidCash = r2v(wp.amount || 0);
            return {
                worker: wp.seller_name || `user ${wp.user_id}`,
                business: biz,
                sales_corte: r2v(salesCorte),
                formula,
                paid_cash: paidCash,
                diff: r2v(paidCash - formula),
                paid_from_session: wp.paid_from_session || null,
                source: wp.source || 'central',
                status: wp.status || 'pending',
                paid_at: wp.paid_at || null
            };
        });

        res.json({ success: true, period, items: items.filter(Boolean), company_id: companyId });
    } catch (e) {
        logError("Get Wages Diff", e);
        res.status(500).json({ error: e.message });
    }
});

// EXCEL-01: Historial de Salarios — lista pagos (incluye liquidaciones SES-02/03 y pagos /api/wages/pay)
// GET /api/wages/history?from=YYYY-MM-DD&to=YYYY-MM-DD&business=MCH&worker=nombre&status=paid
app.get('/api/wages/history', checkAdmin, (req, res) => {
    try {
        const { from, to, business, worker, status } = req.query;
        const conditions = [];
        const params = [];
        if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
            conditions.push("COALESCE(wp.paid_at, wp.requested_at) >= ?");
            params.push(`${from} 00:00:00`);
        }
        if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
            conditions.push("COALESCE(wp.paid_at, wp.requested_at) <= ?");
            params.push(`${to} 23:59:59`);
        }
        if (business && isValidBusiness(business)) {
            conditions.push("COALESCE(wp.business, ?) = ?");
            params.push(business, business);
        }
        if (worker && String(worker).trim() !== '') {
            conditions.push("u.username LIKE ?");
            params.push(`%${String(worker).trim()}%`);
        }
        if (status && status !== 'all') {
            conditions.push("wp.status = ?");
            params.push(status);
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT wp.id, wp.user_id, wp.session_id, wp.amount, wp.payment_method,
                   wp.status, wp.requested_at, wp.paid_at, wp.notes, wp.source,
                   COALESCE(wp.currency, 'mn') AS currency,
                   wp.business AS business, u.inventory_id AS user_inventory_id,
                   u.username AS worker_name,
                   pa.username AS paid_by_name,
                   ss.start_time AS session_date
            FROM wage_payments wp
            JOIN users u ON wp.user_id = u.id
            LEFT JOIN users pa ON wp.paid_by = pa.id
            LEFT JOIN sales_sessions ss ON wp.session_id = ss.id
            ${where}
            ORDER BY COALESCE(wp.paid_at, wp.requested_at) DESC
            LIMIT 500
        `).all(...params);
        const r2v = (v) => Math.round((Number(v) || 0) * 100) / 100;
        const byBusiness = Object.fromEntries(allowedBusinesses().map(x => [x, 0]));
        let total = 0;
        for (const r of rows) {
            // businessOfInventory es helper JS, no función SQL: derivamos acá (fix SQLite "no such function")
            if (!r.business) r.business = businessOfInventory(r.user_inventory_id);
            r.amount = r2v(r.amount);
            if (r.status === 'paid') {
                total = r2v(total + r.amount);
                if (byBusiness[r.business] !== undefined) byBusiness[r.business] = r2v(byBusiness[r.business] + r.amount);
            }
        }
        res.json({ success: true, count: rows.length, total_paid: total, by_business: byBusiness, payments: rows });
    } catch (e) {
        logError("Get Wages History", e);
        res.status(500).json({ error: e.message });
    }
});

// EXCEL-02: GET /api/history/currency-purchases?from=&to=&currency=USD&user=nombre
// Historial global de compras de divisas (regla de negocio: las divisas son GLOBALES,
// un solo registro por empresa completa, NO separadas MCH vs M&R). Solo Dueño/Admin.
// Bitácora de auditoría de divisas: qué compra se borró, quién lo hizo y por qué (regla del ticket)
app.get('/api/history/divisas-audit', checkAdmin, (req, res) => {
    try {
        const limit = Math.min(Number(req.query.limit) || 100, 500);
        const rows = db.prepare(`
            SELECT a.*, u.username AS actor_username
            FROM divisas_audit_log a
            LEFT JOIN users u ON u.id = a.actor_user_id
            ORDER BY a.id DESC
            LIMIT ?
        `).all(limit);
        res.json({ entries: rows });
    } catch (e) {
        logError('Divisas Audit', e);
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/history/currency-purchases', checkAdmin, (req, res) => {
    try {
        const { from, to, currency, user, status } = req.query;
        const conditions = [];
        const params = [];
        if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
            conditions.push("cp.date >= ?");
            params.push(`${from} 00:00:00`);
        }
        if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
            conditions.push("cp.date <= ?");
            params.push(`${to} 23:59:59`);
        }
        if (currency && String(currency).trim() !== '' && String(currency).toLowerCase() !== 'all') {
            conditions.push("cp.currency = ?");
            params.push(String(currency).trim().toUpperCase());
        }
        if (user && String(user).trim() !== '') {
            conditions.push("u.username LIKE ?");
            params.push(`%${String(user).trim()}%`);
        }
        if (status && String(status).trim() !== '' && String(status).toLowerCase() !== 'all') {
            conditions.push("cp.status = ?");
            params.push(String(status).trim());
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT cp.id, cp.session_id, cp.user_id, cp.currency, cp.amount_divisas,
                   cp.cost_per_divisa, cp.amount_mn, cp.payment_method, cp.date,
                   cp.status, cp.reason,
                   u.username AS purchased_by
            FROM currency_purchases cp
            LEFT JOIN users u ON u.id = cp.user_id
            ${where}
            ORDER BY cp.date DESC
            LIMIT 1000
        `).all(...params);
        const r2v = (v) => Math.round((Number(v) || 0) * 100) / 100;
        const byCurrency = {};
        let totalMn = 0;
        for (const r of rows) {
            r.amount_divisas = r2v(r.amount_divisas);
            r.cost_per_divisa = r2v(r.cost_per_divisa);
            r.amount_mn = r2v(r.amount_mn);
            if (r.status !== 'rejected' && r.status !== 'deleted') {
                totalMn = r2v(totalMn + r.amount_mn);
                const c = r.currency || 'USD';
                byCurrency[c] = r2v((byCurrency[c] || 0) + r.amount_divisas);
            }
        }
        res.json({
            success: true,
            count: rows.length,
            total_mn: totalMn,
            by_currency: byCurrency,
            business: 'Global',
            purchases: rows
        });
    } catch (e) {
        logError("Get Currency Purchases History", e);
        res.status(500).json({ error: e.message });
    }
});

// --- NOTIFICATIONS ENDPOINTS ---

// Get notifications for current user
app.get('/api/notifications', (req, res) => {
    try {
        const userId = req.user.id;
        const notifications = db.prepare(`
            SELECT * FROM notifications 
            WHERE user_id = ? OR user_id IS NULL
            ORDER BY created_at DESC
            LIMIT 50
        `).all(userId);

        // Parse JSON data field
        const parsedNotifications = notifications.map(n => ({
            ...n,
            data: n.data ? JSON.parse(n.data) : null,
            is_read: !!n.is_read
        }));

        // Get unread count
        const unreadCount = db.prepare(`
            SELECT COUNT(*) as count FROM notifications 
            WHERE (user_id = ? OR user_id IS NULL) AND is_read = 0
        `).get(userId);

        res.json({ 
            notifications: parsedNotifications, 
            unread_count: unreadCount.count 
        });
    } catch (e) {
        logError("Get Notifications", e);
        res.status(500).json({ error: e.message });
    }
});

// Mark notification as read
app.put('/api/notifications/:id/read', (req, res) => {
    try {
        const notificationId = req.params.id;
        const userId = req.user.id;

        db.prepare(`
            UPDATE notifications 
            SET is_read = 1 
            WHERE id = ? AND (user_id = ? OR user_id IS NULL)
        `).run(notificationId, userId);

        res.json({ success: true });
    } catch (e) {
        logError("Mark Notification Read", e);
        res.status(500).json({ error: e.message });
    }
});

// Mark all notifications as read
app.put('/api/notifications/read-all', (req, res) => {
    try {
        const userId = req.user.id;

        db.prepare(`
            UPDATE notifications 
            SET is_read = 1 
            WHERE (user_id = ? OR user_id IS NULL) AND is_read = 0
        `).run(userId);

        res.json({ success: true });
    } catch (e) {
        logError("Mark All Notifications Read", e);
        res.status(500).json({ error: e.message });
    }
});

// Get Session Status
app.get('/api/sessions/status', (req, res) => {
    try {
        const now = new Date();
        const serverDate = {
            iso: now.toISOString(),
            dayName: now.toLocaleDateString('es-ES', { weekday: 'long' }),
            dayNumber: now.getDate(),
            monthName: now.toLocaleDateString('es-ES', { month: 'long' }),
            year: now.getFullYear()
        };
        const session = db.prepare("SELECT * FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(req.user.id);
        if (session) {
            // Get current totals
            const sales = db.prepare("SELECT COALESCE(SUM(total), 0) as current_sales FROM sales WHERE session_id = ?").get(session.id);
            res.json({ isOpen: true, session, currentSales: sales.current_sales, serverDate });
        } else {
            res.json({ isOpen: false, serverDate });
        }
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Get detailed session metrics (for close modal)
app.get('/api/sessions/metrics', (req, res) => {
    try {
        const userId = req.user.id;
        
        // Get current open session
        const session = db.prepare("SELECT * FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(userId);
        if (!session) {
            return res.status(400).json({ error: "No hay sesión abierta." });
        }

        // Calculate Sales Totals with COSTS
        const salesData = db.prepare(`
            SELECT 
                COALESCE((SELECT SUM(total) FROM sales WHERE session_id = ?), 0) as total_sales,
                COALESCE((SELECT SUM(si.quantity * si.cost) FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.session_id = ?), 0) as total_cost
            `).get(session.id, session.id);

        // Calculate Sales by Payment Method
        const salesByMethod = db.prepare(`
            SELECT 
                payment_method,
                COALESCE(SUM(total), 0) as total
            FROM sales
            WHERE session_id = ?
            GROUP BY payment_method
        `).all(session.id);

        // Calculate Expenses Totals
        const expensesData = db.prepare(`
            SELECT 
                COALESCE(SUM(amount), 0) as total_expenses
            FROM expenses
            WHERE session_id = ?
        `).get(session.id);

        // Current session calculations
        const totalProfit = r2(salesData.total_sales - salesData.total_cost);
        const currentWage = computeWage(db, { business: businessOfInventory(session.inventory_id), salesTotal: salesData.total_sales }).wage;

        // QA-CAJA-04: arqueo desde la única fuente de verdad (computeSessionCash).
        const cash = computeSessionCash(session);
        const cashSales = cash.cash_sales;
        const transferSales = cash.transfer_sales;
        // QA-T6 (2026-12-01): 'other' sumaba el total de las ventas mixtas COMPLETO, cuando su
        // parte en efectivo/transferencia ya está contada en cashSales/transferSales: la suma
        // cash+transfer+other daba 15600 sobre un total real de 9600. Ahora es el residual no
        // atribuible (total - desglose) para que cash + transfer + other == total.
        const otherSales = Math.max(0, r2((salesData.total_sales || 0) - (cashSales || 0) - (transferSales || 0)));
        // QA-T9 (2026-12-01): los gastos MIXTOS quedaban fuera de ambas columnas.
        const cashExpenses = cash.cash_expenses;
        const transferExpenses = cash.transfer_expenses;

        // KANB-F: Inyecciones de efectivo durante el turno
        const metricsInjections = cash.injections;
        const cashCurrencyPurchasesMetrics = cash.currency_purchases;

        // Efectivo disponible en caja = fondo inicial + inyecciones + ventas - gastos - devoluciones - divisas
        const finalCash = cash.available;
        const finalTransfer = cash.transfer_available;

        // Calculate ACCUMULATED WAGE (all unpaid sessions)
        const accumulatedWages = db.prepare(`
            SELECT 
                COALESCE(SUM(wage_amount), 0) as total_pending_wage,
                COUNT(*) as pending_sessions
            FROM sales_sessions 
            WHERE user_id = ? 
                AND (status = 'closed' OR status = 'pending_review')
                AND wage_payment_id IS NULL
                AND wage_amount > 0
        `).get(userId);

        res.json({
            session: {
                id: session.id,
                start_time: session.start_time,
                initial_cash: session.initial_cash,
                injections_total: metricsInjections,
                inventory_id: session.inventory_id || null
            },
            current: {
                sales: {
                    total: salesData.total_sales,
                    cash: cashSales,
                    transfer: transferSales,
                    other: otherSales
                },
                cost: {
                    total: salesData.total_cost
                },
                expenses: {
                    total: expensesData.total_expenses,
                    cash: cashExpenses,
                    transfer: transferExpenses
                },
                profit: totalProfit,
                wage: currentWage
            },
            final: {
                cash: finalCash,
                transfer: finalTransfer,
                total: finalCash + finalTransfer
            },
            accumulated: {
                current_session_wage: currentWage,
                // QA-T19: restaba currentWage de un total que NO incluye la sesion abierta
                // (el SQL filtra closed/pending_review): el modal mostraba un saldo negativo.
                previous_sessions_wage: accumulatedWages.total_pending_wage,
                total_pending_wage: accumulatedWages.total_pending_wage + currentWage,
                pending_sessions_count: accumulatedWages.pending_sessions + (currentWage > 0 ? 1 : 0)
            }
        });

    } catch (e) {
        logError("Get Session Metrics", e);
        res.status(500).json({ error: e.message });
    }
});

// --- EXPENSES & RETURNS ---

// Create Expense (EXP-02: soporta pago mixto desglosado cash/transfer)
app.post('/api/expenses', (req, res) => {
    try {
        const { type, amount, description, payment_method, amount_cash, amount_transfer } = req.body;
        // type: area ($3000), cleaning ($100), other (manual)

        // FIX 2026-11-30: validar 'type' ANTES del INSERT. Antes, sin type, el
        // INSERT reventaba con "NOT NULL constraint failed" y devolvía 500 al
        // cliente en vez de un 400 con mensaje claro.
        const cleanType = (type === undefined || type === null) ? '' : String(type).trim();
        if (!cleanType) {
            return res.status(400).json({ error: 'El tipo de gasto es requerido.' });
        }

        const totalAmount = parseFloat(amount) || 0;
        if (totalAmount <= 0) return res.status(400).json({ error: "El monto del gasto debe ser mayor a 0." });

        // QA-T9 (2026-12-01): whitelist del método de pago. Antes cualquier valor
        // arbitrario ('usd', 'efectivo', typo) se guardaba con amount_cash/amount_transfer
        // en NULL: el gasto existía en la tabla pero NO restaba de ninguna bolsa de caja
        // (cash-control y /api/sessions/metrics filtran por cash/transfer) => la caja
        // no bajaba y el dinero quedaba invisible en los reportes.
        const EXPENSE_METHODS = ['cash', 'transfer', 'mixed'];
        let method = String(payment_method || 'cash').toLowerCase().trim();
        if (!EXPENSE_METHODS.includes(method)) {
            return res.status(400).json({ error: "Método de pago inválido. Use: cash, transfer o mixed." });
        }
        let cashPart = null;
        let transferPart = null;

        // Pago mixto: desglose explícito de porciones cash/transfer
        if (method === 'mixed') {
            cashPart = parseFloat(amount_cash) || 0;
            transferPart = parseFloat(amount_transfer) || 0;
            if (cashPart < 0 || transferPart < 0) {
                // QA-CAJA-03 (auditoría ChatGPT, P0): con cash negativo y transferencia mayor
                // se cumplía la suma y el efectivo disponible SUBÍA. Se rechaza el desglose.
                return res.status(400).json({ error: "Las porciones del pago mixto no pueden ser negativas." });
            }
            if (cashPart <= 0 && transferPart <= 0) {
                return res.status(400).json({ error: "En pago mixto debés indicar el desglose (efectivo y/o transferencia)." });
            }
            if (Math.abs((cashPart + transferPart) - totalAmount) > 0.01) {
                return res.status(400).json({ error: `El desglose ($${(cashPart + transferPart).toFixed(2)}) no coincide con el monto total ($${totalAmount.toFixed(2)}).` });
            }
        } else if (method === 'cash') {
            // FIX 2026-11-30: dejar el desglose explícito. Antes amount_cash quedaba
            // NULL y cualquier reporte que lo leyera directo perdía el gasto.
            cashPart = totalAmount;
            transferPart = 0;
        } else if (method === 'transfer') {
            cashPart = 0;
            transferPart = totalAmount;
        }

        // Optional: Link to session
        const session = db.prepare("SELECT id FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(req.user.id);
        const sessionId = session ? session.id : null;

        const info = db.prepare(`
            INSERT INTO expenses (session_id, user_id, type, amount, description, payment_method, amount_cash, amount_transfer, date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(sessionId, req.user.id, cleanType, totalAmount, description || '', method,
            cashPart, transferPart, fmtLocal(Date.now()));

        res.json({ success: true, id: info.lastInsertRowid, payment_method: method, amount_cash: cashPart, amount_transfer: transferPart });
    } catch (e) {
        logError("Create Expense", e);
        res.status(500).json({ error: e.message });
    }
});

// Create Return (with Images) — DEV-06: solo registra el ticket PENDIENTE.
// El stock NO se restaura ni el dinero se descuenta hasta que un Admin apruebe
// (POST /api/returns/:id/approve en el arqueo / cierre de sesión).
app.post('/api/returns', upload.any(), (req, res) => {
    try {
        const { type, amount, product_id, sale_id, reason, action, payment_method } = req.body;
        // Frontend nuevo manda items (JSON) + total_amount; soportar también formato legacy product_id/amount
        let items = [];
        let totalAmount = parseFloat(amount) || 0;
        let inventoryId = req.body.inventory_id || 'mch1';
        let notes = req.body.notes || reason || '';
        try {
            if (req.body.items) items = JSON.parse(req.body.items);
        } catch (_) { items = []; }
        if (items.length > 0) {
            if (req.body.total_amount) totalAmount = parseFloat(req.body.total_amount) || totalAmount;
            if (items[0]?.inventory_id) inventoryId = items[0].inventory_id;
        } else if (!product_id) {
            return res.status(400).json({ error: "La devolución debe incluir productos." });
        }
        // QA-08 (2026-12-01): validaciones que faltaban y dejaban devoluciones fantasma.
        // 1) Un total <= 0 reingresaba stock sin devolver un centavo (devolución gratis).
        // 2) payment_method arbitrario ('usd', ...) hacía la devolución invisible al control
        //    de efectivo, igual que el DEFECTO-2 de /api/sales.
        const RETURN_METHODS = ['cash', 'transfer', 'mixed'];
        const returnMethod = String(payment_method || 'cash').toLowerCase();
        if (!RETURN_METHODS.includes(returnMethod)) {
            return res.status(400).json({ error: "Método de pago inválido. Use: cash, transfer o mixed." });
        }
        if (!(totalAmount > 0)) {
            return res.status(400).json({ error: "El monto a devolver debe ser mayor a 0." });
        }
        // Fotos: multer .any() guarda evidence_N o evidence en req.files
        const evidenceUrls = (req.files || []).map(f => '/uploads/returns/' + f.filename);
        if (evidenceUrls.length === 0) return res.status(400).json({ error: "La evidencia (foto) es obligatoria." });

        const session = db.prepare("SELECT id FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(req.user.id);

        const info = db.prepare(`
            INSERT INTO returns (sale_id, product_id, session_id, user_id, type, amount_returned, stock_restored, evidence_url, evidence_urls, items_json, notes, date, status, payment_method)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'pending', ?)
        `).run(
            sale_id || null,
            product_id || (items[0]?.product_id) || null,
            session ? session.id : null,
            req.user.id,
            type,
            totalAmount,
            evidenceUrls[0],
            JSON.stringify(evidenceUrls),
            JSON.stringify(items),
            notes,
            fmtLocal(Date.now()),
            returnMethod
        );

        // DEV-06: SIN efectos inmediatos — el ticket queda 'pending' esperando aprobación del Dueño/Admin.

        res.json({ success: true, id: info.lastInsertRowid, status: 'pending' });

    } catch (e) {
        logError("Return", e);
        res.status(500).json({ error: e.message });
    }
});

// DEV-06: Lista de devoluciones pendientes de auditoría (para el modal de cierre de sesión)
app.get('/api/returns/pending', authenticate, (req, res) => {
    try {
        const sessionId = req.query.session_id;
        let rows;
        if (sessionId) {
            rows = db.prepare(`
                SELECT r.*, u.username as user_name,
                       COALESCE(p.name, 'Producto') as product_name,
                       (SELECT pi.url FROM product_images pi WHERE pi.product_id = r.product_id LIMIT 1) as image_url
                FROM returns r
                LEFT JOIN users u ON r.user_id = u.id
                LEFT JOIN products p ON r.product_id = p.id
                WHERE r.status = 'pending' AND r.session_id = ?
                ORDER BY r.date DESC
            `).all(sessionId);
        } else {
            rows = db.prepare(`
                SELECT r.*, u.username as user_name,
                       COALESCE(p.name, 'Producto') as product_name,
                       (SELECT pi.url FROM product_images pi WHERE pi.product_id = r.product_id LIMIT 1) as image_url
                FROM returns r
                LEFT JOIN users u ON r.user_id = u.id
                LEFT JOIN products p ON r.product_id = p.id
                WHERE r.status = 'pending'
                ORDER BY r.date DESC
            `).all();
        }
        for (const r of rows) {
            try { r.items = JSON.parse(r.items_json || '[]'); } catch (_) { r.items = []; }
            try { r.evidence = JSON.parse(r.evidence_urls || '[]'); } catch (_) { r.evidence = []; }
        }
        res.json({ success: true, returns: rows, total: rows.reduce((a, r) => a + (r.amount_returned || 0), 0) });
    } catch (e) {
        logError("Get Pending Returns", e);
        res.status(500).json({ error: e.message });
    }
});

// DEV-06: Aprobar devolución (Dueño/Admin) — aquí SÍ se ejecutan los efectos:
// restaurar stock (si corresponde) y la salida de efectivo queda asentada para el arqueo.
app.post('/api/returns/:id/approve', authenticate, checkAdmin, (req, res) => {
    try {
        const ret = db.prepare("SELECT * FROM returns WHERE id = ?").get(req.params.id);
        if (!ret) return res.status(404).json({ error: "Devolución no encontrada." });
        if (ret.status !== 'pending') return res.status(400).json({ error: `La devolución ya está ${ret.status === 'approved' ? 'aprobada' : 'rechazada'}.` });

        let items = [];
        try { items = JSON.parse(ret.items_json || '[]'); } catch (_) { items = []; }
        // FIX E3 (2026-09-20): el inventario de origen es el de la venta original, no 'mch1'
        const saleInvId = ret.sale_id ? db.prepare('SELECT inventory_id FROM sales WHERE id = ?').get(ret.sale_id)?.inventory_id : null;

        db.transaction(() => {
            // Restaurar stock por cada ítem (solo devoluciones con producto reingresable)
            const restockable = ['new_product'].includes(ret.type);
            if (restockable) {
                const invId = items[0]?.inventory_id || saleInvId; // FIX E3
                if (!invId) throw new Error('Devolucion sin inventario de origen determinable.');
                const stockStmt = db.prepare(`
                    UPDATE product_inventory
                    SET quantity = quantity + ?
                    WHERE product_id = ? AND inventory_id = ?
                `);
                if (items.length > 0) {
                    for (const it of items) {
                        const qty = Number(it.quantity) || 1;
                        stockStmt.run(qty, it.product_id || ret.product_id, invId);
                        recalcProductQty(it.product_id || ret.product_id);
                    }
                } else if (ret.product_id) {
                    if (!saleInvId) throw new Error('Devolucion sin inventario de origen determinable.'); // FIX E3
                    stockStmt.run(1, ret.product_id, saleInvId);
                    recalcProductQty(ret.product_id);
                }
            }
            db.prepare("UPDATE returns SET status = 'approved', stock_restored = ?, approved_by = ?, approved_at = ? WHERE id = ?")
                .run(restockable ? 1 : 0, req.user.id, fmtLocal(Date.now()), ret.id);
        })();

        const updated = db.prepare("SELECT * FROM returns WHERE id = ?").get(ret.id);
        res.json({ success: true, return: updated, stock_restored: updated.stock_restored, amount_returned: updated.amount_returned });
    } catch (e) {
        logError("Approve Return", e);
        res.status(500).json({ error: e.message });
    }
});

// DEV-06: Rechazar devolución (Dueño/Admin) — no pasa nada: el ticket queda marcado.
app.post('/api/returns/:id/reject', authenticate, checkAdmin, (req, res) => {
    try {
        const ret = db.prepare("SELECT * FROM returns WHERE id = ?").get(req.params.id);
        if (!ret) return res.status(404).json({ error: "Devolución no encontrada." });
        if (ret.status !== 'pending') return res.status(400).json({ error: "La devolución ya fue procesada." });
        db.prepare("UPDATE returns SET status = 'rejected', approved_by = ?, approved_at = ? WHERE id = ?")
            .run(req.user.id, fmtLocal(Date.now()), ret.id);
        res.json({ success: true });
    } catch (e) {
        logError("Reject Return", e);
        res.status(500).json({ error: e.message });
    }
});

// --- DELETE ENDPOINTS (Dueño/Admin) para tickets del turno ---

function getSessionTableInfo(table, id) {
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
}

// Eliminar gasto del turno
app.delete('/api/expenses/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const exp = db.prepare("SELECT * FROM expenses WHERE id = ?").get(req.params.id);
        if (!exp) return res.status(404).json({ error: "Gasto no encontrado." });
        db.prepare("DELETE FROM expenses WHERE id = ?").run(req.params.id);
        res.json({ success: true });
    } catch (e) {
        logError("Delete Expense", e);
        res.status(500).json({ error: e.message });
    }
});

// Eliminar inyección de efectivo del turno
app.delete('/api/sessions/injections/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const inj = db.prepare("SELECT * FROM cash_injections WHERE id = ?").get(req.params.id);
        if (!inj) return res.status(404).json({ error: "Inyección no encontrada." });
        db.prepare("DELETE FROM cash_injections WHERE id = ?").run(req.params.id);
        res.json({ success: true });
    } catch (e) {
        logError("Delete Injection", e);
        res.status(500).json({ error: e.message });
    }
});

// Eliminar compra de divisas del turno
app.delete('/api/currency-purchases/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const cp = db.prepare("SELECT * FROM currency_purchases WHERE id = ?").get(req.params.id);
        if (!cp) return res.status(404).json({ error: "Compra de divisas no encontrada." });
        const session = cp.session_id
            ? db.prepare("SELECT status FROM sales_sessions WHERE id = ?").get(cp.session_id)
            : null;
        // El dinero ya salió del efectivo: borrar la compra de un día cerrado altera la caja y la banca históricas.
        if (session && session.status !== 'open') {
            return res.status(400).json({ error: "No se puede eliminar una compra de divisas de una sesión cerrada. Registra un ajuste." });
        }
        // Ticket de auditoría: se guarda la fila completa antes de borrarla.
        const { recordDivisasAudit } = require('./divisas_audit');
        recordDivisasAudit(db, {
            action: 'delete_purchase',
            purchase: cp,
            sessionStatus: session ? session.status : null,
            actor: req.user,
            reason: req.body && req.body.reason
        });
        db.prepare("DELETE FROM currency_purchases WHERE id = ?").run(req.params.id);
        res.json({ success: true });
    } catch (e) {
        logError("Delete Currency Purchase", e);
        res.status(500).json({ error: e.message });
    }
});

// Eliminar venta del turno (solo si la sesión está abierta — devuelve stock)
app.delete('/api/sales/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const sale = db.prepare("SELECT * FROM sales WHERE id = ?").get(req.params.id);
        if (!sale) return res.status(404).json({ error: "Venta no encontrada." });
        const session = db.prepare("SELECT status FROM sales_sessions WHERE id = ?").get(sale.session_id);
        if (session && session.status !== 'open') {
            return res.status(400).json({ error: "No se puede eliminar una venta de una sesión cerrada." });
        }
        // FIX E3 (2026-09-20): nunca revertir a un inventario inventado ('mch1' no existe).
        if (!sale.inventory_id || !db.prepare('SELECT 1 FROM inventories WHERE id = ?').get(sale.inventory_id)) {
            return res.status(400).json({ error: 'La venta no tiene un inventario valido asociado; no se puede revertir el stock.' });
        }
        const tx = db.transaction(() => {
            // Devolver stock
            const items = db.prepare("SELECT product_id, quantity FROM sale_items WHERE sale_id = ?").all(req.params.id);
            const updateStock = db.prepare(`
                UPDATE product_inventory
                SET quantity = quantity + ?
                WHERE product_id = ? AND inventory_id = ?
            `);
            items.forEach(it => {
                updateStock.run(it.quantity, it.product_id, sale.inventory_id); // FIX E3
            });
            db.prepare("DELETE FROM sale_items WHERE sale_id = ?").run(req.params.id);
            db.prepare("DELETE FROM sales WHERE id = ?").run(req.params.id);
        });
        tx();
        res.json({ success: true });
    } catch (e) {
        logError("Delete Sale", e);
        res.status(500).json({ error: e.message });
    }
});

// --- CURRENCY EXCHANGE (Compra de Divisas) ---

// Get available cash for the current open session (fondo + ventas efectivo - gastos efectivo - devoluciones)
app.get('/api/sessions/available-cash', authenticate, (req, res) => {
    try {
        const session = db.prepare("SELECT * FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(req.user.id);
        if (!session) return res.status(400).json({ error: "No hay sesión abierta." });

        // QA-CAJA-04: arqueo desde la única fuente de verdad (computeSessionCash).
        const breakdown = computeSessionCash(session);
        res.json({ success: true, available: breakdown.available, breakdown: {
            initial_cash: breakdown.initial_cash,
            injections: breakdown.injections,
            cash_sales: breakdown.cash_sales,
            cash_expenses: breakdown.cash_expenses,
            cash_returns: breakdown.cash_returns,
            currency_purchases: breakdown.currency_purchases
        }});
    } catch (e) {
        logError("Available Cash", e);
        res.status(500).json({ error: e.message });
    }
});

// Register currency purchase (compra de divisas) - descuenta del efectivo del turno
app.post('/api/currency-purchase', authenticate, (req, res) => {
    try {
        const { amount_divisas, cost_per_divisa, currency, payment_method, reason } = req.body;
        const userId = req.user.id;
        // QA-CAJA-04: validación monetaria previa a cualquier escritura.
        const amountDivisas = parseMoney(amount_divisas, 'amount_divisas', { required: true });
        const unitCost = parseMoney(cost_per_divisa, 'cost_per_divisa', { required: true });
        if (!(amountDivisas > 0) || !(unitCost > 0)) return res.status(400).json({ error: "Cantidad y costo de la divisa deben ser mayores a 0." });

        const totalMn = r2(amountDivisas * unitCost);

        const session = db.prepare("SELECT * FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(userId);
        if (!session) return res.status(400).json({ error: "No hay sesión abierta." });

        // Validate available cash contra el arqueo canónico.
        const available = computeSessionCash(session).available;

        if (totalMn > available) {
            return res.status(400).json({ error: `Efectivo insuficiente. Disponible: $${available.toFixed(2)} MN, la compra requiere $${totalMn.toFixed(2)} MN.` });
        }

        // IDEMPOTENCIA (2026-09-30): evita compras duplicadas por doble clic (misma solicitud en 60 s)
        const dupBuy = db.prepare(`
            SELECT id FROM currency_purchases
            WHERE user_id = ? AND currency = ? AND amount_divisas = ? AND cost_per_divisa = ?
              AND (julianday('now','localtime') - julianday(date)) BETWEEN 0 AND 60.0/86400
        `).get(userId, currency || 'USD', amountDivisas, unitCost);
        if (dupBuy) {
            return res.status(409).json({ error: 'Compra duplicada: ya se registró una compra idéntica hace menos de un minuto. Revísala antes de intentarlo de nuevo.', duplicate_purchase_id: dupBuy.id });
        }

        const nowIso = fmtLocal(Date.now());
        const info = db.prepare(`
            INSERT INTO currency_purchases (session_id, user_id, currency, amount_divisas, cost_per_divisa, amount_mn, payment_method, date, status, reason)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?)
        `).run(session.id, userId, currency || 'USD', amountDivisas, unitCost, totalMn, payment_method || 'cash', nowIso, (reason && String(reason).trim()) || null);

        // Notify admins
        const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' OR role = 'owner'").all();
        const notifData = JSON.stringify({ purchase_id: info.lastInsertRowid, seller_id: userId, total_mn: totalMn, currency: currency || 'USD', amount_divisas: amountDivisas });
        const insertNotif = db.prepare("INSERT INTO notifications (user_id, type, title, message, data, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)");
        admins.forEach(a => insertNotif.run(a.id, 'currency_purchase', 'Compra de Divisas', `Compra de ${amountDivisas} ${currency || 'USD'} por $${totalMn.toFixed(2)} MN pendiente de revisión.`, notifData, nowIso));

        const createdPurchase = {
            id: info.lastInsertRowid,
            session_id: session.id,
            user_id: userId,
            currency: currency || 'USD',
            amount_divisas: amountDivisas,
            cost_per_divisa: unitCost,
            amount_mn: totalMn,
            payment_method: payment_method || 'cash',
            date: nowIso,
            status: 'pending_review'
        };

        res.json({ success: true, id: info.lastInsertRowid, purchase: createdPurchase, total_mn: totalMn, available_after: available - totalMn });
    } catch (e) {
        logError("Currency Purchase", e);
        res.status(500).json({ error: e.message });
    }
});

// Get currency purchases of current open session (para listar en tickets del turno)
app.get('/api/sessions/currency-purchases', authenticate, (req, res) => {
    try {
        const session = db.prepare("SELECT id FROM sales_sessions WHERE user_id = ? AND status = 'open'").get(req.user.id);
        if (!session) {
            return res.json({ success: true, purchases: [] });
        }
        const purchases = db.prepare(`
            SELECT id, session_id, user_id, currency, amount_divisas, cost_per_divisa, amount_mn, payment_method, date, status
            FROM currency_purchases
            WHERE session_id = ?
            ORDER BY id DESC
        `).all(session.id);
        res.json({ success: true, purchases });
    } catch (e) {
        logError("Get Session Currency Purchases", e);
        res.status(500).json({ error: e.message });
    }
});

// --- FASE A: entregas de efectivo (cash_deliveries) del período por negocio ---
// IMPORTANTE: las entregas son LEDGER INFORMATIVO (trazabilidad kiosco→caja). NO doble-contabilizan
// dinero: los movimientos reales ya fluyen por el cierre de sesión (source='auto' = settlement del
// cierre; source='manual' = registro manual a efectos de trazabilidad).
const getPeriodRange = (periodMonth) => {
    const [year, month] = periodMonth.split('-').map(Number);
    const startIso = fmtLocal(new Date(year, month - 1, 1).getTime()); // formato local (era ISO: hueco de 4h)
    const endIso = fmtLocal(new Date(year, month, 0, 23, 59, 59, 999).getTime()); // formato local
    return { startIso, endIso };
};

// Fase Empresas: un scope de negocio puede ser un negocio (string) o varios (array, scope por empresa).
// business: string | string[] | null. Array vacío → scope vacío seguro (no devuelve filas).
const bizInClause = (business) => {
    const list = Array.isArray(business)
        ? business.filter(b => b != null && String(b).trim() !== '')
        : (business != null && String(business).trim() !== '' ? [String(business).trim()] : []);
    if (!list.length) return { clause: 'AND 1 = 0', params: [] };
    return { clause: `AND business IN (${list.map(() => '?').join(',')})`, params: list };
};

const getDeliveries = (business, periodMonth) => {
    const { startIso, endIso } = getPeriodRange(periodMonth);
    const { clause, params } = bizInClause(business);
    return db.prepare(`
        SELECT * FROM cash_deliveries
        WHERE 1=1 ${clause} AND date >= ? AND date <= ?
        ORDER BY date ASC
    `).all(...params, startIso, endIso);
};

// Totales de entregas por divisa del período [{currency, total, count}]
const getDeliveriesByCurrency = (business, periodMonth) => {
    const { startIso, endIso } = getPeriodRange(periodMonth);
    const { clause, params } = bizInClause(business);
    return db.prepare(`
        SELECT currency, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
        FROM cash_deliveries
        WHERE 1=1 ${clause} AND date >= ? AND date <= ?
        GROUP BY currency
    `).all(...params, startIso, endIso);
};

// Ingresos externos (Efectivo Entregado en USA) del período por negocio
const getExternalIncome = (business, periodMonth) => {
    const { startIso, endIso } = getPeriodRange(periodMonth);
    const { clause, params } = bizInClause(business);
    return db.prepare(`
        SELECT * FROM external_income
        WHERE 1=1 ${clause} AND date >= ? AND date <= ?
        ORDER BY date ASC
    `).all(...params, startIso, endIso);
};

// Totales de ingresos externos por divisa [{currency, total, count}] — se suman como INGRESO en su bolsa
const getExternalIncomeByCurrency = (business, periodMonth) => {
    const { startIso, endIso } = getPeriodRange(periodMonth);
    const { clause, params } = bizInClause(business);
    return db.prepare(`
        SELECT currency, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
        FROM external_income
        WHERE 1=1 ${clause} AND date >= ? AND date <= ?
        GROUP BY currency
    `).all(...params, startIso, endIso);
};

// Salario Admin de apertura (settings): clave admin_salary_opening_<period>_<business>
// Fase Empresas: business puede ser un negocio (string) o varios (array, scope por empresa → suma).
const getAdminSalary = (periodMonth, business) => {
    const list = Array.isArray(business)
        ? business.filter(b => b != null && String(b).trim() !== '')
        : (business != null && String(business).trim() !== '' ? [String(business).trim()] : []);
    let total = 0;
    for (const b of list) {
        const key = `admin_salary_opening_${periodMonth}_${b}`;
        const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
        if (row) {
            const v = parseFloat(row.value);
            if (Number.isFinite(v)) total += v;
        }
    }
    return total;
};

// --- CASH CONTROL (KANB-F: Control de Efectivo global por moneda y período) ---

// Tabla de conteos físicos de efectivo (fila "efectivo real vs diff" del Excel del dueño)
console.log("Creating cash_physical_counts table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS cash_physical_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    period_month TEXT NOT NULL,            -- 'YYYY-MM' al que pertenece el conteo
    inventory_id TEXT,                     -- sede opcional
    counted_mn REAL DEFAULT 0,
    counted_usd REAL DEFAULT 0,
    counted_eur REAL DEFAULT 0,
    counted_transfer REAL DEFAULT 0,
    system_mn REAL DEFAULT 0,              -- snapshot del saldo del sistema al contar
    diff_mn REAL DEFAULT 0,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Conteos físicos de un mes (o los últimos N)
app.get('/api/cash-control/physical-counts', authenticate, (req, res) => {
    try {
        const { period_month, inventory_id } = req.query;
        let rows;
        if (period_month) {
            rows = inventory_id
                ? db.prepare("SELECT * FROM cash_physical_counts WHERE period_month = ? AND (inventory_id = ? OR inventory_id IS NULL) ORDER BY created_at DESC").all(period_month, inventory_id)
                : db.prepare("SELECT * FROM cash_physical_counts WHERE period_month = ? ORDER BY created_at DESC").all(period_month);
        } else {
            rows = db.prepare("SELECT * FROM cash_physical_counts ORDER BY created_at DESC LIMIT 12").all();
        }
        res.json({ success: true, counts: rows });
    } catch (e) {
        logError("Get Physical Counts", e);
        res.status(500).json({ error: e.message });
    }
});

// Registrar efectivo real contado vs saldo del sistema (diff para cuadrar)
app.post('/api/cash-control/physical-count', authenticate, (req, res) => {
    try {
        const { period_month, inventory_id, counted_mn, counted_usd, counted_eur, counted_transfer, notes } = req.body;
        if (!period_month || !/^\d{4}-\d{2}$/.test(period_month)) {
            return res.status(400).json({ error: "period_month es obligatorio con formato YYYY-MM." });
        }
        if ((req.user.role || '') !== 'admin' && (req.user.role || '') !== 'owner') {
            return res.status(403).json({ error: "Solo admin/owner puede registrar conteos físicos." });
        }

        const cm = parseFloat(counted_mn) || 0;
        const cu = parseFloat(counted_usd) || 0;
        const ce = parseFloat(counted_eur) || 0;
        const ct = parseFloat(counted_transfer) || 0;

        // QA FIX (CAJA-CNT): un conteo con TODOS los campos vacíos guardaba 0 en
        // las 4 divisas y generaba un diff de −48M contra la caja real. Al menos
        // un valor debe estar presente y ser numérico.
        const provided = [counted_mn, counted_usd, counted_eur, counted_transfer].filter(
            v => v !== undefined && v !== null && String(v).trim() !== ''
        );
        if (provided.length === 0) {
            return res.status(400).json({ error: "Ingresá al menos un valor contado (MN, USD, EUR o Transferencia)." });
        }

        // Snapshot del saldo del sistema para el mes (bolsa MN y transfer) para calcular el diff
        const systemSnapshot = computeBagsSnapshot(db, period_month, inventory_id);

        // FASE A: el conteo se etiqueta con el negocio de la sede (mr1/mr2/alm_mr → M&R)
        let countBusiness = 'MCH';
        if (inventory_id) {
            const invRow = db.prepare('SELECT business FROM inventories WHERE id = ?').get(inventory_id);
            countBusiness = invRow?.business || businessOfInventory(inventory_id);
        }

        const info = db.prepare(`
            INSERT INTO cash_physical_counts (user_id, period_month, inventory_id, counted_mn, counted_usd, counted_eur, counted_transfer, system_mn, diff_mn, notes, business)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(req.user.id, period_month, inventory_id || null, cm, cu, ce, ct,
            systemSnapshot.mn.saldo, cm - systemSnapshot.mn.saldo, notes || '', countBusiness);

        res.json({
            success: true,
            id: info.lastInsertRowid,
            system: systemSnapshot,
            diff: {
                mn: cm - systemSnapshot.mn.saldo,
                usd: cu - systemSnapshot.usd.saldo,
                eur: ce - systemSnapshot.eur.saldo,
                transfer: ct - systemSnapshot.transfer.saldo
            }
        });
    } catch (e) {
        logError("Register Physical Count", e);
        res.status(500).json({ error: e.message });
    }
});

/**
 * Calcula el snapshot de las 4 bolsas (mn, transfer, usd, eur) para un mes 'YYYY-MM'.
 * El saldo_anterior se AUTO-HEREDE: es la suma acumulada de TODOS los movimientos
 * anteriores al inicio del mes (equivalente al cierre del mes anterior, calculado, no manual).
 */
function computeBagsSnapshot(db, periodMonth, inventoryId) {
    const [year, month] = periodMonth.split('-').map(Number);
    const startIso = fmtLocal(new Date(year, month - 1, 1).getTime()); // formato local (era ISO: hueco de 4h)
    const endIso = fmtLocal(new Date(year, month, 0, 23, 59, 59, 999).getTime()); // formato local
    return computeBags(db, startIso, endIso, inventoryId);
}

/**
 * Bolsas del período [startIso, endIso|∞]. saldo_anterior = acumulado histórico previo a startIso.
 * Estructura por bolsa: { saldo_anterior, ingresos, egresos, saldo } + detalle.
 */
function computeBags(db, startIso, endIso, inventoryId, includeNull = false) {
    // FASE A: inventoryId puede ser un id (string) o un CONJUNTO de ids (array) para el scope de un negocio.
    const invIds = Array.isArray(inventoryId) ? inventoryId : (inventoryId ? [inventoryId] : null);
    const hasInv = !!(invIds && invIds.length > 0);
    const invPlaceholder = hasInv ? invIds.map(() => '?').join(',') : '';
    // Fase Empresas: includeNull=true → los movimientos sin sede atribuible (inventory_id NULL)
    // también pertenecen al scope (convención businessOfInventory → negocio por defecto 'MCH').
    const invFilter = (alias) => hasInv
        ? ` AND (${alias}.inventory_id IN (${invPlaceholder})${includeNull ? ` OR ${alias}.inventory_id IS NULL` : ''})`
        : '';
    // Filtro por sede de ORIGEN para tablas sin inventory_id (expenses/returns/currency_purchases):
    // se atribuye por la sesión (ss.inventory_id) o por el usuario (u.inventory_id) si no hay sesión.
    const originFilter = hasInv
        ? ` AND (COALESCE(ss.inventory_id, u.inventory_id, '') IN (${invPlaceholder})${includeNull ? ' OR (ss.inventory_id IS NULL AND u.inventory_id IS NULL)' : ''})`
        : '';
    const invParam = hasInv ? [...invIds] : [];

    const q = (sql, params) => db.prepare(sql).all(...params);
    const one = (sql, params) => db.prepare(sql).get(...params) || {};

    // --- Movimientos dentro del período ---
    const periodCond = endIso ? "date >= ? AND date <= ?" : "date >= ?";

    // Ventas (ingresos): cash → MN, transfer → bolsa transferencias.
    // FASE 4 (2026-09-26): las ventas mixtas y cualquier otro método válido se
    // desglosan por cash_amount/transfer_amount (simetría con gastos EXP-02);
    // antes 'mixed' caía en ELSE 0 y era invisible al control (DEFECTO-1 fase3a).
    const salesP = q(`
        SELECT
            COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total
                              ELSE COALESCE(cash_amount, 0) END), 0) AS cash,
            COALESCE(SUM(CASE WHEN payment_method = 'transfer' THEN total
                              ELSE COALESCE(transfer_amount, 0) END), 0) AS transfer
        FROM sales s WHERE ${periodCond}${invFilter('s')}
    `, endIso ? [startIso, endIso, ...invParam] : [startIso, ...invParam]);

    // Inyecciones de efectivo (ingresos MN)
    const injP = one(`
        SELECT COALESCE(SUM(ci.amount), 0) AS total
        FROM cash_injections ci JOIN sales_sessions ss ON ss.id = ci.session_id
        WHERE ci.created_at >= ? ${endIso ? "AND ci.created_at <= ?" : ""}${invFilter('ss')}
    `, endIso ? [startIso, endIso, ...invParam] : [startIso, ...invParam]);

    // Gastos: payment_method cash/transfer/mixed (desglose EXP-02)
    // FASE A: expenses NO tiene inventory_id → usa originFilter (sesión→sede o usuario→sede)
    const expP = q(`
        SELECT
            COALESCE(SUM(CASE WHEN e.payment_method = 'cash' THEN e.amount
                              WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_cash, 0) ELSE 0 END), 0) AS cash,
            COALESCE(SUM(CASE WHEN e.payment_method = 'transfer' THEN e.amount
                              WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_transfer, 0) ELSE 0 END), 0) AS transfer
        FROM expenses e
        LEFT JOIN sales_sessions ss ON ss.id = e.session_id
        LEFT JOIN users u ON u.id = e.user_id
        WHERE ${periodCond}${originFilter}
    `, endIso ? [startIso, endIso, ...invParam] : [startIso, ...invParam]);

    // Devoluciones en efectivo (egresos MN) — atribuidas por sesión→sede o usuario→sede
    const retP = one(`
        SELECT COALESCE(SUM(r.amount_returned), 0) AS total
        FROM returns r
        LEFT JOIN sales_sessions ss ON ss.id = r.session_id
        LEFT JOIN users u ON u.id = r.user_id
        WHERE r.payment_method = 'cash' AND ${periodCond}${originFilter}
    `, endIso ? [startIso, endIso, ...invParam] : [startIso, ...invParam]);

    // Compras de divisas: egreso MN (costo) + ingreso USD/EUR (divisas compradas) — mismo origen
    const cpP = q(`
        SELECT cp.currency,
               COALESCE(SUM(cp.amount_mn), 0) AS mn,
               COALESCE(SUM(cp.amount_divisas), 0) AS divisas
        FROM currency_purchases cp
        LEFT JOIN sales_sessions ss ON ss.id = cp.session_id
        LEFT JOIN users u ON u.id = cp.user_id
        WHERE ${periodCond.replace(/date/g, 'cp.date')}${originFilter}
        GROUP BY cp.currency
    `, endIso ? [startIso, endIso, ...invParam] : [startIso, ...invParam]);

    const sales = salesP[0] || { cash: 0, transfer: 0 };
    const exp = expP[0] || { cash: 0, transfer: 0 };
    const cpUsd = cpP.find(r => r.currency === 'USD') || { mn: 0, divisas: 0 };
    const cpEur = cpP.find(r => r.currency === 'EUR') || { mn: 0, divisas: 0 };

    // --- Acumulado histórico ANTES del período (auto-herencia del cierre del mes anterior) ---
    const before = startIso;
    const beforeCond = "date < ?";

    const salesB = one(`
        SELECT
            COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total
                              ELSE COALESCE(cash_amount, 0) END), 0) AS cash,
            COALESCE(SUM(CASE WHEN payment_method = 'transfer' THEN total
                              ELSE COALESCE(transfer_amount, 0) END), 0) AS transfer
        FROM sales s WHERE ${beforeCond}${invFilter('s')}
    `, [before, ...invParam]);

    const injB = one(`
        SELECT COALESCE(SUM(ci.amount), 0) AS total
        FROM cash_injections ci JOIN sales_sessions ss ON ss.id = ci.session_id
        WHERE ci.created_at < ?${invFilter('ss')}
    `, [before, ...invParam]);

    const expB = one(`
        SELECT
            COALESCE(SUM(CASE WHEN e.payment_method = 'cash' THEN e.amount
                              WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_cash, 0) ELSE 0 END), 0) AS cash,
            COALESCE(SUM(CASE WHEN e.payment_method = 'transfer' THEN e.amount
                              WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_transfer, 0) ELSE 0 END), 0) AS transfer
        FROM expenses e
        LEFT JOIN sales_sessions ss ON ss.id = e.session_id
        LEFT JOIN users u ON u.id = e.user_id
        WHERE ${beforeCond}${originFilter}
    `, [before, ...invParam]);

    const retB = one(`
        SELECT COALESCE(SUM(r.amount_returned), 0) AS total
        FROM returns r
        LEFT JOIN sales_sessions ss ON ss.id = r.session_id
        LEFT JOIN users u ON u.id = r.user_id
        WHERE r.payment_method = 'cash' AND ${beforeCond}${originFilter}
    `, [before, ...invParam]);

    const cpB = q(`
        SELECT cp.currency,
               COALESCE(SUM(cp.amount_mn), 0) AS mn,
               COALESCE(SUM(cp.amount_divisas), 0) AS divisas
        FROM currency_purchases cp
        LEFT JOIN sales_sessions ss ON ss.id = cp.session_id
        LEFT JOIN users u ON u.id = cp.user_id
        WHERE ${beforeCond.replace(/date/g, 'cp.date')}${originFilter}
        GROUP BY cp.currency
    `, [before, ...invParam]);
    const cpUsdB = cpB.find(r => r.currency === 'USD') || { mn: 0, divisas: 0 };
    const cpEurB = cpB.find(r => r.currency === 'EUR') || { mn: 0, divisas: 0 };

    // EXCEL-09: pagos al administrador (source='admin_period') ya PAGADOS en el período
    // son un EGRESO real de caja en la moneda elegida (mn → bolsa MN, usd → bolsa USD, NO MN).
    // Atribuidos por el negocio del admin pagado (users.inventory_id → businessOfInventory).
    let admPayP = { mn: 0, usd: 0 };
    try {
        const admRows = db.prepare(`
            SELECT COALESCE(wp.currency, 'mn') AS currency, COALESCE(SUM(wp.amount), 0) AS t
            FROM wage_payments wp
            JOIN users u ON u.id = wp.user_id
            WHERE wp.source IN ('admin_period', 'central') AND wp.status = 'paid'
              AND COALESCE(wp.paid_at, wp.requested_at) >= ? ${endIso ? "AND COALESCE(wp.paid_at, wp.requested_at) <= ?" : ""}
              ${hasInv ? `AND u.inventory_id IN (${invPlaceholder})` : ''}
            GROUP BY wp.currency
        `).all(...(endIso ? [startIso, endIso, ...invParam] : [startIso, ...invParam]));
        for (const r of admRows) {
            const c = String(r.currency).toLowerCase();
            if (c === 'mn' || c === 'usd') admPayP[c] = r.t || 0;
        }
    } catch (e) { /* tabla/columna aún no migrada: 0 */ }

    // EXCEL-10 / QA-13: entregas al banquero (custodio) son un EGRESO real de la
    // bolsa USD. Antes computeBags las ignoraba, así que Control de Efectivo
    // mostraba 5.00 USD mientras la pantalla Banquero mostraba 4.00 USD.
    // Las devoluciones del banquero entran con amount_usd NEGATIVO, por lo que
    // SUM(amount_usd) ya es el NETO entregado (entregas − devoluciones).
    // banker_deliveries no tiene inventory_id: la bolsa USD es GLOBAL.
    let bankerPeriod = 0;
    let bankerBefore = 0;
    try {
        // banker_deliveries.date es 'YYYY-MM-DD' y startIso/endIso son 'YYYY-MM-DD HH:MM:SS':
        // comparar con el día calendario (substr) para que el día de inicio cuente en el período.
        const dayStart = String(startIso).slice(0, 10);
        const dayEnd = endIso ? String(endIso).slice(0, 10) : null;
        const bq = db.prepare(
            `SELECT COALESCE(SUM(amount_usd), 0) AS t FROM banker_deliveries
             WHERE date >= ?${dayEnd ? ' AND date <= ?' : ''}`
        );
        bankerPeriod = bq.get(...(dayEnd ? [dayStart, dayEnd] : [dayStart]))?.t || 0;
        bankerBefore = db.prepare(
            `SELECT COALESCE(SUM(amount_usd), 0) AS t FROM banker_deliveries WHERE date < ?`
        ).get(dayStart)?.t || 0;
    } catch (e) { /* tabla banker_deliveries aún no migrada: 0 */ }

    // Fondo inicial histórico de MN: el initial_cash de la primera sesión de la sede (o 0)
    const firstSession = hasInv
        ? one(`SELECT COALESCE(initial_cash, 0) AS ic FROM sales_sessions WHERE inventory_id IN (${invPlaceholder}) ORDER BY start_time ASC LIMIT 1`, invParam)
        : one(`SELECT COALESCE(initial_cash, 0) AS ic FROM sales_sessions ORDER BY start_time ASC LIMIT 1`, []);

    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

    // Bolsa MN
    const mnAnterior = r2((firstSession.ic || 0) + (salesB.cash || 0) + (injB.total || 0) - (expB.cash || 0) - (retB.total || 0) - (cpUsdB.mn || 0) - (cpEurB.mn || 0));
    const mnIngresos = r2((sales.cash || 0) + (injP.total || 0));
    const mnEgresos = r2((exp.cash || 0) + (retP.total || 0) + (cpUsd.mn || 0) + (cpEur.mn || 0));

    // Bolsa Transferencias
    const trAnterior = r2((salesB.transfer || 0) - (expB.transfer || 0));
    const trIngresos = r2(sales.transfer || 0);
    const trEgresos = r2(exp.transfer || 0);

    // Bolsas de divisas (ingresos = compras de divisas; egresos = pagos al admin en divisas EXCEL-09)
    const usdAnterior = r2(cpUsdB.divisas || 0);
    const eurAnterior = r2(cpEurB.divisas || 0);
    const admPayMN = r2(admPayP.mn || 0);
    const admPayUSD = r2(admPayP.usd || 0);

    return {
        mn: {
            saldo_anterior: mnAnterior,
            ingresos: mnIngresos,
            egresos: r2(mnEgresos + admPayMN),
            saldo: r2(mnAnterior + mnIngresos - mnEgresos - admPayMN),
            detalle: {
                ventas_cash: r2(sales.cash || 0),
                inyecciones: r2(injP.total || 0),
                gastos_cash: r2(exp.cash || 0),
                devoluciones_cash: r2(retP.total || 0),
                compras_divisas_mn: r2((cpUsd.mn || 0) + (cpEur.mn || 0)),
                pagos_admin_mn: admPayMN
            }
        },
        transfer: {
            saldo_anterior: trAnterior,
            ingresos: trIngresos,
            egresos: trEgresos,
            saldo: r2(trAnterior + trIngresos - trEgresos),
            detalle: { ventas_transfer: r2(sales.transfer || 0), gastos_transfer: r2(exp.transfer || 0) }
        },
        usd: {
            saldo_anterior: r2(usdAnterior - bankerBefore),
            ingresos: r2(cpUsd.divisas || 0),
            egresos: r2(admPayUSD + bankerPeriod),
            saldo: r2(usdAnterior - bankerBefore + (cpUsd.divisas || 0) - admPayUSD - bankerPeriod),
            detalle: {
                compras_divisas: r2(cpUsd.divisas || 0),
                pagos_admin_usd: admPayUSD,
                entregas_banquero: r2(bankerPeriod),
                banquero_anterior: r2(bankerBefore)
            }
        },
        eur: {
            saldo_anterior: eurAnterior,
            ingresos: r2(cpEur.divisas || 0),
            egresos: 0,
            saldo: r2(eurAnterior + (cpEur.divisas || 0)),
            detalle: { compras_divisas: r2(cpEur.divisas || 0) }
        }
    };
}

// Control de efectivo: ingresos, egresos, divisas y saldos por rango de fechas.
// Rangos: today | week | month (default) | year | custom (from, to).
// Solo cuenta sesiones CERRADAS (closed/approved); sesiones abiertas van aparte como "circulante".
// FIX 2026-11-30: el control de efectivo expone saldos de TODA la empresa.
// Antes no tenía guardia de rol y un vendedor podía leerlo por esta ruta,
// mientras /api/cash-company/v1/period-summary sí lo bloqueaba.
app.get('/api/cash-control', authenticate, requireAdmin, (req, res) => {
    try {
        const { range, from, to, inventory_id, business, period } = req.query;

        // FASE A: ?business=MCH | M%26R filtra por NEGOCIO (MCH o M&R). Sin business → consolidado
        // como hoy (backwards-compatible: todas las sedes de todos los negocios juntos).
        const hasBusinessFilter = business != null && String(business).trim() !== '';
        const businessFilter = hasBusinessFilter ? String(business).trim() : null;
        if (hasBusinessFilter && !isValidBusiness(businessFilter)) {
            return res.status(400).json({ error: "business inválido. Valores: MCH o M%26R (M&R URL-encoded)." });
        }

        // Fase Empresas: scope por EMPRESA activa (company_id). Si viene, tiene prioridad sobre
        // business (mismo patrón que /api/analysis): empresa > negocio > consolidado.
        const companyIdQ = req.query.company_id;
        const companyId = companyIdQ !== undefined && String(companyIdQ) !== '' && !Number.isNaN(Number(companyIdQ))
            ? Number(companyIdQ) : null;
        let companyInventoryIds = null;
        let companyBusinesses = [];
        if (companyId !== null) {
            const cRows = db.prepare('SELECT id, business FROM inventories WHERE company_id = ? ORDER BY id').all(companyId);
            companyInventoryIds = cRows.map(r => r.id);
            companyBusinesses = [...new Set(cRows.map(r => r.business).filter(b => b != null && String(b).trim() !== ''))];
            // Legado: sedes históricas sin registro en inventories (p.ej. '1.0') se atribuyen por
            // businessOfInventory cuando su negocio pertenece a la empresa (igual que FASE A con MCH).
            for (const legacyId of ['1.0']) {
                if (!companyInventoryIds.includes(legacyId) && companyBusinesses.includes(businessOfInventory(legacyId))) {
                    companyInventoryIds.push(legacyId);
                }
            }
        }
        // Scope con 0 sedes (empresa sin inventarios, ej. Leo recién creada) → TODO en cero.
        // IMPORTANTE: no quitar el filtro en ese caso o contaríamos TODAS las sedes.
        const emptyCompanyScope = companyId !== null && companyInventoryIds.length === 0;
        const scopeByCompany = companyId !== null;

        // FASE A: ?period=YYYY-MM calcula las bolsas sobre el mes calendario completo (no sobre el
        // mes en curso "hasta ahora"). Sin period se usa el rango legacy (range/today/week/custom).
        const hasPeriodFilter = period && /^\d{4}-\d{2}$/.test(period);

        const now = new Date();
        let start, end = null;

        const startOfDay = (d) => { const x = new Date(d); x.setHours(0,0,0,0); return x; };
        const endOfDay = (d) => { const x = new Date(d); x.setHours(23,59,59,999); return x; };
        const fmt = (d) => fmtLocal(d.getTime()); // fronteras en formato local

        if (hasPeriodFilter) {
            const pr = getPeriodRange(period);
            start = new Date(pr.startIso);
            end = businessFilter ? new Date(pr.endIso) : new Date(pr.endIso);
            // Con business filtrado, cubrimos el mes calendario completo (también incluye el futuro
            // del mes; es el snapshot del bloque del Excel). Sin end → "hasta ahora".
            end = new Date(pr.endIso);
        } else if (range === 'today') {
            start = startOfDay(now);
        } else if (range === 'week') {
            const d = new Date(startOfDay(now));
            d.setDate(d.getDate() - d.getDay()); // domingo como inicio
            start = d;
        } else if (range === 'year') {
            start = new Date(now.getFullYear(), 0, 1);
        } else if (range === 'all') {
            // FIX 2026-12-01: 'all' caía en el else y se trataba como "mes en curso",
            // devolviendo 0 gastos aunque hubiera movimientos anteriores.
            start = new Date(1970, 0, 1);
        } else if (range === 'last_month') {
            // FIX 2026-12-01: 'last_month' tampoco existía y caía en "mes en curso".
            start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
        } else if (range === 'custom' && from && to) {
            // QA-13: new Date('YYYY-MM-DD') se interpreta como UTC → en zona local
            // negativa (EST) corría un día: from=2026-12-01 daba inicio 2026-11-30.
            // Las fechas sin hora se parsean como fecha LOCAL.
            const parseLocalDate = (v) => {
                const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(String(v || '').trim());
                return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(v);
            };
            start = startOfDay(parseLocalDate(from));
            end = endOfDay(parseLocalDate(to));
        } else {
            // month (default): mes en curso hasta ahora
            start = new Date(now.getFullYear(), now.getMonth(), 1);
        }

        const startIso = fmt(start);
        const endIso = end ? fmt(end) : null;

        // Sedes del scope: empresa activa (si viene company_id) > negocio > todas.
        let businessInventoryIds = businessFilter
            ? db.prepare('SELECT id FROM inventories WHERE business = ?').all(businessFilter).map(r => r.id)
            : null;
        if (scopeByCompany) businessInventoryIds = companyInventoryIds;
        // FASE A: sedes legacy sin registro en inventories (p.ej. '1.0' de imports históricos) se
        // atribuyen a MCH por defecto (businessOfInventory) para que sus movimientos no se pierdan.
        // Con scope por empresa el legado ya se resolvió arriba (solo si su negocio es de la empresa).
        if (!scopeByCompany && businessFilter === 'MCH' && !businessInventoryIds.includes('1.0')) {
            businessInventoryIds = [...businessInventoryIds, '1.0'];
        }
        // FASE A: con negocio filtrado, inyecciones de sedes sin business mapeado (histórico) se
        // atribuyen por businessOfInventory (alm→MCH, alm_mr→M&R).
        const sessionBusinessById = {};
        db.prepare('SELECT id, business FROM inventories').all().forEach(r => {
            sessionBusinessById[r.id] = r.business;
        });
        const businessOfSession = (invId) => sessionBusinessById[invId] || businessOfInventory(invId);

        // Condición de fecha según rango (para tablas con columna date TEXT ISO)
        const dateCond = endIso ? "date >= ? AND date <= ?" : "date >= ?";
        const dateParams = endIso ? [startIso, endIso] : [startIso];

        // Filtro opcional por sede
        const invCond = inventory_id ? " AND inventory_id = ?" : "";
        const invParams = inventory_id ? [inventory_id] : [];

        // FASE A: filtro por NEGOCIO (bloque del Excel). Las sedes del negocio definen el scope:
        // las ventas/gastos se filtran por sede de origen; inyecciones y devoluciones se atribuyen
        // por el negocio de la sesión/sede (incluye histórico sin business mapeado).
        // Fase Empresas: con company_id el scope lo definen las sedes de la empresa.
        let bizInvIds = businessInventoryIds || [];
        // Scope vacío de empresa: sentinela que no matchea ninguna sede (IN (...) → 0 filas).
        // Sin esto, un array vacío quitaría el filtro y contaría TODAS las sedes.
        if (emptyCompanyScope) bizInvIds = ['__empty_company_scope__'];
        const bizInvPlaceholder = bizInvIds.map(() => '?').join(',');
        // Fase Empresas: convención businessOfInventory — los movimientos sin sede atribuible
        // (inventory_id NULL) pertenecen al negocio por defecto ('MCH'). Si la empresa posee
        // ese negocio, sus filtros SQL los incluyen (si no, la empresa perdería datos propios
        // que el consolidado sí muestra).
        const companyOwnsDefaultBiz = scopeByCompany && companyBusinesses.includes(businessOfInventory(null));
        // Condición SQL por sede del scope, con alias de tabla opcional.
        const invInCond = (alias) => {
            if (emptyCompanyScope) return " AND 1=0";
            if (!bizInvIds.length) return " AND 1=0";
            const col = alias ? `${alias}.inventory_id` : 'inventory_id';
            const nullPart = companyOwnsDefaultBiz ? ` OR ${col} IS NULL` : "";
            return ` AND (${col} IN (${bizInvPlaceholder})${nullPart})`;
        };
        const bizSalesExpCond = invInCond(null);
        // Scope vacío: invInCond devuelve "AND 1=0" (sin placeholder) → no se pasan params.
        const bizInvParams = emptyCompanyScope ? [] : [...bizInvIds];

        // Scope efectivo unificado: empresa > negocio > consolidado.
        const scopeFiltered = scopeByCompany || !!businessFilter;
        // Negocios del scope (tablas con clave business): empresa → sus negocios; negocio → [él].
        const scopeBusinesses = scopeByCompany ? companyBusinesses : (businessFilter ? [businessFilter] : []);
        // Predicado JS-side: ¿esta sede pertenece al scope?
        const inCashScope = (invId) => {
            if (scopeByCompany) {
                if (emptyCompanyScope) return false;
                return companyBusinesses.includes(businessOfSession(invId));
            }
            return businessOfSession(invId) === businessFilter;
        };
        // Nombre de la empresa para el label del período
        const companyName = scopeByCompany
            ? (db.prepare('SELECT name FROM companies WHERE id = ?').get(companyId)?.name || `Empresa ${companyId}`)
            : null;

        // 1) Saldo inicial: fondo dejado de la última sesión cerrada ANTES del período.
        //    Usamos leftover_cash de la última sesión cerrada previa al inicio del rango.
        //    Fase Empresas: con company_id el saldo inicial respeta el scope de la empresa
        //    (o Leo heredaría el fondo de Miss Chulerías).
        const prevScopeCond = scopeByCompany
            ? invInCond(null)
            : (inventory_id ? "AND inventory_id = ?" : "");
        const prevScopeParams = scopeByCompany ? (emptyCompanyScope ? [] : [...bizInvIds]) : invParams;
        const prevSession = db.prepare(`
            SELECT id, leftover_cash, end_time FROM sales_sessions
            WHERE status IN ('closed','approved') AND end_time < ?
            ${prevScopeCond}
            ORDER BY end_time DESC LIMIT 1
        `).get(...[startIso], ...prevScopeParams);
        const openingBalance = prevSession ? (prevSession.leftover_cash || 0) : 0;

        // 2) Ventas: efectivo y transferencia (de sesiones cerradas y también en vivo — tiempo real)
        // FASE A: con negocio filtrado, se atribuyen por sede de origen (inventories.business)
        const bizSalesCond = scopeFiltered ? invInCond('s') : invCond.replace('inventory_id', 's.inventory_id');
        const bizSalesParams = scopeFiltered ? bizInvParams : invParams;
        // QA-05 (2026-12-01): las ventas MIXTAS quedaban fuera del efectivo (solo se sumaba
        // payment_method='cash'), asi que la caja en vivo y el arqueo perdian la parte en
        // efectivo de cada venta mixta. Ahora se usa cash_amount/transfer_amount del registro.
        const salesRows = db.prepare(`
            SELECT
                COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total ELSE COALESCE(cash_amount, 0) END), 0) AS cash,
                COALESCE(SUM(CASE WHEN payment_method = 'transfer' THEN total ELSE COALESCE(transfer_amount, 0) END), 0) AS transfer,
                COUNT(*) AS count
            FROM sales s WHERE ${dateCond}${bizSalesCond}
        `).all(...dateParams, ...bizSalesParams);
        const sales = salesRows[0] || { cash: 0, transfer: 0, count: 0 };

        // 3) Inyecciones de efectivo del período (atribuidas por negocio de la sesión)
        let injections = { total: 0, count: 0 };
        if (scopeFiltered) {
            const injAll = db.prepare(`
                SELECT ci.amount, ss.inventory_id FROM cash_injections ci
                JOIN sales_sessions ss ON ss.id = ci.session_id
                WHERE ci.created_at >= ? ${endIso ? "AND ci.created_at <= ?" : ""}
            `).all(...(endIso ? [startIso, endIso] : [startIso]));
            const bizInj = injAll.filter(r => inCashScope(r.inventory_id));
            injections = { total: bizInj.reduce((a, r) => a + (r.amount || 0), 0), count: bizInj.length };
        } else {
            const injRows = db.prepare(`
                SELECT COALESCE(SUM(ci.amount), 0) AS total, COUNT(*) AS count
                FROM cash_injections ci
                JOIN sales_sessions ss ON ss.id = ci.session_id
                WHERE ci.created_at >= ? ${endIso ? "AND ci.created_at <= ?" : ""}${invCond.replace('inventory_id', 'ss.inventory_id')}
            `).all(...(endIso ? [startIso, endIso] : [startIso]), ...invParams);
            injections = injRows[0] || { total: 0, count: 0 };
        }

        // QA-T9 (2026-12-01): desglose efectivo/transferencia de un gasto.
        // Usa amount_cash/amount_transfer (fuente de verdad del INSERT) y cae al
        // monto completo según payment_method para filas legacy con NULL.
        const expenseSplit = (e) => {
            const amount = Number(e.amount) || 0;
            const c = (e.amount_cash === null || e.amount_cash === undefined)
                ? (e.payment_method === 'cash' ? amount : 0)
                : (Number(e.amount_cash) || 0);
            const t = (e.amount_transfer === null || e.amount_transfer === undefined)
                ? (e.payment_method === 'transfer' ? amount : 0)
                : (Number(e.amount_transfer) || 0);
            return { c, t };
        };

        // 4) Gastos por método de pago
        // FASE A: expenses NO tiene inventory_id → se atribuye por negocio de la sesión de origen
        // (sales_sessions.inventory_id) o del usuario (users.inventory_id) si no tiene sesión.
        let expenses = { cash: 0, transfer: 0, count: 0 };
        if (scopeFiltered) {
            const expAll = db.prepare(`
                SELECT amount, payment_method, amount_cash, amount_transfer, session_id, user_id
                FROM expenses WHERE ${dateCond}
            `).all(...dateParams);
            const sessInvCache = new Map();
            const userInvCache = new Map();
            const expInvOf = (e) => {
                if (e.session_id) {
                    if (!sessInvCache.has(e.session_id)) {
                        const s = db.prepare('SELECT inventory_id FROM sales_sessions WHERE id = ?').get(e.session_id);
                        sessInvCache.set(e.session_id, s?.inventory_id ?? null);
                    }
                    if (sessInvCache.get(e.session_id)) return sessInvCache.get(e.session_id);
                }
                if (e.user_id) {
                    if (!userInvCache.has(e.user_id)) {
                        const u = db.prepare('SELECT inventory_id FROM users WHERE id = ?').get(e.user_id);
                        userInvCache.set(e.user_id, u?.inventory_id ?? null);
                    }
                    return userInvCache.get(e.user_id);
                }
                return null;
            };
            let ec = 0, et = 0, ecnt = 0;
            expAll.forEach(e => {
                if (!inCashScope(expInvOf(e))) return;
                ecnt++;
                // QA-T9 (2026-12-01): usar el desglose real. Antes se clasificaba por
                // payment_method exacto, así que un gasto 'mixed' no sumaba a NINGUNA
                // columna (las bolsas sí lo restaban por amount_cash/amount_transfer)
                // y el resumen de gastos no cuadraba con la caja.
                const { c, t } = expenseSplit(e);
                ec += c; et += t;
            });
            expenses = { cash: Math.round(ec * 100) / 100, transfer: Math.round(et * 100) / 100, count: ecnt };
        } else if (inventory_id) {
            // FIX QA-T6 (2026-12-01): expenses NO tiene columna inventory_id; el filtro por sede
            // se aplicaba como 's.inventory_id' sobre la tabla expenses y rompía /api/cash-control
            // con 500 "no such column: s.inventory_id". Se atribuye por la sede de la sesión de
            // origen (o del usuario) igual que el scope por negocio.
            const expAll = db.prepare(`
                SELECT amount, payment_method, amount_cash, amount_transfer, session_id, user_id
                FROM expenses WHERE ${dateCond}
            `).all(...dateParams);
            const sessInvCache = new Map();
            const userInvCache = new Map();
            let ec = 0, et = 0, ecnt = 0;
            expAll.forEach(e => {
                let inv = null;
                if (e.session_id) {
                    if (!sessInvCache.has(e.session_id)) {
                        sessInvCache.set(e.session_id, db.prepare('SELECT inventory_id FROM sales_sessions WHERE id = ?').get(e.session_id)?.inventory_id ?? null);
                    }
                    inv = sessInvCache.get(e.session_id);
                }
                if (!inv && e.user_id) {
                    if (!userInvCache.has(e.user_id)) {
                        userInvCache.set(e.user_id, db.prepare('SELECT inventory_id FROM users WHERE id = ?').get(e.user_id)?.inventory_id ?? null);
                    }
                    inv = userInvCache.get(e.user_id);
                }
                if (inv !== inventory_id) return;
                ecnt++;
                // QA-T9 (2026-12-01): desglose real (soporta 'mixed')
                const { c, t } = expenseSplit(e);
                ec += c; et += t;
            });
            expenses = { cash: Math.round(ec * 100) / 100, transfer: Math.round(et * 100) / 100, count: ecnt };
        } else {
            // QA-T9 (2026-12-01): sumar por desglose (amount_cash/amount_transfer) y no por
            // payment_method exacto, para que 'mixed' cuente en ambas columnas.
            const expRows = db.prepare(`
                SELECT
                    COALESCE(SUM(COALESCE(amount_cash, CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END)), 0) AS cash,
                    COALESCE(SUM(COALESCE(amount_transfer, CASE WHEN payment_method = 'transfer' THEN amount ELSE 0 END)), 0) AS transfer,
                    COUNT(*) AS count
                FROM expenses WHERE ${dateCond}
            `).all(...dateParams);
            expenses = expRows[0] || { cash: 0, transfer: 0, count: 0 };
        }

        // 5) Devoluciones en efectivo (salida de caja) — atribuidas por negocio de la sesión
        let returnsCash = { cash: 0, count: 0 };
        if (scopeFiltered) {
            const retAll = db.prepare(`
                SELECT r.amount_returned, r.session_id FROM returns r
                WHERE r.payment_method = 'cash' AND r.status = 'approved' AND ${dateCond}
            `).all(...dateParams);
            const bizRets = retAll.filter(r => {
                const ss = r.session_id ? db.prepare('SELECT inventory_id FROM sales_sessions WHERE id = ?').get(r.session_id) : null;
                return inCashScope(ss?.inventory_id);
            });
            returnsCash = { cash: bizRets.reduce((a, r) => a + (r.amount_returned || 0), 0), count: bizRets.length };
        } else {
            const retRows = db.prepare(`
                SELECT COALESCE(SUM(amount_returned), 0) AS cash, COUNT(*) AS count
                FROM returns WHERE payment_method = 'cash' AND status = 'approved' AND ${dateCond}
            `).all(...dateParams);
            returnsCash = retRows[0] || { cash: 0, count: 0 };
        }

        // 6) Compras de divisas: salida MN (cash) y entrada de divisas por moneda — atribuidas por negocio de la sesión
        let currencyPurchases = [];
        if (scopeFiltered) {
            const cpAll = db.prepare(`
                SELECT cp.currency, cp.amount_mn, cp.amount_divisas, cp.session_id
                FROM currency_purchases cp WHERE ${dateCond.replace('date', 'cp.date')}
            `).all(...dateParams);
            const byCurrency = {};
            cpAll.forEach(r => {
                const ss = r.session_id ? db.prepare('SELECT inventory_id FROM sales_sessions WHERE id = ?').get(r.session_id) : null;
                if (!inCashScope(ss?.inventory_id)) return;
                if (!byCurrency[r.currency]) byCurrency[r.currency] = { currency: r.currency, mn_spent: 0, divisas_bought: 0 };
                byCurrency[r.currency].mn_spent += r.amount_mn || 0;
                byCurrency[r.currency].divisas_bought += r.amount_divisas || 0;
            });
            currencyPurchases = Object.values(byCurrency);
        } else {
            const cpRows = db.prepare(`
                SELECT currency,
                       COALESCE(SUM(amount_mn), 0) AS mn_spent,
                       COALESCE(SUM(amount_divisas), 0) AS divisas_bought
                FROM currency_purchases cp
                WHERE ${dateCond.replace('date', 'cp.date')}
                GROUP BY currency
            `).all(...dateParams);
            currencyPurchases = cpRows || [];
        }

        // 7) Sesiones abiertas ahora: efectivo circulante (fondo + inyecciones + ventas - gastos - devoluciones - divisas, en vivo)
        const openSessions = db.prepare(`
            SELECT id, user_id, inventory_id, initial_cash, start_time
            FROM sales_sessions WHERE status = 'open'
            ${inventory_id ? "AND inventory_id = ?" : ""}
        `).all(...invParams);
        const bizCirculating = scopeFiltered
            ? openSessions.filter(s => inCashScope(s.inventory_id))
            : openSessions;
        const circulating = bizCirculating.map(s => {
            // QA-CAJA-10 (auditoría ChatGPT): esta copia manual del arqueo era la última que
            // quedaba fuera de computeSessionCash(). Ahora el efectivo circulante sale de la
            // MISMA función canónica que el cierre, la compra de divisas y el envío a revisión.
            const full = db.prepare("SELECT * FROM sales_sessions WHERE id = ?").get(s.id);
            const c = computeSessionCash(full);
            return {
                session_id: s.id,
                user_id: s.user_id,
                inventory_id: s.inventory_id,
                start_time: s.start_time,
                circulating_cash: r2(c.available)
            };
        });

        // Totales consolidados
        // QA-CAJA-05 (auditoría ChatGPT): el resumen legacy omitía las compras de divisas en los
        // egresos, así que su closing_balance no coincidía con la bolsa mn (diferencia medida:
        // $1.750). Se restan igual que en computeBags.
        const totalCurrencyPurchasesMn = (currencyPurchases || []).reduce((a, c) => a + (Number(c.mn_spent) || 0), 0);
        const totalIncomeCash = (sales.cash || 0) + (injections.total || 0);
        const totalExpenseCash = (expenses.cash || 0) + (returnsCash.cash || 0) + totalCurrencyPurchasesMn;
        const closingBalance = r2(openingBalance + totalIncomeCash - totalExpenseCash);

        // Control Definitivo: breakdown por bolsas de moneda (auto-herencia del mes anterior).
        // Para range=month, las bolsas cubren el mes calendario completo (hasta ahora si es el mes en curso);
        // para otros rangos, cubren desde el inicio del rango hasta ahora.
        // FASE A: con business filtrado, las bolsas cubren TODAS las sedes del negocio en una sola
        // pasada (computeBags acepta un array de sedes y atribuye por origen sin doble conteo).
        const r2v = (v) => Math.round((Number(v) || 0) * 100) / 100;
                // Override del saldo anterior (SOLO Dueño): delta sobre el saldo heredado de cada bolsa.
                // Se aplica a ambos branches (por negocio y consolidado) ANTES de responder.
                const openingOverrides = getBagOpeningOverrides(hasPeriodFilter ? period : `${startIso.slice(0, 7)}`, scopeBusinesses);
                const applyOpeningOverrides = (b) => {
                    ['mn', 'transfer', 'usd', 'eur'].forEach((k) => {
                        if (b[k] && Number.isFinite(openingOverrides[k]) && openingOverrides[k] !== 0) {
                            b[k].saldo_anterior = r2v(b[k].saldo_anterior + openingOverrides[k]);
                            b[k].saldo = r2v(b[k].saldo_anterior + b[k].ingresos - b[k].egresos);
                            b[k].opening_override = openingOverrides[k];
                        }
                    });
                    return b;
                };
                let bags;
                if (scopeFiltered) {
                    bags = computeBags(db, startIso, endIso, bizInvIds, companyOwnsDefaultBiz);
                    // El saldo acumulado de la banca es exclusivo del Dueño (regla 13)
                    if (req.user.role !== 'owner' && bags?.usd?.detalle) delete bags.usd.detalle.banquero_anterior;
                    applyOpeningOverrides(bags);

            // FASE A: bloques por negocio (formato del Excel de Yoe)
            const periodForBlocks = hasPeriodFilter ? period : `${startIso.slice(0, 7)}`;
            const deliveries = getDeliveries(scopeBusinesses, periodForBlocks);
            const deliveriesByCur = getDeliveriesByCurrency(scopeBusinesses, periodForBlocks);
            const extRows = getExternalIncome(scopeBusinesses, periodForBlocks);
            const extByCur = getExternalIncomeByCurrency(scopeBusinesses, periodForBlocks);
            const adminSalaryAmount = getAdminSalary(periodForBlocks, scopeBusinesses);

            // external_income se suma como INGRESO en su bolsa del negocio
            const extMn = extByCur.find(r => String(r.currency).toLowerCase() === 'mn')?.total || 0;
            const extUsd = extByCur.find(r => String(r.currency).toLowerCase() === 'usd')?.total || 0;
            bags.mn.ingresos = r2v(bags.mn.ingresos + extMn);
            bags.mn.saldo = r2v(bags.mn.saldo_anterior + bags.mn.ingresos - bags.mn.egresos);
            bags.usd.ingresos = r2v(bags.usd.ingresos + extUsd);
            bags.usd.saldo = r2v(bags.usd.saldo_anterior + bags.usd.ingresos - bags.usd.egresos);
            // admin_salary_opening se suma como EGRESO en la bolsa mn del negocio
            if (adminSalaryAmount > 0) {
                bags.mn.egresos = r2v(bags.mn.egresos + adminSalaryAmount);
                bags.mn.saldo = r2v(bags.mn.saldo_anterior + bags.mn.ingresos - bags.mn.egresos);
            }

            // Conteos físicos del scope (negocio o empresa) en el período
            // Fase Empresas: con empresa se usan sus negocios; scope vacío → [].
            const physicalCounts = scopeBusinesses.length ? db.prepare(`
                SELECT * FROM cash_physical_counts
                WHERE period_month = ? AND business IN (${scopeBusinesses.map(() => '?').join(',')})
                ORDER BY created_at DESC
            `).all(periodForBlocks, ...scopeBusinesses) : [];

            res.json({
                period: {
                    range: hasPeriodFilter ? 'period' : (range || 'month'),
                    start: startIso,
                    end: endIso,
                    label: scopeByCompany ? companyName : (businessFilter === 'M&R' ? 'M&R' : 'MCH'),
                    period: periodForBlocks,
                    business: scopeByCompany ? null : businessFilter,
                    company_id: scopeByCompany ? companyId : null
                },
                bags,
                business: scopeByCompany ? null : businessFilter,
                company_id: scopeByCompany ? companyId : null,
                opening_balance: openingBalance,
                income: {
                    sales_cash: sales.cash || 0,
                    sales_transfer: sales.transfer || 0,
                    sales_count: sales.count || 0,
                    injections: injections.total || 0,
                    injections_count: injections.count || 0,
                    external_income_mn: r2v(extMn),
                    external_income_usd: r2v(extUsd),
                    total_cash: totalIncomeCash
                },
                expenses: {
                    cash: expenses.cash || 0,
                    transfer: expenses.transfer || 0,
                    count: expenses.count || 0
                },
                returns_cash: returnsCash.cash || 0,
                returns_count: returnsCash.count || 0,
                currency_purchases: currencyPurchases,
                closing_balance: closingBalance,
                deliveries,
                deliveries_by_currency: deliveriesByCur,
                external_income: extRows,
                external_income_by_currency: extByCur,
                admin_salary_opening: { amount: r2v(adminSalaryAmount) },
                physical_counts: physicalCounts,
                circulating_sessions: circulating,
                circulating_total: circulating.reduce((a, s) => a + s.circulating_cash, 0),
                real_time: !endIso
            });
        } else {
                    bags = computeBags(db, startIso, endIso, inventory_id);
                    if (req.user.role !== 'owner' && bags?.usd?.detalle) delete bags.usd.detalle.banquero_anterior;
                    applyOpeningOverrides(bags);
                }

        if (!scopeFiltered) res.json({
            period: {
                range: range || 'month',
                start: startIso,
                end: endIso,
                label: range === 'today' ? 'Hoy' : range === 'week' ? 'Esta semana' : range === 'year' ? 'Este año' : range === 'custom' ? 'Personalizado' : range === 'all' ? 'Todo el histórico' : range === 'last_month' ? 'Mes anterior' : 'Mes en curso'
            },
            bags,
            opening_balance: openingBalance,
            income: {
                sales_cash: sales.cash || 0,
                sales_transfer: sales.transfer || 0,
                sales_count: sales.count || 0,
                injections: injections.total || 0,
                injections_count: injections.count || 0,
                total_cash: totalIncomeCash
            },
            expenses: {
                cash: expenses.cash || 0,
                transfer: expenses.transfer || 0,
                count: expenses.count || 0
            },
            returns_cash: returnsCash.cash || 0,
            returns_count: returnsCash.count || 0,
            currency_purchases: currencyPurchases,
            closing_balance: closingBalance,
            circulating_sessions: circulating,
            circulating_total: circulating.reduce((a, s) => a + s.circulating_cash, 0),
            real_time: !endIso // sin fecha final = incluye sesiones abiertas en vivo
        });
    } catch (e) {
        logError("Cash Control", e);
        res.status(500).json({ error: e.message });
    }
});

// --- FASE A: ENTREGAS DE EFECTIVO (ledger informativo kiosco→caja) ---
// IMPORTANTE: NO doble-contabilizan dinero. Los movimientos reales ya fluyen por el cierre de sesión
// (al cerrar se crea automáticamente el settlement source='auto'). Un registro source='manual' es
// trazabilidad pura (nota el kiosco entregó tal divisa a la caja), NO suma un ingreso extra.
// FIX 2026-12-01: el `authenticate` global (línea 620) ya protege este endpoint,
// pero faltaba el control de ROL: cualquier usuario autenticado podía escribir en
// el libro de caja. La única pantalla que lo usa es Control de Efectivo (Dueño/Admin).
app.post('/api/cash-deliveries', authenticate, requireAdmin, (req, res) => {
    try {
        const { business, currency, amount, note, date } = req.body || {};
        if (!business || !isValidBusiness(business)) {
            return res.status(400).json({ error: `business inválido. Valores: ${allowedBusinesses().join(', ')}.` });
        }
        if (!currency || !['mn', 'usd'].includes(String(currency).toLowerCase())) {
            return res.status(400).json({ error: "currency inválida. Valores: 'mn' o 'usd'." });
        }
        const amt = parseFloat(amount);
        if (!Number.isFinite(amt) || amt <= 0) {
            return res.status(400).json({ error: "El monto debe ser mayor a 0." });
        }
        const cur = String(currency).toLowerCase();
        const dateIso = toLocalDT(date);
        const nowIso = fmtLocal(Date.now());

        // La sede de origen es opcional para el ledger manual (trazabilidad)
        const cleanNote = (note || '').trim();
        const info = db.prepare(`
            INSERT INTO cash_deliveries (date, business, currency, amount, note, source, session_id, created_at)
            VALUES (?, ?, ?, ?, ?, 'manual', NULL, ?)
        `).run(dateIso, String(business), cur, amt, cleanNote, nowIso);

        res.json({ success: true, id: info.lastInsertRowid, delivery: {
            id: info.lastInsertRowid, date: dateIso, business: String(business),
            currency: cur, amount: amt, note: (note || '').trim(), source: 'manual'
        }});
    } catch (e) {
        logError("Create Cash Delivery", e);
        res.status(500).json({ error: e.message });
    }
});

// GET de entregas del período por negocio (debug/auditoría)
app.get('/api/cash-deliveries', (req, res) => {
    try {
        const { period, business } = req.query;
        if (!period || !/^\d{4}-\d{2}$/.test(period)) return res.status(400).json({ error: "period YYYY-MM obligatorio." });
        if (business && !isValidBusiness(business)) return res.status(400).json({ error: "business inválido." });
        const rows = business
            ? db.prepare("SELECT * FROM cash_deliveries WHERE business = ? ORDER BY date DESC").all(String(business))
            : db.prepare("SELECT * FROM cash_deliveries ORDER BY date DESC").all();
        res.json({ success: true, deliveries: rows });
    } catch (e) {
        logError("List Cash Deliveries", e);
        res.status(500).json({ error: e.message });
    }
});

// --- FASE A: INGRESOS EXTERNOS (Efectivo Entregado en USA) ---
// Se etiqueta con business/currency y se suma como INGRESO en su bolsa del negocio.
app.post('/api/external-income', (req, res) => {
    try {
        const { business, currency, amount, description, date } = req.body || {};
        if (!business || !isValidBusiness(business)) {
            return res.status(400).json({ error: `business inválido. Valores: ${allowedBusinesses().join(', ')}.` });
        }
        if (!currency || !['mn', 'usd'].includes(String(currency).toLowerCase())) {
            return res.status(400).json({ error: "currency inválida. Valores: 'mn' o 'usd'." });
        }
        const amt = parseFloat(amount);
        if (!Number.isFinite(amt) || amt <= 0) {
            return res.status(400).json({ error: "El monto debe ser mayor a 0." });
        }
        const cur = String(currency).toLowerCase();
        const desc = (description || '').trim();
        const dateIso = toLocalDT(date);
        const nowIso = fmtLocal(Date.now());

        const info = db.prepare(`
            INSERT INTO external_income (date, business, currency, amount, description, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(dateIso, String(business), cur, amt, desc, nowIso);

        res.json({ success: true, id: info.lastInsertRowid, external_income: {
            id: info.lastInsertRowid, date: dateIso, business: String(business),
            currency: cur, amount: amt, description: desc
        }});
    } catch (e) {
        logError("Create External Income", e);
        res.status(500).json({ error: e.message });
    }
});

// --- FASE A: SALARIO ADMIN DE APERTURA (settings por mes y negocio) ---
// Clave: admin_salary_opening_<YYYY-MM>_<MCH|M&R> (valor numérico MN). Se REDONDEA a centenas.

// --- OVERRIDE DEL SALDO ANTERIOR (SOLO DUEÑO) ---
// Regla de negocio (Yoe, 11/09): el saldo anterior de cada bolsa se AUTO-HEREDE del histórico
// (computeBags) pero el Dueño puede ajustarlo manualmente por período/negocio/bolsa.
// Clave: bag_opening_override_<YYYY-MM>[_<MCH|M&R>]_<mn|transfer|usd|eur> (valor numérico).
// El ajuste es un DELTA sobre el saldo heredado (positive/negative), NO un reemplazo: así la
// trazabilidad queda "heredado + ajuste = saldo anterior efectivo" y no se pierde el cálculo.
// Fase Empresas: biz puede ser un negocio (string) o varios (array, scope por empresa).
// Con array: para cada bolsa gana el override específico del primer negocio que lo tenga;
// si ninguno lo tiene, el _all_; si no, el global (sin duplicar el _all_/global por negocio).
// Array vacío (empresa sin negocios/sedes) → todo en cero: no se aplican overrides
// globales a una empresa sin datos.
function getBagOpeningOverrides(periodMonth, biz) {
    const out = { mn: 0, transfer: 0, usd: 0, eur: 0, note: null, set_by: null, set_at: null };
    const bizList = Array.isArray(biz)
        ? biz.filter(b => b != null && String(b).trim() !== '')
        : (biz != null && String(biz).trim() !== '' ? [String(biz).trim()] : []);
    if (Array.isArray(biz) && bizList.length === 0) return out; // scope vacío: sin overrides
    let metaKey = `bag_opening_override_${periodMonth}_${bizList[0] || 'all'}`;
    const meta = db.prepare('SELECT value FROM settings WHERE key = ?').get(`bag_opening_override_meta_${periodMonth}_${bizList[0] || 'all'}`);
    if (meta) {
        try {
            const m = JSON.parse(String(meta.value));
            out.set_by = m.set_by || null;
            out.set_at = m.set_at || null;
            out.note = m.note || '';
        } catch (_) {}
    }
    const wanted = bizList;
    for (const bagKey of ['mn', 'transfer', 'usd', 'eur']) {
        // Override específico del negocio primero, luego el global (período sin negocio)
        const candidates = [];
        for (const b of wanted) {
            const normBiz = b === 'M&R' ? 'M%26R' : b;
            candidates.push(`bag_opening_override_${periodMonth}_${normBiz}_${bagKey}`);
        }
        candidates.push(`bag_opening_override_${periodMonth}_all_${bagKey}`);
        candidates.push(`bag_opening_override_${periodMonth}_${bagKey}`);
        for (const k of candidates) {
            const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
            if (row && Number.isFinite(parseFloat(row.value))) {
                out[bagKey] = Math.round(parseFloat(row.value) * 100) / 100;
                if (!out.set_by) {
                    const m2 = db.prepare('SELECT value FROM settings WHERE key = ?').get(`bag_opening_override_meta_${periodMonth}_${k.split(`bag_opening_override_${periodMonth}_`)[1].replace(`_${bagKey}`, '') || 'all'}`);
                    if (m2) { try { const m = JSON.parse(String(m2.value)); out.set_by = m.set_by; out.set_at = m.set_at; out.note = m.note || ''; } catch (_) {} }
                }
                break;
            }
        }
    }
    return out;
}

app.get('/api/cash-control/bag-opening-override', (req, res) => {
    try {
        const { period, business } = req.query;
        if (!period || !/^\d{4}-\d{2}$/.test(period)) {
            return res.status(400).json({ error: "period YYYY-MM obligatorio." });
        }
        let biz = business && String(business).trim() !== '' ? String(business).trim() : null;
        if (biz && !isValidBusiness(biz)) return res.status(400).json({ error: "business inválido. Valores: MCH o M%26R." });
        // Fase Empresas: con company_id se resuelven los overrides de los negocios de la empresa
        // (específico por negocio primero, luego _all_, luego global; empresa sin negocios → ceros).
        const companyIdQ = req.query.company_id;
        const companyId = companyIdQ !== undefined && String(companyIdQ) !== '' && !Number.isNaN(Number(companyIdQ))
            ? Number(companyIdQ) : null;
        let bizScope = biz;
        if (companyId !== null) {
            bizScope = db.prepare('SELECT DISTINCT business FROM inventories WHERE company_id = ?').all(companyId)
                .map(r => r.business).filter(b => b != null && String(b).trim() !== '');
            biz = null;
        }
        const overrides = getBagOpeningOverrides(period, bizScope);
        res.json({ success: true, period, business: biz, company_id: companyId, overrides });
    } catch (e) {
        logError("Get Bag Opening Override", e);
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/cash-control/bag-opening-override', (req, res) => {
    try {
        if ((req.user?.role || '') !== 'owner') {
            return res.status(403).json({ error: "Solo el Dueño puede modificar el saldo anterior heredado." });
        }
        const { period, business, bag, delta, note } = req.body || {};
        if (!period || !/^\d{4}-\d{2}$/.test(period)) {
            return res.status(400).json({ error: "period YYYY-MM obligatorio." });
        }
        const BAGS = ['mn', 'transfer', 'usd', 'eur'];
        if (!BAGS.includes(bag)) return res.status(400).json({ error: `bag inválido. Valores: ${BAGS.join(', ')}.` });
        const d = parseFloat(delta);
        if (!Number.isFinite(d)) return res.status(400).json({ error: "El ajuste (delta) debe ser numérico." });
        const rounded = Math.round(d * 100) / 100;
        let biz = business && String(business).trim() !== '' ? String(business).trim() : 'all';
        if (biz !== 'all') {
            if (!isValidBusiness(biz)) return res.status(400).json({ error: "business inválido. Valores: MCH o M%26R." });
            if (biz === 'M&R') biz = 'M%26R';
        }
        const key = `bag_opening_override_${period}_${biz}_${bag}`;
        const existing = db.prepare('SELECT key FROM settings WHERE key = ?').get(key);
        if (existing) {
            db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(rounded, key);
        } else {
            db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, rounded);
        }
        const metaKey = `bag_opening_override_meta_${period}_${biz}`;
        const meta = { set_by: req.user.username || 'owner', set_at: new Date().toISOString(), note: String(note || '').trim(), bag, delta: rounded };
        const existingMeta = db.prepare('SELECT value FROM settings WHERE key = ?').get(metaKey);
        let metaVal;
        try { metaVal = existingMeta ? JSON.parse(String(existingMeta.value)) : {}; } catch (_) { metaVal = {}; }
        metaVal[bag] = meta;
        db.prepare(existingMeta ? 'UPDATE settings SET value = ? WHERE key = ?' : 'INSERT INTO settings (key, value) VALUES (?, ?)')
            .run(JSON.stringify(metaVal), metaKey);
        res.json({ success: true, period, business: biz, bag, delta: rounded });
    } catch (e) {
        logError("Save Bag Opening Override", e);
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/cash-control/admin-salary', (req, res) => {
    try {
        const { period, business, company_id } = req.query;
        if (!period || !/^\d{4}-\d{2}$/.test(period)) {
            return res.status(400).json({ error: "period YYYY-MM obligatorio." });
        }
        // Fase Empresas: con company_id se suman los salarios de los negocios de la empresa.
        const companyIdQ = company_id;
        const companyId = companyIdQ !== undefined && String(companyIdQ) !== '' && !Number.isNaN(Number(companyIdQ))
            ? Number(companyIdQ) : null;
        let biz = business && String(business).trim() !== '' ? String(business).trim() : 'MCH';
        let bizScope = biz;
        if (companyId !== null) {
            bizScope = db.prepare('SELECT DISTINCT business FROM inventories WHERE company_id = ?').all(companyId)
                .map(r => r.business).filter(b => b != null && String(b).trim() !== '');
            biz = null;
        } else if (!isValidBusiness(biz)) {
            return res.status(400).json({ error: "business inválido. Valores: MCH o M%26R." });
        }
        const amount = getAdminSalary(period, bizScope);
        res.json({ success: true, period, business: biz, company_id: companyId, amount: Math.round(amount * 100) / 100 });
    } catch (e) {
        logError("Get Admin Salary", e);
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/cash-control/admin-salary', (req, res) => {
    try {
        const { period, business, amount } = req.body || {};
        if (!period || !/^\d{4}-\d{2}$/.test(period)) {
            return res.status(400).json({ error: "period YYYY-MM obligatorio." });
        }
        const biz = business && String(business).trim() !== '' ? String(business).trim() : 'MCH';
        if (!isValidBusiness(biz)) return res.status(400).json({ error: "business inválido. Valores: MCH o M%26R." });
        const amt = parseFloat(amount);
        if (!Number.isFinite(amt) || amt < 0) {
            return res.status(400).json({ error: "El monto debe ser numérico (>= 0)." });
        }
        // REDONDEO A CENTENAS: Math.round(a/100)*100
        const rounded = Math.round(amt / 100) * 100;
        const key = `admin_salary_opening_${period}_${biz}`;
        const existing = db.prepare('SELECT key FROM settings WHERE key = ?').get(key);
        if (existing) {
            db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(rounded, key);
        } else {
            db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, rounded);
        }
        res.json({ success: true, period, business: biz, amount: rounded });
    } catch (e) {
        logError("Save Admin Salary", e);
        res.status(500).json({ error: e.message });
    }
});

// --- EXPENSE TYPES MANAGEMENT ---

// Permission helpers are now defined at the top of MIDDLEWARE section

// Products table
db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT,
    quantity INTEGER DEFAULT 0,
    cost_mx REAL DEFAULT 0.0,
    sale_price_manual REAL DEFAULT 0.0,
    description TEXT,
    image TEXT,
    inventory_id INTEGER DEFAULT 1
  )
`);

// Add code column if it doesn't exist (migration)
try {
    db.exec(`ALTER TABLE products ADD COLUMN code TEXT`);
    console.log('Added code column to products table');
} catch (e) {
    // Column already exists, ignore error
}

// Add updated_at column if it doesn't exist (required by /api/products/sync delta sync)
try {
    const prodCols = db.prepare("PRAGMA table_info(products)").all().map(c => c.name);
    if (!prodCols.includes('updated_at')) {
        db.exec(`ALTER TABLE products ADD COLUMN updated_at DATETIME DEFAULT CURRENT_TIMESTAMP`);
        db.exec(`UPDATE products SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL`);
        console.log('Migrating: Added updated_at to products table');
    }
} catch (e) {
    console.error('products updated_at migration failed:', e.message);
}

// Auto-update products.updated_at on insert/update (for delta sync)
try {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_products_updated_at
      AFTER UPDATE ON products
      BEGIN
        UPDATE products SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
      END;
    `);
} catch (e) { /* trigger may already exist */ }

// Inventories table (Modified for MCH Multi-site)
db.exec(`
  CREATE TABLE IF NOT EXISTS inventories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT,
    icon TEXT,
    color TEXT,
    type TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// ============================================
// EMPRESAS (Fase Empresas Selector — docs/FASE_EMPRESAS_SELECTOR.md)
// Migración idempotente al arranque:
//  - crea companies si no existe
//  - DESACTIVADO el seed de empresa default (Yoe, 10-sep v2): tras un Reset de Fábrica la app
//    queda con 0 empresas y 0 inventarios. El dueño crea su(s) empresa(s) con '+ Crear empresa'.
//    Un inventario puede existir SIN empresa (suelto) — no se fuerza linkeo.
//  - NO re-seede si ya tiene filas
// ============================================
db.exec(`
  CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    logo TEXT,
    is_default INTEGER DEFAULT 0,
    created_at TEXT
  )
`);
// Seed empresa default: SOLO si existe legacy previo al modelo empresas (inventarios con
// company_id NULL pre-migración). Post-reset limpio (0 empresas + 0 inventarios) → no se crea nada.
try {
    const companiesCount = db.prepare('SELECT COUNT(*) c FROM companies').get().c;
    const inventoriesCount = db.prepare('SELECT COUNT(*) c FROM inventories').get().c;
    const needsLegacyDefault = companiesCount === 0 && inventoriesCount > 0;
    if (needsLegacyDefault) {
        db.prepare(`INSERT INTO companies (name, logo, is_default, created_at)
                    VALUES ('Miss Chulerías', NULL, 1, datetime('now'))`).run();
        console.log("Seed empresas legacy: 'Miss Chulerías' creada como empresa default (DB con inventarios pre-migración).");
    }
} catch (e) { console.warn("Migración companies (seed default):", e.message); }

// Migración inventories.company_id (FK → companies.id) — SIN backfill forzado:
// los inventarios pueden estar sueltos (company_id NULL) y son válidos.
// El backfill automático a empresa default se elimina (Yoe: un inventario suelto no responde a ninguna empresa).
try {
    const invColsCompanies = db.prepare("PRAGMA table_info(inventories)").all().map(c => c.name);
    if (!invColsCompanies.includes('company_id')) {
        db.exec("ALTER TABLE inventories ADD COLUMN company_id INTEGER REFERENCES companies(id)");
        console.log("Migración Fase Empresas: columna company_id agregada a inventories");
    }
} catch (e) { console.warn("Migración inventories.company_id:", e.message); }

// Product Inventory Pivot Table (N:N Relationship)
db.exec(`
  CREATE TABLE IF NOT EXISTS product_inventory (
    product_id INTEGER NOT NULL,
    inventory_id TEXT NOT NULL,
    quantity INTEGER DEFAULT 0,
    PRIMARY KEY (product_id, inventory_id),
    FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE,
    FOREIGN KEY(inventory_id) REFERENCES inventories(id) ON DELETE CASCADE
  )
`);

// MIGRATION & TRIGGERS
try {
  const salesCols = db.prepare("PRAGMA table_info(sales)").all();
  if (!salesCols.some(c => c.name === 'notes')) {
    db.exec("ALTER TABLE sales ADD COLUMN notes TEXT");
  }
  // POS-02: columna dedicada + índice único para idempotencia (anti-doble-clic / anti-doble-sync)
  if (!salesCols.some(c => c.name === 'idempotency_key')) {
    db.exec("ALTER TABLE sales ADD COLUMN idempotency_key TEXT");
  }
  // Columna barcode en products (la usan imports offline/QR y búsquedas de checkout)
  if (!salesCols.some(c => c.name === 'barcode')) {
    try { db.exec("ALTER TABLE products ADD COLUMN barcode TEXT"); } catch (e) { console.warn('barcode col:', e.message); }
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_idempotency ON sales(idempotency_key) WHERE idempotency_key IS NOT NULL");
  // Backfill: migrar referencias históricas [OFFLINE_REF:x] de notes a la columna nueva
  const backfill = db.prepare("SELECT id, notes FROM sales WHERE idempotency_key IS NULL AND notes LIKE '%[OFFLINE_REF:%'").all();
  const updKey = db.prepare("UPDATE sales SET idempotency_key = ? WHERE id = ?");
  for (const row of backfill) {
    const m = row.notes && row.notes.match(/\[OFFLINE_REF:([^\]]+)\]/);
    if (m) updKey.run(m[1], row.id);
  }
} catch (e) {
  console.warn("Migration notes/idempotency in sales:", e.message);
}
try {
    const pragma = db.prepare("PRAGMA table_info(inventories)").all();
    const columns = pragma.map(c => c.name);
    if (!columns.includes('updated_at')) {
        console.log("Migrating: Adding updated_at to inventories...");
        // SQLite doesn't support ADD COLUMN with non-constant default (CURRENT_TIMESTAMP) in some versions
        db.exec("ALTER TABLE inventories ADD COLUMN updated_at DATETIME");
        db.exec("UPDATE inventories SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL");
    }

    // TRIGGER 1: Auto-update updated_at when inventory itself changes
    db.exec(`
    CREATE TRIGGER IF NOT EXISTS update_inventory_timestamp 
    AFTER UPDATE ON inventories
    BEGIN
      UPDATE inventories SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.id;
    END;
  `);

    // TRIGGER 2: Auto-update inventory.updated_at when a PRODUCT in it changes (Insert/Update/Delete)
    db.exec(`
    CREATE TRIGGER IF NOT EXISTS update_inventory_on_product_insert
    AFTER INSERT ON products
    BEGIN
      UPDATE inventories SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.inventory_id;
    END;
  `);

    db.exec(`
    CREATE TRIGGER IF NOT EXISTS update_inventory_on_product_update
    AFTER UPDATE ON products
    BEGIN
      UPDATE inventories SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.inventory_id;
       -- Also touch old inventory if moved
      UPDATE inventories SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.inventory_id AND OLD.inventory_id != NEW.inventory_id;
    END;
  `);

    db.exec(`
    CREATE TRIGGER IF NOT EXISTS update_inventory_on_product_delete
    AFTER DELETE ON products
    BEGIN
      UPDATE inventories SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.inventory_id;
    END;
  `);

} catch (e) { console.error("Database setup error:", e); }

// Product Images table (New for Multi-image support)
db.exec(`
  CREATE TABLE IF NOT EXISTS product_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    url TEXT NOT NULL,
    size_type TEXT DEFAULT 'medium',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
  )
`);

// Migration: Add size_type column if it doesn't exist
try {
    db.exec(`ALTER TABLE product_images ADD COLUMN size_type TEXT DEFAULT 'medium'`);
    console.log('Added size_type column to product_images table');
} catch (e) {
    // Column already exists, ignore error
}

try {
    db.exec(`ALTER TABLE product_images ADD COLUMN created_at DATETIME DEFAULT CURRENT_TIMESTAMP`);
} catch (e) {
    // Column already exists, ignore error
}

// Migration: Move existing single images to new table
const checkMigration = db.prepare("SELECT count(*) as count FROM product_images").get();
if (checkMigration.count === 0) {
    console.log("Checking for legacy images to migrate...");
    const legacyProducts = db.prepare("SELECT id, image FROM products WHERE image IS NOT NULL").all();
    const insertImage = db.prepare("INSERT INTO product_images (product_id, url) VALUES (?, ?)");

    let migrated = 0;
    db.transaction(() => {
        legacyProducts.forEach(p => {
            if (p.image) {
                insertImage.run(p.id, p.image);
                migrated++;
            }
        });
    })();

    if (migrated > 0) console.log(`Migrated ${migrated} legacy images to product_images table.`);
}

// Settings table
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value REAL
  )
`);

// System Config table (for string values like SMTP)
db.exec(`
  CREATE TABLE IF NOT EXISTS system_config (
    key TEXT PRIMARY KEY,
    value TEXT
  )
`);

// Users table (RESTORING MISSING DEFINITION)
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    email TEXT UNIQUE,
    pin TEXT,
    otp_code TEXT,
    otp_expires INTEGER,
    is_verified INTEGER DEFAULT 1,
    is_banned INTEGER DEFAULT 0,
    session_token TEXT,
    last_ip TEXT,
    role TEXT DEFAULT 'viewer',
    can_edit INTEGER DEFAULT 0
  )
`);

// Migration: Add last_ip, role, and can_edit to users if they don't exist
try {
    const userTableInfo = db.prepare("PRAGMA table_info(users)").all();
    const columns = userTableInfo.map(c => c.name);

    if (!columns.includes('last_ip')) {
        console.log("Migrating: Adding last_ip to users table...");
        db.exec("ALTER TABLE users ADD COLUMN last_ip TEXT");
    }

    if (!columns.includes('role')) {
        console.log("Migrating: Adding role to users table...");
        db.exec("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'viewer'");
    }

    if (!columns.includes('can_edit')) {
        console.log("Migrating: Adding can_edit to users table...");
        db.exec("ALTER TABLE users ADD COLUMN can_edit INTEGER DEFAULT 0");
    }

    if (!columns.includes('permissions')) {
        console.log("Migrating: Adding permissions to users table...");
        db.exec("ALTER TABLE users ADD COLUMN permissions TEXT DEFAULT '{}'");
    }
    // QA-07 (2026-12-01): columnas de descuento POS (por producto y por total)
    try {
        const salesCols = db.prepare("PRAGMA table_info(sales)").all().map(c => c.name);
        if (!salesCols.includes('discount_total')) {
            console.log("Migrating: Adding discount_total to sales table...");
            db.exec("ALTER TABLE sales ADD COLUMN discount_total REAL DEFAULT 0");
        }
        const saleItemCols = db.prepare("PRAGMA table_info(sale_items)").all().map(c => c.name);
        if (!saleItemCols.includes('discount')) {
            console.log("Migrating: Adding discount to sale_items table...");
            db.exec("ALTER TABLE sale_items ADD COLUMN discount REAL DEFAULT 0");
        }
    } catch (mErr) { console.error('Migration discount columns:', mErr.message); }

    if (!columns.includes('authorized_to_work')) {
        console.log("Migrating: Adding authorized_to_work to users table...");
        db.exec("ALTER TABLE users ADD COLUMN authorized_to_work INTEGER DEFAULT 1");
    }

    if (!columns.includes('created_at')) {
        console.log("Migrating: Adding created_at to users table...");
        db.exec("ALTER TABLE users ADD COLUMN created_at DATETIME DEFAULT NULL");
        db.exec("UPDATE users SET created_at = datetime('now') WHERE created_at IS NULL");
    }

    if (!columns.includes('dni_front')) {
        console.log("Migrating: Adding dni_front to users table...");
        db.exec("ALTER TABLE users ADD COLUMN dni_front TEXT DEFAULT NULL");
    }

    if (!columns.includes('dni_back')) {
        console.log("Migrating: Adding dni_back to users table...");
        db.exec("ALTER TABLE users ADD COLUMN dni_back TEXT DEFAULT NULL");
    }

    if (!columns.includes('avatar_url')) {
        console.log("Migrating: Adding avatar_url to users table...");
        db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT DEFAULT NULL");
    }

    if (!columns.includes('phone')) {
        console.log("Migrating: Adding phone to users table...");
        db.exec("ALTER TABLE users ADD COLUMN phone TEXT DEFAULT NULL");
    }

    if (!columns.includes('address')) {
        console.log("Migrating: Adding address to users table...");
        db.exec("ALTER TABLE users ADD COLUMN address TEXT DEFAULT NULL");
    }

    if (!columns.includes('dni_number')) {
        console.log("Migrating: Adding dni_number to users table...");
        db.exec("ALTER TABLE users ADD COLUMN dni_number TEXT DEFAULT NULL");
    }

    if (!columns.includes('inventory_id')) {
        console.log("Migrating: Adding inventory_id to users table...");
        // FIX 2026-11-30: el DEFAULT apuntaba a 'alm', un ID que NO existe en inventories
        // (el almacén real es 'almacen'). Eso dejaba usuarios huérfanos y sus gastos
        // fuera de los informes por negocio. Se corrige el DEFAULT y se normaliza lo legado.
        db.exec("ALTER TABLE users ADD COLUMN inventory_id TEXT DEFAULT 'almacen'");
    }

    // FIX 2026-11-30: normalización idempotente del ID legado 'alm' → 'almacen'
    try {
        const realWarehouse = db.prepare("SELECT id FROM inventories WHERE type = 'warehouse' AND business = 'MCH' LIMIT 1").get();
        if (realWarehouse && realWarehouse.id) {
            const fixUsers = db.prepare("UPDATE users SET inventory_id = ? WHERE inventory_id = 'alm' OR inventory_id IS NULL").run(realWarehouse.id);
            const fixSessions = db.prepare("UPDATE sales_sessions SET inventory_id = ? WHERE inventory_id = 'alm'").run(realWarehouse.id);
            const fixPurchases = db.prepare("UPDATE purchases SET inventory_id = ? WHERE inventory_id = 'alm'").run(realWarehouse.id);
            if (fixUsers.changes || fixSessions.changes || fixPurchases.changes) {
                console.log(`Migrating: normalized 'alm' → '${realWarehouse.id}' (users=${fixUsers.changes}, sessions=${fixSessions.changes}, purchases=${fixPurchases.changes})`);
            }
        }
    } catch (e) { console.error("Migration error (normalize alm):", e.message); }

    if (!columns.includes('two_factor_enabled')) {
        console.log("Migrating: Adding two_factor_enabled to users table...");
        db.exec("ALTER TABLE users ADD COLUMN two_factor_enabled INTEGER DEFAULT 0");
    }

    if (!columns.includes('trusted_devices')) {
        console.log("Migrating: Adding trusted_devices to users table...");
        db.exec("ALTER TABLE users ADD COLUMN trusted_devices TEXT DEFAULT '[]'");
    }

    // Set Admin role
    const updatedInfo = db.prepare("PRAGMA table_info(users)").all();
    const updatedCols = updatedInfo.map(c => c.name);

    if (updatedCols.includes('role') && updatedCols.includes('can_edit')) {
        db.prepare("UPDATE users SET role = 'owner', can_edit = 1 WHERE email = ?").run(ADMIN_EMAIL);
    }

} catch (e) { console.error("Migration error (users):", e); }

// Blacklist table
console.log("Checking blacklist table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS blacklisted_emails (
    email TEXT PRIMARY KEY,
    banned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    reason TEXT
  )
`);

// Historial Nativo - Tablas para compras y mermas
console.log("Creating native history tables...");
db.exec(`
  CREATE TABLE IF NOT EXISTS purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier TEXT,
    total REAL DEFAULT 0,
    currency TEXT DEFAULT 'MN',
    exchange_rate REAL DEFAULT 1,
    date DATETIME DEFAULT CURRENT_TIMESTAMP,
    user_id INTEGER,
    notes TEXT,
    payment_method TEXT DEFAULT 'cash',
    FOREIGN KEY(user_id) REFERENCES users(id)
  )
`);

// Migration: Add new columns to purchases if not exists
try {
    const purchaseCols = db.prepare("PRAGMA table_info(purchases)").all();
    const columns = purchaseCols.map(c => c.name);
    
    if (!columns.includes('currency')) {
        console.log("Migrating: Adding currency to purchases...");
        db.exec("ALTER TABLE purchases ADD COLUMN currency TEXT DEFAULT 'MN'");
    }
    if (!columns.includes('exchange_rate')) {
        console.log("Migrating: Adding exchange_rate to purchases...");
        db.exec("ALTER TABLE purchases ADD COLUMN exchange_rate REAL DEFAULT 1");
    }
    if (!columns.includes('payment_method')) {
        console.log("Migrating: Adding payment_method to purchases...");
        db.exec("ALTER TABLE purchases ADD COLUMN payment_method TEXT DEFAULT 'cash'");
    }
    if (!columns.includes('inventory_id')) {
        console.log("Migrating: Adding inventory_id to purchases...");
        // FIX 2026-11-30: DEFAULT 'alm' no existe en inventories (el almacén real es 'almacen').
        db.exec("ALTER TABLE purchases ADD COLUMN inventory_id TEXT DEFAULT 'almacen'");
    }
    if (!columns.includes('status')) {
        console.log("Migrating: Adding status to purchases...");
        db.exec("ALTER TABLE purchases ADD COLUMN status TEXT DEFAULT 'received'");
    }
} catch (e) { console.log("Migration check (purchases):", e.message); }

db.exec(`
  CREATE TABLE IF NOT EXISTS purchase_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER DEFAULT 0,
    cost_price REAL DEFAULT 0,
    cost_price_currency TEXT DEFAULT 'MN',
    FOREIGN KEY(purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
    FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
  )
`);

// Migration: Add cost_price_currency to purchase_items if not exists
try {
    const itemCols = db.prepare("PRAGMA table_info(purchase_items)").all();
    const columns = itemCols.map(c => c.name);
    
    if (!columns.includes('cost_price_currency')) {
        console.log("Migrating: Adding cost_price_currency to purchase_items...");
        db.exec("ALTER TABLE purchase_items ADD COLUMN cost_price_currency TEXT DEFAULT 'MN'");
    }
} catch (e) { console.log("Migration check (purchase_items):", e.message); }

db.exec(`
  CREATE TABLE IF NOT EXISTS losses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    quantity INTEGER DEFAULT 0,
    reason TEXT,
    date DATETIME DEFAULT CURRENT_TIMESTAMP,
    user_id INTEGER,
    FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users(id)
  )
`);

// Eliminar tablas legacy si existen (ya no se usan)
db.exec(`DROP TABLE IF EXISTS legacy_sales`);
db.exec(`DROP TABLE IF EXISTS legacy_purchases`);
db.exec(`DROP TABLE IF EXISTS legacy_losses`);

console.log("Native history tables ready");

// Sales table
console.log("Creating sales table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    total REAL NOT NULL,
    items_count INTEGER DEFAULT 0,
    payment_method TEXT DEFAULT 'cash',
    cash_amount REAL DEFAULT 0,
    transfer_amount REAL DEFAULT 0,
    amount_received REAL DEFAULT 0,
    change_amount REAL DEFAULT 0,
    date DATETIME DEFAULT CURRENT_TIMESTAMP,
    user_id INTEGER,
    inventory_id TEXT DEFAULT 'mch1',
    session_id INTEGER,
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(session_id) REFERENCES sales_sessions(id)
  )
`);

// Migración idempotente de campos de pago para ventas existentes.
const salesColumns = db.prepare("PRAGMA table_info(sales)").all().map(c => c.name);
for (const column of ['cash_amount', 'transfer_amount', 'amount_received', 'change_amount']) {
  if (!salesColumns.includes(column)) {
    db.exec(`ALTER TABLE sales ADD COLUMN ${column} REAL DEFAULT 0`);
  }
}

// Sale Items table
console.log("Creating sale_items table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    price REAL DEFAULT 0,
    cost REAL DEFAULT 0,
    FOREIGN KEY(sale_id) REFERENCES sales(id) ON DELETE CASCADE,
    FOREIGN KEY(product_id) REFERENCES products(id)
  )
`);

// Sales Sessions table (for POS session management)
console.log("Creating sales_sessions table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS sales_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    start_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    end_time DATETIME,
    initial_cash REAL DEFAULT 0,
    declared_cash REAL,
    total_sales REAL DEFAULT 0,
    total_cost REAL DEFAULT 0,
    total_profit REAL DEFAULT 0,
    wage_amount REAL DEFAULT 0,
    status TEXT DEFAULT 'open',
    notes TEXT,
    FOREIGN KEY(user_id) REFERENCES users(id)
  )
`);

// Currency Purchases table (compra de divisas del turno)
console.log("Creating currency_purchases table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS currency_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER,
    user_id INTEGER,
    currency TEXT DEFAULT 'USD',
    amount_divisas REAL NOT NULL,
    cost_per_divisa REAL NOT NULL,
    amount_mn REAL NOT NULL,
    payment_method TEXT DEFAULT 'cash',
    date TEXT,
    status TEXT DEFAULT 'pending_review'
  )
`);

// EXCEL-02: migración idempotente — campo libre descripción/razón para compras de divisas
{
    const cpCols = db.prepare("PRAGMA table_info(currency_purchases)").all().map(c => c.name);
    if (!cpCols.includes('reason')) {
        db.exec("ALTER TABLE currency_purchases ADD COLUMN reason TEXT");
        console.log("Migrated currency_purchases: added 'reason' column.");
    }
}
console.log("Creating cash_injections table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS cash_injections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    concept TEXT DEFAULT 'Inyección de fondo',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(session_id) REFERENCES sales_sessions(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
  )
`);

// Ledger de efectivo por empresa: solo esquema aditivo; no crea cuentas ni activa rollout.
initCashCompanyLedgerSchema(db);

// Expense Types table for predefined expenses
// Expenses table (idempotente: en instalaciones nuevas no existe porque se creaba por migración POS)
db.exec(`
  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER,
    user_id INTEGER,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    description TEXT,
    date TEXT NOT NULL,
    payment_method TEXT DEFAULT 'cash',
    FOREIGN KEY(session_id) REFERENCES sales_sessions(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
  )
`);

// Returns table (idempotente: también creada históricamente por migración POS)
db.exec(`
  CREATE TABLE IF NOT EXISTS returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER,
    product_id INTEGER,
    session_id INTEGER,
    user_id INTEGER,
    type TEXT NOT NULL,
    amount_returned REAL NOT NULL,
    stock_restored INTEGER DEFAULT 0,
    evidence_url TEXT,
    date TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    payment_method TEXT DEFAULT 'cash',
    FOREIGN KEY(sale_id) REFERENCES sales(id),
    FOREIGN KEY(product_id) REFERENCES products(id),
    FOREIGN KEY(session_id) REFERENCES sales_sessions(id)
  )
`);

console.log("Creating expense types table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS expense_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    amount REAL NOT NULL,
    payment_method TEXT DEFAULT 'cash',
    is_active INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Migration: Add payment_method to expense_types if not exists
try {
    const expenseTypeCols = db.prepare("PRAGMA table_info(expense_types)").all();
    const hasPaymentMethod = expenseTypeCols.some(c => c.name === 'payment_method');
    if (!hasPaymentMethod) {
        console.log("Migrating: Adding payment_method to expense_types...");
        db.exec("ALTER TABLE expense_types ADD COLUMN payment_method TEXT DEFAULT 'cash'");
    }
} catch (e) { console.log("Migration check (expense_types):", e.message); }

// Migration: Add payment_method to expenses if not exists
try {
    const expenseCols = db.prepare("PRAGMA table_info(expenses)").all();
    const hasPaymentMethod = expenseCols.some(c => c.name === 'payment_method');
    if (!hasPaymentMethod) {
        console.log("Migrating: Adding payment_method to expenses...");
        db.exec("ALTER TABLE expenses ADD COLUMN payment_method TEXT DEFAULT 'cash'");
    }
} catch (e) { console.log("Migration check (expenses):", e.message); }

// Migration: Add mixed-payment breakdown columns to expenses if not exists (EXP-02)
try {
    const expenseColsMixed = db.prepare("PRAGMA table_info(expenses)").all();
    const mixedCols = {
        'amount_cash': 'REAL',      // Porción en efectivo (gasto mixto)
        'amount_transfer': 'REAL'   // Porción por transferencia (gasto mixto)
    };
    for (const [col, def] of Object.entries(mixedCols)) {
        if (!expenseColsMixed.some(c => c.name === col)) {
            console.log(`Migrating: Adding ${col} to expenses...`);
            db.exec(`ALTER TABLE expenses ADD COLUMN ${col} ${def}`);
        }
    }
} catch (e) { console.log("Migration check (expenses mixed payment):", e.message); }

// Migration: Add payment_method to returns if not exists
try {
    const returnCols = db.prepare("PRAGMA table_info(returns)").all();
    const returnsCols = returnCols.map(c => c.name);
    if (!returnsCols.includes('payment_method')) {
        console.log("Migrating: Adding payment_method to returns...");
        db.exec("ALTER TABLE returns ADD COLUMN payment_method TEXT DEFAULT 'cash'");
    }
    // DEV-06: Auditoría de devoluciones — items_json, notes, evidence_urls, approved_by, approved_at
    for (const col of ['items_json TEXT', "notes TEXT DEFAULT ''", 'evidence_urls TEXT', 'approved_by INTEGER', 'approved_at TEXT']) {
        const colName = col.split(' ')[0];
        if (!returnsCols.includes(colName)) {
            console.log(`Migrating: Adding ${colName} to returns...`);
            db.exec(`ALTER TABLE returns ADD COLUMN ${col}`);
        }
    }
} catch (e) { console.log("Migration check (returns):", e.message); }

// Insert default expense types if none exist
const expenseTypesCount = db.prepare('SELECT COUNT(*) as count FROM expense_types').get();
if (expenseTypesCount.count === 0) {
    console.log("Inserting default expense types...");
    const defaultTypes = [
        { name: 'Área', amount: 3000, payment_method: 'cash' },
        { name: 'Limpieza', amount: 100, payment_method: 'cash' },
        { name: 'Otros', amount: 0, payment_method: 'cash' }
    ];
    const insertExpenseType = db.prepare('INSERT INTO expense_types (name, amount, payment_method) VALUES (?, ?, ?)');
    for (const type of defaultTypes) {
        insertExpenseType.run(type.name, type.amount, type.payment_method);
    }
}

// Migrate losses table to add new columns
try {
    const lossCols = db.prepare("PRAGMA table_info(losses)").all();
    const hasType = lossCols.some(c => c.name === 'type');
    const hasEvidence = lossCols.some(c => c.name === 'evidence');
    const hasInventory = lossCols.some(c => c.name === 'inventory');
    
    if (!hasType) {
        console.log("Migrating: Adding type to losses...");
        db.exec("ALTER TABLE losses ADD COLUMN type TEXT DEFAULT 'rotura_interna'");
    }
    if (!hasEvidence) {
        console.log("Migrating: Adding evidence to losses...");
        db.exec("ALTER TABLE losses ADD COLUMN evidence TEXT");
    }
    if (!hasInventory) {
        console.log("Migrating: Adding inventory to losses...");
        db.exec("ALTER TABLE losses ADD COLUMN inventory TEXT DEFAULT 'mch1'");
    }
} catch (e) { console.log("Migration check (losses):", e.message); }

// Notifications table
console.log("Creating notifications table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    data TEXT,
    is_read INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  )
`);

// Create index for faster queries
try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(is_read)');
} catch (e) { console.log("Index creation (notifications):", e.message); }

// Migration: Add approved_by to sales_sessions if not exists
try {
    const sessionCols = db.prepare("PRAGMA table_info(sales_sessions)").all();
    const hasApprovedBy = sessionCols.some(c => c.name === 'approved_by');
    if (!hasApprovedBy) {
        console.log("Migrating: Adding approved_by to sales_sessions...");
        db.exec("ALTER TABLE sales_sessions ADD COLUMN approved_by INTEGER REFERENCES users(id)");
    }
} catch (e) { console.log("Migration check (sales_sessions approved_by):", e.message); }

// Wage payments table (for tracking salary payments to sellers)
console.log("Creating wage_payments table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS wage_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    session_id INTEGER,
    amount REAL NOT NULL,
    payment_method TEXT DEFAULT 'cash',
    status TEXT DEFAULT 'pending',
    requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    paid_at DATETIME,
    paid_by INTEGER,
    notes TEXT,
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(session_id) REFERENCES sales_sessions(id),
    FOREIGN KEY(paid_by) REFERENCES users(id)
  )
`);

// SES-02/03 Migration: origen del pago de salario (liquidado en cierre vs caja central)
try {
    const wpCols = db.prepare("PRAGMA table_info(wage_payments)").all();
    const wpColsToAdd = {
        'source': "TEXT DEFAULT 'central'",           // 'session_close' | 'central'
        'paid_from_session': 'INTEGER'                // sesión cuyo efectivo pagó el salario (si liquidó)
    };
    for (const [col, def] of Object.entries(wpColsToAdd)) {
        if (!wpCols.some(c => c.name === col)) {
            db.exec(`ALTER TABLE wage_payments ADD COLUMN ${col} ${def}`);
        }
    }
} catch (e) { console.log("Migration check (wage_payments source/paid_from_session):", e.message); }

// EXCEL-01 Migration: moneda y negocio de cada pago de salario (para el Historial de Salarios)
// Idempotente: PRAGMA table_info + ALTER TABLE solo si falta la columna.
try {
    const wpColsX = db.prepare("PRAGMA table_info(wage_payments)").all();
    const wpColsXToAdd = {
        'currency': "TEXT DEFAULT 'mn'",              // 'mn' | 'usd' | 'eur' (los salarios se pagan en MN)
        'business': "TEXT"                            // 'MCH' | 'M&R' (nullable: histórico se deriva del usuario/sede)
    };
    for (const [col, def] of Object.entries(wpColsXToAdd)) {
        if (!wpColsX.some(c => c.name === col)) {
            db.exec(`ALTER TABLE wage_payments ADD COLUMN ${col} ${def}`);
        }
    }
} catch (e) { console.log("Migration check (wage_payments currency/business):", e.message); }

// Migration: Add wage_payment_id to sales_sessions
try {
    const sessionCols = db.prepare("PRAGMA table_info(sales_sessions)").all();
    const hasWagePaymentId = sessionCols.some(c => c.name === 'wage_payment_id');
    if (!hasWagePaymentId) {
        console.log("Migrating: Adding wage_payment_id to sales_sessions...");
        db.exec("ALTER TABLE sales_sessions ADD COLUMN wage_payment_id INTEGER REFERENCES wage_payments(id)");
    }
} catch (e) { console.log("Migration check (sales_sessions wage_payment_id):", e.message); }

// KANB-F Migration: cash handling columns on sales_sessions
try {
    const sessionColsF = db.prepare("PRAGMA table_info(sales_sessions)").all();
    const colsToAdd = {
        'leftover_cash': 'REAL DEFAULT 0',           // Fondo dejado en caja para la próxima sesión
        'cash_delivered': 'REAL DEFAULT 0',          // Efectivo entregado al administrador al cerrar
        'wage_settled': 'REAL DEFAULT 0',            // SES-02: salario liquidado del efectivo en este cierre
        'wage_deferred': 'REAL DEFAULT 0',           // SES-03: salario diferido a caja central en este cierre
        'rounded_cash': 'REAL DEFAULT 0',            // SES-04: efectivo a entregar redondeado a centenas
        'rounding_adjustment': 'REAL DEFAULT 0',     // SES-04: diferencia del redondeo (positiva: pone el admin; negativa: absorbe el vendedor)
        'inventory_id': 'TEXT'                        // Sede de la sesión (mch1/mch2) para herencia de fondo
    };
    for (const [col, def] of Object.entries(colsToAdd)) {
        if (!sessionColsF.some(c => c.name === col)) {
            console.log(`Migrating: Adding ${col} to sales_sessions...`);
            db.exec(`ALTER TABLE sales_sessions ADD COLUMN ${col} ${def}`);
        }
    }
} catch (e) { console.log("Migration check (sales_sessions cash columns):", e.message); }

// Transfers table
console.log("Creating transfers table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_inventory TEXT NOT NULL,
    target_inventory TEXT NOT NULL,
    created_by INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    received_at DATETIME,
    received_by INTEGER,
    status TEXT DEFAULT 'pending',
    notes TEXT,
    FOREIGN KEY(created_by) REFERENCES users(id),
    FOREIGN KEY(received_by) REFERENCES users(id)
  )
`);

// Transfer items table
console.log("Creating transfer_items table...");
db.exec(`
  CREATE TABLE IF NOT EXISTS transfer_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    FOREIGN KEY(transfer_id) REFERENCES transfers(id) ON DELETE CASCADE,
    FOREIGN KEY(product_id) REFERENCES products(id)
  )
`);

// Helper to get system config safely
const getSystemConfig = (key) => {
    try {
        const row = db.prepare('SELECT value FROM system_config WHERE key = ?').get(key);
        return row ? row.value : null;
    } catch (e) {
        return null;
    }
};

// --- RELOJ OPERATIVO CONFIGURABLE (Origen de fecha) ---
// 'server' conserva el comportamiento histórico (reloj del proceso).
// 'ntp'   consulta una fuente horaria pública (HTTPS) y cachea el offset 60s;
//         sin Internet, cae a la hora del servidor sin falsear registros.
// 'device' usa la fecha del cliente cuando el payload la trae y es plausible
//         (dentro de ±365 días de la hora local), si no, hora del servidor.
const TIME_SOURCES = ['server', 'ntp', 'device'];
let ntpClockOffsetMs = 0;
let ntpClockExpiresAt = 0;
let ntpClockRefresh = null;
const readTimeSource = () => {
    const configured = getSystemConfig('time_source');
    return TIME_SOURCES.includes(configured) ? configured : 'server';
};
const refreshNtpClock = async () => {
    if (Date.now() < ntpClockExpiresAt) return;
    if (!ntpClockRefresh) ntpClockRefresh = (async () => {
        try {
            const response = await fetch('https://timeapi.io/api/Time/current/zone?timeZone=UTC', { signal: AbortSignal.timeout(2500) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            const remoteMs = Date.parse(data.dateTime);
            if (!Number.isFinite(remoteMs)) throw new Error('Respuesta horaria inválida');
            ntpClockOffsetMs = remoteMs - Date.now();
            ntpClockExpiresAt = Date.now() + 60000;
        } catch (error) {
            ntpClockOffsetMs = 0;
            ntpClockExpiresAt = Date.now() + 15000;
            console.warn('Origen horario internet no disponible; se usa hora del servidor:', error.message);
        } finally { ntpClockRefresh = null; }
    })();
    await ntpClockRefresh;
};
// Formato canónico de fechas en la DB: 'YYYY-MM-DD HH:MM:SS' en hora local del servidor
// (America/New_York en la laptop). El histórico usa este formato; el ISO-8601 UTC
// ('...T...Z') rompía comparaciones lexicográficas (bug gráfica en cero, 2026-09-27).
const fmtLocal = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
// Normaliza cualquier entrada al formato canónico local:
// 'YYYY-MM-DD' -> 'YYYY-MM-DD 00:00:00' (mismo día calendario),
// 'YYYY-MM-DD HH:MM[:SS]' -> se completa/preserva, ISO-8601 -> hora local,
// null/vacío -> ahora; texto no parseable -> se deja igual (legado).
const toLocalDT = (v) => {
  if (v == null || (typeof v === 'string' && v.trim() === '')) return fmtLocal(Date.now());
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + ' 00:00:00';
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) return s.length === 16 ? s + ':00' : s;
  }
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return String(v);
  return fmtLocal(ms);
};
// nowIso: se conserva el nombre por compatibilidad con los call sites; ahora devuelve
// el formato canónico local en vez de ISO-8601. La lógica de origen de fecha
// (server/ntp/device) no cambia.
const nowIso = async (deviceTime = null) => {
    const source = readTimeSource();
    if (source === 'device') {
        const candidate = typeof deviceTime === 'string' ? Date.parse(deviceTime) : NaN;
        if (Number.isFinite(candidate) && Math.abs(candidate - Date.now()) < 365 * 24 * 60 * 60 * 1000) return fmtLocal(candidate);
        return fmtLocal(Date.now());
    }
    if (source === 'ntp') await refreshNtpClock();
    return fmtLocal(Date.now() + (source === 'ntp' ? ntpClockOffsetMs : 0));
};

// Origen de fecha operativo (admin/dueño). Lectura: autenticado; escritura: admin/dueño.
app.get('/api/time-source', authenticate, (req, res) => {
    res.json({ source: readTimeSource(), options: TIME_SOURCES });
});
app.put('/api/time-source', authenticate, requireAdmin, (req, res) => {
    const { source } = req.body || {};
    if (!TIME_SOURCES.includes(source)) {
        return res.status(400).json({ error: 'Origen de fecha inválido. Use server, ntp o device.' });
    }
    try {
        db.prepare('INSERT INTO system_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            .run('time_source', source);
        res.json({ success: true, source });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- EXPENSE TYPES ENDPOINTS ---

// Get all expense types
app.get('/api/expense-types', authenticate, (req, res) => {
    try {
        const types = db.prepare('SELECT * FROM expense_types WHERE is_active = 1 ORDER BY name').all();
        res.json(types);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Create new expense type (admin only)
app.post('/api/expense-types', authenticate, requireAdmin, (req, res) => {
    try {
        const { name, amount, payment_method } = req.body;
        console.log('POST /api/expense-types - Received:', { name, amount, payment_method });
        
        if (!name || amount === undefined) {
            console.log('POST /api/expense-types - Validation failed: missing name or amount');
            return res.status(400).json({ error: 'Nombre y monto son requeridos' });
        }
        
        const result = db.prepare('INSERT INTO expense_types (name, amount, payment_method) VALUES (?, ?, ?)').run(name, amount, payment_method || 'cash');
        console.log('POST /api/expense-types - Created successfully:', result.lastInsertRowid);
        res.json({ success: true, id: result.lastInsertRowid });
    } catch (e) {
        console.error('POST /api/expense-types - Error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Update expense type (admin only)
app.put('/api/expense-types/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const { name, amount, is_active, payment_method } = req.body;
        const { id } = req.params;
        db.prepare('UPDATE expense_types SET name = ?, amount = ?, is_active = ?, payment_method = ? WHERE id = ?')
            .run(name, amount, is_active, payment_method || 'cash', id);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Delete expense type (admin only)
app.delete('/api/expense-types/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const { id } = req.params;
        db.prepare('UPDATE expense_types SET is_active = 0 WHERE id = ?').run(id);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- MERMAS (LOSSES) ENDPOINTS ---

// Get all mermas
app.get('/api/mermas', authenticate, (req, res) => {
    try {
        const { inventory } = req.query;
        let query = `
            SELECT l.*, p.name as product_name, p.image as product_image
            FROM losses l
            JOIN products p ON l.product_id = p.id
            WHERE 1=1
        `;
        const params = [];
        
        if (inventory) {
            query += ' AND l.inventory = ?';
            params.push(inventory);
        }
        
        query += ' ORDER BY l.date DESC, l.id DESC';
        // FIX QA 2026-12-01 (tarea 12): límite opcional para listar las últimas mermas
        // desde la pantalla sin traer las 400+ históricas.
        const limit = parseInt(req.query.limit, 10);
        if (Number.isFinite(limit) && limit > 0) {
            query += ' LIMIT ?';
            params.push(Math.min(limit, 200));
        }
        
        const mermas = db.prepare(query).all(...params);
        res.json(mermas);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Create new merma
app.post('/api/mermas', authenticate, upload.single('evidence'), (req, res) => {
    try {
        const { type, product_id, quantity, reason, inventory } = req.body;
        
        if (!type || !product_id || !quantity) {
            return res.status(400).json({ error: 'Tipo, producto y cantidad son requeridos' });
        }
        // QA Módulo 4: un tipo desconocido se aceptaba y NO tocaba el stock (pérdida fantasma).
        const MERMA_TYPES = ['rotura_interna', 'devolucion_nuevo', 'devolucion_danado'];
        if (!MERMA_TYPES.includes(String(type))) {
            return res.status(400).json({ error: `Tipo de merma inválido. Usa: ${MERMA_TYPES.join(', ')}.` });
        }
        if (!(parseInt(quantity, 10) > 0)) {
            return res.status(400).json({ error: 'La cantidad debe ser mayor que cero.' });
        }
        
        // FIX QA 2026-12-01 (tarea 12): la evidencia se subía a disco pero NUNCA se
        // guardaba en losses.evidence -> la foto quedaba huérfana y la pantalla no
        // podía mostrarla. Se persiste la ruta pública del archivo.
        const evidencePath = req.file ? ('/uploads/returns/' + req.file.filename) : null;

        // Insertar la merma
        const result = db.prepare(`
            INSERT INTO losses (product_id, quantity, reason, type, inventory, user_id, date, evidence)
            VALUES (?, ?, ?, ?, ?, ?, datetime('now'), ?)
        `).run(product_id, quantity, reason || '', type, inventory || 'mis_ch_1', req.user.id, evidencePath);
        
        // Actualizar stock según el tipo de merma
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(product_id);
        if (product) {
            let newQuantity = product.quantity;
            
            switch(type) {
                case 'rotura_interna':
                    // Disminuye stock
                    newQuantity = Math.max(0, product.quantity - parseInt(quantity));
                    break;
                case 'devolucion_nuevo':
                    // Aumenta stock
                    newQuantity = product.quantity + parseInt(quantity);
                    break;
                case 'devolucion_danado':
                    // Stock neutral (no cambia)
                    break;
            }
        }

        // FIX QA: la merma debe reflejar en el stock de la sede (product_inventory),
        // no solo en products.quantity global. Sin esto el inventario de la sede no baja.
        const invId = inventory || 'mis_ch_1';
        const invQty = db.prepare('SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?')
            .get(product_id, invId);
        if (type === 'rotura_interna' || type === 'devolucion_nuevo') {
            // FIX 2026-12-01: si el producto no tenía fila en esa sede, antes no se
            // descontaba NADA (el if (invQty) lo dejaba pasar en silencio).
            if (!invQty) {
                db.prepare('INSERT OR IGNORE INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, 0)')
                    .run(product_id, invId);
            }
            const base = db.prepare('SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?')
                .get(product_id, invId)?.quantity ?? 0;
            const invNew = type === 'rotura_interna'
                ? Math.max(0, base - parseInt(quantity))
                : base + parseInt(quantity);
            db.prepare("UPDATE product_inventory SET quantity = ?, updated_at = datetime('now') WHERE product_id = ? AND inventory_id = ?")
                .run(invNew, product_id, invId);
        }

        // FIX 2026-12-01: el recálculo del espejo va DESPUÉS de tocar product_inventory.
        // Antes estaba antes, así que recalculaba con el stock viejo y no servía de nada.
        recalcProductQty(product_id);

        // Sincronizar Nexus en tiempo real (stock tras merma/rotura)
        refreshNexusInventoryMetrics(invId);
        
        res.json({ success: true, id: result.lastInsertRowid });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Delete merma (admin only) - restaura el stock
app.delete('/api/mermas/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const { id } = req.params;
        
        // Obtener la merma antes de eliminar
        const merma = db.prepare('SELECT * FROM losses WHERE id = ?').get(id);
        if (!merma) {
            return res.status(404).json({ error: 'Merma no encontrada' });
        }
        
        // Restaurar stock según el tipo
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(merma.product_id);
        if (product) {
            let newQuantity = product.quantity;
            
            switch(merma.type) {
                case 'rotura_interna':
                    // Restaurar stock (sumar de vuelta)
                    newQuantity = product.quantity + merma.quantity;
                    break;
                case 'devolucion_nuevo':
                    // Quitar stock (restar de vuelta)
                    newQuantity = Math.max(0, product.quantity - merma.quantity);
                    break;
                case 'devolucion_danado':
                    // Stock neutral (no cambia)
                    break;
            }
        }

        // Restaurar también el stock de la sede (product_inventory), igual que en el alta.
        const invRow = db.prepare('SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?')
            .get(merma.product_id, merma.inventory || 'mis_ch_1');
        if (invRow) {
            let invNew = invRow.quantity;
            if (merma.type === 'rotura_interna') invNew = invRow.quantity + merma.quantity;
            if (merma.type === 'devolucion_nuevo') invNew = Math.max(0, invRow.quantity - merma.quantity);
            db.prepare('UPDATE product_inventory SET quantity = ?, updated_at = datetime(\'now\') WHERE product_id = ? AND inventory_id = ?')
                .run(invNew, merma.product_id, merma.inventory || 'mis_ch_1');
        }

        // FIX 2026-12-01: recalcular el espejo DESPUÉS de restaurar el stock de la sede.
        recalcProductQty(merma.product_id);

        // FIX QA 2026-12-01 (tarea 12): borrar también el archivo de evidencia para
        // no dejar huérfanos en uploads/returns.
        if (merma.evidence) {
            try {
                const rel = String(merma.evidence).replace(/^\/uploads\//, '');
                const abs = path.join(__dirname, 'uploads', rel);
                if (abs.startsWith(path.join(__dirname, 'uploads')) && fs.existsSync(abs)) fs.unlinkSync(abs);
            } catch (errFile) { console.error('No se pudo borrar evidencia:', errFile.message); }
        }

        // Eliminar la merma
        db.prepare('DELETE FROM losses WHERE id = ?').run(id);
        
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- TRANSFERS ENDPOINTS ---

// Get all transfers
app.get('/api/transfers', authenticate, (req, res) => {
    try {
        const { inventory } = req.query;
        let query = `
            SELECT t.*, 
                   creator.username as created_by_name,
                   receiver.username as received_by_name
            FROM transfers t
            LEFT JOIN users creator ON t.created_by = creator.id
            LEFT JOIN users receiver ON t.received_by = receiver.id
            WHERE 1=1
        `;
        const params = [];
        
        if (inventory) {
            query += ' AND (t.source_inventory = ? OR t.target_inventory = ?)';
            params.push(inventory, inventory);
        }
        
        query += ' ORDER BY t.created_at DESC';
        
        const transfers = db.prepare(query).all(...params);
        
        // Get items for each transfer
        for (const transfer of transfers) {
            const items = db.prepare(`
                SELECT ti.*, p.name as product_name, p.image as product_image
                FROM transfer_items ti
                JOIN products p ON ti.product_id = p.id
                WHERE ti.transfer_id = ?
            `).all(transfer.id);
            transfer.items = items;
        }
        
        res.json(transfers);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Get single transfer by ID
app.get('/api/transfers/:id', authenticate, (req, res) => {
    try {
        const { id } = req.params;
        const transfer = db.prepare(`
            SELECT t.*, 
                   creator.username as created_by_name,
                   receiver.username as received_by_name
            FROM transfers t
            LEFT JOIN users creator ON t.created_by = creator.id
            LEFT JOIN users receiver ON t.received_by = receiver.id
            WHERE t.id = ?
        `).get(id);

        if (!transfer) {
            return res.status(404).json({ error: 'Traslado no encontrado' });
        }

        const items = db.prepare(`
            SELECT ti.*, p.name as product_name, p.code as product_code, p.image as product_image,
                   COALESCE(pi_source.quantity, 0) as source_current_stock,
                   COALESCE(pi_target.quantity, 0) as target_current_stock
            FROM transfer_items ti
            JOIN products p ON ti.product_id = p.id
            LEFT JOIN product_inventory pi_source ON ti.product_id = pi_source.product_id AND pi_source.inventory_id = ?
            LEFT JOIN product_inventory pi_target ON ti.product_id = pi_target.product_id AND pi_target.inventory_id = ?
            WHERE ti.transfer_id = ?
        `).all(transfer.source_inventory, transfer.target_inventory, id);

        transfer.items = items;
        res.json(transfer);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Create new transfer (admin/owner, or seller during offline sync)
app.post('/api/transfers', authenticate, (req, res) => {
    try {
        const { source_inventory, target_inventory, items, notes, isOfflineSync, offlineId } = req.body;
        
        if (!source_inventory || !target_inventory || !items || items.length === 0) {
            return res.status(400).json({ error: 'Datos incompletos' });
        }
        
        if (source_inventory === target_inventory) {
            return res.status(400).json({ error: 'Origen y destino no pueden ser iguales' });
        }
        
        // FIX QA-11 (2026-12-01): la UI validaba stock pero la API no. Un POST
        // directo con quantity 999 sobre stock 0 dejaba product_inventory en
        // -999. Bloqueamos traslados online sin existencias; el sync offline
        // (isOfflineSync) sigue permisivo porque opera sin stock fresco.
        if (!isOfflineSync) {
            const shortages = [];
            for (const item of items) {
                let pid = item.product_id || item.pid || item.id;
                if (typeof pid === 'string' && /^\d+$/.test(pid)) pid = parseInt(pid, 10);
                const qty = Number(item.quantity || item.qty || 1);
                if (typeof pid !== 'number' || isNaN(pid) || !(qty > 0)) continue;
                const row = db.prepare('SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?')
                    .get(pid, source_inventory);
                const stock = row ? row.quantity : 0;
                if (qty > stock) shortages.push({ product_id: pid, requested: qty, available: stock });
            }
            if (shortages.length > 0) {
                return res.status(400).json({
                    error: 'Stock insuficiente en el inventario origen',
                    shortages
                });
            }
        }

        // Start transaction
        const transaction = db.transaction(() => {
            // Verificar si este traslado ya se había insertado antes (idempotencia por offlineId)
            if (offlineId) {
                const existing = db.prepare("SELECT id FROM transfers WHERE notes LIKE ?").get(`%[OFFLINE_REF:${offlineId}]%`);
                if (existing) {
                    return existing.id;
                }
            }

            const trfNotes = (notes || '') + (offlineId ? ` [OFFLINE_REF:${offlineId}]` : '');

            const validUserId = req.user?.id || getFallbackUser().id;

            // Create transfer
            const transferResult = db.prepare(`
                INSERT INTO transfers (source_inventory, target_inventory, created_by, status, notes)
                VALUES (?, ?, ?, 'pending', ?)
            `).run(source_inventory, target_inventory, validUserId, trfNotes);
            
            const transferId = transferResult.lastInsertRowid;
            
            // Add items
            const insertItem = db.prepare(`
                INSERT INTO transfer_items (transfer_id, product_id, quantity)
                VALUES (?, ?, ?)
            `);
            
            for (const item of items) {
                let pid = item.product_id || item.pid || item.id;
                const qty = Number(item.quantity || item.qty || 1);

                // Resolver ID numérico si viene como string
                if (typeof pid === 'string' && /^\d+$/.test(pid)) {
                    pid = parseInt(pid, 10);
                }

                // Verificar si existe el producto en BD central por id
                let prodExists = (typeof pid === 'number' && !isNaN(pid))
                    ? db.prepare('SELECT id FROM products WHERE id = ?').get(pid)
                    : null;

                // Si no existe por ID, intentar resolver por código / barcode / nombre
                if (!prodExists && (item.code || item.barcode || item.name)) {
                    prodExists = db.prepare('SELECT id FROM products WHERE code = ? OR barcode = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1')
                        .get(item.code || '', item.barcode || '', item.name || '');
                }

                // Si el producto no existe en BD, crear un registro mínimo para no romper la FK
                if (!prodExists) {
                    const fallbackName = item.name || `Producto #${pid || 'S/N'}`;
                    const insProd = db.prepare(`
                        INSERT INTO products (name, code, barcode, quantity, cost_mx, sale_price_manual)
                        VALUES (?, ?, ?, 0, ?, ?)
                    `).run(fallbackName, item.code || '', item.barcode || '', Number(item.cost_price || item.cost || 0), Number(item.sale_price || item.price || 0));
                    pid = insProd.lastInsertRowid;
                } else {
                    pid = prodExists.id;
                }

                insertItem.run(transferId, pid, qty);
                
                // Asegurar que exista la fila en product_inventory para el origen
                db.prepare(`
                    INSERT OR IGNORE INTO product_inventory (product_id, inventory_id, quantity)
                    VALUES (?, ?, 0)
                `).run(pid, source_inventory);
                
                // Deduct stock from source inventory
                db.prepare(`
                    UPDATE product_inventory 
                    SET quantity = quantity - ? 
                    WHERE product_id = ? AND inventory_id = ?
                `).run(qty, pid, source_inventory);
            }
            
            return transferId;
        });
        
        const transferId = transaction();
        
        // Create notifications based on rules
        const sourceType = source_inventory === 'alm' ? 'Almacén' : 'Punto de Venta';
        const targetType = target_inventory === 'alm' ? 'Almacén' : 'Punto de Venta';
        
        // 1. If admin created, notify owner
        if (req.user.role === 'admin') {
            const owner = db.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").get();
            if (owner) {
                db.prepare(`
                    INSERT INTO notifications (user_id, type, title, message, data)
                    VALUES (?, 'transfer_created', ?, ?, ?)
                `).run(
                    owner.id,
                    'Nuevo traslado creado',
                    `El administrador ${req.user.username} ha creado un traslado de ${source_inventory} a ${target_inventory}`,
                    JSON.stringify({ transfer_id: transferId })
                );
            }
        }
        
        // 2. If target is a Point of Sale, notify sellers there
        if (target_inventory !== 'alm') {
            try {
                const sellers = db.prepare(`
                    SELECT id FROM users 
                    WHERE role = 'seller' AND inventory_id = ?
                `).all(target_inventory);
                
                for (const seller of sellers) {
                    db.prepare(`
                        INSERT INTO notifications (user_id, type, title, message, data)
                        VALUES (?, 'transfer_incoming', ?, ?, ?)
                    `).run(
                        seller.id,
                        'Traslado entrante',
                        `Se ha enviado mercancía desde ${source_inventory} hacia tu punto de venta`,
                        JSON.stringify({ transfer_id: transferId })
                    );
                }
            } catch (notifyErr) {
                console.warn('[Notifications] Error notificando vendedores:', notifyErr.message);
            }
        }
        
        res.json({ success: true, id: transferId });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Update transfer (owner/admin only)
app.put('/api/transfers/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const { id } = req.params;
        const { notes, items, target_inventory, mode, delete_transfer } = req.body;
        
        const transfer = db.prepare('SELECT * FROM transfers WHERE id = ?').get(id);
        if (!transfer) {
            return res.status(404).json({ error: 'Traslado no encontrado' });
        }

        // Si se pide eliminar / anular traslado
        if (delete_transfer) {
            db.transaction(() => {
                if (transfer.status === 'pending') {
                    // Reintegrar stock a origen
                    const oldItems = db.prepare('SELECT * FROM transfer_items WHERE transfer_id = ?').all(id);
                    for (const oldItem of oldItems) {
                        db.prepare(`
                            UPDATE product_inventory 
                            SET quantity = quantity + ? 
                            WHERE product_id = ? AND inventory_id = ?
                        `).run(oldItem.quantity, oldItem.product_id, transfer.source_inventory);
                    }
                    db.prepare('DELETE FROM transfer_items WHERE transfer_id = ?').run(id);
                    db.prepare('DELETE FROM transfers WHERE id = ?').run(id);
                } else if (transfer.status === 'received') {
                    // Revertir desde destino a origen
                    const oldItems = db.prepare('SELECT * FROM transfer_items WHERE transfer_id = ?').all(id);
                    for (const oldItem of oldItems) {
                        const targetStockRow = db.prepare(`
                            SELECT quantity FROM product_inventory 
                            WHERE product_id = ? AND inventory_id = ?
                        `).get(oldItem.product_id, transfer.target_inventory);
                        const targetStock = targetStockRow ? targetStockRow.quantity : 0;
                        const qtyToReturn = (mode === 'available_only') 
                            ? Math.max(0, Math.min(oldItem.quantity, targetStock))
                            : oldItem.quantity;

                        if (qtyToReturn > 0) {
                            db.prepare(`
                                UPDATE product_inventory 
                                SET quantity = quantity - ? 
                                WHERE product_id = ? AND inventory_id = ?
                            `).run(qtyToReturn, oldItem.product_id, transfer.target_inventory);

                            const srcExists = db.prepare('SELECT 1 FROM product_inventory WHERE product_id = ? AND inventory_id = ?').get(oldItem.product_id, transfer.source_inventory);
                            if (srcExists) {
                                db.prepare(`
                                    UPDATE product_inventory 
                                    SET quantity = quantity + ? 
                                    WHERE product_id = ? AND inventory_id = ?
                                `).run(qtyToReturn, oldItem.product_id, transfer.source_inventory);
                            } else {
                                db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)').run(oldItem.product_id, transfer.source_inventory, qtyToReturn);
                            }
                        }
                    }
                    db.prepare('DELETE FROM transfer_items WHERE transfer_id = ?').run(id);
                    db.prepare('DELETE FROM transfers WHERE id = ?').run(id);
                } else {
                    db.prepare('DELETE FROM transfer_items WHERE transfer_id = ?').run(id);
                    db.prepare('DELETE FROM transfers WHERE id = ?').run(id);
                }
            })();

            return res.json({ success: true, message: 'Traslado eliminado y stock restablecido' });
        }
        
        db.transaction(() => {
            if (notes !== undefined) {
                db.prepare('UPDATE transfers SET notes = ? WHERE id = ?').run(notes, id);
            }

            if (target_inventory && target_inventory !== transfer.target_inventory) {
                db.prepare('UPDATE transfers SET target_inventory = ? WHERE id = ?').run(target_inventory, id);
            }
            
            // Si el traslado sigue pendiente y se modifican items
            if (items && Array.isArray(items) && transfer.status === 'pending') {
                // Revertir stock previo descontado de source
                const oldItems = db.prepare('SELECT * FROM transfer_items WHERE transfer_id = ?').all(id);
                for (const oldItem of oldItems) {
                    db.prepare(`
                        UPDATE product_inventory 
                        SET quantity = quantity + ? 
                        WHERE product_id = ? AND inventory_id = ?
                    `).run(oldItem.quantity, oldItem.product_id, transfer.source_inventory);
                }
                
                db.prepare('DELETE FROM transfer_items WHERE transfer_id = ?').run(id);
                
                const insertItem = db.prepare(`
                    INSERT INTO transfer_items (transfer_id, product_id, quantity)
                    VALUES (?, ?, ?)
                `);
                
                for (const item of items) {
                    insertItem.run(id, item.product_id, item.quantity);
                    db.prepare(`
                        UPDATE product_inventory 
                        SET quantity = quantity - ? 
                        WHERE product_id = ? AND inventory_id = ?
                    `).run(item.quantity, item.product_id, transfer.source_inventory);
                }
            } else if (items && Array.isArray(items)) {
                // Modificación sobre traslado recibido, revertido o en tránsito:
                // 1. Revertir impacto anterior: devolver del target al source
                const oldItems = db.prepare('SELECT * FROM transfer_items WHERE transfer_id = ?').all(id);
                if (transfer.status === 'received') {
                    for (const oldItem of oldItems) {
                        db.prepare(`
                            UPDATE product_inventory 
                            SET quantity = quantity - ? 
                            WHERE product_id = ? AND inventory_id = ?
                        `).run(oldItem.quantity, oldItem.product_id, transfer.target_inventory);

                        db.prepare(`
                            UPDATE product_inventory 
                            SET quantity = quantity + ? 
                            WHERE product_id = ? AND inventory_id = ?
                        `).run(oldItem.quantity, oldItem.product_id, transfer.source_inventory);
                    }
                } else if (transfer.status === 'reverted' || transfer.status === 'cancelled') {
                    // Si estaba revertido y se edita, volver a ponerlo en estado 'received'
                    db.prepare("UPDATE transfers SET status = 'received' WHERE id = ?").run(id);
                }

                db.prepare('DELETE FROM transfer_items WHERE transfer_id = ?').run(id);

                // 2. Aplicar nuevas cantidades (descontar de source, agregar a new target)
                const newTarget = target_inventory || transfer.target_inventory;
                const insertItem = db.prepare(`
                    INSERT INTO transfer_items (transfer_id, product_id, quantity)
                    VALUES (?, ?, ?)
                `);

                for (const item of items) {
                    insertItem.run(id, item.product_id, item.quantity);

                    // Descontar de source
                    db.prepare(`
                        UPDATE product_inventory 
                        SET quantity = quantity - ? 
                        WHERE product_id = ? AND inventory_id = ?
                    `).run(item.quantity, item.product_id, transfer.source_inventory);

                    // Sumar a target
                    const targetExists = db.prepare('SELECT 1 FROM product_inventory WHERE product_id = ? AND inventory_id = ?').get(item.product_id, newTarget);
                    if (targetExists) {
                        db.prepare(`
                            UPDATE product_inventory 
                            SET quantity = quantity + ? 
                            WHERE product_id = ? AND inventory_id = ?
                        `).run(item.quantity, item.product_id, newTarget);
                    } else {
                        db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)').run(item.product_id, newTarget, item.quantity);
                    }
                }
            }
        })();
        
        res.json({ success: true, message: 'Traslado actualizado correctamente' });
    } catch (e) {
        console.error('PUT /api/transfers/:id error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Update purchase / entrada (owner/admin only)
app.put('/api/purchases/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const { id } = req.params;
        const { supplier, notes, total } = req.body;
        
        const purchase = db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);
        if (!purchase) {
            return res.status(404).json({ error: 'Registro no encontrado' });
        }
        
        db.prepare(`
            UPDATE purchases 
            SET supplier = COALESCE(?, supplier),
                notes = COALESCE(?, notes),
                total = COALESCE(?, total)
            WHERE id = ?
        `).run(supplier, notes, total, id);
        
        res.json({ success: true, message: 'Registro actualizado correctamente' });
    } catch (e) {
        console.error('PUT /api/purchases/:id error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Receive transfer (update status and add stock to target)
app.post('/api/transfers/:id/receive', authenticate, (req, res) => {
    try {
        const { id } = req.params;
        
        const transfer = db.prepare('SELECT * FROM transfers WHERE id = ?').get(id);
        if (!transfer) {
            return res.status(404).json({ error: 'Traslado no encontrado' });
        }
        
        if (transfer.status !== 'pending') {
            return res.status(400).json({ error: 'El traslado ya fue procesado' });
        }
        
        // Start transaction
        const transaction = db.transaction(() => {
            // Update transfer status
            db.prepare(`
                UPDATE transfers 
                SET status = 'received', received_at = datetime('now'), received_by = ?
                WHERE id = ?
            `).run(req.user.id, id);
            
            // Add stock to target inventory
            const items = db.prepare('SELECT * FROM transfer_items WHERE transfer_id = ?').all(id);
            
            for (const item of items) {
                // Check if product_inventory row exists
                const exists = db.prepare(`
                    SELECT 1 FROM product_inventory 
                    WHERE product_id = ? AND inventory_id = ?
                `).get(item.product_id, transfer.target_inventory);
                
                if (exists) {
                    db.prepare(`
                        UPDATE product_inventory 
                        SET quantity = quantity + ? 
                        WHERE product_id = ? AND inventory_id = ?
                    `).run(item.quantity, item.product_id, transfer.target_inventory);
                } else {
                    db.prepare(`
                        INSERT INTO product_inventory (product_id, inventory_id, quantity)
                        VALUES (?, ?, ?)
                    `).run(item.product_id, transfer.target_inventory, item.quantity);
                }
            }
        });
        
        transaction();
        
        // Notify creator that transfer was received
                db.prepare(`
                    INSERT INTO notifications (user_id, type, title, message, data)
                    VALUES (?, 'transfer_received', ?, ?, ?)
                `).run(
                    transfer.created_by,
                    'Traslado recibido',
                    `El traslado #${id} ha sido recibido en ${transfer.target_inventory}`,
                    JSON.stringify({ transfer_id: id })
                );

                // Sincronizar Nexus en tiempo real (stock en sede destino y origen)
                refreshNexusInventoryMetrics(transfer.target_inventory);
                refreshNexusInventoryMetrics(transfer.source_inventory);

                res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Check reversibility / available stock for a transfer
app.get('/api/transfers/:id/reversal-check', authenticate, (req, res) => {
    try {
        const { id } = req.params;
        const transfer = db.prepare('SELECT * FROM transfers WHERE id = ?').get(id);
        if (!transfer) {
            return res.status(404).json({ error: 'Traslado no encontrado' });
        }

        const items = db.prepare(`
            SELECT ti.*, p.name as product_name, p.code as product_code,
                   COALESCE(pi_target.quantity, 0) as target_current_stock,
                   COALESCE(pi_source.quantity, 0) as source_current_stock
            FROM transfer_items ti
            JOIN products p ON ti.product_id = p.id
            LEFT JOIN product_inventory pi_target ON ti.product_id = pi_target.product_id AND pi_target.inventory_id = ?
            LEFT JOIN product_inventory pi_source ON ti.product_id = pi_source.product_id AND pi_source.inventory_id = ?
            WHERE ti.transfer_id = ?
        `).all(transfer.target_inventory, transfer.source_inventory, id);

        let canFullReverse = true;
        let anyShortage = false;

        const evaluatedItems = items.map(item => {
            if (transfer.status === 'pending') {
                return {
                    ...item,
                    transfer_quantity: item.quantity,
                    available_to_return: item.quantity,
                    sold_or_missing: 0,
                    status: 'available'
                };
            }
            // If already received, stock is in target_inventory
            const available = Math.max(0, Math.min(item.quantity, item.target_current_stock));
            const missing = item.quantity - available;
            if (missing > 0) {
                canFullReverse = false;
                anyShortage = true;
            }
            return {
                ...item,
                transfer_quantity: item.quantity,
                available_to_return: available,
                sold_or_missing: missing,
                status: missing === 0 ? 'available' : (available > 0 ? 'partial' : 'sold_out')
            };
        });

        res.json({
            transfer_id: transfer.id,
            status: transfer.status,
            source_inventory: transfer.source_inventory,
            target_inventory: transfer.target_inventory,
            created_at: transfer.created_at,
            received_at: transfer.received_at,
            canFullReverse,
            anyShortage,
            items: evaluatedItems
        });
    } catch (e) {
        console.error('Error in /api/transfers/:id/reversal-check:', e);
        res.status(500).json({ error: e.message });
    }
});

// Revert or Cancel transfer (Supports both pending and received)
app.post('/api/transfers/:id/revert', authenticate, requireAdmin, (req, res) => {
    try {
        const { id } = req.params;
        const { mode, reason } = req.body; // mode: 'available_only', 'force_total', 'standard'
        
        const transfer = db.prepare('SELECT * FROM transfers WHERE id = ?').get(id);
        if (!transfer) {
            return res.status(404).json({ error: 'Traslado no encontrado' });
        }

        if (transfer.status === 'reverted' || transfer.status === 'cancelled' || transfer.status === 'rejected') {
            return res.status(400).json({ error: 'Este traslado ya fue cancelado o revertido previamente' });
        }

        const items = db.prepare(`
            SELECT ti.*, p.name as product_name
            FROM transfer_items ti
            JOIN products p ON ti.product_id = p.id
            WHERE ti.transfer_id = ?
        `).all(id);

        const transaction = db.transaction(() => {
            const summaryDeltas = [];

            if (transfer.status === 'pending') {
                // If pending, stock was only deducted from source; restore it to source
                for (const item of items) {
                    db.prepare(`
                        UPDATE product_inventory 
                        SET quantity = quantity + ? 
                        WHERE product_id = ? AND inventory_id = ?
                    `).run(item.quantity, item.product_id, transfer.source_inventory);

                    summaryDeltas.push({
                        product_id: item.product_id,
                        name: item.product_name,
                        returned_to_source: item.quantity
                    });
                }

                db.prepare(`
                    UPDATE transfers 
                    SET status = 'cancelled',
                        notes = COALESCE(notes, '') || ' | Cancelado: ' || ?
                    WHERE id = ?
                `).run(reason || 'Cancelado por usuario', id);

            } else if (transfer.status === 'received') {
                // If received, stock is in target. We must deduct from target and add back to source.
                for (const item of items) {
                    const currentTargetStockRow = db.prepare(`
                        SELECT quantity FROM product_inventory 
                        WHERE product_id = ? AND inventory_id = ?
                    `).get(item.product_id, transfer.target_inventory);

                    const targetStock = currentTargetStockRow ? currentTargetStockRow.quantity : 0;
                    let qtyToReturn = item.quantity;

                    if (mode === 'available_only') {
                        qtyToReturn = Math.max(0, Math.min(item.quantity, targetStock));
                    }

                    if (qtyToReturn > 0) {
                        // Deduct from target
                        db.prepare(`
                            UPDATE product_inventory 
                            SET quantity = quantity - ? 
                            WHERE product_id = ? AND inventory_id = ?
                        `).run(qtyToReturn, item.product_id, transfer.target_inventory);

                        // Add back to source
                        const sourceExists = db.prepare(`
                            SELECT 1 FROM product_inventory 
                            WHERE product_id = ? AND inventory_id = ?
                        `).get(item.product_id, transfer.source_inventory);

                        if (sourceExists) {
                            db.prepare(`
                                UPDATE product_inventory 
                                SET quantity = quantity + ? 
                                WHERE product_id = ? AND inventory_id = ?
                            `).run(qtyToReturn, item.product_id, transfer.source_inventory);
                        } else {
                            db.prepare(`
                                INSERT INTO product_inventory (product_id, inventory_id, quantity)
                                VALUES (?, ?, ?)
                            `).run(item.product_id, transfer.source_inventory, qtyToReturn);
                        }
                    }

                    summaryDeltas.push({
                        product_id: item.product_id,
                        name: item.product_name,
                        returned_to_source: qtyToReturn,
                        unreturned_due_to_sales: item.quantity - qtyToReturn
                    });
                }

                const newStatus = (mode === 'available_only' && summaryDeltas.some(d => d.unreturned_due_to_sales > 0))
                    ? 'partially_reverted'
                    : 'reverted';

                db.prepare(`
                    UPDATE transfers 
                    SET status = ?,
                        notes = COALESCE(notes, '') || ' | Revertido (' || ? || '): ' || ?
                    WHERE id = ?
                `).run(newStatus, mode || 'estándar', reason || 'Reversión por ajuste', id);
            }

            return summaryDeltas;
        });

        const deltas = transaction();

        // Notify
        const creatorId = transfer.created_by || getFallbackUser().id;
        db.prepare(`
            INSERT INTO notifications (user_id, type, title, message, data)
            VALUES (?, 'transfer_reverted', ?, ?, ?)
        `).run(
            creatorId,
            'Traslado revertido / cancelado',
            `El traslado #${id} (${transfer.source_inventory} -> ${transfer.target_inventory}) fue revertido.`,
            JSON.stringify({ transfer_id: id, deltas })
        );

        res.json({ success: true, message: 'Operación realizada con éxito', deltas });
    } catch (e) {
        console.error('Error in /api/transfers/:id/revert:', e);
        res.status(500).json({ error: e.message });
    }
});

// Reject transfer
app.post('/api/transfers/:id/reject', authenticate, (req, res) => {
    try {
        const { id } = req.params;
        const { reason } = req.body;
        
        const transfer = db.prepare('SELECT * FROM transfers WHERE id = ?').get(id);
        if (!transfer) {
            return res.status(404).json({ error: 'Traslado no encontrado' });
        }
        
        if (transfer.status !== 'pending') {
            return res.status(400).json({ error: 'El traslado ya fue procesado' });
        }
        
        // Start transaction
        const transaction = db.transaction(() => {
            // Update transfer status
            db.prepare(`
                UPDATE transfers 
                SET status = 'rejected', notes = COALESCE(notes, '') || ' | Rechazado: ' || ?
                WHERE id = ?
            `).run(reason || 'Sin motivo', id);
            
            // Return stock to source inventory
            const items = db.prepare('SELECT * FROM transfer_items WHERE transfer_id = ?').all(id);
            
            for (const item of items) {
                db.prepare(`
                    UPDATE product_inventory 
                    SET quantity = quantity + ? 
                    WHERE product_id = ? AND inventory_id = ?
                `).run(item.quantity, item.product_id, transfer.source_inventory);
            }
        });
        
        transaction();
        
        // Notify creator
        const creatorId = transfer.created_by || getFallbackUser().id;
        db.prepare(`
            INSERT INTO notifications (user_id, type, title, message, data)
            VALUES (?, 'transfer_rejected', ?, ?, ?)
        `).run(
            creatorId,
            'Traslado rechazado',
            `El traslado #${id} fue rechazado en ${transfer.target_inventory}. Motivo: ${reason || 'Sin motivo'}`,
            JSON.stringify({ transfer_id: id })
        );
        
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Importar / Procesar Traslado desde QR Offline
app.post('/api/transfers/qr-import', authenticate, (req, res) => {
    try {
        const { qrData, action } = req.body; // action: 'check' | 'apply'
        if (!qrData || !qrData.id || !qrData.items) {
            return res.status(400).json({ error: 'Datos de QR de traslado incompletos' });
        }

        const rawId = qrData.id || qrData.local_id;
        // Si el id es numérico o empieza con TRF-
        let existingTransfer = null;
        if (typeof rawId === 'number' || /^\d+$/.test(rawId)) {
            existingTransfer = db.prepare('SELECT * FROM transfers WHERE id = ?').get(rawId);
        }
        
        if (!existingTransfer && rawId) {
            // Buscar en notas si tiene referencia previa al ID de QR u offline
            existingTransfer = db.prepare("SELECT * FROM transfers WHERE notes LIKE ? LIMIT 1").get(`%[QR_REF:${rawId}]%`);
            if (!existingTransfer) {
                existingTransfer = db.prepare("SELECT * FROM transfers WHERE notes LIKE ? LIMIT 1").get(`%[OFFLINE_REF:${rawId}]%`);
            }
        }

        if (action === 'check') {
            if (!existingTransfer) {
                return res.json({
                    exists: false,
                    isModified: false,
                    message: 'Traslado nuevo listo para recibir'
                });
            }

            const existingItems = db.prepare('SELECT product_id, quantity FROM transfer_items WHERE transfer_id = ?').all(existingTransfer.id);
            const currentMap = new Map(existingItems.map(i => [i.product_id, i.quantity]));
            
            let isModified = false;
            if (qrData.items.length !== existingItems.length) {
                isModified = true;
            } else {
                for (const item of qrData.items) {
                    const pid = item.pid || item.product_id;
                    const qty = Number(item.qty || item.quantity || 0);
                    if (currentMap.get(pid) !== qty) {
                        isModified = true;
                        break;
                    }
                }
            }

            return res.json({
                exists: true,
                transferId: existingTransfer.id,
                status: existingTransfer.status,
                isModified,
                message: isModified 
                    ? 'El traslado ya existe pero contiene modificaciones en productos o cantidades.'
                    : 'Este traslado ya fue registrado y procesado anteriormente.'
            });
        }

        // Si action === 'apply'
        // QA Módulo 6 (2026-12-12): reaplicar el mismo QR volvía a SUMAR el stock al destino
        // (20 → 22 → 25 sin descontar nunca del origen). Un lote ya recibido no se reaplica.
        if (existingTransfer && String(existingTransfer.status) === 'received') {
            return res.json({
                success: true,
                duplicate: true,
                applied: false,
                transferId: existingTransfer.id,
                status: existingTransfer.status,
                message: 'Este traslado ya fue recibido anteriormente; no se vuelve a aplicar.'
            });
        }
        const transaction = db.transaction(() => {
            let targetTransferId = existingTransfer ? existingTransfer.id : null;

            if (existingTransfer) {
                // Actualizar o reajustar traslado existente
                db.prepare(`
                    UPDATE transfers 
                    SET target_inventory = ?, notes = ?, status = 'received', received_at = datetime('now'), received_by = ?
                    WHERE id = ?
                `).run(qrData.tgt || existingTransfer.target_inventory, (qrData.notes || '') + ` [QR_REF:${rawId}]`, req.user.id, targetTransferId);

                // Reemplazar items
                db.prepare('DELETE FROM transfer_items WHERE transfer_id = ?').run(targetTransferId);
                const insertItem = db.prepare('INSERT INTO transfer_items (transfer_id, product_id, quantity) VALUES (?, ?, ?)');

                for (const item of qrData.items) {
                    let pid = item.pid || item.product_id || item.id;
                    const qty = Number(item.qty || item.quantity || 0);

                    if (typeof pid === 'string' && /^\d+$/.test(pid)) {
                        pid = parseInt(pid, 10);
                    }

                    let prodExists = (typeof pid === 'number' && !isNaN(pid))
                        ? db.prepare('SELECT id FROM products WHERE id = ?').get(pid)
                        : null;

                    if (!prodExists && (item.code || item.barcode || item.name)) {
                        prodExists = db.prepare('SELECT id FROM products WHERE code = ? OR barcode = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1')
                            .get(item.code || '', item.barcode || '', item.name || '');
                    }

                    if (!prodExists) {
                        const fallbackName = item.name || `Producto #${pid || 'S/N'}`;
                        const insProd = db.prepare(`
                            INSERT INTO products (name, code, barcode, quantity, cost_mx, sale_price_manual)
                            VALUES (?, ?, ?, 0, ?, ?)
                        `).run(fallbackName, item.code || '', item.barcode || '', Number(item.cost_price || item.cost || 0), Number(item.sale_price || item.price || 0));
                        pid = insProd.lastInsertRowid;
                    } else {
                        pid = prodExists.id;
                    }

                    insertItem.run(targetTransferId, pid, qty);

                    // Asegurar stock en destino
                    const exists = db.prepare('SELECT 1 FROM product_inventory WHERE product_id = ? AND inventory_id = ?').get(pid, qrData.tgt || existingTransfer.target_inventory);
                    if (exists) {
                        db.prepare('UPDATE product_inventory SET quantity = quantity + ? WHERE product_id = ? AND inventory_id = ?').run(qty, pid, qrData.tgt || existingTransfer.target_inventory);
                    } else {
                        db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)').run(pid, qrData.tgt || existingTransfer.target_inventory, qty);
                    }
                }
            } else {
                // Crear y recibir directamente
                const validUserId = req.user?.id || getFallbackUser().id;
                const resTrans = db.prepare(`
                    INSERT INTO transfers (source_inventory, target_inventory, created_by, status, notes, received_at, received_by)
                    VALUES (?, ?, ?, 'received', ?, datetime('now'), ?)
                `).run(
                    qrData.src || 'alm',
                    qrData.tgt || 'mch1',
                    validUserId,
                    (qrData.notes || '') + ` [QR_REF:${rawId}]`,
                    validUserId
                );
                targetTransferId = resTrans.lastInsertRowid;

                const insertItem = db.prepare('INSERT INTO transfer_items (transfer_id, product_id, quantity) VALUES (?, ?, ?)');
                const appliedItems = [];
                for (const item of qrData.items) {
                    let pid = item.pid || item.product_id || item.id;
                    const qty = Number(item.qty || item.quantity || 0);

                    if (typeof pid === 'string' && /^\d+$/.test(pid)) {
                        pid = parseInt(pid, 10);
                    }

                    let prodExists = (typeof pid === 'number' && !isNaN(pid))
                        ? db.prepare('SELECT id FROM products WHERE id = ?').get(pid)
                        : null;

                    if (!prodExists && (item.code || item.barcode || item.name)) {
                        prodExists = db.prepare('SELECT id FROM products WHERE code = ? OR barcode = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1')
                            .get(item.code || '', item.barcode || '', item.name || '');
                    }

                    if (!prodExists) {
                        const fallbackName = item.name || `Producto #${pid || 'S/N'}`;
                        const insProd = db.prepare(`
                            INSERT INTO products (name, code, barcode, quantity, cost_mx, sale_price_manual)
                            VALUES (?, ?, ?, 0, ?, ?)
                        `).run(fallbackName, item.code || '', item.barcode || '', Number(item.cost_price || item.cost || 0), Number(item.sale_price || item.price || 0));
                        pid = insProd.lastInsertRowid;
                    } else {
                        pid = prodExists.id;
                    }

                    insertItem.run(targetTransferId, pid, qty);
                    appliedItems.push({ pid, qty });

                    const exists = db.prepare('SELECT 1 FROM product_inventory WHERE product_id = ? AND inventory_id = ?').get(pid, qrData.tgt || 'mch1');
                    if (exists) {
                        db.prepare('UPDATE product_inventory SET quantity = quantity + ? WHERE product_id = ? AND inventory_id = ?').run(qty, pid, qrData.tgt || 'mch1');
                    } else {
                        db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)').run(pid, qrData.tgt || 'mch1', qty);
                    }
                }

                // QA Módulo 6 (2026-12-12): el lote offline sumaba al destino y NO descontaba del
                // origen, así que la mercancía se duplicaba en el sistema. Se descuenta el origen.
                const srcInventory = qrData.src || 'alm';
                const decStock = db.prepare('UPDATE product_inventory SET quantity = MAX(quantity - ?, 0) WHERE product_id = ? AND inventory_id = ?');
                for (const { pid, qty } of appliedItems) {
                    decStock.run(qty, pid, srcInventory);
                }
            }

            if (qrData.tgt) refreshNexusInventoryMetrics(qrData.tgt);
            if (qrData.src) refreshNexusInventoryMetrics(qrData.src);

            return targetTransferId;
        });

        const finalId = transaction();
        res.json({ success: true, transferId: finalId, message: 'Traslado aplicado y stock actualizado con éxito.' });
    } catch (e) {
        console.error('Error en /api/transfers/qr-import:', e);
        res.status(500).json({ error: e.message });
    }
});

// ------------------

// --- AUTH / OTP & MAILER HELPERS ---
const getMailer = () => {
    const host = getSystemConfig('smtp_host') || process.env.SMTP_HOST || 'smtp.gmail.com';
    const port = parseInt(getSystemConfig('smtp_port') || process.env.SMTP_PORT || '465', 10);
    const user = getSystemConfig('smtp_user') || process.env.SMTP_USER || 'yoelbritomachado@gmail.com';
    const pass = getSystemConfig('smtp_pass') || process.env.SMTP_PASS || '';
    const secure = port === 465;

    if (!user || !pass) {
        return null;
    }

    return nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user, pass },
        tls: { rejectUnauthorized: false }
    });
};

const sendOTPEmail = async (toEmail, otpCode, username) => {
    const transporter = getMailer();
    const fromUser = getSystemConfig('smtp_user') || process.env.SMTP_USER || 'yoelbritomachado@gmail.com';
    
    const htmlContent = `
        <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 500px; margin: 0 auto; background: #0f172a; border-radius: 16px; overflow: hidden; border: 1px solid #1e293b; color: #f8fafc;">
            <div style="background: linear-gradient(135deg, #ec4899, #f43f5e); padding: 24px; text-align: center;">
                <h1 style="margin: 0; color: #ffffff; font-size: 22px; font-weight: 800; letter-spacing: 1px;">MISS CHULERÍAS CRM</h1>
                <p style="margin: 4px 0 0 0; color: rgba(255,255,255,0.9); font-size: 13px;">Verificación de Inicio de Sesión</p>
            </div>
            <div style="padding: 28px 24px;">
                <p style="font-size: 15px; color: #cbd5e1; margin-top: 0;">Hola <strong>${username || 'Usuario'}</strong>,</p>
                <p style="font-size: 14px; color: #94a3b8; line-height: 1.5;">Tu código de seguridad temporal para acceder a tu cuenta es:</p>
                <div style="margin: 24px 0; text-align: center;">
                    <span style="display: inline-block; background: #1e293b; border: 2px dashed #ec4899; border-radius: 12px; padding: 14px 28px; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #f472b6; font-family: monospace;">
                        ${otpCode}
                    </span>
                </div>
                <p style="font-size: 12px; color: #64748b; line-height: 1.4; text-align: center;">
                    Este código expira en <strong>10 minutos</strong>. Si no solicitaste este acceso, podés ignorar este mensaje con seguridad.
                </p>
            </div>
            <div style="background: #090d16; padding: 14px; text-align: center; border-top: 1px solid #1e293b;">
                <p style="margin: 0; font-size: 11px; color: #475569;">Miss Chulerías • Sistema de Gestión Seguro</p>
            </div>
        </div>
    `;

    if (!transporter) {
        console.error(`[AUTH] No hay credenciales SMTP configuradas para enviar correos a ${toEmail}`);
        return { sent: false, error: 'Servicio de correo no configurado. Configurá las credenciales SMTP en el servidor.' };
    }

    try {
        await transporter.sendMail({
            from: `"Miss Chulerías CRM" <${fromUser}>`,
            to: toEmail,
            subject: `🔐 Tu código de acceso Miss Chulerías: ${otpCode}`,
            text: `Tu código de verificación para Miss Chulerías CRM es: ${otpCode} (expira en 10 minutos).`,
            html: htmlContent
        });
        console.log(`[AUTH] Correo OTP enviado con éxito a ${toEmail}`);
        return { sent: true };
    } catch (err) {
        console.error(`[AUTH] Error enviando correo OTP a ${toEmail}:`, err.message);
        return { sent: false, error: err.message, devCode: otpCode };
    }
};

// --- AUTH ENDPOINTS ---

// 1. Obtener usuario de la sesión actual
app.get('/api/auth/me', (req, res) => {
    try {
        const authHeader = req.headers['authorization'];
        const token = authHeader && authHeader.split(' ')[1];
        if (!token) {
            return res.status(401).json({ authenticated: false, error: 'No hay token' });
        }

        const user = db.prepare(`
            SELECT id, username, email, role, can_edit, avatar_url, phone, address, 
                   inventory_id, permissions, authorized_to_work, is_verified, two_factor_enabled 
            FROM users WHERE session_token = ?
        `).get(token);

        if (!user) {
            return res.status(401).json({ authenticated: false, error: 'Sesión inválida o expirada' });
        }

        // FIX F4-D2 (2026-09-26): cuenta archivada o desactivada no puede operar.
        if (user.is_archived === 1 || user.authorized_to_work === 0) {
            return res.status(403).json({ authenticated: false, error: 'Cuenta desactivada. Contacta al Dueño.' });
        }

        // Respetar el rol real asignado en la base de datos
        // VIEW-AS: exponer tambien el rol efectivo de la sesion.
        // FIX VIEW-AS-CACHE (2026-09-27): no-store. El navegador cacheaba este
        // endpoint (sin Cache-Control) y tras un switch-role servia el rol
        // anterior desde la cache, rebotando la UI de vuelta a Dueno.
        const _eff = viewAsRoleByToken.get(token);
        const _realRole = normalizeRoleId(user.role);
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.set('Pragma', 'no-cache');
        res.json({
            authenticated: true,
            realRole: _realRole,
            effectiveRole: (_eff && VIEW_AS_ALLOWED.has(_eff)) ? _eff : _realRole,
            user: {
                ...user,
                role: user.role || (isOwner ? 'owner' : 'seller'),
                permissions: typeof user.permissions === 'string' ? JSON.parse(user.permissions || '{}') : user.permissions
            }
        });
    } catch (e) {
        logError('GET /api/auth/me', e);
        res.status(500).json({ error: e.message });
    }
});

// VIEW-AS (2026-09-27): cambiar el rol efectivo de la sesion. SOLO el dueno real.
// No modifica users.role ni nada en Nexus: el rol efectivo vive solo en memoria
// (viewAsRoleByToken) y se pierde al reiniciar el backend (fail-closed).
app.post('/api/auth/switch-role', (req, res) => {
    try {
        const authHeader = req.headers['authorization'];
        const token = authHeader && authHeader.split(' ')[1];
        if (!token) return res.status(401).json({ error: 'No autenticado. Inicia sesión.' });
        const user = db.prepare('SELECT * FROM users WHERE session_token = ?').get(token);
        if (!user) return res.status(401).json({ error: 'Sesión inválida o expirada. Volvé a iniciar sesión.' });
        if (user.is_archived === 1 || user.authorized_to_work === 0) {
            return res.status(403).json({ error: 'Cuenta desactivada. Contacta al Dueño.' });
        }
        // Solo el dueno REAL (rol de la DB, no el efectivo) puede usar el "ver como".
        if (normalizeRoleId(user.role) !== 'owner') {
            return res.status(403).json({ error: 'Solo el dueño puede cambiar de rol.' });
        }
        const target = String((req.body && req.body.role) || '').toLowerCase().trim();
        if (!['owner', 'admin', 'seller'].includes(target)) {
            return res.status(400).json({ error: 'Rol inválido. Usa: owner, admin o seller.' });
        }
        if (target === 'owner') viewAsRoleByToken.delete(token); // volver: restaura rol real
        else viewAsRoleByToken.set(token, target);
        // FIX VIEW-AS-CACHE (2026-09-27): no-store (ver /api/auth/me).
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.set('Pragma', 'no-cache');
        res.json({ ok: true, realRole: 'owner', effectiveRole: target });
    } catch (e) {
        logError('POST /api/auth/switch-role', e);
        res.status(500).json({ error: e.message });
    }
});

// Rate-limit OTP (2026-09-26): maximo 3 solicitudes por hora por email (en memoria, sin dependencias).
const OTP_RATE_LIMIT_MAX = 3;
const OTP_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const otpRequestLog = new Map(); // email -> [timestamps]
function otpRateLimited(email) {
    const key = String(email || '').trim().toLowerCase();
    const now = Date.now();
    const fresh = (otpRequestLog.get(key) || []).filter(t => now - t < OTP_RATE_LIMIT_WINDOW_MS);
    if (fresh.length >= OTP_RATE_LIMIT_MAX) { otpRequestLog.set(key, fresh); return true; }
    fresh.push(now);
    otpRequestLog.set(key, fresh);
    return false;
}
// Limpieza periodica de entradas vencidas (cada 30 min).
setInterval(() => {
    const now = Date.now();
    for (const [k, arr] of otpRequestLog) {
        const fresh = arr.filter(t => now - t < OTP_RATE_LIMIT_WINDOW_MS);
        if (fresh.length) otpRequestLog.set(k, fresh); else otpRequestLog.delete(k);
    }
}, 30 * 60 * 1000);

// 2. Solicitar Código OTP por Email
app.post('/api/auth/send-otp', async (req, res) => {
    try {
        const { email } = req.body;
        if (!email || !String(email).trim()) {
            return res.status(400).json({ error: 'Debes ingresar un correo electrónico válido' });
        }

        const cleanEmail = String(email).trim().toLowerCase();

        // Rate-limit OTP: maximo 3 solicitudes por hora por email (antes de enviar el correo).
        if (otpRateLimited(cleanEmail)) {
            return res.status(429).json({ error: 'Demasiadas solicitudes de código de verificación. Inténtalo de nuevo en una hora.' });
        }

        let user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?').get(cleanEmail, cleanEmail);

        // Lista blanca estricta: Si el usuario no existe previamente en la base de datos,
        // SOLO el correo del Dueño (ADMIN_EMAIL) puede auto-registrarse. Cualquier otro correo queda bloqueado.
        if (!user) {
            const isOwner = cleanEmail === ADMIN_EMAIL.toLowerCase();
            if (!isOwner) {
                console.warn(`[Seguridad] Intento de acceso no autorizado con correo no registrado: ${cleanEmail}`);
                return res.status(403).json({ 
                    error: 'Acceso Denegado: Este correo no está autorizado en el sistema de Miss Chulerías. Contacta al Dueño para que dé de alta tu usuario.' 
                });
            }

            // FIX F4-D7 (2026-09-26): el auto-registro del dueño ya no usa el PIN débil '1234'.
            const ownerPin = genRandomPin();
            const ins = db.prepare(`
                INSERT INTO users (username, email, pin, role, can_edit, is_verified, authorized_to_work, two_factor_enabled)
                VALUES (?, ?, ?, 'owner', 1, 1, 1, 0)
            `).run(cleanEmail.split('@')[0], cleanEmail, ownerPin);
            user = db.prepare('SELECT * FROM users WHERE id = ?').get(ins.lastInsertRowid);
        }

        if (user.is_banned === 1) {
            return res.status(403).json({ error: 'Esta cuenta ha sido suspendida por el administrador.' });
        }

        // FIX F4-D2 (2026-09-26): un usuario archivado o desactivado no puede pedir OTP.
        if (user.is_archived === 1 || user.authorized_to_work === 0) {
            return res.status(403).json({ error: 'Esta cuenta ha sido desactivada. Contacta al Dueño.' });
        }

        // Generar código numérico de 6 dígitos
        const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
        const otpExpires = Date.now() + 10 * 60 * 1000; // 10 minutos

        db.prepare('UPDATE users SET otp_code = ?, otp_expires = ? WHERE id = ?').run(otpCode, otpExpires, user.id);

        const targetEmail = user.email || cleanEmail;
        const sendResult = await sendOTPEmail(targetEmail, otpCode, user.username);

        if (!sendResult.sent) {
            return res.status(500).json({ error: sendResult.error || 'No se pudo enviar el correo de verificación' });
        }

        res.json({
            success: true,
            message: `Código enviado a ${targetEmail}`,
            email: targetEmail,
            requiresPin: user.two_factor_enabled === 1
        });
    } catch (e) {
        logError('POST /api/auth/send-otp', e);
        res.status(500).json({ error: 'Error al procesar solicitud: ' + e.message });
    }
});

// 3. Login con Código OTP (+ PIN si 2FA está activo)
app.post('/api/auth/verify-otp', (req, res) => {
    try {
        const { email, code, pin, deviceId } = req.body;
        if (!email || !code) {
            return res.status(400).json({ error: 'Correo y código de verificación son obligatorios' });
        }

        const cleanEmail = String(email).trim().toLowerCase();
        const cleanCode = String(code).trim();
        const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?').get(cleanEmail, cleanEmail);

        if (!user) {
            return res.status(404).json({ error: 'Usuario no encontrado' });
        }

        // FIX F4-D2 (2026-09-26): un usuario archivado o desactivado no puede completar el login.
        if (user.is_archived === 1 || user.authorized_to_work === 0) {
            return res.status(403).json({ error: 'Esta cuenta ha sido desactivada. Contacta al Dueño.' });
        }

        if (!user.otp_code || user.otp_code !== cleanCode) {
            return res.status(400).json({ error: 'El código ingresado es incorrecto o no coincide' });
        }

        if (user.otp_expires && Date.now() > user.otp_expires) {
            return res.status(400).json({ error: 'El código de verificación ha expirado. Por favor solicita uno nuevo.' });
        }

        // Si tiene 2FA habilitado, validar además el PIN
        if (user.two_factor_enabled === 1) {
            if (!pin || String(pin).trim() !== String(user.pin).trim()) {
                return res.status(401).json({ error: 'Doble Factor Requerido: El PIN ingresado es incorrecto.', requiresPin: true });
            }
        }

        // Guardar dispositivo de confianza al verificar código exitosamente
        let trustedList = [];
        try {
            trustedList = JSON.parse(user.trusted_devices || '[]');
        } catch (_) {}

        if (deviceId && !trustedList.includes(deviceId)) {
            trustedList.push(deviceId);
            // Mantener últimos 10 dispositivos confiables
            if (trustedList.length > 10) trustedList.shift();
            db.prepare('UPDATE users SET trusted_devices = ? WHERE id = ?').run(JSON.stringify(trustedList), user.id);
        }

        // Limpiar OTP usado
        const clientIp = getClientIp(req);
        const isOwner = user.email && (user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
        viewAsRoleByToken.delete(user.session_token); // VIEW-AS: el token viejo muere, su rol efectivo tambien
        const token = Math.random().toString(36).substring(2) + Date.now().toString(36) + Math.random().toString(36).substring(2);

        db.prepare(`
          UPDATE users 
          SET otp_code = NULL, otp_expires = NULL, session_token = ?, last_ip = ?, is_verified = 1,
              first_login_at = COALESCE(first_login_at, datetime('now')),
              last_login_at = datetime('now')
          WHERE id = ?
        `).run(token, clientIp, user.id);

        const userRole = isOwner ? 'owner' : (user.role || 'seller');
        const userCanEdit = isOwner ? 1 : (user.can_edit || 0);

        res.json({
            success: true,
            token,
            user: {
                id: user.id,
                username: user.username,
                email: user.email,
                role: userRole,
                can_edit: userCanEdit,
                two_factor_enabled: user.two_factor_enabled === 1
            }
        });
    } catch (e) {
        logError('POST /api/auth/verify-otp', e);
        res.status(500).json({ error: 'Error al verificar código: ' + e.message });
    }
});

// 4. Configurar Seguridad / SMTP (Admin / Dueño)
app.get('/api/auth/security-config', authenticate, (req, res) => {
    try {
        const smtp_host = getSystemConfig('smtp_host') || 'smtp.gmail.com';
        const smtp_port = getSystemConfig('smtp_port') || '465';
        const smtp_user = getSystemConfig('smtp_user') || 'yoelbritomachado@gmail.com';
        const has_pass = !!getSystemConfig('smtp_pass');
        const default_2fa = getSystemConfig('default_2fa') === '1';

        res.json({
            smtp_host,
            smtp_port,
            smtp_user,
            has_pass,
            default_2fa
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/auth/security-config', authenticate, requireAdmin, (req, res) => {
    try {
        const { smtp_host, smtp_port, smtp_user, smtp_pass, default_2fa } = req.body;
        const setConfig = (key, val) => {
            if (val !== undefined) {
                db.prepare('INSERT INTO system_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(val));
            }
        };

        if (smtp_host) setConfig('smtp_host', smtp_host);
        if (smtp_port) setConfig('smtp_port', smtp_port);
        if (smtp_user) setConfig('smtp_user', smtp_user);
        if (smtp_pass) setConfig('smtp_pass', smtp_pass);
        if (default_2fa !== undefined) setConfig('default_2fa', default_2fa ? '1' : '0');

        res.json({ success: true, message: 'Configuración de seguridad y correo guardada con éxito.' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 5. Alternar Doble Factor (2FA) para el usuario propio
app.patch('/api/auth/2fa', authenticate, (req, res) => {
    try {
        const { enabled, pin } = req.body;
        const userId = req.user.id;
        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);

        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        if (enabled && (!user.pin || user.pin.length < 4)) {
            if (!pin || pin.length < 4) {
                return res.status(400).json({ error: 'Debes definir un PIN de al menos 4 dígitos para activar el Doble Factor.' });
            }
            db.prepare('UPDATE users SET pin = ? WHERE id = ?').run(String(pin).trim(), userId);
        }

        const nextVal = enabled ? 1 : 0;
        db.prepare('UPDATE users SET two_factor_enabled = ? WHERE id = ?').run(nextVal, userId);

        res.json({ success: true, two_factor_enabled: nextVal === 1, message: nextVal === 1 ? 'Doble Factor Activado' : 'Doble Factor Desactivado' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Login endpoint estándar (Username / Email + PIN)
app.post('/api/login', async (req, res) => {
    try {
        const { username, pin, deviceId } = req.body;
        if (!username || !pin) {
            return res.status(400).json({ error: 'Faltan credenciales (usuario o PIN)' });
        }

        const lowerUsername = username.trim().toLowerCase();
        let user = db.prepare('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?').get(lowerUsername, lowerUsername);

        const isOwner = lowerUsername === ADMIN_EMAIL.toLowerCase();

        // Si es el dueño y aún no existe en BD, crearlo automáticamente
        if (!user && isOwner) {
            const ins = db.prepare(`
                INSERT INTO users (username, email, pin, role, can_edit, is_verified, authorized_to_work, two_factor_enabled)
                VALUES (?, ?, ?, 'owner', 1, 1, 1, 0)
            `).run('Yoel Brito', ADMIN_EMAIL, pin.trim());
            user = db.prepare('SELECT * FROM users WHERE id = ?').get(ins.lastInsertRowid);
        }

        if (!user) {
            const errorMsg = isOwner
                ? "Su cuenta de administrador no existe. Por favor, regístrese con su correo para activarla."
                : "El usuario o correo no existe.";
            return res.status(404).json({ success: false, error: errorMsg });
        }

        const cleanPin = pin.trim();
        if (user.pin !== cleanPin) {
            console.log(`Login Failed: PIN Mismatch. User: ${lowerUsername}`);
            return res.status(401).json({ success: false, message: 'Contraseña o PIN incorrecto' });
        }

        // FIX F4-D2 (2026-09-26): cuenta archivada o desactivada no puede loguearse.
        if (user.is_archived === 1 || user.authorized_to_work === 0) {
            return res.status(403).json({ success: false, error: 'Esta cuenta ha sido desactivada. Contacta al Dueño.' });
        }

        const clientIp = getClientIp(req);

        // Evaluar confianza de dispositivo e IP
        let trustedList = [];
        try {
            trustedList = JSON.parse(user.trusted_devices || '[]');
        } catch (_) {}

        const isDeviceTrusted = deviceId && trustedList.includes(deviceId);
        const isSameIp = user.last_ip && (user.last_ip === clientIp);
        const isLocalHost = clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === 'localhost';

        // Disparar verificación OTP si:
        // 1. Tiene 2FA activado manualmente
        // 2. O si ingresa desde un dispositivo NUEVO / IP desconocida y no es localhost ni dispositivo recordado
        const isSuspicious = !isDeviceTrusted && !isSameIp && !isLocalHost;
        const requiresOtp = user.two_factor_enabled === 1 || isSuspicious;

        if (requiresOtp) {
            // Generar y enviar código automáticamente
            const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
            const otpExpires = Date.now() + 10 * 60 * 1000;
            db.prepare('UPDATE users SET otp_code = ?, otp_expires = ? WHERE id = ?').run(otpCode, otpExpires, user.id);
            await sendOTPEmail(user.email, otpCode, user.username).catch(() => {});

            return res.json({
                success: true,
                requiresOtp: true,
                email: user.email,
                reason: isSuspicious ? 'nuevo_dispositivo' : '2fa',
                message: isSuspicious 
                    ? 'Detectamos un acceso desde un dispositivo o IP diferente. Te enviamos un código de verificación a tu Gmail para confirmar tu identidad.'
                    : 'PIN correcto. Te enviamos un código de verificación a tu correo para completar el Doble Factor.'
            });
        }

        // Si es dispositivo de confianza o misma IP, registrar dispositivo si no estaba
        if (deviceId && !trustedList.includes(deviceId)) {
            trustedList.push(deviceId);
            if (trustedList.length > 10) trustedList.shift();
            db.prepare('UPDATE users SET trusted_devices = ? WHERE id = ?').run(JSON.stringify(trustedList), user.id);
        }

        console.log(`Login Success: ${lowerUsername}`);

        if (isOwner) {
            if (user.role !== 'owner' && user.role !== 'admin') {
                db.prepare("UPDATE users SET role = 'owner', can_edit = 1 WHERE id = ?").run(user.id);
                user.role = 'owner';
                user.can_edit = 1;
            }
            if (user.is_verified === 0) {
                db.prepare('UPDATE users SET is_verified = 1 WHERE id = ?').run(user.id);
                user.is_verified = 1;
            }
        }

        if (user.is_verified === 0) {
            return res.status(403).json({ error: 'Tu cuenta no ha sido verificada.', needsVerification: true, email: user.email });
        }
        if (user.is_banned === 1) {
            return res.status(403).json({ error: 'Tu cuenta ha sido suspendida.' });
        }

        viewAsRoleByToken.delete(user.session_token); // VIEW-AS: el token viejo muere, su rol efectivo tambien
        const token = Math.random().toString(36).substring(2) + Date.now().toString(36) + Math.random().toString(36).substring(2);
        db.prepare(`
          UPDATE users 
          SET session_token = ?, last_ip = ?,
              first_login_at = COALESCE(first_login_at, datetime('now')),
              last_login_at = datetime('now')
          WHERE id = ?
        `).run(token, clientIp, user.id);

        const userRole = user.role || (isOwner ? 'owner' : 'viewer');
        const userCanEdit = user.can_edit !== undefined ? user.can_edit : (isOwner ? 1 : 0);

        res.json({
            success: true,
            token,
            user: {
                id: user.id,
                username: user.username,
                email: user.email,
                role: userRole,
                can_edit: userCanEdit,
                two_factor_enabled: user.two_factor_enabled === 1
            }
        });

    } catch (error) {
        logError("LOGIN CRITICAL ERROR", error);
        res.status(500).json({ error: 'Error interno del servidor: ' + error.message });
    }
});

// Register Endpoint
app.post('/api/register', async (req, res) => {
    try {
        const { username, email, pin } = req.body;
        if (!username || !email || !pin) {
            return res.status(400).json({ error: 'Todos los campos son obligatorios (usuario, correo y PIN/contraseña)' });
        }

        const cleanUsername = String(username).trim();
        const cleanEmail = String(email).trim().toLowerCase();
        const cleanPin = String(pin).trim();

        if (cleanPin.length < 4) {
            return res.status(400).json({ error: 'El PIN o contraseña debe tener al menos 4 caracteres/dígitos' });
        }

        const isOwner = cleanEmail === ADMIN_EMAIL.toLowerCase();
        const allowed = getSystemConfig('allow_registration') !== 'false';

        if (!allowed && !isOwner) {
            return res.status(403).json({ error: 'El registro de nuevos usuarios está temporalmente cerrado por el administrador.' });
        }

        const isBlacklisted = db.prepare('SELECT * FROM blacklisted_emails WHERE email = ?').get(cleanEmail);
        if (isBlacklisted) {
            return res.status(403).json({ error: 'Este correo ha sido bloqueado por seguridad.' });
        }

        const existing = db.prepare('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?').get(cleanUsername.toLowerCase(), cleanEmail);
        if (existing) {
            return res.status(400).json({ error: 'Ya existe una cuenta con ese nombre de usuario o correo electrónico.' });
        }

        const clientIp = getClientIp(req);
        const role = isOwner ? 'owner' : 'seller';
        const canEdit = isOwner ? 1 : 0;

        // Generar código OTP para verificar el correo
        const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
        const otpExpires = Date.now() + 10 * 60 * 1000; // 10 minutos

        const info = db.prepare(`
            INSERT INTO users (username, email, pin, role, can_edit, is_verified, authorized_to_work, two_factor_enabled, otp_code, otp_expires, last_ip)
            VALUES (?, ?, ?, ?, ?, 0, 1, 0, ?, ?, ?)
        `).run(cleanUsername, cleanEmail, cleanPin, role, canEdit, otpCode, otpExpires, clientIp);

        // Enviar correo real con el código OTP
        const sendResult = await sendOTPEmail(cleanEmail, otpCode, cleanUsername);
        if (!sendResult.sent) {
            return res.status(500).json({ error: sendResult.error || 'No se pudo enviar el correo de verificación' });
        }

        res.json({
            success: true,
            requireVerification: true,
            email: cleanEmail,
            message: `¡Cuenta creada! Enviamos un código de verificación a ${cleanEmail}`
        });
    } catch (outerError) {
        logError("Registration Critical Error", outerError);
        res.status(500).json({ error: 'Error crítico en registro: ' + outerError.message });
    }
});

// --- DASHBOARD ANALYTICS REAL ---
app.get('/api/dashboard/stats', authenticate, (req, res) => {
    try {
        const { inventory, period, startDate, endDate } = req.query;
        let salesWhere = [];
        let salesParams = [];
        let lossesWhere = [];
        let lossesParams = [];

        if (inventory && inventory !== 'all') {
            salesWhere.push('s.inventory_id = ?');
            salesParams.push(inventory);
            lossesWhere.push('l.inventory = ?');
            lossesParams.push(inventory);
        }

        // Manejo de rangos de fecha
        let start = startDate;
        let end = endDate;
        const now = new Date();

        if (period && period !== 'custom' && period !== 'all') {
            if (period === 'today') {
                const todayStr = fmtLocal(now.getTime()).slice(0, 10); // día local
                start = todayStr;
                end = todayStr;
            } else if (period === '7d') {
                const d = new Date(now.getTime() - 7 * 86400000);
                start = fmtLocal(d.getTime()).slice(0, 10); // día local
                end = fmtLocal(now.getTime()).slice(0, 10); // día local
            } else if (period === '30d') {
                const d = new Date(now.getTime() - 30 * 86400000);
                start = fmtLocal(d.getTime()).slice(0, 10); // día local
                end = fmtLocal(now.getTime()).slice(0, 10); // día local
            } else if (period === 'month') {
                const y = now.getFullYear();
                const m = String(now.getMonth() + 1).padStart(2, '0');
                start = `${y}-${m}-01`;
                end = fmtLocal(now.getTime()).slice(0, 10); // día local
            }
        }

        if (start && end) {
            salesWhere.push('s.date >= ? AND s.date <= ?');
            salesParams.push(`${start} 00:00:00`, `${end} 23:59:59`);
            lossesWhere.push('l.date >= ? AND l.date <= ?');
            lossesParams.push(`${start} 00:00:00`, `${end} 23:59:59`);
        }

        const sWhereClause = salesWhere.length ? 'WHERE ' + salesWhere.join(' AND ') : '';
        const lWhereClause = lossesWhere.length ? 'WHERE ' + lossesWhere.join(' AND ') : '';

        // 1. Totales de Ventas
        const salesTotals = db.prepare(`
            SELECT 
                COALESCE(SUM(s.total), 0) as total_sales,
                COUNT(DISTINCT s.id) as sales_count,
                COALESCE(SUM(s.cash_amount), 0) as cash_total,
                COALESCE(SUM(s.transfer_amount), 0) as transfer_total
            FROM sales s
            ${sWhereClause}
        `).get(...salesParams);

        // 2. Ganancia Bruta y Costo Mercancía
        const profitTotals = db.prepare(`
            SELECT 
                COALESCE(SUM((si.price - COALESCE(si.cost, 0)) * si.quantity), 0) as estimated_profit,
                COALESCE(SUM(COALESCE(si.cost, 0) * si.quantity), 0) as total_cogs
            FROM sale_items si
            JOIN sales s ON si.sale_id = s.id
            ${sWhereClause}
        `).get(...salesParams);

        // 3. Mermas Totales
        const lossesTotals = db.prepare(`
            SELECT 
                COALESCE(SUM(l.quantity * COALESCE(p.cost_mx, 0)), 0) as total_losses_cost,
                COALESCE(SUM(l.quantity), 0) as total_losses_qty
            FROM losses l
            LEFT JOIN products p ON l.product_id = p.id
            ${lWhereClause}
        `).get(...lossesParams);

        // 4. Top 5 Productos Estrella
        const topProducts = db.prepare(`
            SELECT 
                p.id, p.name,
                SUM(si.quantity) as qty_sold,
                SUM(si.price * si.quantity) as revenue,
                SUM((si.price - COALESCE(si.cost, 0)) * si.quantity) as profit
            FROM sale_items si
            JOIN sales s ON si.sale_id = s.id
            JOIN products p ON si.product_id = p.id
            ${sWhereClause}
            GROUP BY p.id
            ORDER BY revenue DESC
            LIMIT 5
        `).all(...salesParams);

        // 5. Tendencia Diaria de Ventas
        const salesTrend = db.prepare(`
            SELECT 
                substr(s.date, 1, 10) as day,
                SUM(s.total) as sales,
                COUNT(s.id) as count
            FROM sales s
            ${sWhereClause}
            GROUP BY substr(s.date, 1, 10)
            ORDER BY day ASC
        `).all(...salesParams);

        // 6. Salud y Stock del Inventario Activo
        let invStockQuery = `
            SELECT 
                COUNT(p.id) as total_catalog,
                COALESCE(SUM(CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END), 0) as total_units,
                COALESCE(SUM((CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) * COALESCE(p.sale_price_manual, 0)), 0) as inventory_valuation,
                SUM(CASE WHEN (CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) <= 0 THEN 1 ELSE 0 END) as out_of_stock,
                SUM(CASE WHEN (CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) > 0 AND (CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) <= 3 THEN 1 ELSE 0 END) as low_stock,
                SUM(CASE WHEN (CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) > 3 THEN 1 ELSE 0 END) as optimal_stock
            FROM products p
        `;
        let invStockParams = [];
        if (inventory && inventory !== 'all') {
            invStockQuery += ` LEFT JOIN product_inventory pi ON p.id = pi.product_id AND pi.inventory_id = ? `;
            invStockParams.push(inventory);
        } else {
            invStockQuery += ` LEFT JOIN (SELECT product_id, SUM(quantity) as quantity FROM product_inventory GROUP BY product_id) pi ON p.id = pi.product_id `;
        }
        const stockHealth = db.prepare(invStockQuery).get(...invStockParams);

        // Modo almacén: el almacén no vende, traslada. Si el inventario seleccionado
        // es de tipo 'warehouse', devolvemos estadísticas de traslados en vez de ventas.
        let inventoryType = 'kiosk';
        let warehouseStats = null;
        let topTransferred = [];
        let transfersTrend = [];
        if (inventory && inventory !== 'all') {
            const invRow = db.prepare('SELECT type FROM inventories WHERE id = ?').get(inventory);
            inventoryType = invRow?.type || 'kiosk';
        }
        if (inventoryType === 'warehouse') {
            const twParams = [];
            let twWhereDate = '';
            if (start && end) {
                twWhereDate = 'AND t.created_at >= ? AND t.created_at <= ?';
                twParams.push(`${start} 00:00:00`, `${end} 23:59:59`);
            }
            const tTotals = db.prepare(`
                SELECT
                    COUNT(*) as transfers_count,
                    COALESCE(SUM(CASE WHEN t.status = 'pending' THEN 1 ELSE 0 END), 0) as pending_count,
                    COALESCE(SUM(CASE WHEN t.status = 'received' THEN 1 ELSE 0 END), 0) as received_count,
                    COALESCE(SUM(CASE WHEN ti.quantity IS NOT NULL THEN ti.quantity ELSE 0 END), 0) as units_moved
                FROM transfers t
                LEFT JOIN transfer_items ti ON ti.transfer_id = t.id
                WHERE (t.source_inventory = ? OR t.target_inventory = ?)
                ${twWhereDate}
            `).get(inventory, inventory, ...twParams);

            const tValue = db.prepare(`
                SELECT COALESCE(SUM(ti.quantity * COALESCE(p.cost_mx, 0)), 0) as transferred_cost
                FROM transfer_items ti
                JOIN transfers t ON ti.transfer_id = t.id
                JOIN products p ON ti.product_id = p.id
                WHERE (t.source_inventory = ? OR t.target_inventory = ?)
                ${twWhereDate}
            `).get(inventory, inventory, ...twParams);

            topTransferred = db.prepare(`
                SELECT p.id, p.name,
                       SUM(ti.quantity) as qty_moved
                FROM transfer_items ti
                JOIN transfers t ON ti.transfer_id = t.id
                JOIN products p ON ti.product_id = p.id
                WHERE (t.source_inventory = ? OR t.target_inventory = ?)
                ${twWhereDate}
                GROUP BY p.id
                ORDER BY qty_moved DESC
                LIMIT 5
            `).all(inventory, inventory, ...twParams);

            transfersTrend = db.prepare(`
                SELECT substr(t.created_at, 1, 10) as day,
                       COUNT(DISTINCT t.id) as transfers,
                       COALESCE(SUM(ti.quantity), 0) as units
                FROM transfers t
                LEFT JOIN transfer_items ti ON ti.transfer_id = t.id
                WHERE (t.source_inventory = ? OR t.target_inventory = ?)
                ${twWhereDate}
                GROUP BY substr(t.created_at, 1, 10)
                ORDER BY day ASC
            `).all(inventory, inventory, ...twParams);

            warehouseStats = {
                transfersCount: tTotals?.transfers_count || 0,
                pendingCount: tTotals?.pending_count || 0,
                receivedCount: tTotals?.received_count || 0,
                unitsMoved: tTotals?.units_moved || 0,
                transferredCost: tValue?.transferred_cost || 0
            };
        }

        res.json({
            success: true,
            inventory: inventory || 'all',
            period: period || 'all',
            startDate: start || null,
            endDate: end || null,
            inventoryType,
            warehouseStats,
            topTransferred,
            transfersTrend,
            stats: {
                totalSales: salesTotals.total_sales || 0,
                salesCount: salesTotals.sales_count || 0,
                averageTicket: salesTotals.sales_count > 0 ? (salesTotals.total_sales / salesTotals.sales_count) : 0,
                estimatedProfit: profitTotals.estimated_profit || 0,
                totalCogs: profitTotals.total_cogs || 0,
                profitMargin: salesTotals.total_sales > 0 ? ((profitTotals.estimated_profit / salesTotals.total_sales) * 100) : 0,
                lossesCost: lossesTotals.total_losses_cost || 0,
                lossesQty: lossesTotals.total_losses_qty || 0,
                cashTotal: salesTotals.cash_total || 0,
                transferTotal: salesTotals.transfer_total || 0,
                inventoryValuation: stockHealth?.inventory_valuation || 0,
                totalUnits: stockHealth?.total_units || 0,
                totalCatalog: stockHealth?.total_catalog || 0,
                // QA-18 (2026-12-01): los alias SQL son out_of_stock/low_stock/optimal_stock;
                // leer stockHealth.outOfStock devolvia siempre 0 y el dashboard mostraba
                // 0 agotados / 0 stock bajo con 934 productos agotados en la base.
                outOfStock: stockHealth?.out_of_stock || 0,
                lowStock: stockHealth?.low_stock || 0,
                optimalStock: stockHealth?.optimal_stock || 0
            },
            topProducts,
            salesTrend
        });
    } catch (e) {
        logError("GET /api/dashboard/stats", e);
        res.status(500).json({ error: e.message });
    }
});

// --- NEXUS API ---
const NEXUS_TYPES = new Set(['dueño', 'empresa', 'administrador', 'almacén', 'punto_de_venta', 'vendedor']);
// TODO multi-empresa-nexus (espec FASE_EMPRESAS_SELECTOR §5): la tabla companies ya existe y
// inventories.company_id linkea cada sede a su empresa. syncNexusFromCRM aún asume UNA sola
// empresa (nexus_company_miss_chulerias, company_id=1) y cuelga todos los nodos de sede de ella.
// Mejora siguiente: un nodo 'empresa' por fila de companies y sedes/vendedores agrupados bajo
// la empresa de su inventories.company_id. NO tocar la lógica del árbol ahora.
const nexusResponse = row => {
  let parentIds = [];
  try {
    parentIds = JSON.parse(row.parent_ids || '[]');
  } catch (e) {
    parentIds = [];
  }
  if (row.parent_id && !parentIds.includes(row.parent_id)) {
    parentIds.unshift(row.parent_id);
  }
  return {
    ...row,
    companyId: row.company_id,
    parentId: row.parent_id || parentIds[0] || null,
    parentIds: parentIds,
    children: JSON.parse(row.children || '[]'),
    metrics: JSON.parse(row.metrics || '{}'),
    position: { x: row.position_x, y: row.position_y }
  };
};
const auditNexus = (nodeId, action, req, payload = {}) => db.prepare('INSERT INTO nexus_audit_log (node_id, action, actor_user_id, payload) VALUES (?, ?, ?, ?)').run(nodeId, action, req.user?.id || null, JSON.stringify(payload));
// CICLO DE VIDA 2026-09-27 (ZAFAR): quita TODAS las conexiones nodales de un nodo,
// en ambas direcciones: sus padres, sus hijos y las referencias en parent_ids/children JSON.
const detachNexusNode = (nodeId) => {
  db.prepare("UPDATE nexus_nodes SET parent_id = NULL, parent_ids = '[]', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(nodeId);
  db.prepare('UPDATE nexus_nodes SET parent_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE parent_id = ?').run(nodeId);
  for (const r of db.prepare('SELECT id, parent_ids FROM nexus_nodes WHERE parent_ids LIKE ?').all('%' + nodeId + '%')) {
    try {
      const arr = JSON.parse(r.parent_ids || '[]').filter(p => p !== nodeId);
      db.prepare('UPDATE nexus_nodes SET parent_ids = ?, parent_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(JSON.stringify(arr), arr[0] || null, r.id);
    } catch (_) {}
  }
  for (const r of db.prepare('SELECT id, children FROM nexus_nodes WHERE children LIKE ?').all('%' + nodeId + '%')) {
    try {
      const arr = JSON.parse(r.children || '[]').filter(c => c !== nodeId);
      db.prepare('UPDATE nexus_nodes SET children = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(JSON.stringify(arr), r.id);
    } catch (_) {}
  }
};
// Un nodo de usuario desconectado de todo padre queda desautorizado (misma regla del PATCH).
const deauthIfUserNodeOrphan = (nodeId) => {
  const nd = db.prepare('SELECT id, type, metrics, parent_id, parent_ids FROM nexus_nodes WHERE id = ?').get(nodeId);
  if (!nd || !['vendedor', 'administrador', 'dueño'].includes(nd.type)) return;
  let parents = [];
  try { parents = JSON.parse(nd.parent_ids || '[]'); } catch (_) {}
  if (nd.parent_id) parents.push(nd.parent_id);
  if (parents.length > 0) return;
  let uId = null;
  try { uId = JSON.parse(nd.metrics || '{}').userId; } catch (_) {}
  if (!uId && nd.id.startsWith('nexus_user_')) uId = Number(nd.id.replace('nexus_user_', ''));
  if (uId && uId !== 1) db.prepare('UPDATE users SET authorized_to_work = 0 WHERE id = ?').run(uId);
};
const syncNexusFromCRM = () => {
  const companyId = 'nexus_company_miss_chulerias';
  // CICLO DE VIDA 2026-09-27: el sync respeta los nodos eliminados (tombstones): no los resucita.
  const nxDeletedIds = new Set(db.prepare('SELECT node_id FROM nexus_deleted_nodes').all().map(r => r.node_id));
  // FIX NEXUS-DUP: consolidar nodos empresa por company_id antes de cada sync.
  // Se archivan los alias; nunca se borran físicamente y esta operación es idempotente.
  const companiesForNexus = db.prepare('SELECT id, name FROM companies WHERE archived_at IS NULL ORDER BY id').all();
  const findCompanyNodes = db.prepare("SELECT id FROM nexus_nodes WHERE company_id = ? AND type = 'empresa' AND archived_at IS NULL ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, is_manual DESC, id");
  const archiveCompanyAlias = db.prepare("UPDATE nexus_nodes SET archived_at = datetime('now','localtime'), archived_by = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND archived_at IS NULL");
  for (const company of companiesForNexus) {
    const canonicalId = Number(company.id) === 1
      ? companyId
      : `nexus_company_${String(company.name || company.id).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || company.id}`;
    const companyNodes = findCompanyNodes.all(company.id, canonicalId);
    const keeper = companyNodes.find(node => node.id === canonicalId) || companyNodes[0];
    let retainedId = canonicalId;
    if (keeper && keeper.id !== canonicalId) {
      const canonicalRow = db.prepare('SELECT archived_at FROM nexus_nodes WHERE id = ?').get(canonicalId);
      if (!canonicalRow) {
        db.prepare('UPDATE nexus_nodes SET id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(canonicalId, keeper.id);
      } else {
        retainedId = keeper.id;
      }
    }
    for (const node of companyNodes) {
      if (node.id !== retainedId && node.id !== canonicalId) archiveCompanyAlias.run(node.id);
    }
    const leftovers = db.prepare("SELECT id FROM nexus_nodes WHERE company_id = ? AND type = 'empresa' AND archived_at IS NULL AND id <> ?").all(company.id, retainedId);
    for (const node of leftovers) {
      archiveCompanyAlias.run(node.id);
      auditNexus(node.id, 'archive_duplicate_fix', { user: null }, { companyId: company.id, retainedId });
    }
    const companyStats = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM inventories i WHERE i.company_id = ?) AS sedes,
        (SELECT COUNT(DISTINCT u.id)
           FROM users u
           JOIN inventories i ON i.id = u.inventory_id
          WHERE i.company_id = ? AND COALESCE(u.is_archived, 0) = 0) AS empleados,
        (SELECT COALESCE(SUM(s.total), 0)
           FROM sales s
           JOIN inventories i ON i.id = s.inventory_id
          WHERE i.company_id = ?) AS ingresos
    `).get(company.id, company.id, company.id);
    db.prepare("UPDATE nexus_nodes SET name = ?, metrics = ?, updated_at = CURRENT_TIMESTAMP WHERE company_id = ? AND type = 'empresa' AND archived_at IS NULL")
      .run(company.name, JSON.stringify({
        sedes: Number(companyStats?.sedes || 0),
        empleados: Number(companyStats?.empleados || 0),
        ingresos: Math.round(Number(companyStats?.ingresos || 0) * 100) / 100
      }), company.id);
  }
  const upsert = db.prepare(`INSERT INTO nexus_nodes (id, company_id, type, name, status, description, metrics, parent_id, parent_ids, children, position_x, position_y, archived_at, is_manual)
      VALUES (?, ?, ?, ?, 'online', ?, ?, ?, ?, '[]', ?, ?, NULL, 0)
      ON CONFLICT(id) DO UPDATE SET company_id=excluded.company_id, type=excluded.type, name=excluded.name, status=excluded.status, description=excluded.description, metrics=excluded.metrics, parent_id=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.parent_id ELSE excluded.parent_id END, parent_ids=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.parent_ids ELSE excluded.parent_ids END, position_x=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.position_x ELSE excluded.position_x END, position_y=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.position_y ELSE excluded.position_y END, updated_at=CURRENT_TIMESTAMP`);
    // FIX NEXUS-HIERARCHY 2026-10-15: wrapper que mantiene parent_ids = [parentId] coherente.
    // El front dibuja una línea por cada elemento de parent_ids; antes quedaban restos de la
    // empresa en parent_ids de POS no manuales y dibujaba línea empresa->POS (violaba la regla).
    const runUpsert = (id, company_id, type, name, description, metrics, parent_id, position_x, position_y) => {
      const parentIds = parent_id ? [parent_id] : [];
      return upsert.run(id, company_id, type, name, description || '', JSON.stringify(metrics || {}), parent_id, JSON.stringify(parentIds), position_x, position_y);
    };
  // FIX NEXUS-DUP 2026-09-27: un nodo creado a mano (is_manual=1) conserva el parent y la posicion que eligio el usuario; el sync lo actualiza en el lugar sin duplicarlo ni re-atarlo.
  const ids = [];
  
  // 1. Dueño (Cúspide, nivel 0) - Vinculado al usuario con rol 'owner' en la DB
  const ownerUser = db.prepare("SELECT id, username, email, role, is_archived, authorized_to_work, first_login_at, last_login_at FROM users WHERE is_archived = 0 AND role = 'owner' LIMIT 1").get();
  const ownerId = ownerUser ? `nexus_user_${ownerUser.id}` : 'nexus_owner_miss_chulerias';
  const ownerHasLoggedIn = ownerUser ? Boolean(ownerUser.first_login_at || ownerUser.last_login_at) : true;
  
  runUpsert(
      ownerId,
      1,
      'dueño',
      ownerUser ? (ownerUser.username || 'Dueño') : 'Dueño · Miss Chulerías', 
      'Autoridad principal y dueño del negocio.', 
      { 
        userId: ownerUser ? ownerUser.id : null,
        username: ownerUser ? ownerUser.username : 'Dueño',
        role: 'Dueño',
        empresas: 1,
        hasLoggedIn: ownerHasLoggedIn,
        authorized_to_work: ownerUser ? ownerUser.authorized_to_work : 1
      }, 
      null, 
      380, 
      30
    );
  ids.push(ownerId);

  // 2. Empresas: cada fila canónica de companies tiene su propio nodo Nexus.
  // La empresa principal conserva su ID histórico; las demás usan el ID canónico
  // ya resuelto por company_id para no crear alias ni cruces entre empresas.
  const companyNodeIds = new Map();
  const upsertCompanyNode = db.prepare(`INSERT INTO nexus_nodes
    (id, company_id, type, name, status, description, metrics, parent_id, children, position_x, position_y, archived_at, is_manual)
    VALUES (?, ?, 'empresa', ?, 'online', ?, ?, ?, '[]', ?, ?, NULL, 0)
    ON CONFLICT(id) DO UPDATE SET company_id=excluded.company_id, type='empresa', name=excluded.name,
      status='online', description=excluded.description, metrics=excluded.metrics,
      parent_id=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.parent_id ELSE excluded.parent_id END,
      position_x=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.position_x ELSE excluded.position_x END,
      position_y=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.position_y ELSE excluded.position_y END,
      archived_at=NULL, updated_at=CURRENT_TIMESTAMP`);
  let companyIndex = 0;
  for (const company of companiesForNexus) {
    const canonicalId = Number(company.id) === 1
      ? companyId
      : `nexus_company_${String(company.name || company.id).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || company.id}`;
    const activeCompanyNode = db.prepare("SELECT id FROM nexus_nodes WHERE company_id = ? AND type = 'empresa' AND archived_at IS NULL ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, is_manual DESC, id LIMIT 1").get(company.id, canonicalId);
    const nodeId = activeCompanyNode?.id || canonicalId;
    const stats = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM inventories i WHERE i.company_id = ?) AS sedes,
        (SELECT COUNT(DISTINCT u.id) FROM users u JOIN inventories i ON i.id = u.inventory_id WHERE i.company_id = ? AND COALESCE(u.is_archived, 0) = 0) AS empleados,
        (SELECT COALESCE(SUM(s.total), 0) FROM sales s JOIN inventories i ON i.id = s.inventory_id WHERE i.company_id = ?) AS ingresos
    `).get(company.id, company.id, company.id);
    upsertCompanyNode.run(
      nodeId, company.id, company.name,
      Number(company.id) === 1 ? 'Empresa principal del CRM.' : 'Empresa operativa del CRM.',
      JSON.stringify({
        sedes: Number(stats?.sedes || 0),
        empleados: Number(stats?.empleados || 0),
        ingresos: Math.round(Number(stats?.ingresos || 0) * 100) / 100
      }),
      ownerId, 380 + companyIndex * 360, 230
    );
    companyNodeIds.set(Number(company.id), nodeId);
    ids.push(nodeId);
    companyIndex++;
  }

  // Helper para calcular métricas financieras de inventario
  const calcMetrics = (invId) => {
    try {
      const row = db.prepare(`
        SELECT 
          COALESCE(SUM(pi.quantity), 0) as stock_total,
          COALESCE(SUM(pi.quantity * COALESCE(p.cost_mx, 0)), 0) as total_cost,
          COALESCE(SUM(pi.quantity * COALESCE(p.sale_price_manual, 0)), 0) as projected_sales,
          COUNT(DISTINCT pi.product_id) as total_products
        FROM product_inventory pi
        JOIN products p ON pi.product_id = p.id
        WHERE pi.inventory_id = ?
      `).get(invId);
      
      const salesToday = db.prepare(`
        SELECT COALESCE(SUM(total), 0) as sales_today
        FROM sales
        WHERE inventory_id = ? AND date(date) = date('now')
      `).get(invId);

      return {
        productos: row?.total_products || 0,
        stockTotal: row?.stock_total || 0,
        capitalInvertido: Math.round((row?.total_cost || 0) * 100) / 100,
        ventaProyectada: Math.round((row?.projected_sales || 0) * 100) / 100,
        ventasHoy: Math.round((salesToday?.sales_today || 0) * 100) / 100
      };
    } catch (e) {
      return { productos: 0, stockTotal: 0, capitalInvertido: 0, ventaProyectada: 0, ventasHoy: 0 };
    }
  };

  // 3. Almacenes (Hijos directos de su Empresa) — TODOS los inventarios type='warehouse'.
    const inventories = db.prepare('SELECT id, name, code, type, business, company_id FROM inventories ORDER BY id').all();
    const inventoryCompanyId = (inv) => Number(inv.company_id || 1);
    const companyNodeForInventory = (inv) => companyNodeIds.get(inventoryCompanyId(inv)) || companyId;
    const warehouses = inventories.filter(i => i.type === 'warehouse');
    const firstWarehouse = warehouses[0] || inventories.find(i => i.id === 'alm') || null;
    const warehouseNodeId = firstWarehouse ? `nexus_inventory_${firstWarehouse.id}` : null;

    for (const wh of warehouses) {
      const whId = `nexus_inventory_${wh.id}`;
      if (nxDeletedIds.has(whId)) continue; // CICLO DE VIDA: eliminado por el usuario, no resucitar
      const metrics = calcMetrics(wh.id);
      runUpsert(
              whId,
              inventoryCompanyId(wh),
              'almacén',
              wh.name,
              `Almacén (${wh.code || wh.id}). Suministro y stock central.`,
              metrics,
              companyNodeForInventory(wh),
              120,
              450
            );
      ids.push(whId);
    }

  // 4. Administradores (Hijos de Empresa, nivel 2 lateral derecho)
  for (const user of db.prepare('SELECT id, username, email, role, is_banned, is_archived, authorized_to_work, first_login_at, last_login_at FROM users WHERE is_archived = 0 AND role IN (\'admin\', \'administrator\', \'administrador\') ORDER BY id').all()) {
    const id = `nexus_user_${user.id}`;
    if (nxDeletedIds.has(id)) continue; // CICLO DE VIDA: eliminado por el usuario, no resucitar
    const hasLoggedIn = Boolean(user.first_login_at || user.last_login_at);
    runUpsert(
          id,
          1,
          'administrador',
          user.username || user.email || `Admin ${user.id}`,
          'Gestión y administración operativa de la empresa.',
          { 
            userId: user.id, 
            username: user.username, 
            role: 'Administrador', 
            acceso: 'Total',
            hasLoggedIn,
            authorized_to_work: user.authorized_to_work
          },
          companyId,
          640,
          450
        );
    ids.push(id);
  }

  // 5. Puntos de Venta: se enlazan SOLO a un almacén de su misma empresa con el
  //    MISMO `business` (MCH->ALMACÉN, M&R->MR ALMACÉN). Si NO hay coincidencia
  //    inequívoca, el POS cuelga de su empresa (visible, esperando conexión MANUAL
  //    por parte del usuario). NUNCA se auto-conecta al primer almacén ni a un
  //    almacén de otra empresa: el enlace de quién abastece a quién lo decide el
  //    dueño desde Nexus.
    const warehouseNodeFor = (inv) => {
          const sameCompanyWarehouses = warehouses.filter(w => inventoryCompanyId(w) === inventoryCompanyId(inv));
          // FIX NEXUS-HIERARCHY 2026-10-15: usar el business CANÓNICO (mapa de sedes
          // M&R) y no el valor de la columna, que la importación vieja dejaba en 'MCH'
          // para las sedes M&R. Sin esto, los POS M&R no encontraban almacén M&R y
          // quedaban colgando de la empresa (violando la jerarquía de Yoe).
          const biz = businessOfInventory(inv.id);
          // Enlace automático SOLO si hay UN almacén inequívoco de la misma empresa
          // con el MISMO business. Si hay 0 o >1 candidatos, no auto-conecta: el POS
          // cuelga de su empresa y el dueño resuelve la conexión a mano en Nexus.
          const same = biz ? sameCompanyWarehouses.filter(w => businessOfInventory(w.id) === biz) : [];
          return same.length === 1 ? `nexus_inventory_${same[0].id}` : null;
        };
    let posIndex = 0;
    const posNodeIds = [];
    for (const inv of inventories.filter(i => i.type !== 'warehouse')) {
      const id = `nexus_inventory_${inv.id}`;
      if (nxDeletedIds.has(id)) continue; // CICLO DE VIDA: eliminado por el usuario, no resucitar
      posNodeIds.push(id);
      const metrics = calcMetrics(inv.id);
      const posX = 80 + posIndex * 320;
      runUpsert(
              id,
              inventoryCompanyId(inv),
              'punto_de_venta',
              inv.name,
              `Punto de venta operativo (${inv.code || inv.id}).`,
              metrics,
              warehouseNodeFor(inv),
              posX,
              780
            );
      // Actualizar coordenadas fijas si ya existía en la DB
          db.prepare('UPDATE nexus_nodes SET position_x = ?, position_y = ? WHERE id = ? AND COALESCE(is_manual,0) <> 1').run(posX, 780, id); // FIX NEXUS-DUP 2026-09-27: no pisa posicion de nodo manual (COALESCE en el WHERE)
          ids.push(id);
          posIndex++;
        }

        // 5b. REPARACIÓN: nodos de almacenes mal tipados como punto_de_venta (bug histórico)
        //     y/o con parent incorrecto — todo almacén cuelga DIRECTO de la empresa.
        for (const wh of inventories.filter(i => i.type === 'warehouse')) {
          const whId = `nexus_inventory_${wh.id}`;
          if (nxDeletedIds.has(whId)) continue; // CICLO DE VIDA: eliminado por el usuario, no reparar
          const node = db.prepare('SELECT id, type, parent_id, is_manual FROM nexus_nodes WHERE id = ?').get(whId);
          // FIX NEXUS-DUP 2026-09-27: no re-atar ni re-tipificar un nodo creado a mano (Yoe lo conecta). Solo repara espejos del sistema.
          if (node && node.is_manual !== 1) {
            const expectedParentId = companyNodeForInventory(wh);
            if (node.type !== 'almacén' || node.parent_id !== expectedParentId) {
              db.prepare("UPDATE nexus_nodes SET company_id = ?, type = 'almacén', description = ?, parent_id = ? WHERE id = ?")
                .run(inventoryCompanyId(wh), `Almacén (${wh.code || wh.id}). Suministro y stock central.`, expectedParentId, whId);
              auditNexus(whId, 'retype_almacen_fix', { user: null }, { from: node.type, to: 'almacén', parent_to: expectedParentId });
            }
          }
        }

  // 6. Vendedores (Nivel 4, Y=1100 para ubicarse debajo de los puntos de venta)
  const defaultSellerParent = posNodeIds[0] || warehouseNodeId || companyId;
  let sellerIndex = 0;
  for (const user of db.prepare('SELECT id, username, email, role, is_banned, is_archived, authorized_to_work, first_login_at, last_login_at FROM users WHERE is_archived = 0 AND role IN (\'seller\', \'vendedor\') ORDER BY id').all()) {
    const id = `nexus_user_${user.id}`;
    if (nxDeletedIds.has(id)) continue; // CICLO DE VIDA: eliminado por el usuario, no resucitar
    const posX = 80 + sellerIndex * 300;
    const hasLoggedIn = Boolean(user.first_login_at || user.last_login_at);
    runUpsert(
          id,
          1,
          'vendedor',
          user.username || user.email || `Vendedor ${user.id}`,
          'Vendedor en punto de venta.',
          { 
            userId: user.id, 
            username: user.username, 
            role: 'Vendedor', 
            ventasHoy: 0,
            hasLoggedIn,
            authorized_to_work: user.authorized_to_work
          },
          defaultSellerParent,
          posX,
          1100
        );
    // Actualizar coordenadas fijas si ya existía en la DB
    db.prepare('UPDATE nexus_nodes SET position_x = ?, position_y = ? WHERE id = ? AND COALESCE(is_manual,0) <> 1').run(posX, 1100, id); // FIX NEXUS-DUP 2026-09-27: no pisa posicion de nodo manual (COALESCE en el WHERE)
    ids.push(id);
    sellerIndex++;
  }

  const rows = db.prepare('SELECT id, parent_id FROM nexus_nodes WHERE archived_at IS NULL').all();
  // Limpiar nodos activos obsoletos que no formen parte del sync actual ni sean nodos personalizados
  const activeSyncedIds = new Set(ids);
  for (const r of rows) {
    if (r.id === 'nexus_owner_miss_chulerias' || (r.id.startsWith('nexus_user_') && !activeSyncedIds.has(r.id))) {
      db.prepare('DELETE FROM nexus_nodes WHERE id = ?').run(r.id);
    }
  }

  const updatedRows = db.prepare('SELECT id, parent_id FROM nexus_nodes WHERE archived_at IS NULL').all();
  const children = new Map(); 
  updatedRows.forEach(r => { 
    if (r.parent_id) children.set(r.parent_id, [...(children.get(r.parent_id) || []), r.id]); 
  });
  const setChildren = db.prepare('UPDATE nexus_nodes SET children = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
  for (const id of ids) setChildren.run(JSON.stringify(children.get(id) || []), id);
  return ids.length;
};

  // Helper: recalcula las métricas financieras en vivo de un nodo de sede (almacén o punto de venta)
  const refreshNexusInventoryMetrics = (inventoryId) => {
    try {
      if (!inventoryId) return;
      const nxNodeId = `nexus_inventory_${inventoryId}`;
      // CICLO DE VIDA 2026-09-27: un nodo eliminado no se resucita por un refresh de métricas.
      if (db.prepare('SELECT 1 FROM nexus_deleted_nodes WHERE node_id = ?').get(nxNodeId)) return;
      const inv = db.prepare('SELECT id, name, code, type, company_id FROM inventories WHERE id = ?').get(inventoryId);
      if (!inv) return;
      const inventoryCompanyId = Number(inv.company_id || 1);
      const companyNode = db.prepare("SELECT id FROM nexus_nodes WHERE company_id = ? AND type = 'empresa' AND archived_at IS NULL ORDER BY is_manual DESC, id LIMIT 1").get(inventoryCompanyId);
      // Jerarquía canónica Nexus: el POS cuelga SOLO del almacén de su misma
      // empresa con el MISMO business (MCH->ALMACÉN, M&R->MR ALMACÉN). Si no hay
      // coincidencia, cuelga de su empresa (parent_id=companyNode) y el enlace
      // con su almacén lo resuelve el dueño a mano. Nunca auto-conecta al primer
      // almacén ni a un almacén de otra empresa.
      // La empresa nunca es padre directo de un punto de venta. Si no existe un
      // almacén inequívoco, el POS queda sin padre hasta que el dueño lo conecte.
      let automaticParentId = inv.type === 'warehouse' ? (companyNode?.id || null) : null;
      if (inv.type !== 'warehouse') {
        const biz = (inv.business || '').trim();
        // Misma regla inequívoca que syncNexusFromCRM: enlaza al almacén solo si
        // existe UN único candidato de la misma empresa con el mismo business.
        const sameWh = biz
          ? db.prepare("SELECT id, business FROM inventories WHERE type = 'warehouse' AND company_id = ? AND TRIM(COALESCE(business, '')) = ? ORDER BY id").all(inventoryCompanyId, biz)
          : [];
        if (sameWh.length === 1) automaticParentId = `nexus_inventory_${sameWh[0].id}`;
      }
      const row = db.prepare(`
        SELECT
          COALESCE(SUM(pi.quantity), 0) as stock_total,
          COALESCE(SUM(pi.quantity * COALESCE(p.cost_mx, 0)), 0) as total_cost,
          COALESCE(SUM(pi.quantity * COALESCE(p.sale_price_manual, 0)), 0) as projected_sales,
          COUNT(DISTINCT pi.product_id) as total_products
        FROM product_inventory pi
        JOIN products p ON pi.product_id = p.id
        WHERE pi.inventory_id = ?
      `).get(inventoryId);
      const salesToday = db.prepare(`
        SELECT COALESCE(SUM(total), 0) as sales_today
        FROM sales
        WHERE inventory_id = ? AND date(date) = date('now')
      `).get(inventoryId);
      const metrics = {
        productos: row?.total_products || 0,
        stockTotal: row?.stock_total || 0,
        capitalInvertido: Math.round((row?.total_cost || 0) * 100) / 100,
        ventaProyectada: Math.round((row?.projected_sales || 0) * 100) / 100,
        ventasHoy: Math.round((salesToday?.sales_today || 0) * 100) / 100
      };
      const nodeType = inv.type === 'warehouse' ? 'almacén' : 'punto_de_venta';
      const nxExisting = db.prepare('SELECT id, is_manual FROM nexus_nodes WHERE id = ?').get(nxNodeId);
      if (nxExisting) {
        // Actualiza el espejo con la empresa real del inventario. Si el usuario no
        // personalizó su conexión, mantiene también el padre automático correcto.
        if (nxExisting.is_manual) {
          db.prepare('UPDATE nexus_nodes SET company_id = ?, name = ?, type = ?, metrics = ?, status = ? WHERE id = ?').run(
            inventoryCompanyId, inv.name, nodeType, JSON.stringify(metrics), 'online', nxNodeId
          );
        } else {
          db.prepare('UPDATE nexus_nodes SET company_id = ?, name = ?, type = ?, metrics = ?, status = ?, parent_id = ?, parent_ids = ? WHERE id = ?').run(
            inventoryCompanyId, inv.name, nodeType, JSON.stringify(metrics), 'online', automaticParentId,
            JSON.stringify(automaticParentId ? [automaticParentId] : []), nxNodeId
          );
        }
      } else {
        // El nodo nace como espejo de la misma fila de inventario y empresa.
        db.prepare(`INSERT INTO nexus_nodes (id, company_id, type, name, status, description, metrics, parent_id, parent_ids, position_x, position_y)
          VALUES (?, ?, ?, ?, 'online', ?, ?, ?, ?, 200, 450)`).run(
            nxNodeId, inventoryCompanyId, nodeType, inv.name,
            `Sede operativa (${inv.code || inv.id}).`, JSON.stringify(metrics), automaticParentId,
            JSON.stringify(automaticParentId ? [automaticParentId] : [])
          );
      }
    } catch (e) {
      console.warn('Advertencia al refrescar métricas Nexus:', e.message);
    }
  };
app.get('/api/nexus/nodes', (req, res) => {
  try {
    // FIX QA16 (2026-12-01): ?archived=1 devolvia en silencio la lista ACTIVA
    // (se comparaba contra el literal 'true'). Se normaliza el flag.
    const archived = ['true', '1', 'yes'].includes(String(req.query.archived || '').toLowerCase());
    if (!archived) {
      // Sincronizar siempre para reflejar cambios reales de usuarios, logins y estados
      syncNexusFromCRM();
    }
    // Nexus es un mapa global de la organización: empresas e inventarios comparten
    // las mismas filas canónicas que usa el selector lateral. company_id solo limita
    // la vista cuando el cliente lo solicita explícitamente.
    const companyFilter = req.query.company_id !== undefined && req.query.company_id !== '';
    const rows = companyFilter
      ? db.prepare(`SELECT * FROM nexus_nodes WHERE company_id = ? AND ${archived ? 'archived_at IS NOT NULL' : 'archived_at IS NULL'} ORDER BY position_y, position_x, name`).all(Number(req.query.company_id))
      : db.prepare(`SELECT * FROM nexus_nodes WHERE ${archived ? 'archived_at IS NOT NULL' : 'archived_at IS NULL'} ORDER BY position_y, position_x, name`).all(); 
    res.json(rows.map(nexusResponse)); 
  } catch (e) { 
    logError('GET /api/nexus/nodes', e); 
    res.status(500).json({ error: e.message }); 
  }
});
app.post('/api/nexus/nodes', checkNexusAdmin, (req, res) => {
  try {
    const b = req.body || {};
    if (!NEXUS_TYPES.has(b.type) || !String(b.name || '').trim()) {
      return res.status(400).json({ error: 'Tipo y nombre son obligatorios.' });
    }
    const cleanName = String(b.name).trim();
    const cleanType = String(b.type).toLowerCase();
    let nodeId = b.id || `node_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let bridgedInvId = null; // FIX NEXUS-DUP 2026-09-27: id del inventario creado por el puente
    
    // Si el nodo que se crea es de tipo humano (dueño, administrador, vendedor), crearlo/vincularlo en `users`
    let linkedUserId = null;
    if (['dueño', 'administrador', 'vendedor'].includes(cleanType)) {
      const userRole = cleanType === 'dueño' ? 'owner' : (cleanType === 'administrador' ? 'admin' : 'seller');
      const cleanEmail = `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'user'}@mch.local`;
      
      // Chequear si ya existe un usuario con ese username
      const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(cleanName.toLowerCase());
      if (existingUser) {
        linkedUserId = existingUser.id;
        db.prepare("UPDATE users SET role = ?, authorized_to_work = 1, is_banned = 0 WHERE id = ?").run(userRole, linkedUserId);
      } else {
        const permsObj = getDefaultPermissionsForRole(userRole);
        const userInsert = db.prepare(`
          INSERT INTO users (username, email, pin, role, can_edit, is_verified, is_banned, authorized_to_work, permissions, created_at)
          VALUES (?, ?, ?, ?, ?, 1, 0, 1, ?, datetime('now'))
        `).run(
          cleanName,
          cleanEmail,
          genRandomPin(), // FIX F4-D7 (2026-09-26): nunca el PIN debil '1234'
          userRole,
          userRole === 'seller' ? 0 : 1,
          JSON.stringify(permsObj)
        );
        linkedUserId = userInsert.lastInsertRowid;
        // FIX NEXUS-DUP 2026-09-27: el nodo adopta el id del espejo del sync (nexus_user_<id>)
        // para no duplicarse cuando syncNexusFromCRM lo vea.
        nodeId = `nexus_user_${linkedUserId}`;
      }
    }

    const metricsData = b.metrics || (linkedUserId ? { userId: linkedUserId, username: cleanName, role: cleanType } : {});
    
    // PUENTE DETERMINISTA: resolver empresa real y reutilizar su nodo Nexus activo.
    let effectiveCompanyId = Number(b.companyId || b.company_id || 1);
    let existingCompanyNode = null;
    if (cleanType === 'empresa') {
        try {
            const realCompany = ensureCompanyForNode({ type: 'empresa', name: cleanName });
            if (realCompany) effectiveCompanyId = realCompany.id;
            const canonicalId = effectiveCompanyId === 1
              ? 'nexus_company_miss_chulerias'
              : `nexus_company_${String(realCompany?.name || cleanName).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || effectiveCompanyId}`;
            existingCompanyNode = db.prepare("SELECT * FROM nexus_nodes WHERE company_id = ? AND type = 'empresa' AND archived_at IS NULL ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, is_manual DESC, id LIMIT 1").get(effectiveCompanyId, canonicalId) || null;
            nodeId = existingCompanyNode?.id || canonicalId;
        } catch (eBridge) { logError('POST /api/nexus/nodes company-bridge', eBridge); }
    }
    // Regla Yoe (14-sep) — BIDIRECCIONAL: nodo almacén/POS en Nexus → inventario real
    // en la empresa dueña del nodo (para que aparezca en el selector lateral).
    if (['almacén', 'punto_de_venta'].includes(cleanType) && !String(nodeId).startsWith('nexus_inventory_')) {
        try {
            const bridgeCompany = effectiveCompanyId || 1;
            const rawSlug = cleanName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'sede';
            let bridgeInvId = rawSlug.substring(0, 24);
            let bn = 2;
            while (db.prepare('SELECT id FROM inventories WHERE id = ?').get(bridgeInvId)) {
                bridgeInvId = `${rawSlug.substring(0, 20)}_${bn}`; bn++;
            }
            const bridgeCode = rawSlug.substring(0, 8).toUpperCase() || 'INV';
            const bridgeType = cleanType === 'almacén' ? 'warehouse' : 'kiosk';
            const compRow = db.prepare('SELECT is_default, name FROM companies WHERE id = ?').get(bridgeCompany);
            const bridgeBusiness = (compRow && !compRow.is_default) ? normalizeBusinessCode(compRow.name) : 'MCH';
            db.prepare(`INSERT INTO inventories (id, name, code, icon, color, type, company_id, business)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
                .run(bridgeInvId, cleanName, bridgeCode,
                     bridgeType === 'warehouse' ? 'ph-warehouse' : 'ph-storefront',
                     bridgeType === 'warehouse' ? '#58a6ff' : '#3fb950',
                     bridgeType, bridgeCompany, bridgeBusiness);
            bridgedInvId = bridgeInvId;
        } catch (eInvBridge) { logError('POST /api/nexus/nodes inventory-bridge', eInvBridge); }
    }
    // FIX NEXUS-DUP 2026-09-27: si el puente creo inventario, el nodo adopta el id
    // determinista nexus_inventory_<invId>. Asi syncNexusFromCRM hace upsert sobre
    // esta misma fila en vez de crear un segundo nodo atado a la empresa.
    // El nodo nace con el parent que eligio el usuario (null = suelto).
    // El nodo de inventario debe pertenecer exactamente a la misma empresa que
    // la fila canónica creada en inventories, no al valor predeterminado del lienzo.
    if (bridgedInvId) {
      nodeId = `nexus_inventory_${bridgedInvId}`;
      const bridgedInventory = db.prepare('SELECT company_id FROM inventories WHERE id = ?').get(bridgedInvId);
      if (bridgedInventory?.company_id) effectiveCompanyId = Number(bridgedInventory.company_id);
    }
    
    if (cleanType === 'empresa' && existingCompanyNode) {
      auditNexus(nodeId, 'reuse_company_node', req, { requestedName: cleanName, companyId: effectiveCompanyId });
      return res.status(200).json(nexusResponse(existingCompanyNode));
    }
    db.prepare(`
      INSERT INTO nexus_nodes (id, company_id, type, name, status, description, metrics, parent_id, children, position_x, position_y, is_manual)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      nodeId,
      effectiveCompanyId,
      cleanType,
      cleanName,
      b.status || 'online',
      b.description || '',
      JSON.stringify(metricsData),
      b.parentId || b.parent_id || null,
      JSON.stringify(b.children || []),
      Number(b.position?.x ?? b.position_x ?? 100),
      Number(b.position?.y ?? b.position_y ?? 100)
    );
    auditNexus(nodeId, 'create', req, b);
    res.status(201).json(nexusResponse(db.prepare('SELECT * FROM nexus_nodes WHERE id = ?').get(nodeId)));
  } catch (e) {
    logError('POST /api/nexus/nodes', e);
    res.status(500).json({ error: e.message });
  }
});
app.patch('/api/nexus/nodes/:id', checkNexusAdmin, (req, res) => {
  try { 
    // FIX QA16 (2026-12-01): PATCH a un id inexistente reventaba con 500
    // ("Cannot read properties of undefined (reading 'parent_id')"). Ahora 404.
    if (!db.prepare('SELECT 1 FROM nexus_nodes WHERE id = ?').get(req.params.id)) {
      return res.status(404).json({ error: 'Nodo no encontrado.' });
    }
    const b = req.body || {}; 
    const fields = []; 
    const vals = []; 
    for (const [key, col] of [['name','name'],['status','status'],['description','description'],['parentId','parent_id']]) {
      if (b[key] !== undefined) { 
        fields.push(`${col} = ?`); 
        vals.push(b[key]); 
      } 
    }
    if (b.parentIds !== undefined) {
      fields.push('parent_ids = ?');
      vals.push(JSON.stringify(b.parentIds));
      if (b.parentId === undefined) {
        fields.push('parent_id = ?');
        vals.push(b.parentIds.length > 0 ? b.parentIds[0] : null);
      }
    }
    // Una conexión modificada explícitamente desde Nexus pasa a ser manual.
    // Así syncNexusFromCRM actualiza métricas/nombres, pero no vuelve a imponer
    // el padre automático y deshace una desconexión confirmada por el usuario.
    if (b.parentId !== undefined || b.parentIds !== undefined) {
      fields.push('is_manual = 1');
    }

    // Si es un nodo de usuario (vendedor/admin) y se desconecta de todo padre -> desautorizar
    if (b.parentId !== undefined || b.parentIds !== undefined) {
      const pId = b.parentId !== undefined ? b.parentId : (b.parentIds && b.parentIds.length > 0 ? b.parentIds[0] : null);
      const targetNode = db.prepare('SELECT id, type, name, metrics FROM nexus_nodes WHERE id = ?').get(req.params.id);
      if (targetNode && ['vendedor', 'administrador', 'dueño'].includes(targetNode.type)) {
        const hasNoParents = (!pId || pId === null) && (!b.parentIds || b.parentIds.length === 0);
        let uId = null;
        try { uId = JSON.parse(targetNode.metrics || '{}').userId; } catch (_) {}
        if (!uId && targetNode.id.startsWith('nexus_user_')) uId = Number(targetNode.id.replace('nexus_user_', ''));
        
        if (uId && uId !== 1) {
          if (hasNoParents) {
            db.prepare('UPDATE users SET authorized_to_work = 0 WHERE id = ?').run(uId);
            fields.push("status = 'maintenance'");
          } else {
            db.prepare('UPDATE users SET authorized_to_work = 1 WHERE id = ?').run(uId);
            fields.push("status = 'online'");
          }
        }
      }
    }
    if (b.metrics !== undefined) { 
      fields.push('metrics = ?'); 
      vals.push(JSON.stringify(b.metrics)); 
    } 
    if (b.position) { 
      fields.push('position_x = ?', 'position_y = ?'); 
      vals.push(Number(b.position.x || 0), Number(b.position.y || 0)); 
    } 
    if (!fields.length) return res.status(400).json({ error: 'Sin cambios.' }); 
    fields.push('updated_at = CURRENT_TIMESTAMP'); 
    vals.push(req.params.id); 
    db.prepare(`UPDATE nexus_nodes SET ${fields.join(', ')} WHERE id = ?`).run(...vals); 
    auditNexus(req.params.id, 'update', req, b); 
    res.json(nexusResponse(db.prepare('SELECT * FROM nexus_nodes WHERE id = ?').get(req.params.id))); 
  } catch (e) { 
    logError('PATCH /api/nexus/nodes/:id', e); 
    res.status(500).json({ error: e.message }); 
  } 
});
app.post('/api/nexus/nodes/:id/archive', checkNexusAdmin, (req, res) => {
  try {
    const nodeId = req.params.id;
    // FIX QA16 (2026-12-01): archivar un id inexistente respondia 200 y escribia un
    // asiento en nexus_audit_log para un nodo que no existe.
    const nodePre = db.prepare('SELECT id, type, company_id FROM nexus_nodes WHERE id = ?').get(nodeId);
    if (!nodePre) {
      return res.status(404).json({ error: 'Nodo no encontrado.' });
    }
    // FIX QA16 (2026-12-01): companies.is_default vale 0 en la DB real, asi que el guard
    // "AND is_default = 0" no protegia la empresa principal. Se blinda por id/company_id.
    if (['empresa', 'company'].includes(nodePre.type) && (Number(nodePre.company_id) === 1 || nodeId === 'nexus_company_miss_chulerias')) {
      return res.status(400).json({ error: 'La empresa principal no se puede archivar.' });
    }
    db.prepare('UPDATE nexus_nodes SET archived_at = CURRENT_TIMESTAMP, archived_by = ? WHERE id = ?').run(req.user.id, nodeId);
    auditNexus(nodeId, 'archive', req);

    const node = db.prepare('SELECT id, type, name, metrics, company_id FROM nexus_nodes WHERE id = ?').get(nodeId);

    // Regla Yoe (14-sep): archivar nodo EMPRESA → la empresa desaparece del selector lateral
    // (soft-delete en companies) y todo lo de abajo queda inaccesible fuera del Nexus.
    if (node && ['empresa', 'company'].includes(node.type)) {
      const cId = node.company_id || (node.id.startsWith('nexus_company_') ? 1 : null);
      if (cId) db.prepare("UPDATE companies SET archived_at = CURRENT_TIMESTAMP WHERE id = ? AND is_default = 0").run(cId);
    }

    // Si es un nodo de usuario, desactivar autorización para trabajar en la tabla users
    if (node && ['dueño', 'administrador', 'vendedor'].includes(node.type)) {
      let uId = null;
      try {
        const parsed = JSON.parse(node.metrics || '{}');
        uId = parsed.userId;
      } catch (_) {}
      if (!uId && nodeId.startsWith('nexus_user_')) {
        uId = Number(nodeId.replace('nexus_user_', ''));
      }
      if (uId) {
        db.prepare('UPDATE users SET authorized_to_work = 0 WHERE id = ?').run(uId);
      } else if (node.name) {
        db.prepare('UPDATE users SET authorized_to_work = 0 WHERE LOWER(username) = ?').run(node.name.toLowerCase());
      }
    }

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/nexus/nodes/:id/restore', checkNexusAdmin, (req, res) => {
  try {
    const nodeId = req.params.id;
    // FIX QA16 (2026-12-01): restaurar un id inexistente respondia 200 y auditaba en falso.
    if (!db.prepare('SELECT 1 FROM nexus_nodes WHERE id = ?').get(nodeId)) {
      return res.status(404).json({ error: 'Nodo no encontrado.' });
    }
    db.prepare('UPDATE nexus_nodes SET archived_at = NULL, archived_by = NULL WHERE id = ?').run(nodeId);
    auditNexus(nodeId, 'restore', req);

    const node = db.prepare('SELECT id, type, name, metrics, company_id FROM nexus_nodes WHERE id = ?').get(nodeId);

    // Regla Yoe (14-sep): restaurar nodo EMPRESA → la empresa vuelve al selector lateral.
    if (node && ['empresa', 'company'].includes(node.type)) {
      const cId = node.company_id || (node.id.startsWith('nexus_company_') ? 1 : null);
      if (cId) db.prepare("UPDATE companies SET archived_at = NULL WHERE id = ?").run(cId);
    }

    // Si es un nodo de usuario, reactivar autorización en users
    if (node && ['dueño', 'administrador', 'vendedor'].includes(node.type)) {
      let uId = null;
      try {
        const parsed = JSON.parse(node.metrics || '{}');
        uId = parsed.userId;
      } catch (_) {}
      if (!uId && nodeId.startsWith('nexus_user_')) {
        uId = Number(nodeId.replace('nexus_user_', ''));
      }
      if (uId) {
        db.prepare('UPDATE users SET authorized_to_work = 1, is_banned = 0 WHERE id = ?').run(uId);
      } else if (node.name) {
        db.prepare('UPDATE users SET authorized_to_work = 1, is_banned = 0 WHERE LOWER(username) = ?').run(node.name.toLowerCase());
      }
    }

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// FASE 4 (2026-09-26): el borrado permanente de nodos Nexus queda reservado al dueño.
// Desviación documentada del modelo: el modelo de roles reserva el borrado al
// superadmin, pero ese rol NO existe en el código (verificado fases 3b/3c);
// checkAdmin lo permitía a admin/owner. Restricción mínima segura: solo owner.
function checkNexusAdmin(req, res, next) { // VIEW-AS: function declaration (hoisted) - las rutas /api/nexus se registran antes en el archivo
    const rr = req.user.real_role || normalizeRoleId(req.user.role);
    if (rr !== 'admin' && rr !== 'owner' && req.user.email !== ADMIN_EMAIL) {
        return res.status(403).json({ error: 'Requiere permisos de administrador.' });
    }
    next();
}
const checkNexusDelete = (req, res, next) => {
    // VIEW-AS: usa el rol REAL, no el efectivo.
    const rr = req.user.real_role || normalizeRoleId(req.user.role);
    if (rr !== 'owner' && req.user.email !== ADMIN_EMAIL) {
        return res.status(403).json({ error: 'Solo el dueño puede eliminar nodos del Nexus.' });
    }
    next();
};
app.delete('/api/nexus/nodes/:id', checkNexusDelete, (req, res) => {
  try {
    const nodeId = req.params.id;
    const node = db.prepare('SELECT * FROM nexus_nodes WHERE id = ?').get(nodeId);
    if (!node) return res.status(404).json({ error: 'Nodo no encontrado.' });
    // CICLO DE VIDA 2026-09-27: la eliminación definitiva solo procede desde el archivador.
    if (!node.archived_at) {
      return res.status(409).json({ error: 'El nodo debe archivarse antes de eliminarse definitivamente.' });
    }
    // Snapshot completo a la lista interna (registro histórico recuperable).
    db.prepare(`INSERT OR REPLACE INTO nexus_deleted_nodes (node_id, node_type, label, snapshot_json, deleted_by, previous_state)
      VALUES (?, ?, ?, ?, ?, 'archived')`).run(
        nodeId, node.type, node.name, JSON.stringify(node), req.user?.id || null
      );
    detachNexusNode(nodeId);
    db.prepare('DELETE FROM nexus_nodes WHERE id = ?').run(nodeId);
    auditNexus(nodeId, 'delete_permanent', req, { tombstone: true });

    // Regla Yoe (14-sep): eliminar nodo EMPRESA definitivamente → borrar la empresa
    // (nunca la default Miss Chulerías). Sus inventarios quedan sueltos, no accesibles.
    if (node && ['empresa', 'company'].includes(node.type)) {
      const cId = node.company_id || (node.id.startsWith('nexus_company_') ? 1 : null);
      // FIX QA16 (2026-12-01): soft-delete (archived_at) en vez de DELETE duro, para que la
      // papelera del Nexus pueda devolver la empresa junto con su nodo.
      if (cId) db.prepare("UPDATE companies SET archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP) WHERE id = ? AND id <> 1 AND COALESCE(is_default, 0) = 0").run(cId);
    }

    // Si era un nodo de usuario (no admin principal id 1), eliminarlo de users
    if (node && ['dueño', 'administrador', 'vendedor'].includes(node.type)) {
      let uId = null;
      try {
        const parsed = JSON.parse(node.metrics || '{}');
        uId = parsed.userId;
      } catch (_) {}
      if (!uId && nodeId.startsWith('nexus_user_')) {
        uId = Number(nodeId.replace('nexus_user_', ''));
      }
      // FIX QA16 (2026-12-01): antes se hacia DELETE duro del usuario y la papelera no podia
      // devolverlo. Ahora se archiva la cuenta (login ya rechaza is_archived=1 + sesion anulada)
      // y restaurar desde la papelera la reactiva.
      if (uId && uId !== 1) {
        db.prepare('UPDATE users SET is_archived = 1, authorized_to_work = 0, session_token = NULL WHERE id = ?').run(uId);
      } else if (node.name && node.name.toLowerCase() !== 'admin') {
        db.prepare('UPDATE users SET is_archived = 1, authorized_to_work = 0, session_token = NULL WHERE LOWER(username) = ? AND id != 1').run(node.name.toLowerCase());
      }
    }

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// CICLO DE VIDA NEXUS 2026-09-27: ZAFAR — quita todas las conexiones nodales del nodo.
app.post('/api/nexus/nodes/:id/detach', checkNexusAdmin, (req, res) => {
  try {
    const nodeId = req.params.id;
    const node = db.prepare('SELECT id FROM nexus_nodes WHERE id = ?').get(nodeId);
    if (!node) return res.status(404).json({ error: 'Nodo no encontrado.' });
    detachNexusNode(nodeId);
    deauthIfUserNodeOrphan(nodeId);
    auditNexus(nodeId, 'detach', req);
    res.json(nexusResponse(db.prepare('SELECT * FROM nexus_nodes WHERE id = ?').get(nodeId)));
  } catch (e) {
    logError('POST /api/nexus/nodes/:id/detach', e);
    res.status(500).json({ error: e.message });
  }
});

// CICLO DE VIDA NEXUS 2026-09-27: lista interna de nodos eliminados (solo dueño).
// No se muestra en la UI normal; es el registro histórico recuperable.
app.get('/api/nexus/deleted-nodes', checkNexusDelete, (req, res) => {
  try {
    const rows = db.prepare('SELECT node_id, node_type, label, deleted_at, deleted_by, previous_state, snapshot_json FROM nexus_deleted_nodes ORDER BY deleted_at DESC').all();
    res.json(rows);
  } catch (e) {
    logError('GET /api/nexus/deleted-nodes', e);
    res.status(500).json({ error: e.message });
  }
});

// CICLO DE VIDA NEXUS 2026-09-27: restaurar un eliminado (lo saca de la lista;
// si es de tipo sincronizado, el próximo sync lo regenerará).
app.post('/api/nexus/deleted-nodes/:id/restore', checkNexusDelete, (req, res) => {
  try {
    const nodeId = req.params.id;
    const row = db.prepare('SELECT * FROM nexus_deleted_nodes WHERE node_id = ?').get(nodeId);
    if (!row) return res.status(404).json({ error: 'No está en la lista de eliminados.' });
    // FIX QA16 (2026-12-01): restaurar solo borraba el tombstone y respondia success:true sin
    // devolver nada (el nodo y el usuario ya estaban borrados en duro). Ahora se reinserta el
    // nodo desde snapshot_json y se reactiva la cuenta/empresa asociada.
    let snapshot = null;
    try { snapshot = row.snapshot_json ? JSON.parse(row.snapshot_json) : null; } catch (_) {}
    let restored = false;
    if (snapshot && snapshot.id && !db.prepare('SELECT 1 FROM nexus_nodes WHERE id = ?').get(nodeId)) {
      db.prepare(`INSERT INTO nexus_nodes (id, company_id, type, name, status, description, metrics, parent_id, parent_ids, children, position_x, position_y, archived_at, archived_by, is_manual)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`).run(
          snapshot.id, snapshot.company_id ?? 1, snapshot.type, snapshot.name, snapshot.status || 'online',
          snapshot.description || '', snapshot.metrics || '{}', snapshot.parent_id ?? null,
          snapshot.parent_ids || '[]', snapshot.children || '[]',
          snapshot.position_x ?? 100, snapshot.position_y ?? 100, snapshot.is_manual ?? 1
        );
      restored = true;
    }
    if (snapshot && ['empresa', 'company'].includes(snapshot.type)) {
      const cId = snapshot.company_id || null;
      if (cId) db.prepare('UPDATE companies SET archived_at = NULL WHERE id = ? AND id <> 1').run(cId);
    }
    if (snapshot && ['dueño', 'administrador', 'vendedor'].includes(snapshot.type)) {
      let uId = null;
      try { uId = JSON.parse(snapshot.metrics || '{}').userId; } catch (_) {}
      if (!uId && String(nodeId).startsWith('nexus_user_')) uId = Number(String(nodeId).replace('nexus_user_', ''));
      if (uId && uId !== 1) {
        db.prepare('UPDATE users SET is_archived = 0, authorized_to_work = 1, is_banned = 0 WHERE id = ?').run(uId);
      }
    }
    db.prepare('DELETE FROM nexus_deleted_nodes WHERE node_id = ?').run(nodeId);
    auditNexus(nodeId, 'undelete', req, { via: 'deleted_nodes_restore', restored });
    res.json({ success: true, restored });
  } catch (e) {
    logError('POST /api/nexus/deleted-nodes/:id/restore', e);
    res.status(500).json({ error: e.message });
  }
});

// --- REST API ENDPOINTS ---

// Helper: Default permissions per role
const getDefaultPermissionsForRole = (role) => {
  const r = String(role || '').toLowerCase();
  if (r === 'owner' || r === 'dueño') {
    return {
      pos_sales: true,
      pos_discounts: true,
      manage_inventory: true,
      view_costs: true,
      manage_purchases: true,
      manage_transfers: true,
      manage_losses: true,
      manage_users: true,
      manage_settings: true,
      view_analytics: true,
      view_nexus: true,
      edit_nexus: true,
      audit_cash_registers: true,
      close_shifts: true,
      approve_shifts: true
    };
  }
  if (r === 'admin' || r === 'administrator' || r === 'administrador') {
    return {
      pos_sales: true,
      pos_discounts: true,
      manage_inventory: true,
      view_costs: true,
      manage_purchases: true,
      manage_transfers: true,
      manage_losses: true,
      manage_users: true,
      manage_settings: false,
      view_analytics: true,
      view_nexus: true,
      edit_nexus: true,
      audit_cash_registers: true,
      close_shifts: true,
      approve_shifts: true
    };
  }
  // Default: Vendedor / Seller
  return {
    pos_sales: true,
    pos_discounts: false,
    manage_inventory: false,
    view_costs: false,
    manage_purchases: false,
    manage_transfers: false,
    manage_losses: false,
    manage_users: false,
    manage_settings: false,
    view_analytics: false,
    view_nexus: false,
    edit_nexus: false,
    audit_cash_registers: false,
    close_shifts: true,
    approve_shifts: false
  };
};

// --- USERS MANAGEMENT ENDPOINTS ---

// FIX F4-D7 (2026-09-26): PINs debiles prohibidos al crear o cambiar PIN de usuario.
function isWeakPin(p) {
  const s = String(p == null ? '' : p).trim();
  if (s.length < 4) return true;
  if (s === '1234') return true;
  if (/^(\d)\1+$/.test(s)) return true; // 0000, 1111, ...
  return false;
}

// FIX F4-D7 (2026-09-26): genera un PIN aleatorio de 4 digitos (nunca debil).
function genRandomPin() {
  let p = String(Math.floor(1000 + Math.random() * 9000));
  if (isWeakPin(p)) p = '4321';
  return p;
}

// GET /api/users - List all users with their permissions and status
app.get('/api/users', authenticate, requireAdmin, (req, res) => { // FIX E2: antes solo authenticate
  try {
    const isOwner = req.user.role === 'owner';
    const showArchived = req.query.archived === 'true' || req.query.archived === '1';
    // FIX E2 (2026-09-20): SELECT sin pin ni last_ip
    let query = `
      SELECT id, username, email, role, can_edit, is_banned, is_verified,
             authorized_to_work, is_archived, first_login_at, last_login_at,
              two_factor_enabled, permissions, created_at,
             avatar_url, dni_number, dni_front, dni_back, phone, address
      FROM users
    `;
    const params = [];
    const whereClauses = [];
    
    if (showArchived) {
      whereClauses.push(`is_archived = 1`);
    } else {
      whereClauses.push(`(is_archived = 0 OR is_archived IS NULL)`);
    }

    if (!isOwner) {
      whereClauses.push(`role != 'owner'`);
    }

    if (whereClauses.length > 0) {
      query += ` WHERE ${whereClauses.join(' AND ')}`;
    }
    query += ` ORDER BY id ASC`;

    const users = db.prepare(query).all(...params);

    const formatted = users.map(u => {
      let parsedPerms = {};
      try {
        parsedPerms = JSON.parse(u.permissions || '{}');
      } catch (_) {}
      const defaultPerms = getDefaultPermissionsForRole(u.role);
      const isLoggedBefore = Boolean(u.first_login_at || u.last_login_at);
      return {
        ...u,
        authorized_to_work: u.authorized_to_work !== 0,
        is_archived: u.is_archived === 1,
        is_logged_before: isLoggedBefore,
        is_banned: u.is_banned === 1,
        permissions: { ...defaultPerms, ...parsedPerms }
      };
    });

    res.json(formatted);
  } catch (e) {
    logError('GET /api/users', e);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/users/:id - Get single user details
app.get('/api/users/:id', authenticate, requireAdmin, (req, res) => { // FIX E2
  try {
    // FIX F4-D5 (2026-09-26): el PIN nunca se expone en respuestas JSON.
    const user = db.prepare(`
      SELECT id, username, email, role, can_edit, is_banned, is_verified, 
             authorized_to_work, two_factor_enabled, permissions, created_at, last_ip,
             avatar_url, dni_number, dni_front, dni_back, phone, address
      FROM users 
      WHERE id = ?
    `).get(req.params.id);

    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

    let parsedPerms = {};
    try {
      parsedPerms = JSON.parse(user.permissions || '{}');
    } catch (_) {}

    res.json({
      ...user,
      authorized_to_work: user.authorized_to_work !== 0,
      is_banned: user.is_banned === 1,
      permissions: { ...getDefaultPermissionsForRole(user.role), ...parsedPerms }
    });
  } catch (e) {
    logError('GET /api/users/:id', e);
    res.status(500).json({ error: e.message });
  }
});

// POST /api/users - Create a new user and sync with Nexus node if seller/admin
app.post('/api/users', checkAdmin, (req, res) => {
  try {
    const { username, email, pin, role, authorized_to_work, two_factor_enabled, permissions, dni_number, phone, address, dni_front, dni_back, avatar_url, inventory_id } = req.body || {};
    if (!username || !String(username).trim()) {
      return res.status(400).json({ error: 'El nombre de usuario es requerido.' });
    }

    const cleanUsername = String(username).trim();
    const cleanEmail = email ? String(email).trim() : `${cleanUsername.toLowerCase().replace(/\s+/g, '')}@mch.local`;
    const cleanRole = ['owner', 'dueño'].includes(String(role).toLowerCase()) 
      ? 'owner' 
      : ['admin', 'administrador'].includes(String(role).toLowerCase()) 
        ? 'admin' 
        : 'seller';

    // FIX F4-D1 (2026-09-26): un admin solo puede crear vendedores; solo el dueño
    // (o ADMIN_EMAIL) puede crear administradores o dueños.
    const creatorIsOwner = req.user && (req.user.role === 'owner' || req.user.email === ADMIN_EMAIL);
    if (!creatorIsOwner && (cleanRole === 'admin' || cleanRole === 'owner')) {
      return res.status(403).json({ error: 'No tienes permiso para crear usuarios con ese rol. Solo el Dueño puede crear administradores.' });
    }

    // Regla del negocio: toda persona se registra con su carnet de identidad y su foto.
    const hasCarnetPhoto = (v) => typeof v === 'string' && v.trim().length > 0 && !/^null$/i.test(v.trim());
    if (!hasCarnetPhoto(dni_front)) {
      return res.status(400).json({ error: 'La foto del carnet de identidad es obligatoria para registrar a la persona.' });
    }
    if (!dni_number || !String(dni_number).trim()) {
      return res.status(400).json({ error: 'El número de carnet de identidad es obligatorio.' });
    }

    // Verificar si ya existe un usuario con ese nombre o email (incluyendo archivados)
    const existing = db.prepare('SELECT id, is_archived, username, email FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?').get(cleanUsername.toLowerCase(), cleanEmail.toLowerCase());
    if (existing) {
      if (existing.is_archived === 1) {
        return res.status(409).json({ 
          error: `El usuario o correo "${existing.email}" se encuentra archivado. Puedes desarchivarlo desde la sección de Archivados.`,
          isArchived: true,
          userId: existing.id
        });
      }
      return res.status(400).json({ error: 'Ya existe un usuario con ese nombre o email.' });
    }

    // FIX F4-D7 (2026-09-26): el PIN inicial es obligatorio y nunca el débil '1234'.
    const cleanPin = (pin === undefined || pin === null) ? '' : String(pin).trim();
    if (!cleanPin) {
      return res.status(400).json({ error: 'Debes asignar un PIN inicial al usuario.' });
    }
    if (isWeakPin(cleanPin)) {
      return res.status(400).json({ error: 'El PIN es demasiado débil. Elegí uno distinto de 1234.' });
    }

    const permsObj = permissions || getDefaultPermissionsForRole(cleanRole);
    const authToWork = authorized_to_work === false ? 0 : 1;
    const twoFactorVal = two_factor_enabled ? 1 : 0;

    // FIX 2026-11-30: asignar un inventory_id REAL al crear el usuario.
    // Antes se omitía y la tabla aplicaba el DEFAULT 'alm' (ID inexistente:
    // el almacén real es 'almacen'), dejando al usuario huérfano y sus gastos
    // fuera de los informes por negocio.
    let newUserInventory = inventory_id || '';
    if (!newUserInventory) {
      try {
        const wh = db.prepare("SELECT id FROM inventories WHERE type = 'warehouse' ORDER BY CASE business WHEN 'MCH' THEN 0 ELSE 1 END, id LIMIT 1").get();
        newUserInventory = wh ? wh.id : '';
      } catch (_) { newUserInventory = ''; }
    }

    const info = db.prepare(`
      INSERT INTO users (username, email, pin, role, can_edit, is_verified, is_banned, is_archived, authorized_to_work, two_factor_enabled, permissions, dni_number, phone, address, dni_front, dni_back, avatar_url, inventory_id, first_login_at, last_login_at, created_at) 
      VALUES (?, ?, ?, ?, ?, 1, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, datetime('now'))
    `).run(
      cleanUsername, 
      cleanEmail, 
      cleanPin, 
      cleanRole, 
      cleanRole === 'admin' || cleanRole === 'owner' ? 1 : 0, 
      authToWork,
      twoFactorVal,
      JSON.stringify(permsObj),
      dni_number || null,
      phone || null,
      address || null,
      dni_front || null,
      dni_back || null,
      avatar_url || null,
      newUserInventory || null
    );

    const newUserId = info.lastInsertRowid;

    // Crear nodo correspondiente en Nexus si es admin o vendedor
    try {
      const nexusId = `nexus_user_${newUserId}`;
      const nodeType = cleanRole === 'owner' ? 'dueño' : cleanRole === 'admin' ? 'administrador' : 'vendedor';
      const defaultParent = cleanRole === 'admin' 
        ? 'nexus_company_miss_chulerias' 
        : 'nexus_inventory_mch1';

      db.prepare(`
        INSERT OR REPLACE INTO nexus_nodes (id, company_id, type, name, status, description, metrics, parent_id, position_x, position_y)
        VALUES (?, 1, ?, ?, 'online', ?, ?, ?, ?, ?)
      `).run(
        nexusId,
        nodeType,
        cleanUsername,
        cleanRole === 'admin' ? 'Administrador del sistema.' : 'Personal de ventas.',
        JSON.stringify({ userId: newUserId, username: cleanUsername, role: cleanRole }),
        defaultParent,
        cleanRole === 'admin' ? 640 : 120,
        cleanRole === 'admin' ? 450 : 920
      );
    } catch (nexusErr) {
      console.warn('Advertencia al sincronizar nodo Nexus para nuevo usuario:', nexusErr.message);
    }

    res.status(201).json({
      id: newUserId,
      username: cleanUsername,
      email: cleanEmail,
      role: cleanRole,
      authorized_to_work: authToWork === 1,
      dni_number: dni_number || null,
      phone: phone || null,
      address: address || null,
      dni_front: dni_front || null,
      dni_back: dni_back || null,
      avatar_url: avatar_url || null,
      permissions: permsObj
    });
  } catch (e) {
    logError('POST /api/users', e);
    res.status(500).json({ error: e.message });
  }
});

// PATCH /api/users/:id - Update user details, permissions, pin and authorization
app.patch('/api/users/:id', checkAdmin, (req, res) => {
  try {
    const userId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!existing) return res.status(404).json({ error: 'Usuario no encontrado' });

    const b = req.body || {};
    const fields = [];
    const vals = [];

    // Regla del negocio: el carnet con foto no se puede borrar ni quedar vacío.
    const hasCarnetPhotoPatch = (v) => typeof v === 'string' && v.trim().length > 0 && !/^null$/i.test(v.trim());
    if (b.dni_front !== undefined && !hasCarnetPhotoPatch(b.dni_front) && hasCarnetPhotoPatch(existing.dni_front)) {
      return res.status(400).json({ error: 'No se puede borrar la foto del carnet de identidad.' });
    }

    if (b.username !== undefined && String(b.username).trim()) {
      fields.push('username = ?');
      vals.push(String(b.username).trim());
    }
    if (b.email !== undefined) {
      fields.push('email = ?');
      vals.push(String(b.email).trim());
    }
    if (b.pin !== undefined && String(b.pin).trim()) {
      // FIX F4-D7 (2026-09-26): no permitir resetear a un PIN débil.
      if (isWeakPin(b.pin)) {
        return res.status(400).json({ error: 'El PIN es demasiado débil. Elegí uno distinto de 1234.' });
      }
      fields.push('pin = ?');
      vals.push(String(b.pin).trim());
    }
    if (b.role !== undefined) {
      const cleanRole = ['owner', 'dueño'].includes(String(b.role).toLowerCase()) 
        ? 'owner' 
        : ['admin', 'administrador'].includes(String(b.role).toLowerCase()) 
          ? 'admin' 
          : 'seller';
      // FIX F4-D1 (2026-09-26): un admin no puede promover a nadie a admin/owner.
      const editorIsOwner = req.user && (req.user.role === 'owner' || req.user.email === ADMIN_EMAIL);
      if (!editorIsOwner && (cleanRole === 'admin' || cleanRole === 'owner')) {
        return res.status(403).json({ error: 'No tienes permiso para asignar ese rol. Solo el Dueño puede crear administradores.' });
      }
      fields.push('role = ?');
      vals.push(cleanRole);
      fields.push('can_edit = ?');
      vals.push(cleanRole === 'seller' ? 0 : 1);
    }
    if (b.authorized_to_work !== undefined) {
      fields.push('authorized_to_work = ?');
      vals.push(b.authorized_to_work ? 1 : 0);
    }
    if (b.is_archived !== undefined) {
      fields.push('is_archived = ?');
      vals.push(b.is_archived ? 1 : 0);
      if (b.is_archived) {
        // Al archivar, revocar sesión activa y resetear histórico para cuando vuelva
        fields.push('session_token = NULL');
        fields.push('authorized_to_work = 0');
        fields.push('first_login_at = NULL');
        fields.push('last_login_at = NULL');
      } else {
        // Al desarchivar, resetear fecha de login para que quede en espera (blanco y negro)
        // hasta que el usuario vuelva a loguearse por primera vez tras su reactivación
        fields.push('first_login_at = NULL');
        fields.push('last_login_at = NULL');
        fields.push('authorized_to_work = 1');
      }
    }
    if (b.two_factor_enabled !== undefined) {
      fields.push('two_factor_enabled = ?');
      vals.push(b.two_factor_enabled ? 1 : 0);
    }
    if (b.is_banned !== undefined) {
      fields.push('is_banned = ?');
      vals.push(b.is_banned ? 1 : 0);
    }
    if (b.dni_number !== undefined) {
      fields.push('dni_number = ?');
      vals.push(b.dni_number);
    }
    if (b.phone !== undefined) {
      fields.push('phone = ?');
      vals.push(b.phone);
    }
    if (b.address !== undefined) {
      fields.push('address = ?');
      vals.push(b.address);
    }
    if (b.dni_front !== undefined) {
      fields.push('dni_front = ?');
      vals.push(b.dni_front);
    }
    if (b.dni_back !== undefined) {
      fields.push('dni_back = ?');
      vals.push(b.dni_back);
    }
    if (b.avatar_url !== undefined) {
      fields.push('avatar_url = ?');
      vals.push(b.avatar_url);
    }
    if (b.permissions !== undefined) {
      fields.push('permissions = ?');
      vals.push(JSON.stringify(b.permissions));
    }

    if (fields.length > 0) {
      vals.push(userId);
      db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
    }

    // Actualizar nodo Nexus en tiempo real: nombre, tipo, estado y padre
    const nexusId = `nexus_user_${userId}`;
    const finalRole = (fields.some(f => f.startsWith('role =')) && vals.length > 0)
      ? (['owner', 'dueño'].includes(String(req.body.role || '').toLowerCase()) ? 'owner'
          : ['admin', 'administrador'].includes(String(req.body.role || '').toLowerCase()) ? 'admin' : 'seller')
      : existing.role;
    // Estado desde authorized_to_work / is_banned
    const authStatus = (b.authorized_to_work !== undefined ? (b.authorized_to_work ? 1 : 0) : existing.authorized_to_work);
    const banned = b.is_banned !== undefined ? (b.is_banned ? 1 : 0) : existing.is_banned;
    const nodeStatus = banned === 1 ? 'maintenance' : (authStatus === 0 ? 'warning' : 'online');
    const nodeType = finalRole === 'owner' ? 'dueño' : finalRole === 'admin' ? 'administrador' : 'vendedor';
    const nodeParent = finalRole === 'owner' ? null : (finalRole === 'admin' ? 'nexus_company_miss_chulerias' : 'nexus_inventory_mch1');
    const newName = b.username !== undefined ? String(b.username).trim() : existing.username;
    try {
      const hasLoggedIn = Boolean(existing.first_login_at || existing.last_login_at);
      db.prepare(`
        INSERT INTO nexus_nodes (id, company_id, type, name, status, description, metrics, parent_id, position_x, position_y)
        VALUES (?, 1, ?, ?, ?, ?, ?, ?, 120, 920)
        ON CONFLICT(id) DO UPDATE SET type=excluded.type, name=excluded.name, status=excluded.status, description=excluded.description, metrics=excluded.metrics, parent_id=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.parent_id ELSE excluded.parent_id END, position_x=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.position_x ELSE excluded.position_x END, position_y=CASE WHEN nexus_nodes.is_manual=1 THEN nexus_nodes.position_y ELSE excluded.position_y END, updated_at=CURRENT_TIMESTAMP
      `).run(
        nexusId, nodeType, newName, nodeStatus,
        finalRole === 'owner' ? 'Autoridad principal y dueño del negocio.' : (finalRole === 'admin' ? 'Administrador de sistema.' : 'Vendedor de punto de venta.'),
        JSON.stringify({ userId, username: newName, role: finalRole, hasLoggedIn, authorized_to_work: authStatus }),
        nodeParent
      );
      if (finalRole === 'owner') {
        db.prepare("UPDATE nexus_nodes SET parent_id = ? WHERE id = 'nexus_company_miss_chulerias'").run(nexusId);
      }
    } catch (nexusErr) {
      console.warn('Advertencia al sincronizar nodo Nexus en edición:', nexusErr.message);
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    let parsedPerms = {};
    try {
      parsedPerms = JSON.parse(updated.permissions || '{}');
    } catch (_) {}

    const { pin: _pin, otp_code: _otp, otp_expires: _otpe, session_token: _st, trusted_devices: _td, last_ip: _lip, ...safeUser } = updated;
    // FIX BUG-03 2026-09-26: no exponer session_token/otp/trusted_devices/last_ip en la respuesta
    res.json({
      ...safeUser,
      pin: _pin ? '****' : '',
      authorized_to_work: updated.authorized_to_work !== 0,
      is_banned: updated.is_banned === 1,
      permissions: { ...getDefaultPermissionsForRole(updated.role), ...parsedPerms }
    });
  } catch (e) {
    logError('PATCH /api/users/:id', e);
    res.status(500).json({ error: e.message });
  }
});

// Multer Storage for User Documents and Avatars (15MB limit)
const userMediaStorage = multer.memoryStorage();
const userMediaUpload = multer({
    storage: userMediaStorage,
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/')) {
            cb(null, true);
        } else {
            cb(new Error('Solo se permiten archivos de imagen'), false);
        }
    }
});

// Endpoint de subida de imágenes para usuarios (Avatar y Carnet de Identidad Frente/Dorso)
app.post('/api/users/upload-media', authenticate, userMediaUpload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No se subió ningún archivo' });
        }

        const uploadDir = path.join(__dirname, 'uploads', 'users');
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

        const type = req.body.type || 'media'; // 'avatar', 'dni_front', 'dni_back'
        const baseName = `usr_${type}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const mainFilename = `${baseName}_orig.jpg`;
        const medFilename = `${baseName}_med.jpg`;
        const smFilename = `${baseName}_sm.jpg`;
        const thumbFilename = `${baseName}_thumb.jpg`;

        // Generar variantes adaptativas con sharp respetando sin enlargar y topes máximos reales
        if (type === 'avatar') {
            // Original / Alta resolución para avatar (Máximo 500x500 sin agrandar fotos menores)
            await sharp(req.file.buffer)
                .resize(500, 500, { fit: 'cover', withoutEnlargement: true })
                .jpeg({ quality: 85, progressive: true, mozjpeg: true })
                .toFile(path.join(uploadDir, mainFilename));

            // Medium (300x300)
            await sharp(req.file.buffer)
                .resize(300, 300, { fit: 'cover', withoutEnlargement: true })
                .jpeg({ quality: 80, progressive: true, mozjpeg: true })
                .toFile(path.join(uploadDir, medFilename));

            // Small (150x150 para conexiones móviles)
            await sharp(req.file.buffer)
                .resize(150, 150, { fit: 'cover', withoutEnlargement: true })
                .jpeg({ quality: 75, progressive: true, mozjpeg: true })
                .toFile(path.join(uploadDir, smFilename));

            // Thumbnail (64x64 para headers, listas y avatares pequeños)
            await sharp(req.file.buffer)
                .resize(64, 64, { fit: 'cover', withoutEnlargement: true })
                .jpeg({ quality: 70, progressive: true })
                .toFile(path.join(uploadDir, thumbFilename));
        } else {
            // Documento de Carnet de Identidad (Máximo 1600x1600 para alta nitidez legible en pantalla sin megas innecesarios)
            await sharp(req.file.buffer)
                .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 85, progressive: true, mozjpeg: true })
                .toFile(path.join(uploadDir, mainFilename));

            await sharp(req.file.buffer)
                .resize(1000, 1000, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 80, progressive: true, mozjpeg: true })
                .toFile(path.join(uploadDir, medFilename));

            await sharp(req.file.buffer)
                .resize(600, 600, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 75, progressive: true, mozjpeg: true })
                .toFile(path.join(uploadDir, smFilename));

            await sharp(req.file.buffer)
                .resize(150, 150, { fit: 'cover', withoutEnlargement: true })
                .jpeg({ quality: 70, progressive: true })
                .toFile(path.join(uploadDir, thumbFilename));
        }

        const publicUrl = `/uploads/users/${mainFilename}`;
        res.json({ 
            success: true, 
            url: publicUrl,
            versions: {
                original: `/uploads/users/${mainFilename}`,
                medium: `/uploads/users/${medFilename}`,
                small: `/uploads/users/${smFilename}`,
                thumbnail: `/uploads/users/${thumbFilename}`
            }
        });
    } catch (e) {
        logError('POST /api/users/upload-media', e);
        res.status(500).json({ error: e.message });
    }
});

// Actualizar perfil propio (Avatar o PIN/Contraseña o 2FA)
app.patch('/api/users/profile/me', authenticate, (req, res) => {
    try {
        const userId = req.user.id;
        const { avatar_url, pin, phone, address, two_factor_enabled } = req.body || {};
        const fields = [];
        const vals = [];

        if (avatar_url !== undefined) {
            fields.push('avatar_url = ?');
            vals.push(avatar_url);
        }
        if (pin !== undefined && String(pin).trim()) {
            // FIX F4-D8 (2026-09-26): cambiar el PIN propio exige verificar el PIN actual.
            const currentPin = String((req.body || {}).current_pin || '').trim();
            const stored = db.prepare('SELECT pin FROM users WHERE id = ?').get(userId);
            if (!currentPin || !stored || currentPin !== String(stored.pin || '').trim()) {
                return res.status(401).json({ error: 'Para cambiar tu PIN debes ingresar tu PIN actual.' });
            }
            // FIX F4-D7 (2026-09-26): el nuevo PIN no puede ser débil.
            if (isWeakPin(pin)) {
                return res.status(400).json({ error: 'El PIN es demasiado débil. Elegí uno distinto de 1234.' });
            }
            fields.push('pin = ?');
            vals.push(String(pin).trim());
        }
        if (phone !== undefined) {
            fields.push('phone = ?');
            vals.push(phone);
        }
        if (address !== undefined) {
            fields.push('address = ?');
            vals.push(address);
        }
        if (two_factor_enabled !== undefined) {
            fields.push('two_factor_enabled = ?');
            vals.push(two_factor_enabled ? 1 : 0);
        }

        if (fields.length > 0) {
            vals.push(userId);
            db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
        }

        const updated = db.prepare('SELECT id, username, email, role, avatar_url, phone, address, two_factor_enabled, created_at FROM users WHERE id = ?').get(userId);
        res.json({ success: true, user: updated });
    } catch (e) {
        logError('PATCH /api/users/profile/me', e);
        res.status(500).json({ error: e.message });
    }
});

// DELETE /api/users/:id - Delete user (Archivar por defecto o Hard Delete si force=true)
app.delete('/api/users/:id', checkAdmin, (req, res) => {
  try {
    const userId = Number(req.params.id);
    const forceDelete = req.query.force === 'true' || req.query.force === '1';

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    if (user.role === 'owner' || user.email === ADMIN_EMAIL) {
      return res.status(400).json({ error: 'No se puede eliminar ni archivar la cuenta del Dueño principal.' });
    }

    if (forceDelete) {
      // Hard delete permanente: reasignar datos históricos al dueño para no violar FK y preservar estadísticas
      const owner = db.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").get();
      const fallbackOwnerId = owner ? owner.id : 4;

      db.pragma('foreign_keys = OFF');
      for (const t of ['sales_sessions', 'expenses', 'sales', 'purchases', 'losses', 'notifications', 'wage_payments']) {
        try {
          db.prepare(`UPDATE ${t} SET user_id = ? WHERE user_id = ?`).run(fallbackOwnerId, userId);
        } catch (_) {}
      }
      db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      db.pragma('foreign_keys = ON');

      // Remover nodo Nexus
      try {
        db.prepare('DELETE FROM nexus_nodes WHERE id = ?').run(`nexus_user_${userId}`);
      } catch (_) {}

      return res.json({ success: true, message: 'Usuario y credenciales eliminados permanentemente del sistema.' });
    }

    // Soft delete: Archivar
    db.prepare(`
      UPDATE users 
      SET is_archived = 1, authorized_to_work = 0, session_token = NULL 
      WHERE id = ?
    `).run(userId);
    
    // Archivar / marcar nodo Nexus como archivado/offline
    try {
      db.prepare("UPDATE nexus_nodes SET status = 'maintenance' WHERE id = ?").run(`nexus_user_${userId}`);
    } catch (_) {}

    res.json({ success: true, message: 'Usuario archivado correctamente. Toda su data histórica e informes se conservan intactos.' });
  } catch (e) {
    logError('DELETE /api/users/:id', e);
    res.status(500).json({ error: e.message });
  }
});

// 1. Get All Inventories (Sedes)
// Fase Empresas: filtros ?company_id=N (solo esa empresa) y ?only_with_company=1
// (excluye inventarios huérfanos sin empresa — regla de negocio del árbol, espec §4).
app.get('/api/inventories', authenticate, (req, res) => {
    try {
        const companyId = req.query.company_id;
        const onlyWithCompany = req.query.only_with_company === '1' || req.query.only_with_company === 'true';
        let inventories;
        if (companyId !== undefined && companyId !== null && String(companyId) !== '') {
            inventories = db.prepare("SELECT * FROM inventories WHERE company_id = ? ORDER BY id").all(Number(companyId));
        } else if (onlyWithCompany) {
            inventories = db.prepare("SELECT * FROM inventories WHERE company_id IS NOT NULL ORDER BY id").all();
        } else {
            inventories = db.prepare("SELECT * FROM inventories ORDER BY id").all();
        }
        res.json(inventories);
    } catch (e) {
        logError("GET /api/inventories", e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================
// Migración: companies.archived_at (soft-delete desde Nexus — regla Yoe 14-sep)
try {
    const cCols = db.prepare("PRAGMA table_info(companies)").all().map(c => c.name);
    if (!cCols.includes('archived_at')) {
        db.exec("ALTER TABLE companies ADD COLUMN archived_at TEXT DEFAULT NULL");
        console.log("Migración Fase Empresas: columna companies.archived_at agregada");
    }
} catch (e) { console.warn("Migración companies.archived_at:", e.message); }

// ENDPOINTS EMPRESAS (Fase Empresas Selector)
// Regla Yoe (espec §3): NO EXISTE DELETE /api/companies/:id — prohibido en el selector.
// La eliminación futura será "Reset selectivo" en Configuración.
// ============================================

// Listar empresas + conteo de inventarios de cada una
app.get('/api/companies', authenticate, (req, res) => {
    try {
        const companies = db.prepare(`
            SELECT c.id, c.name, c.logo, c.is_default, c.created_at,
                   COUNT(i.id) AS inventories_count
            FROM companies c
            LEFT JOIN inventories i ON i.company_id = c.id AND i.company_id IS NOT NULL
            WHERE c.archived_at IS NULL
            GROUP BY c.id
            ORDER BY c.is_default DESC, c.id ASC
        `).all();
        res.json(companies);
    } catch (e) {
        logError("GET /api/companies", e);
        res.status(500).json({ error: e.message });
    }
});

// Crear empresa { name } (logo va aparte, vía PUT /:id/logo)
app.post('/api/companies', authenticate, requireEditor, (req, res) => {
    try {
        const name = String((req.body || {}).name || '').trim();
        if (!name) return res.status(400).json({ error: 'El nombre de la empresa es requerido' });
        const info = db.prepare(`INSERT INTO companies (name, logo, is_default, created_at)
                                 VALUES (?, NULL, 0, datetime('now'))`).run(name);
        const created = db.prepare('SELECT * FROM companies WHERE id = ?').get(info.lastInsertRowid);

        // BIDIRECCIONAL: crear empresa en el selector crea su nodo espejo en Nexus,
        // pero SIN relaciones. La propiedad existe en ambas interfaces; la relación
        // con Dueño u otro nodo solo nace cuando el usuario dibuja la conexión.
        try {
            const canonicalId = Number(created.id) === 1
                ? 'nexus_company_miss_chulerias'
                : `nexus_company_${String(created.name || created.id).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || created.id}`;
            const existingNode = db.prepare("SELECT * FROM nexus_nodes WHERE company_id = ? AND type = 'empresa' AND archived_at IS NULL ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, is_manual DESC, id LIMIT 1").get(created.id, canonicalId);
            if (!existingNode) {
                db.prepare(`INSERT INTO nexus_nodes (id, company_id, type, name, status, description, metrics, parent_id, parent_ids, children, position_x, position_y, is_manual)
                            VALUES (?, ?, 'empresa', ?, 'online', ?, ?, NULL, '[]', '[]', ?, ?, 1)`)
                    .run(canonicalId, created.id, created.name,
                         'Entidad principal del sistema. Gestión corporativa y dirección estratégica.',
                         JSON.stringify({ sedes: 0, empleados: 0, ingresos: 0 }),
                         1650 + Math.floor(Math.random() * 200), 250 + Math.floor(Math.random() * 200));
                auditNexus(canonicalId, 'create_from_selector', req, { companyId: created.id, detached: true });
            } else {
                auditNexus(existingNode.id, 'reuse_company_node', req, { companyId: created.id });
            }
        } catch (nexusErr) {
            logError("POST /api/companies (sincro Nexus)", nexusErr);
        }

        res.status(201).json(created);
    } catch (e) {
        logError("POST /api/companies", e);
        res.status(500).json({ error: e.message });
    }
});

// Renombrar / cambiar logo directo { name?, logo? }
app.put('/api/companies/:id', authenticate, requireEditor, (req, res) => {
    try {
        const existing = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Empresa no encontrada' });
        const { name, logo } = req.body || {};
        const newName = name !== undefined && String(name).trim() !== '' ? String(name).trim() : existing.name;
        const newLogo = logo !== undefined ? logo : existing.logo;
        db.prepare('UPDATE companies SET name = ?, logo = ? WHERE id = ?').run(newName, newLogo, existing.id);
        res.json(db.prepare('SELECT * FROM companies WHERE id = ?').get(existing.id));
    } catch (e) {
        logError("PUT /api/companies/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// Logo de empresa: base64 dataURL → archivo en uploads/companies/ (campo logo = ruta pública)
app.put('/api/companies/:id/logo', authenticate, requireEditor, (req, res) => {
    try {
        const existing = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Empresa no encontrada' });
        const dataUrl = String((req.body || {}).logo || (req.body || {}).image || '');
        const m = dataUrl.match(/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,(.+)$/s);
        if (!m) return res.status(400).json({ error: 'Se espera un dataURL base64 de imagen (data:image/...;base64,...)' });
        const ext = m[1] === 'jpeg' ? 'jpg' : (m[1] === 'svg+xml' ? 'svg' : m[1]);
        const buf = Buffer.from(m[2], 'base64');
        const companiesDir = path.join(uploadDir, 'companies');
        if (!fs.existsSync(companiesDir)) fs.mkdirSync(companiesDir, { recursive: true });
        const filename = `company_${existing.id}_${Date.now()}.${ext}`;
        fs.writeFileSync(path.join(companiesDir, filename), buf);
        const publicPath = `/uploads/companies/${filename}`;
        db.prepare('UPDATE companies SET logo = ? WHERE id = ?').run(publicPath, existing.id);
        res.json(db.prepare('SELECT * FROM companies WHERE id = ?').get(existing.id));
    } catch (e) {
        logError("PUT /api/companies/:id/logo", e);
        res.status(500).json({ error: e.message });
    }
});

// 1.b Create Inventory (Fase Empresas: linkeado a empresa — espec §4)
// Body: { name, type, company_id? }. Sin company_id → empresa default (Miss Chulerías).
app.post('/api/inventories', authenticate, requireEditor, (req, res) => {
    try {
        const { name, type, company_id } = req.body || {};
        const cleanName = String(name || '').trim();
        if (!cleanName) return res.status(400).json({ error: 'Nombre es requerido' });

        // Resolver empresa: explícita → validar. Sin company_id → SUELTO (company_id NULL).
                // Yoe (10-sep v2): un inventario suelto es válido y no responde a ninguna empresa;
                // si el dueño luego crea empresas, puede linkearlo (futuro: acción 'linkear').
                let companyId = null;
                if (company_id !== undefined && company_id !== null && String(company_id) !== '') {
                    const c = db.prepare('SELECT id FROM companies WHERE id = ?').get(Number(company_id));
                    if (!c) return res.status(400).json({ error: `Empresa ${company_id} no existe` });
                    companyId = c.id;
                }

        // ID único tipo slug (mismo criterio que imports MNX)
        const raw = cleanName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'inventario';
        let invId = raw.substring(0, 24);
        let n = 2;
        while (db.prepare('SELECT id FROM inventories WHERE id = ?').get(invId)) {
            invId = `${raw.substring(0, 20)}_${n}`; n++;
        }
        const code = raw.substring(0, 8).toUpperCase() || 'INV';
        const invType = (type === 'warehouse' || type === 'kiosk') ? type : 'kiosk';

        // PUENTE DETERMINISTA: business se deriva de la empresa dueña (default → MCH,
        // empresas nuevas → código propio ej: Leo → LEO). Así sus ventas/salarios/cierres
        // quedan separados por empresa sin pasos manuales.
        let invBusiness = 'MCH';
        if (companyId) {
            const comp = db.prepare('SELECT is_default, name FROM companies WHERE id = ?').get(companyId);
            if (comp && !comp.is_default) invBusiness = normalizeBusinessCode(comp.name);
        }

        db.prepare(`INSERT INTO inventories (id, name, code, icon, color, type, company_id, business)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(invId, cleanName, code,
                invType === 'warehouse' ? 'ph-warehouse' : 'ph-storefront',
                invType === 'warehouse' ? '#58a6ff' : '#3fb950',
                invType, companyId, invBusiness);

        // Regla Yoe (14-sep) — BIDIRECCIONAL: inventario creado desde el selector → nodo
        // Nexus colgando de la empresa dueña (empresa→almacén central→POS según el árbol).
        try {
            const nodeType = invType === 'warehouse' ? 'almacén' : 'punto_de_venta';
            const nodeId = `nexus_inventory_${invId}`;
            // Padre: si es almacén → nodo empresa; si es POS → primer almacén de la empresa.
            let parentId = null;
            if (companyId) {
                const compNode = db.prepare("SELECT id FROM nexus_nodes WHERE company_id = ? AND type = 'empresa' AND archived_at IS NULL LIMIT 1").get(companyId);
                if (invType === 'warehouse') {
                    parentId = compNode ? compNode.id : 'nexus_company_miss_chulerias';
                } else {
                    const wh = db.prepare("SELECT id FROM nexus_nodes WHERE company_id = ? AND type = 'almacén' AND archived_at IS NULL LIMIT 1").get(companyId);
                    parentId = wh ? wh.id : (compNode ? compNode.id : 'nexus_company_miss_chulerias');
                }
            } else {
                parentId = 'nexus_company_miss_chulerias';
            }
            db.prepare(`INSERT OR REPLACE INTO nexus_nodes (id, company_id, type, name, status, description, metrics, parent_id, children, position_x, position_y)
                        VALUES (?, ?, ?, ?, 'online', ?, '{}', ?, '[]', ?, ?)`)
                .run(nodeId, companyId, nodeType, cleanName.toUpperCase(),
                     `Sede operativa (${code}).`, parentId,
                     200 + Math.floor(Math.random() * 300), 450 + Math.floor(Math.random() * 200));
        } catch (nexusErr) {
            logError("POST /api/inventories (sincro Nexus)", nexusErr);
        }

        const created = db.prepare('SELECT * FROM inventories WHERE id = ?').get(invId);
        res.status(201).json(created);
    } catch (e) {
        logError("POST /api/inventories", e);
        res.status(500).json({ error: e.message });
    }
});

// Migration: Ensure is_archived, first_login_at, last_login_at on users
try {
    const uCols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
    if (!uCols.includes('is_archived')) {
        db.exec("ALTER TABLE users ADD COLUMN is_archived INTEGER DEFAULT 0");
    }
    if (!uCols.includes('first_login_at')) {
        db.exec("ALTER TABLE users ADD COLUMN first_login_at DATETIME DEFAULT NULL");
    }
    if (!uCols.includes('last_login_at')) {
        db.exec("ALTER TABLE users ADD COLUMN last_login_at DATETIME DEFAULT NULL");
    }
} catch (e) {
    console.warn("Migration is_archived/first_login_at on users:", e.message);
}

// ----------------------------------------------------
// CRON / AUTOMATED DAILY BACKUP SERVICE (1x per day, prune > 30 days)
// ----------------------------------------------------
const runDailyAutomaticBackup = async () => {
    try {
        const now = new Date();
        const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const backupName = `auto-backup-${timestamp}.zip`;
        const backupPath = path.join(backupDir, backupName);

        // 1. Checkpoint WAL
        const backupDbPath = path.join(backupDir, `inventory-auto-${timestamp}.db`);
        db.pragma('wal_checkpoint(FULL)');
        fs.copyFileSync(dbPath, backupDbPath);

        // 2. Crear ZIP con DB y uploads
        const output = fs.createWriteStream(backupPath);
        const archive = archiver('zip', { zlib: { level: 9 } });

        output.on('close', () => {
            try { fs.unlinkSync(backupDbPath); } catch (_) {}
            console.log(`[AutoBackup] Respaldo diario completado exitosamente: ${backupName} (${(fs.statSync(backupPath).size / 1024 / 1024).toFixed(2)} MB)`);
            pruneOldBackups();
        });

        archive.on('error', (err) => {
            console.error('[AutoBackup] Error en compresión ZIP:', err.message);
        });

        archive.pipe(output);
        archive.file(backupDbPath, { name: 'inventory.db' });
        if (fs.existsSync(uploadDir)) {
            archive.directory(uploadDir, 'uploads');
        }
        archive.finalize();
    } catch (err) {
        console.error('[AutoBackup] Error generando respaldo diario:', err.message);
    }
};

const pruneOldBackups = () => {
    try {
        if (!fs.existsSync(backupDir)) return;
        const now = Date.now();
        const maxAgeMs = 30 * 24 * 60 * 60 * 1000; // 30 días
        const files = fs.readdirSync(backupDir).filter(f => f.endsWith('.zip'));

        files.forEach(file => {
            const filePath = path.join(backupDir, file);
            const stats = fs.statSync(filePath);
            if (now - stats.mtimeMs > maxAgeMs) {
                fs.unlinkSync(filePath);
                console.log(`[AutoBackup] Backup purgado por antigüedad (>30 días): ${file}`);
            }
        });
    } catch (e) {
        console.warn('[AutoBackup] Error al purgar backups antiguos:', e.message);
    }
};

// Ejecutar backup diario cada 24 horas y al arrancar si no hay reciente
setInterval(() => {
    runDailyAutomaticBackup();
}, 24 * 60 * 60 * 1000);

// Comprobar si hace falta respaldo al inicio (si pasaron más de 24h desde el último)
setTimeout(() => {
    try {
        if (fs.existsSync(backupDir)) {
            const files = fs.readdirSync(backupDir).filter(f => f.endsWith('.zip'));
            if (files.length === 0) {
                runDailyAutomaticBackup();
            } else {
                const latest = files.map(f => fs.statSync(path.join(backupDir, f)).mtimeMs).sort((a,b) => b - a)[0];
                if (Date.now() - latest > 24 * 60 * 60 * 1000) {
                    runDailyAutomaticBackup();
                }
            }
        }
    } catch (_) {}
}, 10000);

// ============================================================
// KANB-G: AUTO-CIERRE DE SESIONES A MEDIANOCHE
// Las sesiones son un día de trabajo: duran menos de un día, nunca más.
// A las 00:00 (hora local del servidor) toda sesión abierta se cierra
// automáticamente y se envía a revisión del administrador.
// ============================================================
function autoCloseMidnightSessions() {
    try {
        const openSessions = db.prepare("SELECT * FROM sales_sessions WHERE status = 'open'").all();
        if (openSessions.length === 0) return;

        console.log(`[KANB-G] Auto-cierre de medianoche: ${openSessions.length} sesión(es) abierta(s)`);

        for (const session of openSessions) {
            // FIX 2026-12-01: si la sesión no tuvo NINGUNA actividad (ni ventas, ni
            // gastos, ni divisas, ni devoluciones, ni inyecciones), NO se cierra ni
            // se registra en el historial: se elimina. Antes el auto-cierre de
            // medianoche creaba una "venta en cero" que nunca existió.
            const activityTables = ['cash_deliveries', 'cash_entries', 'cash_injections',
                'currency_purchases', 'expenses', 'fx_requests', 'returns', 'sales', 'wage_payments'];
            let activityCount = 0;
            for (const t of activityTables) {
                try {
                    activityCount += db.prepare(`SELECT COUNT(*) AS c FROM ${t} WHERE session_id = ?`).get(session.id).c;
                } catch (e) { /* tabla sin session_id: se ignora */ }
            }
            if (activityCount === 0) {
                // Solo se elimina si la sesión es de un día anterior. Un turno abierto
                // HOY, todavía sin movimientos, se respeta (el vendedor puede estar
                // a punto de vender o de declarar el fondo).
                const startDay = new Date(session.start_time);
                const today = new Date();
                const isFromPreviousDay = startDay.getFullYear() !== today.getFullYear()
                    || startDay.getMonth() !== today.getMonth()
                    || startDay.getDate() !== today.getDate();
                if (isFromPreviousDay) {
                    db.prepare('DELETE FROM sales_sessions WHERE id = ?').run(session.id);
                    console.log(`[KANB-G] Sesión #${session.id} sin actividad y de día anterior: eliminada (no se registra una venta en cero)`);
                    continue;
                }
                // Sesión de hoy sin movimientos: se deja abierta, no se toca.
                console.log(`[KANB-G] Sesión #${session.id} de hoy sin actividad: se deja abierta`);
                continue;
            }

            const salesData = db.prepare(`
                SELECT COALESCE((SELECT SUM(total) FROM sales WHERE session_id = ?), 0) as total_sales,
                       COALESCE((SELECT SUM(si.quantity * si.cost) FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.session_id = ?), 0) as total_cost
            `).get(session.id, session.id);

            const totalProfit = r2(salesData.total_sales - salesData.total_cost);
            const wage = totalProfit > 0 ? r2(totalProfit * 0.05) : 0;

            // QA-CAJA-11 (auditoría ChatGPT): el auto-cierre también usa el arqueo canónico.
            // Antes era el único camino que no llamaba a computeSessionCash(); ahora el efectivo
            // calculado queda registrado en el arqueo y en la notificación al admin.
            const sessionCash = computeSessionCash(session);

            const seller = db.prepare("SELECT username FROM users WHERE id = ?").get(session.user_id);
            const closeTx = db.transaction(() => {
                // seller se resuelve antes de la transaccion (fix ReferenceError)
                db.prepare(`
                    UPDATE sales_sessions
                    SET end_time = ?, declared_cash = ?, total_sales = ?, total_cost = ?,
                        total_profit = ?, wage_amount = ?, status = 'pending_review',
                        notes = ?
                    WHERE id = ?
                `).run(
                    fmtLocal(Date.now()),
                    null, // declared_cash: no hubo declaración humana
                    salesData.total_sales,
                    salesData.total_cost,
                    totalProfit,
                    wage,
                    '[Auto-cierre medianoche] Sesión abierta al cambio de día, enviada a revisión automática.',
                    session.id
                );

                // Notificar a admins
                const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' OR role = 'owner'").all();
                const notificationData = JSON.stringify({
                    session_id: session.id,
                    seller_id: session.user_id,
                    seller_name: seller?.username || 'Vendedor',
                    total_sales: salesData.total_sales,
                    wage: wage,
                    calculated_cash: r2(sessionCash.available),
                    cash_sales: r2(sessionCash.cash_sales),
                    transfer_sales: r2(sessionCash.transfer_sales),
                    auto_closed: true
                });
                const insertNotification = db.prepare(`
                    INSERT INTO notifications (user_id, type, title, message, data)
                    VALUES (?, 'session_pending', ?, ?, ?)
                `);
                for (const admin of admins) {
                    insertNotification.run(
                        admin.id,
                        'Sesión auto-cerrada (medianoche)',
                        `La sesión #${session.id} de ${seller?.username || 'vendedor'} quedó abierta al cambio de día y fue enviada a revisión automática. Total: $${salesData.total_sales.toFixed(2)}`,
                        notificationData
                    );
                }
            });
            closeTx();
            console.log(`[KANB-G] Sesión #${session.id} (${seller?.username || session.user_id}) auto-cerrada y enviada a revisión`);
        }
    } catch (e) {
        logError('AutoCloseMidnight', e);
    }
}

// Programar el auto-cierre: primero al próximo medianoche, luego cada 24h.
function scheduleMidnightAutoClose() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5); // 00:00:05 para no competir con el borde
    const msUntilMidnight = next - now;
    setTimeout(() => {
        autoCloseMidnightSessions();
        setInterval(autoCloseMidnightSessions, 24 * 60 * 60 * 1000); // y cada 24h
    }, msUntilMidnight);

    // Al arrancar el servidor: si hay sesiones abiertas de días anteriores, auto-cerrarlas también
    setTimeout(() => {
        try {
            const openSessions = db.prepare("SELECT status = 'open' AS isOpen, start_time FROM sales_sessions WHERE status = 'open'").all();
            const stale = openSessions.filter(s => {
                const startDay = new Date(s.start_time);
                const today = new Date();
                return startDay.getFullYear() !== today.getFullYear() || startDay.getMonth() !== today.getMonth() || startDay.getDate() !== today.getDate();
            });
            if (stale.length > 10) { // umbral informativo
                console.log(`[KANB-G] ${stale.length} sesión(es) abiertas de días anteriores detectadas al arrancar`);
            }
            if (stale.length > 0) {
                autoCloseMidnightSessions();
            }
        } catch (_) {}
    }, 15000); // 15s tras arrancar, cuando la BD ya está lista
}
scheduleMidnightAutoClose();
try {
    const pCols = db.prepare("PRAGMA table_info(products)").all();
    if (!pCols.some(c => c.name === 'updated_at')) {
        db.exec("ALTER TABLE products ADD COLUMN updated_at DATETIME");
        db.exec("UPDATE products SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL");
    }
} catch (e) {
    console.warn("Migration updated_at on products:", e.message);
}

// FIX 2026-12-01: al arrancar, realinear el espejo products.quantity con el stock
// real por sede. Corrige cualquier deriva acumulada por rutas antiguas.
try { recalcAllProductQty(); } catch (e) { console.warn('recalcAllProductQty boot:', e.message); }

try {
    const piCols = db.prepare("PRAGMA table_info(product_inventory)").all();
    if (!piCols.some(c => c.name === 'updated_at')) {
        db.exec("ALTER TABLE product_inventory ADD COLUMN updated_at DATETIME");
        db.exec("UPDATE product_inventory SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL");
    }
} catch (e) {
    console.warn("Migration updated_at on product_inventory:", e.message);
}

// TRIGGERS to update updated_at automatically on products & stock changes
try {
    db.exec(`
        CREATE TRIGGER IF NOT EXISTS update_product_timestamp 
        AFTER UPDATE ON products
        BEGIN
            UPDATE products SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.id;
        END;
    `);
    db.exec(`
        CREATE TRIGGER IF NOT EXISTS update_product_inventory_timestamp 
        AFTER UPDATE ON product_inventory
        BEGIN
            UPDATE product_inventory SET updated_at = CURRENT_TIMESTAMP WHERE product_id = OLD.product_id AND inventory_id = OLD.inventory_id;
            UPDATE products SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.product_id;
        END;
    `);
} catch (e) {
    console.warn("Triggers on products/product_inventory:", e.message);
}

// 2. Get Products (With Stock Aggregation)
app.get('/api/products', authenticate, (req, res) => {
    try {
        const { search, inventoryId, tagId } = req.query;
        const settingsRows = db.prepare("SELECT key, value FROM settings").all();
        const settingsMap = settingsRows.reduce((acc, row) => ({ ...acc, [row.key]: row.value }), {});
        let query = "SELECT * FROM products";
        const params = [];

        // EXCEL-04: filtro por etiqueta. tagId = id numérico filtra por esa etiqueta;
        // tagId = 'none' filtra productos sin etiqueta asignada.
        if (tagId !== undefined && tagId !== '') {
            if (String(tagId) === 'none') {
                query += " WHERE id NOT IN (SELECT product_id FROM product_tag_map)";
            } else {
                query += " WHERE id IN (SELECT product_id FROM product_tag_map WHERE tag_id = ?)";
                params.push(Number(tagId));
            }
        }

        if (search) {
            const cleanSearch = search.trim();
            const searchHasWhere = /WHERE/i.test(query);
            const joiner = searchHasWhere ? ' AND' : ' WHERE';
            // Si la búsqueda son solo números, buscar por precio
            const isNumberSearch = /^\d+$/.test(cleanSearch);
            
            if (isNumberSearch) {
                // Buscar productos con precio que contenga esos números
                query += `${joiner} (CAST(sale_price_manual AS TEXT) LIKE ? OR CAST(cost_mx AS TEXT) LIKE ?)`;
                params.push(`%${cleanSearch}%`, `%${cleanSearch}%`);
            } else {
                // Búsqueda normal por nombre o código
                query += `${joiner} (lower(name) LIKE ? OR lower(code) LIKE ?)`;
                params.push(`%${cleanSearch.toLowerCase()}%`, `%${cleanSearch.toLowerCase()}%`);
            }
        }

        query += " ORDER BY name ASC";
        const productsList = db.prepare(query).all(params);

        // Attach stock levels per inventory
        const getStocks = db.prepare("SELECT inventory_id, quantity FROM product_inventory WHERE product_id = ?");

        // Get images for all products
        const getImages = db.prepare("SELECT url, size_type FROM product_images WHERE product_id = ?");

        // EXCEL-04: etiqueta de cada producto (fallback "Misceláneas" si no tiene)
        const getTagMap = db.prepare(`
            SELECT t.id AS tag_id, t.name AS tag_name
            FROM product_tag_map m JOIN product_tags t ON t.id = m.tag_id
            WHERE m.product_id = ?
        `);
        const miscTagRow = db.prepare("SELECT id FROM product_tags WHERE name = 'Misceláneas'").get();
        const allTagRows = db.prepare("SELECT product_id, tag_id FROM product_tag_map").all();
        const tagByProduct = {};
        allTagRows.forEach(r => { tagByProduct[r.product_id] = r.tag_id; });

        const productsWithStock = productsList.map(p => {
            const stocks = getStocks.all(p.id);
            const inventoryMap = {};
            let totalStock = 0;
            let specificStock = 0;

            stocks.forEach(s => {
                inventoryMap[s.inventory_id] = s.quantity;
                totalStock += s.quantity;
                if (inventoryId && (s.inventory_id == inventoryId || s.inventory_id === inventoryId)) {
                    specificStock = s.quantity;
                }
            });

            // Get images grouped by size_type
            const images = getImages.all(p.id);
            const imageVersions = {
                original: images.filter(img => img.size_type === 'original').map(img => img.url),
                medium: images.filter(img => img.size_type === 'medium').map(img => img.url),
                small: images.filter(img => img.size_type === 'small').map(img => img.url),
                thumbnail: images.filter(img => img.size_type === 'thumbnail').map(img => img.url)
            };
            
            // For backwards compatibility, also provide 'images' array with medium sizes
            const allImages = images.map(img => img.url);

            // Compute financial and currency fields
            const cost_mx = p.cost_mx || 0;
            const sale_price_manual = p.sale_price_manual || 0;
            const currentQty = inventoryId ? specificStock : totalStock;
            
            const rate_usd_mn = settingsMap.RATE_USD_MN || 550;
            const rate_mxn_usd = settingsMap.RATE_MXN_USD || 19;
            const margin_multiplier = settingsMap.MARGIN_MULTIPLIER || 3.5;

            const cost_mn = (cost_mx / rate_mxn_usd) * rate_usd_mn;
            const cost_usd = rate_usd_mn > 0 ? (cost_mn / rate_usd_mn) : 0;
            const sale_unit_mn_suggested = cost_mn * margin_multiplier;
            const actual_sale_price = sale_price_manual > 0 ? sale_price_manual : sale_unit_mn_suggested;
            const margin_percent = actual_sale_price > 0 ? ((actual_sale_price - cost_mn) / actual_sale_price) * 100 : 0;

            return {
                ...p,
                inventory: inventoryMap,
                total_quantity: totalStock,
                quantity: currentQty,
                images: allImages,
                image_versions: imageVersions,
                // EXCEL-04: etiqueta asignada o fallback "Misceláneas"
                tag_id: tagByProduct[p.id] || (miscTagRow ? miscTagRow.id : null),
                tag_name: tagByProduct[p.id] ? (getTagMap.get(p.id)?.tag_name || 'Misceláneas') : 'Misceláneas',
                cost_usd: parseFloat(cost_usd.toFixed(2)),
                cost_mn: parseFloat(cost_mn.toFixed(2)),
                sale_unit_mn_suggested: parseFloat(sale_unit_mn_suggested.toFixed(2)),
                actual_sale_price: parseFloat(actual_sale_price.toFixed(2)),
                total_cost_mn: parseFloat((cost_mn * currentQty).toFixed(2)),
                total_sale_mn: parseFloat((actual_sale_price * currentQty).toFixed(2)),
                margin_percent: parseFloat(margin_percent.toFixed(1))
            };
        });

        res.json(productsWithStock);

    } catch (e) {
        logError("GET /api/products", e);
        res.status(500).json({ error: e.message });
    }
});

// 2.1 Sync Products Incremental (Delta Sync)
app.get('/api/products/sync', authenticate, (req, res) => {
    try {
        const { since, inventoryId } = req.query;
        const settingsRows = db.prepare("SELECT key, value FROM settings").all();
        const settingsMap = settingsRows.reduce((acc, row) => ({ ...acc, [row.key]: row.value }), {});

        let query = "SELECT * FROM products";
        const params = [];

        if (since) {
                    // FIX QA-2b: normalizar el `since` ISO ('2026-09-19T06:48:51.203Z') al
                    // formato 'YYYY-MM-DD HH:MM:SS' con el que SQLite guarda updated_at.
                    // El string-compare directo falla ('T' > ' ') y saltea productos nuevos.
                    const sinceSqlRaw = String(since).replace('T', ' ').replace(/\.\d+Z$/, '').replace(/Z$/, '');
                    // FIX QA-15: el delta comparaba `updated_at > since` con precision de SEGUNDOS.
                    // Si un cambio de precio (masivo o manual) caia en el mismo segundo que el
                    // server_time de la ultima sincronizacion, el producto NUNCA llegaba al POS
                    // (quedaba con el precio viejo en IndexedDB). Se retrocede 1 segundo para cubrir
                    // ese borde; el reenvio es idempotente en el cliente (merge por id).
                    const sinceMs = Date.parse(sinceSqlRaw.replace(' ', 'T') + 'Z');
                    const sinceSql = isNaN(sinceMs)
                        ? sinceSqlRaw
                        : new Date(sinceMs - 1000).toISOString().slice(0, 19).replace('T', ' ');
                    query += " WHERE updated_at > ?";
                    params.push(sinceSql);
                }

        query += " ORDER BY updated_at ASC";
        const productsList = db.prepare(query).all(...params);

        const getStocks = db.prepare("SELECT inventory_id, quantity FROM product_inventory WHERE product_id = ?");
        const getImages = db.prepare("SELECT url, size_type FROM product_images WHERE product_id = ?");

        // FIX QA-4: mapa de etiquetas EXCEL-04 para el delta-sync
        const getTagMap = db.prepare(`
            SELECT t.id AS tag_id, t.name AS tag_name
            FROM product_tag_map m JOIN product_tags t ON t.id = m.tag_id
            WHERE m.product_id = ?
        `);
        const miscTagRow = db.prepare("SELECT id FROM product_tags WHERE name = 'Misceláneas'").get();
        const allTagRows = db.prepare("SELECT product_id, tag_id FROM product_tag_map").all();
        const tagByProduct = {};
        allTagRows.forEach(r => { tagByProduct[r.product_id] = r.tag_id; });

        const productsWithStock = productsList.map(p => {
            const stocks = getStocks.all(p.id);
            const inventoryMap = {};
            let totalStock = 0;
            let specificStock = 0;

            stocks.forEach(s => {
                inventoryMap[s.inventory_id] = s.quantity;
                totalStock += s.quantity;
                if (inventoryId && (s.inventory_id == inventoryId || s.inventory_id === inventoryId)) {
                    specificStock = s.quantity;
                }
            });

            const images = getImages.all(p.id);
            const imageVersions = {
                original: images.filter(img => img.size_type === 'original').map(img => img.url),
                medium: images.filter(img => img.size_type === 'medium').map(img => img.url),
                small: images.filter(img => img.size_type === 'small').map(img => img.url),
                thumbnail: images.filter(img => img.size_type === 'thumbnail').map(img => img.url)
            };
            const allImages = images.map(img => img.url);

            const cost_mx = p.cost_mx || 0;
            const sale_price_manual = p.sale_price_manual || 0;
            const currentQty = inventoryId ? specificStock : totalStock;

            const rate_usd_mn = settingsMap.RATE_USD_MN || 550;
            const rate_mxn_usd = settingsMap.RATE_MXN_USD || 19;
            const margin_multiplier = settingsMap.MARGIN_MULTIPLIER || 3.5;

            const cost_mn = (cost_mx / rate_mxn_usd) * rate_usd_mn;
            const cost_usd = rate_usd_mn > 0 ? (cost_mn / rate_usd_mn) : 0;
            const sale_unit_mn_suggested = cost_mn * margin_multiplier;
            const actual_sale_price = sale_price_manual > 0 ? sale_price_manual : sale_unit_mn_suggested;
            const margin_percent = actual_sale_price > 0 ? ((actual_sale_price - cost_mn) / actual_sale_price) * 100 : 0;

            return {
                ...p,
                inventory: inventoryMap,
                total_quantity: totalStock,
                quantity: currentQty,
                images: allImages,
                image_versions: imageVersions,
                // FIX QA-4: EXCEL-04 faltaba en el delta-sync — sin tag_id/tag_name
                // el filtro por etiqueta de Precios/Inventario pierde los productos
                // que entran por sync incremental.
                tag_id: tagByProduct[p.id] || (miscTagRow ? miscTagRow.id : null),
                tag_name: tagByProduct[p.id] ? (getTagMap.get(p.id)?.tag_name || 'Misceláneas') : 'Misceláneas',
                cost_usd: parseFloat(cost_usd.toFixed(2)),
                cost_mn: parseFloat(cost_mn.toFixed(2)),
                sale_unit_mn_suggested: parseFloat(sale_unit_mn_suggested.toFixed(2)),
                actual_sale_price: parseFloat(actual_sale_price.toFixed(2)),
                total_cost_mn: parseFloat((cost_mn * currentQty).toFixed(2)),
                total_sale_mn: parseFloat((actual_sale_price * currentQty).toFixed(2)),
                margin_percent: parseFloat(margin_percent.toFixed(1))
            };
        });

        res.json({
            since: since || null,
            server_time: new Date().toISOString(),
            count: productsWithStock.length,
            products: productsWithStock
        });

    } catch (e) {
        logError("GET /api/products/sync", e);
        res.status(500).json({ error: e.message });
    }
});


// 2.5 Unify Products (Merge selected products into one)
app.post('/api/products/unify', authenticate, requireEditor, (req, res) => {
    try {
        const { productIds, name, quantity, cost_mx, sale_price_manual, description, label_color, code } = req.body;
        if (!Array.isArray(productIds) || productIds.length < 2) {
            return res.status(400).json({ error: 'Seleccioná al menos dos productos para unificar.' });
        }
        
        const ids = [...new Set(productIds.map(Number).filter(Number.isInteger))];
        const placeholders = ids.map(() => '?').join(',');
        
        const sourceProducts = db.prepare(`SELECT * FROM products WHERE id IN (${placeholders})`).all(...ids);
        if (sourceProducts.length !== ids.length) {
            return res.status(404).json({ error: 'Uno o más productos seleccionados no existen.' });
        }
        
        // Collect all images from the source products
        const sourceImages = db.prepare(`SELECT * FROM product_images WHERE product_id IN (${placeholders}) ORDER BY rowid`).all(...ids);
        
        // Sum stock per inventory across all source products
        const stockRows = db.prepare(`SELECT inventory_id, SUM(quantity) as total_qty FROM product_inventory WHERE product_id IN (${placeholders}) GROUP BY inventory_id`).all(...ids);
        
        const unifyTx = db.transaction(() => {
            // 1. Insert unified product
            const mainImage = sourceImages.find(img => img.size_type === 'medium')?.url || sourceImages[0]?.url || sourceProducts[0]?.image || null;
            const insertProd = db.prepare(`
                INSERT INTO products (name, code, cost_mx, sale_price_manual, description, label_color, quantity, image)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                String(name || 'Producto unificado').trim(),
                code || null,
                Number(cost_mx) || 0,
                Number(sale_price_manual) || 0,
                description || '',
                label_color || 'none',
                Number(quantity) || 0,
                mainImage
            );
            
            const newProductId = Number(insertProd.lastInsertRowid);
            
            // 2. Re-link images to the new product
            const insertImage = db.prepare('INSERT INTO product_images (product_id, url, size_type) VALUES (?, ?, ?)');
            sourceImages.forEach(img => {
                insertImage.run(newProductId, img.url, img.size_type || 'medium');
            });
            
            // 3. Preserve every distinct source tag before deleting products (the FK cascade removes old mappings).
            const sourceTagRows = db.prepare(`
                SELECT DISTINCT tag_id
                FROM product_tag_map
                WHERE product_id IN (${placeholders})
            `).all(...ids);
            const insertTagMap = db.prepare('INSERT OR IGNORE INTO product_tag_map (product_id, tag_id) VALUES (?, ?)');
            sourceTagRows.forEach(({ tag_id }) => {
                insertTagMap.run(newProductId, tag_id);
            });

            // 4. Set aggregated inventory stock for each inventory
            const insertStock = db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)');
            stockRows.forEach(sr => {
                insertStock.run(newProductId, sr.inventory_id, sr.total_qty || 0);
            });
            
            // 4. Delete source products (cascades to old product_images and product_inventory)
            db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...ids);
            
            return newProductId;
        });
        
        const newId = unifyTx();
        res.json({ success: true, id: newId, imageCount: sourceImages.length });
    } catch (e) {
        logError("POST /api/products/unify", e);
        res.status(500).json({ error: e.message });
    }
});

// 3. Create Product
app.post('/api/products', authenticate, requireEditor, enforceProductImageRequestSize, productImageUpload.array('images'), async (req, res) => {
    try {
        const { name, cost_mx, sale_price_manual, description, quantity, label_color, code } = req.body;

        if (!name) return res.status(400).json({ error: 'Nombre es requerido' });

        // FIX QA-14: validar el inventario destino ANTES de insertar. Antes, un inventory_id
        // inexistente devolvia 200 y dejaba el producto SIN fila en product_inventory
        // (invisible en todas las sedes, imposible de recuperar desde la UI).
        let targetInventory = null;
        if (req.body.inventory_id !== undefined && req.body.inventory_id !== null && req.body.inventory_id !== '') {
            const invRow = db.prepare('SELECT id FROM inventories WHERE id = ?').get(String(req.body.inventory_id));
            if (!invRow) {
                return res.status(400).json({ error: `Inventario inexistente: ${req.body.inventory_id}` });
            }
            targetInventory = invRow.id;
        } else {
            // Sin inventory_id: asignar al inventario por defecto (mis_ch_1 si existe) para que
            // el producto no quede huerfano/invisible en el listado por sede.
            const fallback = db.prepare("SELECT id FROM inventories ORDER BY CASE WHEN id = 'mis_ch_1' THEN 0 ELSE 1 END, id LIMIT 1").get();
            targetInventory = fallback ? fallback.id : null;
        }

        // Insert product
        const info = db.prepare(`
            INSERT INTO products (name, code, cost_mx, sale_price_manual, description, label_color, quantity)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            name, 
            code || null,
            cost_mx || 0, 
            sale_price_manual || 0, 
            description || '', 
            label_color || 'none',
            quantity || 0
        );
        
        const productId = info.lastInsertRowid;

                // FIX QA-2: setear updated_at (formato SQLite 'YYYY-MM-DD HH:MM:SS',
                        // el mismo del resto de la tabla) para que el delta-sync lo tome.
                        db.prepare("UPDATE products SET updated_at = datetime('now') WHERE id = ?")
                            .run(productId);

                // FIX QA: crear fila en product_inventory para el inventario activo.
        // Sin esta fila, el GET /api/products devuelve p.inventory={} y el
        // InventoryPage filtra el producto (p.inventory[currentInventory] === undefined)
        // dejándolo INVISIBLE en todas las sedes aunque products.quantity se guarde.
        if (targetInventory) {
            db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)')
                .run(productId, targetInventory, Number(quantity) || 0);
        }

        // EXCEL-04: etiqueta opcional al crear el producto
        if (req.body.tag_id !== undefined && req.body.tag_id !== null && req.body.tag_id !== '') {
            const tag = db.prepare("SELECT id FROM product_tags WHERE id = ?").get(req.body.tag_id);
            if (tag) db.prepare("INSERT OR IGNORE INTO product_tag_map (product_id, tag_id) VALUES (?, ?)").run(productId, tag.id);
        }

        // Process and save images if any
        if (req.files && req.files.length > 0) {
            const insertImage = db.prepare('INSERT INTO product_images (product_id, url, size_type) VALUES (?, ?, ?)');
            
            for (const file of req.files) {
                try {
                    const processedVersions = await processProductImage(file.buffer, file.originalname);
                    // Store all versions as JSON in the url field for now
                    // Or store each version separately - let's store the medium as main and others as variants
                    insertImage.run(productId, processedVersions.medium, 'medium');
                    insertImage.run(productId, processedVersions.small, 'small');
                    insertImage.run(productId, processedVersions.thumbnail, 'thumbnail');
                    insertImage.run(productId, processedVersions.original, 'original');
                } catch (imgError) {
                    console.error('Error processing image:', imgError);
                }
            }
        }

        res.json({ success: true, id: productId });
    } catch (e) {
        logError("POST /api/products", e);
        res.status(500).json({ error: e.message });
    }
});

// 3.5 Update Product
app.put('/api/products/:id', authenticate, requireEditor, enforceProductImageRequestSize, productImageUpload.array('images'), async (req, res) => {
    try {
        // FIX E4 (2026-09-20): quantity NO es un campo de products (el stock vive en product_inventory por sede).
        // Rechazarlo de forma explicita en vez de ignorarlo en silencio.
        if (req.body && req.body.quantity !== undefined) {
            return res.status(400).json({ error: 'quantity no se puede modificar aqui. Usa POST /api/inventory/adjustment con { product_id, inventory_id, quantity, type: set|add|subtract }.' });
        }
        const { id } = req.params;
        const { name, cost_mx, sale_price_manual, description, label_color, code, deletedImages } = req.body;

        // FIX QA-14: no aceptar un nombre vacio (antes se guardaba en silencio el nombre anterior
        // y el 200 hacia creer al usuario que el cambio se aplico).
        if (name !== undefined && !String(name).trim()) {
            return res.status(400).json({ error: 'Nombre es requerido' });
        }

        // Check if product exists
        const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
        if (!existing) {
            return res.status(404).json({ error: 'Producto no encontrado' });
        }

        // Log Fase B: cambio de precio (old != new)
        if (sale_price_manual !== undefined) {
            logPriceChange(existing, sale_price_manual, req);
        }

        // Update product fields
        db.prepare(`
            UPDATE products 
            SET name = ?, code = ?, cost_mx = ?, sale_price_manual = ?, description = ?, label_color = ?
            WHERE id = ?
        `).run(
            name || existing.name,
            code || existing.code,
            cost_mx !== undefined ? cost_mx : existing.cost_mx,
            sale_price_manual !== undefined ? sale_price_manual : existing.sale_price_manual,
            description !== undefined ? description : existing.description,
            label_color || existing.label_color,
            id
        );

        // EXCEL-04: actualizar etiqueta del producto si viene en el body
        if (req.body.tag_id !== undefined) {
            db.prepare("DELETE FROM product_tag_map WHERE product_id = ?").run(id);
            if (req.body.tag_id !== null && req.body.tag_id !== '') {
                const tag = db.prepare("SELECT id FROM product_tags WHERE id = ?").get(req.body.tag_id);
                if (tag) db.prepare("INSERT OR IGNORE INTO product_tag_map (product_id, tag_id) VALUES (?, ?)").run(id, tag.id);
            }
        }

        // Handle deleted images
        if (deletedImages) {
            try {
                const imagesToDelete = JSON.parse(deletedImages);
                if (Array.isArray(imagesToDelete) && imagesToDelete.length > 0) {
                    // Get all image versions for this product
                    const currentImages = db.prepare('SELECT id, url FROM product_images WHERE product_id = ?').all(id);
                    
                    for (const delPath of imagesToDelete) {
                        const delFileName = path.basename(delPath);
                        // Find and delete all versions of this image
                        const imagesToRemove = currentImages.filter(img => {
                            const imgFileName = path.basename(img.url);
                            return imgFileName.includes(delFileName.replace(/_(orig|med|sm|thumb)\.jpg$/, ''));
                        });
                        
                        for (const img of imagesToRemove) {
                            // Delete physical file
                            const filePath = path.join(__dirname, 'uploads', path.basename(img.url));
                            if (fs.existsSync(filePath)) {
                                fs.unlinkSync(filePath);
                                console.log(`Deleted image file: ${img.url}`);
                            }
                            // Delete from database
                            db.prepare('DELETE FROM product_images WHERE id = ?').run(img.id);
                        }
                    }
                }
            } catch (e) {
                console.error('Error handling deleted images:', e);
            }
        }

        // Process and add new images
        if (req.files && req.files.length > 0) {
            const insertImage = db.prepare('INSERT INTO product_images (product_id, url, size_type) VALUES (?, ?, ?)');
            
            for (const file of req.files) {
                try {
                    const processedVersions = await processProductImage(file.buffer, file.originalname);
                    insertImage.run(id, processedVersions.medium, 'medium');
                    insertImage.run(id, processedVersions.small, 'small');
                    insertImage.run(id, processedVersions.thumbnail, 'thumbnail');
                    insertImage.run(id, processedVersions.original, 'original');
                } catch (imgError) {
                    console.error('Error processing image:', imgError);
                }
            }
        }

        res.json({ success: true, message: 'Producto actualizado correctamente' });
    } catch (e) {
        logError("PUT /api/products/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================================
// EXCEL-04: ETIQUETAS DE PRODUCTOS (tags)
// ============================================================

// Listar etiquetas (todos los usuarios autenticados: vendedor ve y filtra)
app.get('/api/product-tags', authenticate, (req, res) => {
    try {
        const tags = db.prepare("SELECT * FROM product_tags ORDER BY name ASC").all();
        const counts = db.prepare("SELECT tag_id, COUNT(*) AS n FROM product_tag_map GROUP BY tag_id").all();
        const countMap = counts.reduce((a, c) => ({ ...a, [c.tag_id]: c.n }), {});
        res.json(tags.map(t => ({ ...t, product_count: countMap[t.id] || 0 })));
    } catch (e) {
        logError("GET /api/product-tags", e);
        res.status(500).json({ error: e.message });
    }
});

// Crear etiqueta — SOLO Dueño/Admin
app.post('/api/product-tags', authenticate, requireAdmin, (req, res) => {
    try {
        const { name, business } = req.body;
        const cleanName = String(name || '').trim();
        if (!cleanName) return res.status(400).json({ error: 'El nombre de la etiqueta es requerido' });
        if (cleanName.length > 50) return res.status(400).json({ error: 'El nombre es demasiado largo (máx. 50)' });
        const existing = db.prepare("SELECT id FROM product_tags WHERE LOWER(name) = LOWER(?)").get(cleanName);
        if (existing) return res.status(409).json({ error: 'Ya existe una etiqueta con ese nombre', id: existing.id });
        const info = db.prepare("INSERT INTO product_tags (name, business) VALUES (?, ?)")
            .run(cleanName, isValidBusiness(business) ? business : null);
        res.json({ success: true, id: info.lastInsertRowid, name: cleanName });
    } catch (e) {
        logError("POST /api/product-tags", e);
        res.status(500).json({ error: e.message });
    }
});

// Renombrar / editar etiqueta — SOLO Dueño/Admin
app.put('/api/product-tags/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const { id } = req.params;
        const { name, business } = req.body;
        const existing = db.prepare("SELECT * FROM product_tags WHERE id = ?").get(id);
        if (!existing) return res.status(404).json({ error: 'Etiqueta no encontrada' });
        const cleanName = String(name || '').trim();
        if (!cleanName) return res.status(400).json({ error: 'El nombre de la etiqueta es requerido' });
        const dup = db.prepare("SELECT id FROM product_tags WHERE LOWER(name) = LOWER(?) AND id != ?").get(cleanName, id);
        if (dup) return res.status(409).json({ error: 'Ya existe una etiqueta con ese nombre' });
        db.prepare("UPDATE product_tags SET name = ?, business = ? WHERE id = ?")
            .run(cleanName, business !== undefined ? (isValidBusiness(business) ? business : null) : existing.business, id);
        res.json({ success: true });
    } catch (e) {
        logError("PUT /api/product-tags/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// Eliminar etiqueta — SOLO Dueño/Admin. Los productos quedan sin etiqueta → fallback "Misceláneas".
app.delete('/api/product-tags/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const { id } = req.params;
        const existing = db.prepare("SELECT * FROM product_tags WHERE id = ?").get(id);
        if (!existing) return res.status(404).json({ error: 'Etiqueta no encontrada' });
        if (existing.name === 'Misceláneas') return res.status(400).json({ error: 'No se puede eliminar la etiqueta por defecto "Misceláneas"' });
        db.prepare("DELETE FROM product_tag_map WHERE tag_id = ?").run(id);
        db.prepare("DELETE FROM product_tags WHERE id = ?").run(id);
        res.json({ success: true });
    } catch (e) {
        logError("DELETE /api/product-tags/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// Asignar/actualizar etiqueta de un producto (PUT, idempotente).
// tag_id null/'' → quitar etiqueta (queda en fallback "Misceláneas").
// Solo Dueño/Admin editan productos; quien pueda editar producto puede asignar etiqueta.
app.put('/api/products/:id/tag', authenticate, requireEditor, (req, res) => {
    try {
        const { id } = req.params;
        const { tag_id } = req.body;
        const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
        if (!existing) return res.status(404).json({ error: 'Producto no encontrado' });

        db.prepare("DELETE FROM product_tag_map WHERE product_id = ?").run(id);
        if (tag_id !== null && tag_id !== undefined && tag_id !== '') {
            const tag = db.prepare("SELECT id FROM product_tags WHERE id = ?").get(tag_id);
            if (!tag) return res.status(404).json({ error: 'Etiqueta no encontrada' });
            db.prepare("INSERT OR IGNORE INTO product_tag_map (product_id, tag_id) VALUES (?, ?)").run(id, tag.id);
            try { db.prepare("UPDATE products SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id); } catch (e) {}
        }
        res.json({ success: true });
    } catch (e) {
        logError("PUT /api/products/:id/tag", e);
        res.status(500).json({ error: e.message });
    }
});

// 3.6 Delete Product
app.delete('/api/products/:id', authenticate, requireEditor, (req, res) => {
    try {
        const { id } = req.params;

        // Check if product exists
        const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
        if (!existing) {
            return res.status(404).json({ error: 'Producto no encontrado' });
        }

        // Delete associated image files from new table
        try {
            const images = db.prepare('SELECT url FROM product_images WHERE product_id = ?').all(id);
            images.forEach(img => {
                const filename = path.basename(img.url);
                const filePath = path.join(__dirname, 'uploads', filename);
                if (fs.existsSync(filePath)) {
                    fs.unlinkSync(filePath);
                    console.log(`Deleted image file: ${filename}`);
                }
            });
            // Delete from product_images table
            db.prepare('DELETE FROM product_images WHERE product_id = ?').run(id);
        } catch (e) {
            console.error('Error deleting product images:', e);
        }

        // Delete product (cascade will handle inventory records)
        db.prepare('DELETE FROM products WHERE id = ?').run(id);

        res.json({ success: true, message: 'Producto eliminado correctamente' });
    } catch (e) {
        logError("DELETE /api/products/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// --- FASE B: Inventario valorizado + Rebajas/Aumentos ---

// Suma stock × precio de venta de los productos de una sede (valor de venta posible).
const expectedValueOfLocation = (locationId) => {
    const row = db.prepare(`SELECT COALESCE(SUM(p.quantity * p.sale_price_manual), 0) AS total
                            FROM products p WHERE p.inventory_id = ?`).get(locationId);
    return Number(row.total) || 0;
};

// Valoriza el inventario: agrupa productos por sede (y por negocio si no se filtra).
const buildInventoryValue = (businessFilter) => {
    const invRows = businessFilter
        ? db.prepare('SELECT * FROM inventories WHERE business = ? ORDER BY id').all(businessFilter)
        : db.prepare('SELECT * FROM inventories ORDER BY id').all();

    const locations = invRows.map(inv => {
        // Stock por sede vive en product_inventory (products.inventory_id es legado: todos = 1)
        const prods = db.prepare(`SELECT p.id, p.code, p.name, COALESCE(pi.quantity, 0) AS quantity, p.sale_price_manual
                                  FROM product_inventory pi
                                  JOIN products p ON p.id = pi.product_id
                                  WHERE pi.inventory_id = ? AND pi.quantity != 0
                                  ORDER BY p.name ASC`).all(String(inv.id));
        const products = prods.map(p => {
            const value = (Number(p.quantity) || 0) * (Number(p.sale_price_manual) || 0);
            return { id: p.id, sku: p.code || null, name: p.name, stock: p.quantity, sale_price: p.sale_price_manual, value };
        });
        return {
            location_id: String(inv.id),
            name: inv.name,
            items: products.length,
            total_units: products.reduce((s, p) => s + (Number(p.stock) || 0), 0),
            sales_possible: products.reduce((s, p) => s + p.value, 0),
            products
        };
    });

    return {
        business: businessFilter || null,
        locations,
        totals: { sales_possible: locations.reduce((s, l) => s + l.sales_possible, 0) }
    };
};

app.get('/api/inventory-value', authenticate, (req, res) => {
    try {
        const { business } = req.query;
        if (business && !isValidBusiness(business)) {
            return res.status(400).json({ error: "Parámetro business inválido. Usar 'MCH' o 'M%26R' (URL-encoded)." });
        }
        if (business) {
            return res.json(buildInventoryValue(business));
        }
        // Sin business: todas las sedes agrupadas por negocio
        const mch = buildInventoryValue('MCH');
        const mr = buildInventoryValue('M&R');
        return res.json({
            businesses: {
                'MCH': mch,
                'M&R': mr
            },
            totals: { sales_possible: mch.totals.sales_possible + mr.totals.sales_possible }
        });
    } catch (e) {
        logError("GET /api/inventory-value", e);
        res.status(500).json({ error: e.message });
    }
});

// ============================================================================
// ANÁLISIS / RESUMEN (P&L por período) — replica "Resumen y Análisis" del Excel
// GET /api/analysis?from=YYYY-MM-DD&to=YYYY-MM-DD&business=MCH
// Todo se calcula on-the-fly desde el histórico: SIN saldos arrastrados.
// El usuario elige el período (semana/mes/año/personalizado) y la app analiza.
// ============================================================================
app.get('/api/analysis', authenticate, (req, res) => {
    try {
        const { from, to, business } = req.query;
        if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !to || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
            return res.status(400).json({ error: "from y to son obligatorios (YYYY-MM-DD)." });
        }
        const biz = business && isValidBusiness(business) ? business : null;
        // Fase Empresas: scope por EMPRESA activa (company_id). Si no viene, consolidado.
        const companyIdQ = req.query.company_id;
        const companyId = companyIdQ !== undefined && String(companyIdQ) !== '' && !Number.isNaN(Number(companyIdQ))
            ? Number(companyIdQ) : null;
        const start = `${from} 00:00:00`;
        const end = `${to} 23:59:59`;

        // Sedes del scope: empresa activa (si viene) > negocio > todas
        const invs = companyId !== null
            ? db.prepare('SELECT id FROM inventories WHERE company_id = ? ORDER BY id').all(companyId)
            : biz
            ? db.prepare('SELECT id FROM inventories WHERE business = ? ORDER BY id').all(biz)
            : db.prepare('SELECT id FROM inventories ORDER BY id').all();
        const invIds = invs.map(i => String(i.id));
        // Scope con 0 sedes (empresa sin inventarios, ej. Leo recién creada) → TODO en cero.
        // IMPORTANTE: no eliminar el filtro IN () en ese caso o contaríamos TODAS las sedes.
        const emptyScope = companyId !== null && invIds.length === 0;
        const invPh = invs.map(() => '?').join(',');
        const invFilter = invIds.length ? `AND inventory_id IN (${invPh})` : (emptyScope ? 'AND 1 = 0' : '');
        const invFilter2 = invIds.length ? `AND s.inventory_id IN (${invPh})` : (emptyScope ? 'AND 1 = 0' : '');
        const scopeIds = invIds; // emptyScope: filtros '1=0' no llevan params

        // --- VENTAS ---
        const salesRows = db.prepare(`SELECT COALESCE(SUM(total),0) AS gross,
            COALESCE(SUM(cash_amount),0) AS cash, COALESCE(SUM(transfer_amount),0) AS transfer
            FROM sales WHERE date >= ? AND date <= ? ${invFilter}`).get(start, end, ...scopeIds);
        const salesGross = salesRows.gross || 0;

        // --- DEVOLUCIONES aprobadas (restan) ---
        // QA-18: sede por venta -> sesion -> usuario (mismo criterio que el ledger de caja)
        const retInvCond = invIds.length
            ? `AND COALESCE(s.inventory_id, ss.inventory_id, u.inventory_id, '') IN (${invPh})`
            : (emptyScope ? 'AND 1 = 0' : '');
        let returnsTotal = 0;
        try {
            // QA-18 (2026-12-01): JOIN sales descartaba las devoluciones sin venta asociada
            // (sale_id NULL = devolucion de cliente sin ticket), que si egresan efectivo.
            // La sede se atribuye por la venta o, si no hay venta, por la sesion de caja.
            const rr = db.prepare(`SELECT COALESCE(SUM(r.amount_returned),0) AS t FROM returns r
                LEFT JOIN sales s ON s.id = r.sale_id
                LEFT JOIN sales_sessions ss ON ss.id = r.session_id
                LEFT JOIN users u ON u.id = r.user_id
                WHERE r.status = 'approved' AND r.date >= ? AND r.date <= ?
                ${retInvCond}`).get(start, end, ...scopeIds);
            returnsTotal = rr?.t || 0;
        } catch (e) {}
        const salesNet = Math.max(0, salesGross - returnsTotal);

        // --- INVERSIÓN (entradas/compras recibidas a costo) ---
        const inversion = db.prepare(`SELECT COALESCE(SUM(total),0) AS t FROM purchases
            WHERE date >= ? AND date <= ? AND status = 'received' ${invFilter}`).get(start, end, ...scopeIds)?.t || 0;

        // --- GASTOS (efectivo + transferencia) ---
        // expenses no tienen inventory_id: derivar sede por sesión (session -> inventory) o por usuario
        const expRows = db.prepare(`SELECT COALESCE(e.amount_cash, e.amount) AS cash, COALESCE(e.amount_transfer,0) AS transfer
            FROM expenses e
            LEFT JOIN sales_sessions ss ON ss.id = e.session_id
            WHERE e.date >= ? AND e.date <= ? ${invIds.length ? 'AND (ss.inventory_id IN (' + invPh + ') OR ss.inventory_id IS NULL)' : (emptyScope ? 'AND 1 = 0' : '')}`).all(start, end, ...scopeIds);
        const gastosCash = expRows.reduce((s, r) => s + (Number(r.cash) || 0), 0);
        const gastosTransfer = expRows.reduce((s, r) => s + (Number(r.transfer) || 0), 0);
        const gastos = gastosCash + gastosTransfer;

        // --- SALARIOS pagados (formulados + manuales) ---
        const salarios = db.prepare(`SELECT COALESCE(SUM(amount),0) AS t FROM wage_payments
            WHERE status IN ('paid','approved') AND COALESCE(paid_at, requested_at) >= ? AND COALESCE(paid_at, requested_at) <= ?`).get(start, end)?.t || 0;
        // EXCEL-01: salarios pagados por negocio (pago sin business → negocio de la sede del usuario)
        const salariosPorNegocioRows = db.prepare(`
            SELECT COALESCE(wp.business, (SELECT inv.business FROM inventories inv WHERE inv.id = u.inventory_id)) AS business,
                   COALESCE(SUM(wp.amount), 0) AS t
            FROM wage_payments wp
            JOIN users u ON wp.user_id = u.id
            WHERE wp.status IN ('paid','approved')
              AND COALESCE(wp.paid_at, wp.requested_at) >= ? AND COALESCE(wp.paid_at, wp.requested_at) <= ?
            GROUP BY business`).all(start, end);
        const salariosPorNegocio = Object.fromEntries(allowedBusinesses().map(x => [x, 0]));
        for (const r of salariosPorNegocioRows) {
            if (salariosPorNegocio[String(r.business)] !== undefined) salariosPorNegocio[String(r.business)] = r.t;
        }

        // --- MERMAS (valor a precio de venta, como el Excel) ---
        const mermas = db.prepare(`SELECT COALESCE(SUM(l.quantity * COALESCE(p.sale_price_manual,0)),0) AS t
            FROM losses l JOIN products p ON p.id = l.product_id
            WHERE l.date >= ? AND l.date <= ? ${invIds.length ? 'AND l.inventory IN (' + invPh + ')' : (emptyScope ? 'AND 1 = 0' : '')}`).get(start, end, ...scopeIds)?.t || 0;

        // --- COMPRAS DE DIVISAS (salida de MN a cambio de divisas; referencia) ---
        const cp = db.prepare(`SELECT COALESCE(SUM(amount_mn),0) AS mn, COALESCE(SUM(amount_divisas),0) AS div
            FROM currency_purchases WHERE date >= ? AND date <= ?`).get(start, end);
        // EXCEL-02: desglose por moneda comprada (USD/EUR/MXN) en el período
        const cpByCurrency = {};
        db.prepare(`SELECT currency, COALESCE(SUM(amount_mn),0) AS mn, COALESCE(SUM(amount_divisas),0) AS divisas
            FROM currency_purchases WHERE date >= ? AND date <= ? GROUP BY currency`).all(start, end)
            .forEach(r => {
                const c = String(r.currency || 'USD').toUpperCase();
                cpByCurrency[c] = {
                    mn: Math.round((Number(r.mn) || 0) * 100) / 100,
                    divisas: Math.round((Number(r.divisas) || 0) * 100) / 100
                };
            });

        // --- ENTREGAS DE EFECTIVO e INGRESOS EXTERNOS (información) ---
        let entregas = { mn: 0, usd: 0, eur: 0 };
        let ingresosExternos = 0;
        try {
            const bizParams = biz ? [biz, start, end] : [start, end];
            const bizWhere = biz ? 'AND business = ?' : '';
            db.prepare(`SELECT currency, COALESCE(SUM(amount),0) AS t FROM cash_deliveries
                WHERE date >= ? AND date <= ? ${bizWhere} GROUP BY currency`).all(...bizParams)
                .forEach(r => { const c = String(r.currency).toLowerCase(); if (entregas[c] !== undefined) entregas[c] = r.t; });
            ingresosExternos = db.prepare(`SELECT COALESCE(SUM(amount),0) AS t FROM external_income
                WHERE date >= ? AND date <= ? ${bizWhere}`).get(...bizParams)?.t || 0;
        } catch (e) {}

        // --- REBAJAS/AUMENTOS del período ---
        let rebajas = 0, aumentos = 0;
        try {
            const pcParams = biz ? [biz, start, end] : [start, end];
            const pcBiz = biz ? 'AND business = ?' : '';
            db.prepare(`SELECT change_type, COALESCE(SUM(ABS(diff)),0) AS t FROM price_changes
                WHERE date >= ? AND date <= ? ${pcBiz} GROUP BY change_type`).all(...pcParams)
                .forEach(r => {
                    const t = String(r.change_type || '').toLowerCase();
                    if (t === 'rebaja') rebajas = r.t;
                    if (t === 'aumento') aumentos = r.t;
                });
        } catch (e) {}

        // --- COGS real (costo de la mercancía vendida) para ganancia ---
        const cogsRow = db.prepare(`SELECT COALESCE(SUM(si.quantity * COALESCE(si.cost, p.cost_mx, 0)),0) AS cogs,
            COALESCE(SUM(si.quantity * si.price),0) AS sv
            FROM sale_items si
            JOIN sales s ON s.id = si.sale_id
            JOIN products p ON p.id = si.product_id
            WHERE s.date >= ? AND s.date <= ? ${invFilter2}`).get(start, end, ...scopeIds);
        const cogs = cogsRow?.cogs || 0;
        const soldValue = cogsRow?.sv || 0;
        const gananciasParciales = soldValue > 0 ? soldValue - cogs : 0;
        const gananciasNetas = gananciasParciales - gastos - salarios;
        const rentabilidad = salesNet > 0 ? (gananciasNetas / salesNet) * 100 : 0;

        // --- Serie diaria ---
        const daily = [];
        // --- Gastos por tipo (distribución) ---
        const gastosPorTipo = db.prepare(`SELECT e.type AS tipo,
                COALESCE(SUM(COALESCE(e.amount_cash, e.amount) + COALESCE(e.amount_transfer,0)),0) AS t
            FROM expenses e
            LEFT JOIN sales_sessions ss ON ss.id = e.session_id
            WHERE e.date >= ? AND e.date <= ? ${invIds.length ? 'AND (ss.inventory_id IN (' + invPh + ') OR ss.inventory_id IS NULL)' : (emptyScope ? 'AND 1 = 0' : '')}
            GROUP BY e.type ORDER BY t DESC`).all(start, end, ...scopeIds);
        // --- Histórico mensual (últimos 12 meses, mismas fórmulas que el período) ---
        const monthly = [];
        {
            // 12 meses hacia atrás desde el mes de 'from'
            const [y0, m0] = String(from).slice(0,7).split('-').map(Number);
            const months = [];
            for (let k = 11; k >= 0; k--) {
                const d = new Date(Date.UTC(y0, m0 - 1 - k, 1));
                months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
            }
            for (const m of months) {
                const ms = `${m}-01 00:00:00`;
                const me = `${m}-31 23:59:59`;
                const mv = db.prepare(`SELECT COALESCE(SUM(total),0) AS t FROM sales WHERE date >= ? AND date <= ? ${invFilter}`).get(ms, me, ...scopeIds)?.t || 0;
                const mc = db.prepare(`SELECT COALESCE(SUM(si.quantity * COALESCE(si.cost, p.cost_mx, 0)),0) AS cogs,
                        COALESCE(SUM(si.quantity * si.price),0) AS sv
                    FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
                    WHERE s.date >= ? AND s.date <= ? ${invFilter2}`).get(ms, me, ...scopeIds);
                const minv = db.prepare(`SELECT COALESCE(SUM(total),0) AS t FROM purchases WHERE date >= ? AND date <= ? AND status = 'received' ${invFilter}`).get(ms, me, ...scopeIds)?.t || 0;
                const mg = db.prepare(`SELECT COALESCE(SUM(COALESCE(e.amount_cash, e.amount) + COALESCE(e.amount_transfer,0)),0) AS t
                    FROM expenses e LEFT JOIN sales_sessions ss ON ss.id = e.session_id
                    WHERE e.date >= ? AND e.date <= ? ${invIds.length ? 'AND (ss.inventory_id IN (' + invPh + ') OR ss.inventory_id IS NULL)' : (emptyScope ? 'AND 1 = 0' : '')}`).get(ms, me, ...scopeIds)?.t || 0;
                const mw = db.prepare(`SELECT COALESCE(SUM(amount),0) AS t FROM wage_payments WHERE status IN ('paid','approved') AND COALESCE(paid_at, requested_at) >= ? AND COALESCE(paid_at, requested_at) <= ?`).get(ms, me)?.t || 0;
                const ml = db.prepare(`SELECT COALESCE(SUM(l.quantity * COALESCE(p.sale_price_manual,0)),0) AS t
                    FROM losses l JOIN products p ON p.id = l.product_id
                    WHERE l.date >= ? AND l.date <= ? ${invIds.length ? 'AND l.inventory IN (' + invPh + ')' : (emptyScope ? 'AND 1 = 0' : '')}`).get(ms, me, ...scopeIds)?.t || 0;
                const gp = (mc?.sv || 0) - (mc?.cogs || 0);
                monthly.push({
                    month: m,
                    ventas: mv,
                    entradas: minv,
                    costo_vendido: mc?.cogs || 0,
                    ganancia_parcial: gp,
                    gastos: mg,
                    salarios: mw,
                    ganancia_neta: gp - mg - mw,
                    mermas: ml,
                    margen_pct: mv > 0 ? Math.round(((gp - mg - mw) / mv) * 1000) / 10 : null
                });
            }
        }
        try {
            const dSales = db.prepare(`SELECT substr(date,1,10) AS day, SUM(total) AS t FROM sales
                WHERE date >= ? AND date <= ? ${invFilter} GROUP BY day ORDER BY day`).all(start, end, ...scopeIds);
            const dExp = db.prepare(`SELECT substr(e.date,1,10) AS day,
                COALESCE(SUM(COALESCE(e.amount_cash, e.amount) + COALESCE(e.amount_transfer,0)),0) AS t
                FROM expenses e
                LEFT JOIN sales_sessions ss ON ss.id = e.session_id
                WHERE e.date >= ? AND e.date <= ? ${invIds.length ? 'AND (ss.inventory_id IN (' + invPh + ') OR ss.inventory_id IS NULL)' : (emptyScope ? 'AND 1 = 0' : '')}
                GROUP BY day ORDER BY day`).all(start, end, ...scopeIds);
            const map = {};
            dSales.forEach(r => { (map[r.day] = map[r.day] || {}).ventas = r.t; });
            dExp.forEach(r => { (map[r.day] = map[r.day] || {}).gastos = r.t; });
            Object.keys(map).sort().forEach(day => daily.push({ day, ...(map[day]) }));
        } catch (e) {}

        // --- Top productos del período (por ingresos, mismo criterio que el dashboard) ---
        const topProducts = db.prepare(`SELECT p.id, p.name,
                SUM(si.quantity) AS qty_sold,
                SUM(si.price * si.quantity) AS revenue,
                SUM((si.price - COALESCE(si.cost,0)) * si.quantity) AS profit
            FROM sale_items si
            JOIN sales s ON si.sale_id = s.id
            JOIN products p ON si.product_id = p.id
            WHERE s.date >= ? AND s.date <= ? ${invFilter2}
            GROUP BY p.id ORDER BY revenue DESC LIMIT 5`).all(start, end, ...scopeIds);

        // --- Salud del stock del negocio (global, igual criterio que dashboard) ---
        const stockHealth = db.prepare(`SELECT
                COUNT(p.id) AS total_catalog,
                COALESCE(SUM(CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END),0) AS total_units,
                COALESCE(SUM((CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) * COALESCE(p.sale_price_manual,0)),0) AS inventory_valuation,
                SUM(CASE WHEN (CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) <= 0 THEN 1 ELSE 0 END) AS out_of_stock,
                SUM(CASE WHEN (CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) > 0 AND (CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) <= 3 THEN 1 ELSE 0 END) AS low_stock,
                SUM(CASE WHEN (CASE WHEN pi.quantity IS NOT NULL THEN pi.quantity ELSE p.quantity END) > 3 THEN 1 ELSE 0 END) AS optimal_stock
            FROM products p
            LEFT JOIN (SELECT product_id, SUM(quantity) AS quantity FROM product_inventory GROUP BY product_id) pi ON p.id = pi.product_id`).get();

        res.json({
            period: { from, to },
            business: biz,
            ventas: { gross: salesGross, returns: returnsTotal, net: salesNet,
                      cash: salesRows.cash || 0, transfer: salesRows.transfer || 0 },
            inversion,
            gastos: { total: gastos, cash: gastosCash, transfer: gastosTransfer },
            salarios,
                        salarios_por_negocio: salariosPorNegocio,
                        mermas,
                        rebajas, aumentos,
            currency_purchases: { mn_out: cp?.mn || 0, divisas_in: cp?.divisas || 0, by_currency: cpByCurrency, business: 'Global' },
            entregas,
            ingresos_externos: ingresosExternos,
            pl: {
                ventas: salesNet,
                costo_mercancia: cogs,
                ganancias_parciales: gananciasParciales,
                gastos,
                salarios,
                ganancias_netas: gananciasNetas,
                rentabilidad_pct: Math.round((salesNet > 0 ? (gananciasNetas / salesNet) * 100 : 0) * 10) / 10
            },
            daily,
            gastos_por_tipo: gastosPorTipo,
            monthly,
            top_products: topProducts,
            stock_health: stockHealth || null
        });
    } catch (e) {
        logError("GET /api/analysis", e);
        res.status(500).json({ error: e.message });
    }
});
//__SERIES_BEGIN__
// ============================================================================
// GET /api/analysis/series?granularity=dia|semana|mes|anio&business=MCH&company_id=1[&end=YYYY-MM-DD][&n=30]
// Serie de la gráfica "Evolución": ventas y ganancia neta por cubeta temporal.
// Ventanas fijas pedidas por el negocio (comportamiento por defecto):
//   dia    -> últimos 30 días (una barra por día)
//   semana -> últimas 12 semanas (lunes a domingo)
//   mes    -> últimos 12 meses (incluye el mes en curso)
//   anio   -> todos los años con ventas registradas
// Parámetros opcionales de navegación (FASE pan/zoom, 2026-09-27):
//   end=YYYY-MM-DD : borde delantero de la ventana (último día incluido).
//                    Por defecto hoy; si viene futuro se recorta a hoy.
//   n             : tamaño de la ventana en cubetas (dia/semana/mes).
//                    En anio, n = cantidad de años hacia atrás (0/omitido = todos).
// Scope idéntico a /api/analysis: empresa (company_id) > negocio (business) > consolidado.
// NOTA fechas (bug 2026-09-27): sales.date tiene formatos mixtos en producción:
// 'YYYY-MM-DD HH:MM:SS' (histórico, hora local) e ISO-8601 '...T...Z' (nowIso(),
// UTC, p. ej. 2026-09-22T06:50:12.649Z). Con comparación lexicográfica,
// '2026-09-22T06:50:12.649Z' > '2026-09-22 23:59:59' ('T' > ' ') y la venta
// quedaba FUERA de su propia cubeta diaria (KPIs de /api/analysis sí la veían
// porque sus fronteras caen en días distintos). Por eso TODAS las comparaciones
// de este endpoint se hacen sobre la parte de día calendario: substr(col,1,10).
// ============================================================================
app.get('/api/analysis/series', authenticate, (req, res) => {
    try {
        const g = String(req.query.granularity || 'mes');
        const GRANS = ['dia', 'semana', 'mes', 'anio'];
        if (!GRANS.includes(g)) {
            return res.status(400).json({ error: "granularity inválida: use dia, semana, mes o anio." });
        }
        const biz = req.query.business && isValidBusiness(req.query.business) ? req.query.business : null;
        // Fase Empresas: scope por EMPRESA activa (company_id). Si no viene, consolidado.
        const companyIdQ = req.query.company_id;
        const companyId = companyIdQ !== undefined && String(companyIdQ) !== '' && !Number.isNaN(Number(companyIdQ))
            ? Number(companyIdQ) : null;

        // Sedes del scope: empresa activa (si viene) > negocio > todas
        const invs = companyId !== null
            ? db.prepare('SELECT id FROM inventories WHERE company_id = ? ORDER BY id').all(companyId)
            : biz
            ? db.prepare('SELECT id FROM inventories WHERE business = ? ORDER BY id').all(biz)
            : db.prepare('SELECT id FROM inventories ORDER BY id').all();
        const invIds = invs.map(i => String(i.id));
        // Scope con 0 sedes (empresa sin inventarios) -> TODO en cero, nunca consolidado accidental.
        const emptyScope = companyId !== null && invIds.length === 0;
        const invPh = invs.map(() => '?').join(',');
        const invFilter = invIds.length ? `AND inventory_id IN (${invPh})` : (emptyScope ? 'AND 1 = 0' : '');
        const invFilter2 = invIds.length ? `AND s.inventory_id IN (${invPh})` : (emptyScope ? 'AND 1 = 0' : '');
        const expFilter = invIds.length ? `AND (ss.inventory_id IN (${invPh}) OR ss.inventory_id IS NULL)` : (emptyScope ? 'AND 1 = 0' : '');
        const scopeIds = invIds; // emptyScope: filtros '1=0' no llevan params

        const p2 = (n2) => String(n2).padStart(2, '0');
        const ds = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

        // --- Ventana navegable ---
        const todayS = ds(new Date());
        if (req.query.end !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.end))) {
            return res.status(400).json({ error: "end inválido: use YYYY-MM-DD." });
        }
        let endS = req.query.end !== undefined ? String(req.query.end) : todayS;
        const endD = new Date(endS + 'T00:00:00');
        if (Number.isNaN(endD.getTime())) {
            return res.status(400).json({ error: "end inválido: fecha inexistente." });
        }
        if (endS > todayS) { endS = todayS; } // borde delantero: nunca al futuro
        const DEF_N = { dia: 30, semana: 12, mes: 12, anio: 0 };
        const MAX_N = { dia: 366, semana: 106, mes: 60, anio: 100 };
        const nGiven = req.query.n !== undefined;
        let n = parseInt(req.query.n, 10);
        if (!Number.isFinite(n) || n < 1) n = DEF_N[g];
        n = Math.min(n, MAX_N[g]);

        // Día calendario de cualquier formato almacenado (robusto ante mezcla
        // 'YYYY-MM-DD HH:MM:SS' / ISO-8601). Ver NOTA fechas arriba.
        const dayOf = (col) => `substr(${col},1,10)`;

        // P&L de una cubeta [bs, be] como días calendario 'YYYY-MM-DD'
        // (mismas fórmulas que /api/analysis: ventas brutas, COGS real por
        // sale_items, gastos por sesión/sede, salarios globales pagados/aprobados)
        const bucketPL = (bs, be) => {
            const v = db.prepare(`SELECT COALESCE(SUM(total),0) AS t FROM sales WHERE ${dayOf('date')} >= ? AND ${dayOf('date')} <= ? ${invFilter}`).get(bs, be, ...scopeIds)?.t || 0;
            const mc = db.prepare(`SELECT COALESCE(SUM(si.quantity * COALESCE(si.cost, p.cost_mx, 0)),0) AS cogs,
                    COALESCE(SUM(si.quantity * si.price),0) AS sv
                FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
                WHERE ${dayOf('s.date')} >= ? AND ${dayOf('s.date')} <= ? ${invFilter2}`).get(bs, be, ...scopeIds);
            const gg = db.prepare(`SELECT COALESCE(SUM(COALESCE(e.amount_cash, e.amount) + COALESCE(e.amount_transfer,0)),0) AS t
                FROM expenses e LEFT JOIN sales_sessions ss ON ss.id = e.session_id
                WHERE ${dayOf('e.date')} >= ? AND ${dayOf('e.date')} <= ? ${expFilter}`).get(bs, be, ...scopeIds)?.t || 0;
            const w = db.prepare(`SELECT COALESCE(SUM(amount),0) AS t FROM wage_payments
                WHERE status IN ('paid','approved') AND ${dayOf('COALESCE(paid_at, requested_at)')} >= ? AND ${dayOf('COALESCE(paid_at, requested_at)')} <= ?${emptyScope ? ' AND 1 = 0' : ''}`).get(bs, be)?.t || 0;
            const gp = (mc?.sv || 0) - (mc?.cogs || 0);
            const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
            return { ventas: r2(v), ganancia_neta: r2(gp - gg - w) };
        };

        const MONTHS_SHORT = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
        const monthLbl = (y, mo) => MONTHS_SHORT[mo - 1] + (y !== new Date().getFullYear() ? ` ${String(y).slice(2)}` : '');

        const buckets = [];
        const refD = new Date(endS + 'T00:00:00'); // = endD ya validado
        if (g === 'dia') {
            // n días terminando en `end` (incluye el día end)
            for (let i = n - 1; i >= 0; i--) {
                const d = new Date(refD.getFullYear(), refD.getMonth(), refD.getDate() - i);
                const key = ds(d);
                buckets.push({ key, label: `${d.getDate()}/${d.getMonth() + 1}`, ...bucketPL(key, key) });
            }
        } else if (g === 'semana') {
            // n semanas (lunes a domingo), la última contiene a `end`
            const dow = (refD.getDay() + 6) % 7; // 0 = lunes
            const thisMon = new Date(refD.getFullYear(), refD.getMonth(), refD.getDate() - dow);
            for (let i = n - 1; i >= 0; i--) {
                const mon = new Date(thisMon.getFullYear(), thisMon.getMonth(), thisMon.getDate() - i * 7);
                const sun0 = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
                // La ultima cubeta (i === 0) nunca va mas alla de `end`: recorte fisico anti-futuro.
                const sun = (i === 0 && sun0 > refD) ? new Date(refD.getFullYear(), refD.getMonth(), refD.getDate()) : sun0;
                buckets.push({ key: ds(mon), label: `${mon.getDate()}/${mon.getMonth() + 1}`, ...bucketPL(ds(mon), ds(sun)) });
            }
        } else if (g === 'mes') {
            // n meses terminando en el mes de `end` (incluye el mes en curso si end=hoy)
            for (let i = n - 1; i >= 0; i--) {
                const d = new Date(refD.getFullYear(), refD.getMonth() - i, 1);
                const y = d.getFullYear(), mo = d.getMonth();
                const lastDay = new Date(y, mo + 1, 0).getDate();
                const key = `${y}-${p2(mo + 1)}`;
                buckets.push({ key, label: monthLbl(y, mo + 1), ...bucketPL(`${key}-01`, `${key}-${p2(lastDay)}`) });
            }
        } else {
            // Años con ventas registradas hasta el año de `end`; n>0 recorta a los últimos n
            const endYear = refD.getFullYear();
            let years = db.prepare(`SELECT DISTINCT substr(date,1,4) AS y FROM sales WHERE substr(date,1,4) <= ? ORDER BY y`)
                .all(String(endYear)).map(r => String(r.y)).filter(y => /^\d{4}$/.test(y));
            if (n > 0) years = years.slice(-n);
            for (const y of years) {
                buckets.push({ key: y, label: y, ...bucketPL(`${y}-01-01`, `${y}-12-31`) });
            }
        }

        res.json({ granularity: g, business: biz, company_id: companyId, end: endS, n: (g === 'anio' && !nGiven) ? 0 : n, buckets });
    } catch (e) {
        logError("GET /api/analysis/series", e);
        res.status(500).json({ error: e.message });
    }
});
//__SERIES_END__

app.post('/api/inventory-counts', authenticate, (req, res) => {
    try {
        const { business, location_id, counted_value, note, date } = req.body || {};
        if (!business || !isValidBusiness(business)) {
            return res.status(400).json({ error: `Campo 'business' requerido (${allowedBusinesses().join(', ')}).` });
        }
        if (!location_id) {
            return res.status(400).json({ error: "Campo 'location_id' requerido." });
        }
        const counted = Number(counted_value);
        if (!Number.isFinite(counted)) {
            return res.status(400).json({ error: "Campo 'counted_value' debe ser numérico." });
        }
        const expected = expectedValueOfLocation(String(location_id));
        const diff = counted - expected;
        const now = new Date();
        const dateStr = date || now.toISOString().slice(0, 10);
        const user = (req.user && (req.user.name || req.user.email)) || null;
        const info = db.prepare(`INSERT INTO inventory_counts (date, business, location_id, expected_value, counted_value, diff, note, user)
                                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(dateStr, business, String(location_id), expected, counted, diff, note || null, user);
        const row = db.prepare('SELECT * FROM inventory_counts WHERE id = ?').get(info.lastInsertRowid);
        res.json(row);
    } catch (e) {
        logError("POST /api/inventory-counts", e);
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/inventory-counts', authenticate, (req, res) => {
    try {
        const { business } = req.query;
        const rows = business && isValidBusiness(business)
            ? db.prepare('SELECT * FROM inventory_counts WHERE business = ? ORDER BY date DESC, id DESC').all(business)
            : db.prepare('SELECT * FROM inventory_counts ORDER BY date DESC, id DESC').all();
        res.json({ counts: rows });
    } catch (e) {
        logError("GET /api/inventory-counts", e);
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/price-changes', authenticate, (req, res) => {
    try {
        const { period, business } = req.query;
        // period=YYYY-MM; default: mes actual
        const month = (period && /^\d{4}-\d{2}$/.test(period))
            ? period
            : new Date().toISOString().slice(0, 7);

        const clauses = ["substr(date, 1, 7) = ?"];
        const params = [month];
        if (business && isValidBusiness(business)) {
            clauses.push("business = ?");
            params.push(business);
        }
        const where = clauses.join(' AND ');
        const changes = db.prepare(`SELECT * FROM price_changes WHERE ${where} ORDER BY date DESC, id DESC`).all(params);

        // Totales desglosados por negocio (sobre el mismo filtro de período)
        const rowsByBiz = db.prepare(`SELECT business, change_type, COUNT(*) AS n, COALESCE(SUM(ABS(diff)), 0) AS amount
                                      FROM price_changes WHERE substr(date, 1, 7) = ? ${business && isValidBusiness(business) ? 'AND business = ?' : ''}
                                      GROUP BY business, change_type`).all(params);
        const totals = { rebajas: 0, aumentos: 0, monto_rebajas: 0, monto_aumentos: 0 };
        const byBusiness = {};
        for (const r of rowsByBiz) {
            byBusiness[r.business] = byBusiness[r.business] || { rebajas: 0, aumentos: 0, monto_rebajas: 0, monto_aumentos: 0 };
            if (r.change_type === 'rebaja') {
                totals.rebajas += r.n; totals.monto_rebajas += r.amount;
                byBusiness[r.business].rebajas += r.n; byBusiness[r.business].monto_rebajas += r.amount;
            } else {
                totals.aumentos += r.n; totals.monto_aumentos += r.amount;
                byBusiness[r.business].aumentos += r.n; byBusiness[r.business].monto_aumentos += r.amount;
            }
        }
        res.json({ period: month, changes, totals: { ...totals, by_business: byBusiness } });
    } catch (e) {
        logError("GET /api/price-changes", e);
        res.status(500).json({ error: e.message });
    }
});

// 3.7 Bulk Delete Products
app.post('/api/products/bulk-delete', authenticate, requireEditor, (req, res) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'Lista de IDs no válida o vacía' });
        }

        const validIds = ids.map(Number).filter(Number.isInteger);
        if (validIds.length === 0) {
            return res.status(400).json({ error: 'IDs inválidos' });
        }

        const placeholders = validIds.map(() => '?').join(',');

        // 1. Delete image files
        try {
            const images = db.prepare(`SELECT url FROM product_images WHERE product_id IN (${placeholders})`).all(...validIds);
            images.forEach(img => {
                const filename = path.basename(img.url);
                const filePath = path.join(__dirname, 'uploads', filename);
                if (fs.existsSync(filePath)) {
                    fs.unlinkSync(filePath);
                }
            });
            db.prepare(`DELETE FROM product_images WHERE product_id IN (${placeholders})`).run(...validIds);
        } catch (e) {
            console.error('Error deleting product images in bulk:', e);
        }

        // 2. Delete inventory records and products
        db.prepare(`DELETE FROM product_inventory WHERE product_id IN (${placeholders})`).run(...validIds);
        const result = db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...validIds);

        res.json({ success: true, deletedCount: result.changes });
    } catch (e) {
        logError("POST /api/products/bulk-delete", e);
        res.status(500).json({ error: e.message });
    }
});

// 4. Update Stock (Move/Set)
app.post('/api/inventory/adjustment', authenticate, requireEditor, (req, res) => {
    try {
        const { product_id, inventory_id, quantity, type } = req.body; // type: 'set', 'add', 'subtract'

        if (!product_id || !inventory_id) return res.status(400).json({ error: 'Faltan datos' });

        const current = db.prepare("SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?").get(product_id, inventory_id);
        let newQty = current ? current.quantity : 0;
        let qtyVal = parseInt(quantity || 0);

        if (type === 'set') newQty = qtyVal;
        else if (type === 'add') newQty += qtyVal;
        else if (type === 'subtract') newQty -= qtyVal;

        if (newQty < 0) newQty = 0; // Prevent negative stock? Or allow? Assuming prevent for now

        db.prepare(`
            INSERT INTO product_inventory (product_id, inventory_id, quantity)
            VALUES (?, ?, ?)
            ON CONFLICT(product_id, inventory_id) DO UPDATE SET quantity = excluded.quantity
        `).run(product_id, inventory_id, newQty);

        // Sincronizar Nexus en tiempo real tras ajuste manual de stock
        refreshNexusInventoryMetrics(inventory_id);

        res.json({ success: true, new_quantity: newQty });

    } catch (e) {
        logError("POST /api/inventory/adjustment", e);
        res.status(500).json({ error: e.message });
    }
});

// Settings & Config Endpoints
app.get('/api/settings', authenticate, (req, res) => {
    const settings = db.prepare("SELECT key, value FROM settings").all();
    const config = settings.reduce((acc, row) => ({ ...acc, [row.key]: row.value }), {});
    res.json(config);
});

// Update settings (admin only)
app.put('/api/settings', authenticate, requireAdmin, (req, res) => {
    try {
        const updates = req.body;
        // FIX QA-17 (2026-12-01): el body debe ser un objeto plano. Antes, un array
        // (ej. [1,2]) se recorría con Object.entries y escribía claves basura '0','1'
        // en la tabla settings, y un body vacío/inesperado no se validaba.
        if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
            return res.status(400).json({ error: 'El cuerpo debe ser un objeto { clave: valor }.' });
        }
        const updateStmt = db.prepare('UPDATE settings SET value = ? WHERE key = ?');
        const insertStmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');

        // FIX 2026-11-30: validar tipo antes de guardar. Antes, PUT con
        // RATE_MXN_USD = "abc" respondía 200 y dejaba la tasa como texto,
        // contaminando todos los cálculos de precio con NaN.
        const numericPrefixes = ['RATE_', 'MARGIN_', 'BANKER_', 'SELLER_BONUS', 'ADMIN_BONUS', 'ADMIN_SALARY'];
        // Las tasas y el margen se usan como divisor/multiplicador: un 0 produce
        // Infinity/NaN en los precios, así que exigen valor estrictamente > 0.
        const strictlyPositive = ['RATE_', 'MARGIN_'];
        const KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
        const rejected = [];
        const clean = {};
        for (const [key, value] of Object.entries(updates)) {
            if (!KEY_RE.test(String(key))) {
                rejected.push({ key, value, reason: 'clave inválida' });
                continue;
            }
            const isNumericKey = numericPrefixes.some(p => String(key).startsWith(p));
            if (isNumericKey) {
                // FIX QA-17: Number('') === 0, así que un campo vaciado en la UI
                // guardaba la tasa en 0 silenciosamente. Se exige valor no vacío.
                const raw = value === null || value === undefined ? '' : String(value).trim();
                const num = raw === '' ? NaN : Number(raw);
                const mustBePositive = strictlyPositive.some(p => String(key).startsWith(p));
                const invalid = !Number.isFinite(num) || (mustBePositive ? num <= 0 : num < 0);
                if (invalid) {
                    rejected.push({ key, value, reason: mustBePositive ? 'debe ser un número mayor que cero' : 'debe ser un número mayor o igual a cero' });
                    continue;
                }
                clean[key] = String(num);
            } else {
                if (value !== null && typeof value === 'object') {
                    rejected.push({ key, value, reason: 'valor no escalar' });
                    continue;
                }
                if (String(value).length > 500) {
                    rejected.push({ key, value: String(value).slice(0, 40) + '…', reason: 'valor demasiado largo' });
                    continue;
                }
                clean[key] = value;
            }
        }
        if (rejected.length) {
            return res.status(400).json({
                error: `Valor inválido para: ${rejected.map(r => r.key).join(', ')}. ${rejected[0].reason}.`,
                rejected
            });
        }

        for (const [key, value] of Object.entries(clean)) {
            const result = updateStmt.run(value, key);
            if (result.changes === 0) {
                insertStmt.run(key, value);
            }
        }
        
        res.json({ success: true });
    } catch (e) {
        console.error('PUT /api/settings error:', e);
        res.status(500).json({ error: e.message });
    }
});

const defaultSettings = [
    { key: 'RATE_MXN_USD', value: 19 },
    { key: 'RATE_USD_MN', value: 550 },
    { key: 'RATE_EUR_MN', value: 590 },
    { key: 'RATE_MXN_MN', value: 17.30 },
    { key: 'MARGIN_MULTIPLIER', value: 3.5 },
    { key: 'BANKER_THRESHOLD', value: 1000 } // FIX error-2 (2026-09-20): seed del umbral del banquero
];

const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
defaultSettings.forEach(s => insertSetting.run(s.key, s.value));

// Seed default inventory
// DESACTIVADO (Yoe, 10-sep): tras Reset de Fábrica la app debe quedar en 0 inventarios.
// El dueño crea sus inventarios con el botón '+' del selector (POST /api/inventories).
// Si algún día hace falta un seed inicial, usar flag en settings como seed_mr_inventories_done.
// const resetInventories = db.prepare('SELECT count(*) as count FROM inventories').get();
// if (resetInventories.count === 0) {
//     const insertInv = db.prepare("INSERT INTO inventories (id, name, code, icon, color, type) VALUES (?, ?, ?, ?, ?, ?)");
//     insertInv.run('alm', 'Almacén MCH', 'ALM', 'ph-warehouse', '#58a6ff', 'warehouse');
//     insertInv.run('mch1', 'MCH 1', 'MCH1', 'ph-storefront', '#3fb950', 'kiosk');
//     insertInv.run('mch2', 'MCH 2', 'MCH2', 'ph-shopping-bag', '#d29922', 'kiosk');
//     console.log("Seeded MCH inventories: ALM, MCH1, MCH2");
// }

// --- HISTORY ENDPOINTS ---
app.get('/api/history/sales', authenticate, (req, res) => {
    try {
        // Sin caché: el navegador revalidaba con 304 y podía seguir mostrando
        // una venta ya eliminada. El historial siempre debe ser fresco.
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.set('Pragma', 'no-cache');
        const { inventory } = req.query;
        const params = [];
        let where = '';
        if (inventory && inventory !== 'all') {
            where = ` WHERE s.inventory_id = ? `;
            params.push(inventory);
        }

        // KANB-I: agrupar por SESIÓN — una fila por sesión con todos sus tickets adentro.
        // 1) Ventas con sesión real
        const sessionRows = db.prepare(`
            SELECT ss.id as session_id, ss.status as session_status, ss.start_time, ss.end_time,
                   ss.user_id, ss.inventory_id as session_inventory,
                   COALESCE(u.username, 'Vendedor') as seller_name
            FROM sales_sessions ss
            LEFT JOIN users u ON ss.user_id = u.id
            ${where ? where.replace(/s\.inventory_id/g, 'ss.inventory_id') : ''}
            ORDER BY ss.start_time DESC
        `).all(...params);

        // 2) Ventas huérfanas (sin session_id — modo offline / legacy)
        const orphanSales = db.prepare(`
            SELECT s.id, s.total, s.date, s.user_id, s.inventory_id, s.payment_method, s.session_id,
                   s.cash_amount, s.transfer_amount,
                   CASE WHEN s.idempotency_key IS NOT NULL THEN 1 ELSE 0 END as is_offline,
                   COALESCE(u.username, 'Vendedor') as seller_name
            FROM sales s
            LEFT JOIN users u ON s.user_id = u.id
            WHERE s.session_id IS NULL ${where ? 'AND s.inventory_id = ?' : ''}
            ORDER BY s.date DESC
        `).all(...params);

        // Tickets + items de cada sesión
        const ticketsBySession = {};
        const sessIds = sessionRows.map(r => r.session_id);
        if (sessIds.length > 0) {
            const placeholders = sessIds.map(() => '?').join(',');
            const ticketRows = db.prepare(`
                SELECT s.id, s.session_id, s.total, s.date, s.payment_method, s.cash_amount, s.transfer_amount,
                       CASE WHEN s.idempotency_key IS NOT NULL THEN 1 ELSE 0 END as is_offline,
                       json_group_array(
                           json_object(
                               'product_id', si.product_id,
                               'name', COALESCE(p.name, 'Producto'),
                               'quantity', si.quantity,
                               'price', si.price,
                               'cost', si.cost,
                               'image_url', COALESCE((SELECT pi.url FROM product_images pi WHERE pi.product_id = si.product_id LIMIT 1), '')
                           )
                       ) as items_json
                FROM sales s
                LEFT JOIN sale_items si ON s.id = si.sale_id
                LEFT JOIN products p ON si.product_id = p.id
                WHERE s.session_id IN (${placeholders})
                GROUP BY s.id ORDER BY s.date ASC
            `).all(...sessIds);
            for (const t of ticketRows) {
                let items = [];
                try {
                    items = JSON.parse(t.items_json || '[]').filter(it => it.name && it.quantity);
                } catch (_) {}
                if (!ticketsBySession[t.session_id]) ticketsBySession[t.session_id] = [];
                ticketsBySession[t.session_id].push({
                    id: t.id,
                    date: t.date,
                    total: t.total,
                    payment_method: t.payment_method || 'cash',
                    cash_amount: t.cash_amount,
                    transfer_amount: t.transfer_amount,
                    is_offline: !!t.is_offline,
                    items: items.length > 0 ? items : [{ name: 'Venta General', quantity: 1, price: t.total }]
                });
            }
        }

        const invLabel = (inv) => inv === 'alm' ? 'Almacén' : (inv === 'mch1' ? 'MCH 1' : (inv === 'mch2' ? 'MCH 2' : (inv || 'MCH 1')));

        const groups = sessionRows.map(ss => {
            const tickets = ticketsBySession[ss.session_id] || [];
            const total = tickets.reduce((a, t) => a + (t.total || 0), 0);
            // KANB-I: un solo pase — usar cash_amount/transfer_amount si existen; si no, inferir del método.
            // Evita doble conteo: un ticket mixed aporta una vez a cada columna, no dos veces a cash.
            let cash = 0, transfer = 0;
            for (const t of tickets) {
                if (t.cash_amount != null || t.transfer_amount != null) {
                    cash += (t.cash_amount || 0);
                    transfer += (t.transfer_amount || 0);
                } else if ((t.payment_method || 'cash') === 'cash') {
                    cash += t.total || 0;
                } else if (t.payment_method === 'transfer') {
                    transfer += t.total || 0;
                }
            }
            return {
                id: ss.session_id,               // id de grupo = session_id (para expandir/eliminar)
                session_id: ss.session_id,
                date: ss.start_time,
                end_date: ss.end_time,
                status: ss.session_status || 'closed',
                session_status: ss.session_status || 'closed',
                seller: ss.seller_name,
                seller_id: ss.user_id,
                inventory: invLabel(ss.session_inventory),
                inventory_id: ss.session_inventory,
                total,
                cash_amount: cash,
                transfer_amount: transfer,
                tickets_count: tickets.length,
                tickets,
                // items aplanado para compatibilidad con edición/POS
                items: tickets.flatMap(t => t.items)
            };
        });

        // Huérfanas: cada venta es su propio grupo (id virtual sale-<id>)
        for (const s of orphanSales) {
            let items = [];
            try {
                const r = db.prepare(`
                    SELECT json_group_array(json_object(
                        'product_id', si.product_id, 'name', COALESCE(p.name, 'Producto'),
                        'quantity', si.quantity, 'price', si.price, 'cost', si.cost
                    )) as j FROM sale_items si LEFT JOIN products p ON si.product_id = p.id WHERE si.sale_id = ?
                `).get(s.id);
                items = JSON.parse(r?.j || '[]').filter(it => it.name && it.quantity);
            } catch (_) {}
            if (items.length === 0) items = [{ name: 'Venta General', quantity: 1, price: s.total }];
            groups.push({
                id: `sale-${s.id}`,
                session_id: null,
                orphan_sale_id: s.id,
                date: s.date,
                end_date: null,
                status: 'closed',
                session_status: 'closed',
                seller: s.seller_name,
                seller_id: s.user_id,
                inventory: invLabel(s.inventory_id),
                inventory_id: s.inventory_id,
                total: s.total,
                cash_amount: s.payment_method === 'cash' ? s.total : (s.cash_amount || 0),
                transfer_amount: s.payment_method === 'transfer' ? s.total : (s.transfer_amount || 0),
                tickets_count: 1,
                tickets: [{ id: s.id, date: s.date, total: s.total, payment_method: s.payment_method || 'cash', cash_amount: s.cash_amount, transfer_amount: s.transfer_amount, is_offline: !!s.is_offline, items }],
                items
            });
        }

        // Ordenar por fecha descendente
        groups.sort((a, b) => new Date(b.date) - new Date(a.date));
        res.json(groups);
    } catch (e) {
        logError("GET /api/history/sales", e);
        res.status(500).json({ error: e.message });
    }
});

// --- KANB-H: DETALLE COMPLETO DE VENTA (tickets, productos, gastos, totales) ---
app.get('/api/history/sales/:id/detail', authenticate, (req, res) => {
    try {
        const saleId = req.params.id;
        const sale = db.prepare(`
            SELECT s.*, u.username as seller_name, ss.status as session_status
            FROM sales s
            LEFT JOIN users u ON s.user_id = u.id
            LEFT JOIN sales_sessions ss ON s.session_id = ss.id
            WHERE s.id = ?
        `).get(saleId);
        if (!sale) return res.status(404).json({ error: "Venta no encontrada." });

        const items = db.prepare(`
            SELECT si.id, si.product_id, si.quantity, si.price, si.cost,
                   COALESCE(p.name, 'Producto') as name,
                   COALESCE(pi.url, '') as image_url
            FROM sale_items si
            LEFT JOIN products p ON si.product_id = p.id
            LEFT JOIN product_images pi ON pi.product_id = p.id
            WHERE si.sale_id = ?
        `).all(saleId);

        // Gastos registrados en la misma sesión (contexto del día de la venta)
        let saleExpenses = [];
        if (sale.session_id) {
            saleExpenses = db.prepare(`
                SELECT id, type, amount, description, payment_method, date
                FROM expenses
                WHERE session_id = ?
                ORDER BY date DESC
            `).all(sale.session_id);
        }

        res.json({
            sale: {
                id: sale.id,
                date: sale.date,
                total: sale.total,
                payment_method: sale.payment_method,
                cash_amount: sale.cash_amount,
                transfer_amount: sale.transfer_amount,
                notes: sale.notes,
                seller: sale.seller_name,
                session_id: sale.session_id,
                session_status: sale.session_status,
                inventory_id: sale.inventory_id
            },
            items,
            expenses: saleExpenses,
            totals: {
                products: items.reduce((a, i) => a + i.quantity * i.price, 0),
                expenses_cash: saleExpenses.filter(e => e.payment_method === 'cash').reduce((a, e) => a + e.amount, 0),
                expenses_transfer: saleExpenses.filter(e => e.payment_method === 'transfer').reduce((a, e) => a + e.amount, 0),
                cash: sale.cash_amount || 0,
                transfer: sale.transfer_amount || 0
            }
        });
    } catch (e) {
        logError("Sale Detail", e);
        res.status(500).json({ error: e.message });
    }
});

// --- KANB-H: ELIMINAR VENTA CON RESTAURACIÓN COMPLETA ---
// Devuelve productos al inventario, revierte gastos y deja la venta como si no hubiera existido.
// BUGFIX 2026-11-30: se elimina el bloqueo por sesión cerrada. Dueño/admin deben poder
// borrar cualquier venta del historial. restore_stock=0 borra el registro sin tocar stock.
app.delete('/api/history/sales/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const saleId = req.params.id;
        const restoreStock = String(req.query.restore_stock ?? '1') !== '0';
        const sale = db.prepare("SELECT * FROM sales WHERE id = ?").get(saleId);
        // Idempotente: si ya no existe, el cliente que la seguía viendo se queda tranquilo.
        if (!sale) return res.json({ success: true, already_deleted: true, message: `La venta #${saleId} ya no existía en el servidor.` });

        const items = db.prepare("SELECT * FROM sale_items WHERE sale_id = ?").all(saleId);

        const tx = db.transaction(() => {
            // 1) Devolver productos al inventario de la sede de la venta
            if (restoreStock) {
                for (const it of items) {
                    if (!it.product_id) continue;
                    const inv = db.prepare("SELECT * FROM product_inventory WHERE product_id = ? AND inventory_id = ?").get(it.product_id, sale.inventory_id);
                    if (inv) {
                        db.prepare("UPDATE product_inventory SET quantity = quantity + ? WHERE product_id = ? AND inventory_id = ?")
                            .run(it.quantity, it.product_id, sale.inventory_id);
                    } else {
                        db.prepare("INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)")
                            .run(it.product_id, sale.inventory_id, it.quantity);
                    }
                }
            }

            // 2) Eliminar items y la venta
            db.prepare("DELETE FROM sale_items WHERE sale_id = ?").run(saleId);
            db.prepare("DELETE FROM sales WHERE id = ?").run(saleId);

            // 3) Recalcular totales de la sesión si existe
            //    OJO: el LEFT JOIN con sale_items multiplicaba total_sales por el número
            //    de líneas de cada venta. Se usan subconsultas independientes.
            if (sale.session_id) {
                const agg = db.prepare(`
                    SELECT
                        COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.session_id = ?), 0) AS total_sales,
                        COALESCE((SELECT SUM(si.quantity * si.cost)
                                  FROM sale_items si
                                  JOIN sales s2 ON s2.id = si.sale_id
                                  WHERE s2.session_id = ?), 0) AS total_cost
                `).get(sale.session_id, sale.session_id);
                const profit = agg.total_sales - agg.total_cost;
                const wage = profit > 0 ? profit * 0.05 : 0;
                db.prepare("UPDATE sales_sessions SET total_sales = ?, total_cost = ?, total_profit = ?, wage_amount = ? WHERE id = ?")
                    .run(agg.total_sales, agg.total_cost, profit, wage, sale.session_id);
            }
        });
        tx();

        console.log(`[AUDIT] Venta #${saleId} eliminada por ${req.user?.username || 'admin'} (restore_stock=${restoreStock ? 'si' : 'no'}, sesion=${sale.session_id || 'ninguna'}, total=${sale.total})`);
        res.json({
            success: true,
            restore_stock: restoreStock,
            message: restoreStock
                ? `Venta #${saleId} eliminada. Los productos volvieron al inventario de ${sale.inventory_id}.`
                : `Venta #${saleId} eliminada. El inventario no se modificó.`
        });
    } catch (e) {
        logError("Delete Sale", e);
        res.status(500).json({ error: e.message });
    }
});

// --- ELIMINAR SESIÓN COMPLETA (fila del historial) ---
// Borra la sesión y todas sus ventas. Sirve también para limpiar filas huérfanas en
// $0.00 que antes no se podían eliminar desde la interfaz. restore_stock=1 por defecto.
app.delete('/api/history/sessions/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const sessionId = req.params.id;
        const restoreStock = String(req.query.restore_stock ?? '1') !== '0';
        const session = db.prepare("SELECT * FROM sales_sessions WHERE id = ?").get(sessionId);
        if (!session) return res.json({ success: true, already_deleted: true, message: `La sesión #${sessionId} ya no existía.` });

        const sales = db.prepare("SELECT * FROM sales WHERE session_id = ?").all(sessionId);
        const saleIds = sales.map(s => s.id);

        const tx = db.transaction(() => {
            if (restoreStock) {
                for (const s of sales) {
                    const items = db.prepare("SELECT * FROM sale_items WHERE sale_id = ?").all(s.id);
                    const invId = s.inventory_id || session.inventory_id;
                    for (const it of items) {
                        if (!it.product_id) continue;
                        const inv = db.prepare("SELECT * FROM product_inventory WHERE product_id = ? AND inventory_id = ?").get(it.product_id, invId);
                        if (inv) {
                            db.prepare("UPDATE product_inventory SET quantity = quantity + ? WHERE product_id = ? AND inventory_id = ?")
                                .run(it.quantity, it.product_id, invId);
                        } else {
                            db.prepare("INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)")
                                .run(it.product_id, invId, it.quantity);
                        }
                    }
                }
            }

            for (const id of saleIds) {
                db.prepare("DELETE FROM sale_items WHERE sale_id = ?").run(id);
            }
            db.prepare("DELETE FROM sales WHERE session_id = ?").run(sessionId);
            const cashTables = ['expenses', 'cash_injections', 'currency_purchases', 'wage_payments', 'returns', 'cash_deliveries', 'cash_entries', 'fx_requests'];
            for (const t of cashTables) {
                try { db.prepare(`DELETE FROM ${t} WHERE session_id = ?`).run(sessionId); } catch (_) { /* tabla sin session_id */ }
            }

            db.prepare("DELETE FROM sales_sessions WHERE id = ?").run(sessionId);
        });
        tx();

        console.log(`[AUDIT] Sesion #${sessionId} eliminada por ${req.user?.username || 'admin'} (ventas=${saleIds.length}, restore_stock=${restoreStock ? 'si' : 'no'})`);
        res.json({
            success: true,
            sales_deleted: saleIds.length,
            restore_stock: restoreStock,
            message: `Sesión #${sessionId} eliminada con ${saleIds.length} venta(s).`
        });
    } catch (e) {
        logError("Delete Session", e);
        res.status(500).json({ error: e.message });
    }
});

// --- EDITAR VENTA EN EL HISTORIAL (sin pasar por el POS) ---
// Reemplaza las líneas de una venta existente ajustando el stock por diferencia.
app.put('/api/history/sales/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const saleId = req.params.id;
        const { items, payment_method, notes } = req.body || {};
        const sale = db.prepare("SELECT * FROM sales WHERE id = ?").get(saleId);
        if (!sale) return res.status(404).json({ error: "Venta no encontrada." });
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: "La venta debe tener al menos un producto." });
        }

        const clean = items
            .map(it => ({
                product_id: it.product_id ?? null,
                quantity: Number(it.quantity),
                price: Number(it.price),
                cost: Number(it.cost ?? 0)
            }))
            .filter(it => it.quantity > 0 && Number.isFinite(it.price));

        if (clean.length === 0) return res.status(400).json({ error: "Cantidades inválidas." });

        const oldItems = db.prepare("SELECT * FROM sale_items WHERE sale_id = ?").all(saleId);
        const total = clean.reduce((a, it) => a + it.quantity * it.price, 0);
        const pm = payment_method || sale.payment_method || 'cash';

        const tx = db.transaction(() => {
            const invId = sale.inventory_id;
            for (const it of oldItems) {
                if (!it.product_id) continue;
                db.prepare("UPDATE product_inventory SET quantity = quantity + ? WHERE product_id = ? AND inventory_id = ?")
                    .run(it.quantity, it.product_id, invId);
            }
            for (const it of clean) {
                if (!it.product_id) continue;
                const inv = db.prepare("SELECT * FROM product_inventory WHERE product_id = ? AND inventory_id = ?").get(it.product_id, invId);
                if (inv) {
                    db.prepare("UPDATE product_inventory SET quantity = quantity - ? WHERE product_id = ? AND inventory_id = ?")
                        .run(it.quantity, it.product_id, invId);
                } else {
                    db.prepare("INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, ?)")
                        .run(it.product_id, invId, -it.quantity);
                }
            }

            db.prepare("DELETE FROM sale_items WHERE sale_id = ?").run(saleId);
            const ins = db.prepare("INSERT INTO sale_items (sale_id, product_id, quantity, price, cost) VALUES (?, ?, ?, ?, ?)");
            for (const it of clean) ins.run(saleId, it.product_id, it.quantity, it.price, it.cost);

            db.prepare("UPDATE sales SET total = ?, items_count = ?, payment_method = ?, cash_amount = ?, transfer_amount = ?, notes = COALESCE(?, notes) WHERE id = ?")
                .run(total, clean.length, pm, pm === 'cash' ? total : 0, pm === 'transfer' ? total : 0, notes ?? null, saleId);

            if (sale.session_id) {
                const agg = db.prepare(`
                    SELECT
                        COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.session_id = ?), 0) AS total_sales,
                        COALESCE((SELECT SUM(si.quantity * si.cost)
                                  FROM sale_items si
                                  JOIN sales s2 ON s2.id = si.sale_id
                                  WHERE s2.session_id = ?), 0) AS total_cost
                `).get(sale.session_id, sale.session_id);
                const profit = agg.total_sales - agg.total_cost;
                const wage = profit > 0 ? profit * 0.05 : 0;
                db.prepare("UPDATE sales_sessions SET total_sales = ?, total_cost = ?, total_profit = ?, wage_amount = ? WHERE id = ?")
                    .run(agg.total_sales, agg.total_cost, profit, wage, sale.session_id);
            }
        });
        tx();

        console.log(`[AUDIT] Venta #${saleId} editada por ${req.user?.username || 'admin'} (total ${sale.total} -> ${total})`);
        res.json({ success: true, total, message: `Venta #${saleId} actualizada. Nuevo total: $${total.toFixed(2)}.` });
    } catch (e) {
        logError("Update Sale", e);
        res.status(500).json({ error: e.message });
    }
});

// --- PURCHASES & TRANSFERS COMBINED INVENTORY HISTORY API ---

// Get all entries (purchases + transfers) with items for inventory history
app.get('/api/purchases', authenticate, (req, res) => {
    try {
        const { inventory_id } = req.query;
        let purchases = [];
        
        // Si el inventario es alm o global, o para kioscos si tienen entradas registradas
        let purchasesQuery = `
            SELECT p.*, u.username as user_name, 'purchase' as record_type
            FROM purchases p
            LEFT JOIN users u ON p.user_id = u.id
        `;
        const pParams = [];
        if (inventory_id) {
            // Filtrar estrictamente las compras por inventario exacto
            purchasesQuery += ` WHERE (p.inventory_id = ?)`;
            pParams.push(inventory_id);
        }
        purchasesQuery += ` ORDER BY p.date DESC LIMIT 1000`;
        purchases = db.prepare(purchasesQuery).all(...pParams);

        const getPurchaseItems = db.prepare(`
            SELECT pi.*, pr.name as product_name, pr.code as product_code
            FROM purchase_items pi
            JOIN products pr ON pi.product_id = pr.id
            WHERE pi.purchase_id = ?
        `);

        const formattedPurchases = purchases.map(p => ({
            ...p,
            record_type: 'purchase',
            status: p.status || 'received',
            supplier: p.supplier || (p.inventory_id === 'alm' ? 'Proveedor Externo' : 'Almacén MCH'),
            items: getPurchaseItems.all(p.id)
        }));

        // Traer traslados donde el inventario activo sea estrictamente origen o destino
        let transfersQuery = `
            SELECT t.*, 
                   creator.username as created_by_name,
                   receiver.username as received_by_name,
                   'transfer' as record_type
            FROM transfers t
            LEFT JOIN users creator ON t.created_by = creator.id
            LEFT JOIN users receiver ON t.received_by = receiver.id
            WHERE 1=1
        `;
        const tParams = [];
        if (inventory_id) {
            transfersQuery += ` AND (t.source_inventory = ? OR t.target_inventory = ?)`;
            tParams.push(inventory_id, inventory_id);
        }
        transfersQuery += ` ORDER BY t.created_at DESC LIMIT 500`;
        const transfers = db.prepare(transfersQuery).all(...tParams);

        const getTransferItems = db.prepare(`
            SELECT ti.*, pr.name as product_name, pr.code as product_code, pr.image as product_image,
                   COALESCE(pr.sale_price_manual, 0) as sale_price,
                   COALESCE(pr.cost_mx, 0) as cost_price,
                   COALESCE(pr.sale_price_manual, pr.cost_mx, 0) as price,
                   COALESCE(pr.cost_mx, 0) as cost
            FROM transfer_items ti
            LEFT JOIN products pr ON ti.product_id = pr.id
            WHERE ti.transfer_id = ?
        `);

        const formattedTransfers = transfers.map(t => {
            const items = getTransferItems.all(t.id);
            const totalVal = items.reduce((sum, item) => sum + (item.quantity * (item.sale_price || item.price || 0)), 0);
            const totalCost = items.reduce((sum, item) => sum + (item.quantity * (item.cost_price || item.cost || 0)), 0);
            const invLabel = (id) => id === 'alm' ? 'Almacén MCH' : (id === 'mch1' ? 'MCH 1' : (id === 'mch2' ? 'MCH 2' : (id || '').toUpperCase()));

            let supplierLabel = '';
            if (inventory_id) {
                if (t.target_inventory === inventory_id) {
                    supplierLabel = `Traslado desde ${invLabel(t.source_inventory)}`;
                } else {
                    supplierLabel = `Traslado enviado a ${invLabel(t.target_inventory)}`;
                }
            } else {
                supplierLabel = `${invLabel(t.source_inventory)} ➔ ${invLabel(t.target_inventory)}`;
            }

            return {
                id: `tr_${t.id}`,
                transfer_id: t.id,
                record_type: 'transfer',
                date: t.created_at || new Date().toISOString(),
                supplier: supplierLabel,
                source_inventory: t.source_inventory,
                target_inventory: t.target_inventory,
                total: totalVal,
                total_cost: totalCost,
                currency: 'MN',
                status: t.status || 'pending',
                notes: t.notes,
                user_name: t.created_by_name,
                items: items
            };
        });

        // Combinar compras y traslados ordenados por fecha descendente (lo más nuevo arriba)
        const combined = [...formattedTransfers, ...formattedPurchases].sort((a, b) => new Date(b.date) - new Date(a.date));

        res.json(combined);
    } catch (e) {
        console.error('GET /api/purchases error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Get single purchase with items
app.get('/api/purchases/:id', authenticate, (req, res) => {
    try {
        const { id } = req.params;
        
        const purchase = db.prepare(`
            SELECT p.*, u.username as user_name
            FROM purchases p
            LEFT JOIN users u ON p.user_id = u.id
            WHERE p.id = ?
        `).get(id);
        
        if (!purchase) {
            return res.status(404).json({ error: 'Compra no encontrada' });
        }
        
        const items = db.prepare(`
            SELECT pi.*, pr.name as product_name, pr.code as product_code
            FROM purchase_items pi
            JOIN products pr ON pi.product_id = pr.id
            WHERE pi.purchase_id = ?
        `).all(id);
        
        res.json({ ...purchase, items });
    } catch (e) {
        console.error('GET /api/purchases/:id error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Create new purchase
app.post('/api/purchases', authenticate, requireEditor, (req, res) => {
    try {
        const { supplier, items, total, currency, exchange_rate, notes, payment_method, inventory_id } = req.body;
        
        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'Se requieren items para la compra' });
        }
        
        // FIX QA: fallback robusto (mch1 ya no existe en la DB real)
        const fallbackInv = inventory_id || req.user.inventory_id
            || (db.prepare('SELECT id FROM inventories ORDER BY id LIMIT 1').get()?.id);
        if (!fallbackInv) {
            return res.status(400).json({ error: 'No hay inventarios creados' });
        }

        const result = db.transaction(() => {
            // Insert purchase
            const purchaseResult = db.prepare(`
                INSERT INTO purchases (supplier, total, currency, exchange_rate, user_id, notes, payment_method, inventory_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                supplier || '',
                total || 0,
                currency || 'MN',
                exchange_rate || 1,
                req.user.id,
                notes || '',
                payment_method || 'cash',
                fallbackInv // FIX E3 (2026-09-20): persistir el inventario real usado
            );
            
            const purchaseId = purchaseResult.lastInsertRowid;
            
            // Insert items and update inventory
            const insertItem = db.prepare(`
                INSERT INTO purchase_items (purchase_id, product_id, quantity, cost_price, cost_price_currency)
                VALUES (?, ?, ?, ?, ?)
            `);
            
            const updateInventory = db.prepare(`
                INSERT INTO product_inventory (product_id, inventory_id, quantity)
                VALUES (?, ?, ?)
                ON CONFLICT(product_id, inventory_id) 
                DO UPDATE SET quantity = quantity + excluded.quantity
            `);
            
            for (const item of items) {
                insertItem.run(
                    purchaseId,
                    item.product_id,
                    item.quantity,
                    item.cost_price,
                    item.cost_price_currency || currency || 'MN'
                );
                
                // Update inventory
                updateInventory.run(item.product_id, fallbackInv, item.quantity);
                // FIX 2026-12-01: la compra sumaba stock en la sede pero dejaba
                // products.quantity congelado (espejo desincronizado). Se recalcula aquí.
                recalcProductQty(item.product_id);
            }
            
            return purchaseId;
                    })();
        
                    // Sincronizar Nexus en tiempo real (stock tras entrada de mercancía)
                    refreshNexusInventoryMetrics(fallbackInv);

                    res.json({ success: true, id: result });
    } catch (e) {
        console.error('POST /api/purchases error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Delete purchase (revert inventory)
app.delete('/api/purchases/:id', authenticate, requireAdmin, (req, res) => {
    try {
        const { id } = req.params;
        const { inventory_id } = req.body || {}; // FIX E3: DELETE puede venir sin body
        
        const purchase = db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);
        if (!purchase) {
            return res.status(404).json({ error: 'Compra no encontrada' });
        }
        // FIX E3 (2026-09-20): usar el inventario REAL persistido en la compra. El fallback
        // 'mch1' no existe y hacia que el revert no tocara ninguna fila (stock inflado en silencio).
        const revertInvId = purchase.inventory_id || (req.body || {}).inventory_id;
        const revertInvOk = revertInvId && db.prepare('SELECT 1 FROM inventories WHERE id = ?').get(revertInvId);
        if (!revertInvOk) {
            return res.status(400).json({ error: 'Inventario de la compra no valido o no especificado. Indica inventory_id.' });
        }
        
        db.transaction(() => {
            // Get items to revert inventory
            const items = db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ?').all(id);
            
            const revertInventory = db.prepare(`
                UPDATE product_inventory 
                SET quantity = quantity - ?
                WHERE product_id = ? AND inventory_id = ?
            `);
            
            for (const item of items) {
                revertInventory.run(item.quantity, item.product_id, revertInvId); // FIX E3
                // FIX 2026-12-01: recalcular el espejo tras revertir el stock.
                recalcProductQty(item.product_id);
            }
            
            // Delete purchase (cascade will delete items)
            db.prepare('DELETE FROM purchases WHERE id = ?').run(id);
        })();
        
        res.json({ success: true });
    } catch (e) {
        console.error('DELETE /api/purchases/:id error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Get purchase history (legacy endpoint for compatibility)
app.get('/api/history/purchases', authenticate, (req, res) => {
    try {
        const purchases = db.prepare(`
            SELECT p.id, p.supplier, p.total, p.date, p.notes, p.currency, p.payment_method
            FROM purchases p
            ORDER BY p.date DESC
            LIMIT 1000
        `).all();
        res.json(purchases);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/history/losses', authenticate, (req, res) => {
    try {
        const losses = db.prepare(`
            SELECT l.id, l.product_id, l.quantity, l.reason, l.date, p.name as product_name
            FROM losses l
            LEFT JOIN products p ON l.product_id = p.id
            ORDER BY l.date DESC
            LIMIT 1000
        `).all();
        res.json(losses);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- MIGRATION ENDPOINT (Legacy Data) ---
app.post('/api/admin/migrate-legacy', (req, res) => {
    // Only admin can run migration
    if (req.user.role !== 'admin' && req.user.role !== 'owner') {
        return res.status(403).json({ error: 'Solo administradores pueden ejecutar migraciones' });
    }

    try {
        const { exec } = require('child_process');
        const scriptPath = path.join(__dirname, 'scripts', 'migrate_legacy.js');

        // Check if legacy database exists
        const legacyDbPath = path.join(__dirname, 'uploads', 'backup_legacy.db');
        if (!fs.existsSync(legacyDbPath)) {
            return res.status(400).json({
                error: 'No se encontró la base de datos legacy',
                message: 'Asegúrate de haber subido y descomprimido el archivo .mnx'
            });
        }

        // Run migration script
        exec(`node "${scriptPath}"`, (error, stdout, stderr) => {
            if (error) {
                console.error('Migration error:', error);
                return res.status(500).json({
                    error: 'Error en la migración',
                    details: stderr
                });
            }

            console.log('Migration output:', stdout);
            res.json({
                success: true,
                message: 'Migración completada',
                output: stdout
            });
        });

    } catch (e) {
        logError("POST /api/admin/migrate-legacy", e);
        res.status(500).json({ error: e.message });
    }
});

// ==================== BACKUP / RESTORE SYSTEM ====================

// Listar todos los backups disponibles
app.get('/api/backup/list', authenticate, requireAdmin, (req, res) => {
    try {
        const files = fs.readdirSync(backupDir)
            .filter(f => f.endsWith('.zip'))
            .map(f => {
                const stat = fs.statSync(path.join(backupDir, f));
                return {
                    filename: f,
                    size: stat.size,
                    sizeFormatted: (stat.size / 1024 / 1024).toFixed(2) + ' MB',
                    date: stat.mtime.toISOString(),
                    dateFormatted: stat.mtime.toLocaleString('es-ES')
                };
            })
            .sort((a, b) => new Date(b.date) - new Date(a.date));
        res.json(files);
    } catch (e) {
        logError("GET /api/backup/list", e);
        res.status(500).json({ error: e.message });
    }
});

// Crear un backup completo de la base de datos
app.post('/api/backup/create', authenticate, requireAdmin, async (req, res) => {
    try {
        const now = new Date();
        const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const backupName = `backup-${timestamp}.zip`;
        const backupPath = path.join(backupDir, backupName);

        // 1. Crear backup de la DB copiando el archivo (con checkpoint WAL primero)
        const backupDbPath = path.join(backupDir, `inventory-${timestamp}.db`);
        db.pragma('wal_checkpoint(FULL)'); // Forzar escritura del WAL al archivo principal
        fs.copyFileSync(dbPath, backupDbPath);

        // 2. Crear ZIP con la DB + imágenes
        const output = fs.createWriteStream(backupPath);
        const archive = archiver('zip', { zlib: { level: 9 } });

        archive.on('error', (err) => {
            throw err;
        });

        output.on('close', () => {
            // Eliminar la DB temporal
            try { fs.unlinkSync(backupDbPath); } catch (e) {}
            const stat = fs.statSync(backupPath);
            res.json({
                success: true,
                filename: backupName,
                size: stat.size,
                sizeFormatted: (stat.size / 1024 / 1024).toFixed(2) + ' MB',
                date: now.toISOString()
            });
        });

        archive.pipe(output);
        archive.file(backupDbPath, { name: 'inventory.db' });

        // Incluir imágenes si existen
        if (fs.existsSync(uploadDir)) {
            archive.directory(uploadDir, 'uploads');
        }

        archive.finalize();
    } catch (e) {
        logError("POST /api/backup/create", e);
        res.status(500).json({ error: e.message });
    }
});

// Restaurar un backup (subir archivo ZIP)
app.post('/api/backup/restore', authenticate, requireAdmin, (req, res) => {
    const upload = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => cb(null, backupDir),
            filename: (req, file, cb) => cb(null, 'restore-temp.zip')
        })
    }).single('backup');

    upload(req, res, async (err) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        try {
            if (!req.file) {
                return res.status(400).json({ error: 'No se subió ningún archivo' });
            }

            const zipPath = path.join(backupDir, 'restore-temp.zip');
            const extractDir = path.join(backupDir, 'restore-extract');

            // Limpiar directorio de extracción si existe
            if (fs.existsSync(extractDir)) {
                fs.rmSync(extractDir, { recursive: true });
            }
            fs.mkdirSync(extractDir, { recursive: true });

            // Extraer ZIP
            const { execSync } = require('child_process');
            const unzipper = require('unzipper');
            const zipBuffer = fs.readFileSync(zipPath);
            await new Promise((resolve, reject) => {
                unzipper.Open.buffer(zipBuffer)
                    .then(d => d.extract({ path: extractDir, concurrency: 5 }))
                    .then(resolve)
                    .catch(reject);
            });

            // Verificar que existe inventory.db en el ZIP extraído
            const restoredDbPath = path.join(extractDir, 'inventory.db');
            if (!fs.existsSync(restoredDbPath)) {
                return res.status(400).json({ error: 'El archivo ZIP no contiene inventory.db' });
            }

            // 1. Hacer backup de la DB actual antes de restaurar (por seguridad)
            const safetyBackupPath = path.join(backupDir, `pre-restore-${Date.now()}.db`);
            db.pragma('wal_checkpoint(FULL)');
            fs.copyFileSync(dbPath, safetyBackupPath);

            // 2. Cerrar la conexión actual y reemplazar la DB
            db.close();
            fs.copyFileSync(restoredDbPath, dbPath);

            // 3. Restaurar imágenes si están en el ZIP
            const restoredUploads = path.join(extractDir, 'uploads');
            if (fs.existsSync(restoredUploads)) {
                if (fs.existsSync(uploadDir)) {
                    fs.rmSync(uploadDir, { recursive: true });
                }
                fs.cpSync(restoredUploads, uploadDir, { recursive: true });
            }

            // 4. Reabrir la DB restaurada
            // Nota: Como db es const, necesitamos reiniciar el server
            // Limpiar temporales
            try { fs.unlinkSync(zipPath); } catch (e) {}
            try { fs.rmSync(extractDir, { recursive: true }); } catch (e) {}

            res.json({
                success: true,
                message: 'Backup restaurado. El servidor se reiniciará para aplicar los cambios.',
                safetyBackup: path.basename(safetyBackupPath)
            });

            // Reiniciar el servidor después de 2 segundos
            setTimeout(() => {
                console.log('[Backup] Restauración completada. Reiniciando servidor...');
                process.exit(0); // En el .bat o PM2 se reiniciará automáticamente
            }, 2000);

        } catch (e) {
            logError("POST /api/backup/restore", e);
            res.status(500).json({ error: e.message });
        }
    });
});

// Restaurar un backup existente por nombre de archivo
app.post('/api/backup/restore/:filename', authenticate, requireAdmin, async (req, res) => {
    try {
        const filename = req.params.filename;
        const zipPath = path.join(backupDir, filename);

        if (!fs.existsSync(zipPath)) {
            return res.status(404).json({ error: 'Backup no encontrado' });
        }

        const extractDir = path.join(backupDir, 'restore-extract');

        // Limpiar directorio de extracción si existe
        if (fs.existsSync(extractDir)) {
            fs.rmSync(extractDir, { recursive: true });
        }
        fs.mkdirSync(extractDir, { recursive: true });

        // Extraer ZIP
        const unzipper = require('unzipper');
        const zipBuffer = fs.readFileSync(zipPath);
        await new Promise((resolve, reject) => {
            unzipper.Open.buffer(zipBuffer)
                .then(d => d.extract({ path: extractDir, concurrency: 5 }))
                .then(resolve)
                .catch(reject);
        });

        // Verificar que existe inventory.db
        const restoredDbPath = path.join(extractDir, 'inventory.db');
        if (!fs.existsSync(restoredDbPath)) {
            return res.status(400).json({ error: 'El backup no contiene inventory.db' });
        }

        // 1. Backup de seguridad de la DB actual
        const safetyBackupPath = path.join(backupDir, `pre-restore-${Date.now()}.db`);
        db.pragma('wal_checkpoint(FULL)');
        fs.copyFileSync(dbPath, safetyBackupPath);

        // 2. Cerrar DB y reemplazar
        db.close();
        fs.copyFileSync(restoredDbPath, dbPath);

        // 3. Restaurar imágenes
        const restoredUploads = path.join(extractDir, 'uploads');
        if (fs.existsSync(restoredUploads)) {
            if (fs.existsSync(uploadDir)) {
                fs.rmSync(uploadDir, { recursive: true });
            }
            fs.cpSync(restoredUploads, uploadDir, { recursive: true });
        }

        // Limpiar
        try { fs.rmSync(extractDir, { recursive: true }); } catch (e) {}

        res.json({
            success: true,
            message: 'Backup restaurado. El servidor se reiniciará.',
            safetyBackup: path.basename(safetyBackupPath)
        });

        setTimeout(() => {
            console.log('[Backup] Restauración completada. Reiniciando servidor...');
            process.exit(0);
        }, 2000);

    } catch (e) {
        logError("POST /api/backup/restore/:filename", e);
        res.status(500).json({ error: e.message });
    }
});

// Descargar un backup
app.get('/api/backup/download/:filename', authenticate, requireAdmin, (req, res) => {
    try {
        const filename = req.params.filename;
        const filePath = path.join(backupDir, filename);

        // Validar que el archivo existe y está dentro del directorio de backups
        if (!fs.existsSync(filePath) || !filePath.startsWith(backupDir)) {
            return res.status(404).json({ error: 'Backup no encontrado' });
        }

        res.download(filePath, filename);
    } catch (e) {
        logError("GET /api/backup/download/:filename", e);
        res.status(500).json({ error: e.message });
    }
});

// Eliminar un backup
app.delete('/api/backup/:filename', authenticate, requireAdmin, (req, res) => {
    try {
        const filename = req.params.filename;
        const filePath = path.join(backupDir, filename);

        if (!fs.existsSync(filePath) || !filePath.startsWith(backupDir)) {
            return res.status(404).json({ error: 'Backup no encontrado' });
        }

        fs.unlinkSync(filePath);
        res.json({ success: true, message: 'Backup eliminado' });
    } catch (e) {
        logError("DELETE /api/backup/:filename", e);
        res.status(500).json({ error: e.message });
    }
});

// Resetear la base de datos de manera selectiva o total (con backup automático previo)
app.post('/api/backup/selective-reset', authenticate, requireAdmin, (req, res) => {
    try {
        const {
            inventoryId = 'all', // 'all', 'alm', 'mch1', 'mch2'
            clearSales = false,
            clearPurchases = false,
            clearTransfers = false,
            clearInventory = false,
            clearLosses = false
        } = req.body;

        if (!clearSales && !clearPurchases && !clearTransfers && !clearInventory && !clearLosses) {
            return res.status(400).json({ error: 'Debes seleccionar al menos una categoría para resetear.' });
        }

        // 1. Crear backup de seguridad previo
        const safetyBackupPath = path.join(backupDir, `pre-selective-reset-${Date.now()}.db`);
        db.pragma('wal_checkpoint(FULL)');
        fs.copyFileSync(dbPath, safetyBackupPath);

        const summary = {
            inventoryId,
            cleared: []
        };

        db.exec('BEGIN TRANSACTION');

        // A) LIMPIAR VENTAS
        if (clearSales) {
            if (inventoryId === 'all') {
                db.exec('DELETE FROM sale_items');
                db.exec('DELETE FROM returns');
                db.exec('DELETE FROM sales');
                db.exec('DELETE FROM expenses');
                db.exec('DELETE FROM wage_payments');
                db.exec('DELETE FROM sales_sessions');
            } else {
                // Obtener ventas asociadas a este inventario
                const sales = db.prepare('SELECT id, session_id FROM sales WHERE inventory_id = ?').all(inventoryId);
                const saleIds = sales.map(s => s.id);
                const sessionIds = [...new Set(sales.map(s => s.session_id).filter(Boolean))];

                if (saleIds.length > 0) {
                    const placeholders = saleIds.map(() => '?').join(',');
                    db.prepare(`DELETE FROM sale_items WHERE sale_id IN (${placeholders})`).run(...saleIds);
                    db.prepare(`DELETE FROM returns WHERE sale_id IN (${placeholders})`).run(...saleIds);
                    db.prepare(`DELETE FROM sales WHERE id IN (${placeholders})`).run(...saleIds);
                }

                if (sessionIds.length > 0) {
                    const sessPlaceholders = sessionIds.map(() => '?').join(',');
                    db.prepare(`DELETE FROM expenses WHERE session_id IN (${sessPlaceholders})`).run(...sessionIds);
                    db.prepare(`DELETE FROM wage_payments WHERE session_id IN (${sessPlaceholders})`).run(...sessionIds);
                    db.prepare(`DELETE FROM sales_sessions WHERE id IN (${sessPlaceholders})`).run(...sessionIds);
                }
            }
            summary.cleared.push('Ventas y Sesiones de Caja');
        }

        // B) LIMPIAR ENTRADAS / COMPRAS
        if (clearPurchases) {
            db.exec('DELETE FROM purchase_items');
            db.exec('DELETE FROM purchases');
            summary.cleared.push('Historial de Entradas / Compras');
        }

        // C) LIMPIAR TRASLADOS
        if (clearTransfers) {
            if (inventoryId === 'all') {
                db.exec('DELETE FROM transfer_items');
                db.exec('DELETE FROM transfers');
            } else {
                const transfers = db.prepare('SELECT id FROM transfers WHERE source_inventory = ? OR target_inventory = ?').all(inventoryId, inventoryId);
                const transferIds = transfers.map(t => t.id);
                if (transferIds.length > 0) {
                    const placeholders = transferIds.map(() => '?').join(',');
                    db.prepare(`DELETE FROM transfer_items WHERE transfer_id IN (${placeholders})`).run(...transferIds);
                    db.prepare(`DELETE FROM transfers WHERE id IN (${placeholders})`).run(...transferIds);
                }
            }
            summary.cleared.push('Historial de Traslados');
        }

        // D) LIMPIAR MERMAS / PÉRDIDAS
        if (clearLosses) {
            if (inventoryId === 'all') {
                db.exec('DELETE FROM losses');
            } else {
                db.prepare('DELETE FROM losses WHERE inventory = ?').run(inventoryId);
            }
            summary.cleared.push('Mermas / Pérdidas');
        }

        // E) LIMPIAR INVENTARIO / CATÁLOGO / STOCK
        if (clearInventory) {
            if (inventoryId === 'all') {
                db.exec('DELETE FROM product_inventory');
                db.exec('DELETE FROM product_images');
                db.exec('DELETE FROM products');
                // Limpiar imágenes físicas
                if (fs.existsSync(uploadDir)) {
                    fs.rmSync(uploadDir, { recursive: true });
                    fs.mkdirSync(uploadDir, { recursive: true });
                }
                summary.cleared.push('Todo el Catálogo y Stock Global');
            } else {
                // Poner a 0 las existencias en el inventario seleccionado
                db.prepare('UPDATE product_inventory SET quantity = 0 WHERE inventory_id = ?').run(inventoryId);
                summary.cleared.push(`Stock puesto a 0 para ${inventoryId}`);
            }
        }

        db.exec('COMMIT');

        res.json({
            success: true,
            message: `Limpieza selectiva completada: ${summary.cleared.join(', ')}`,
            safetyBackup: path.basename(safetyBackupPath),
            summary
        });

    } catch (e) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        logError("POST /api/backup/selective-reset", e);
        res.status(500).json({ error: e.message });
    }
});

// ==================== RESET TOTAL DE FÁBRICA REAL (spec FASE_RESET_MULTIEMPRESA §1) ====================
// Borra TODO: ventas, gastos, devoluciones, compras, traslados, mermas, sesiones, efectivo,
// divisas, entregas, ingresos externos, conteos físicos, salarios, notificaciones, cambios de
// precio, conteos de inventario, nexus, productos, INVENTORIES (todas) y usuarios EXCEPTO el dueño.
// NO borra: backups (server/backups), settings, system_config, expense_types, blacklisted_emails.

// Endpoint para el diálogo pre-reset: fecha del último backup disponible
app.get('/api/backups/last', authenticate, requireAdmin, (req, res) => {
    try {
        const files = fs.readdirSync(backupDir)
            .filter(f => f.endsWith('.zip'))
            .map(f => {
                const stat = fs.statSync(path.join(backupDir, f));
                return { filename: f, date: stat.mtime.toISOString() };
            })
            .sort((a, b) => new Date(b.date) - new Date(a.date));
        if (files.length === 0) {
            return res.json({ date: null, filename: null, has_backup: false });
        }
        res.json({ date: files[0].date, filename: files[0].filename, has_backup: true });
    } catch (e) {
        logError("GET /api/backups/last", e);
        res.status(500).json({ error: e.message });
    }
});

// Helper interno: crear backup completo (DB + fotos) reutilizando el mecanismo de /api/backup/create
function createFullBackupSync() {
    const now = new Date();
    const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const backupName = `backup-${timestamp}.zip`;
    const backupPath = path.join(backupDir, backupName);
    const backupDbPath = path.join(backupDir, `inventory-${timestamp}.db`);

    db.pragma('wal_checkpoint(FULL)');
    fs.copyFileSync(dbPath, backupDbPath);

    const output = fs.createWriteStream(backupPath);
    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('error', (err) => { throw err; });
    archive.pipe(output);
    archive.file(backupDbPath, { name: 'inventory.db' });
    if (fs.existsSync(uploadDir)) {
        archive.directory(uploadDir, 'uploads');
    }
    archive.finalize();
    // Esperar a que el ZIP termine de escribirse (archive.finalize no es síncrono en disco)
    return new Promise((resolve, reject) => {
        output.on('close', () => {
            try { fs.unlinkSync(backupDbPath); } catch (e) {}
            resolve({ backupName, size: fs.statSync(backupPath).size, date: now.toISOString() });
        });
        output.on('error', reject);
    });
}

// RESET TOTAL DE FÁBRICA
app.post('/api/factory-reset', authenticate, requireAdmin, async (req, res) => {
    try {
        const { backup = false, confirm } = req.body || {};
        if (confirm !== 'RESET') {
            return res.status(400).json({ error: "Confirmación requerida: enviá { confirm: 'RESET' } en el body." });
        }

        // 1. Backup COMPLETO ANTES de borrar (si se pidió)
        let backupCreated = false;
        let backupName = null;
        if (backup === true) {
            try {
                const result = await createFullBackupSync();
                backupCreated = true;
                backupName = result.backupName;
            } catch (e) {
                // Si el backup falla, NO resetear (la red de seguridad es obligatoria)
                logError("POST /api/factory-reset (backup)", e);
                return res.status(500).json({ error: 'Falló el backup previo, reset cancelado: ' + e.message });
            }
        }

        // 2. Borrar TODO dentro de una transacción
        // (verificado contra la DB real: nombres de tablas existentes)
        const tablesToClear = [
                    // Hijos de companies PRIMERO: con foreign_keys=ON, borrar companies
                    // antes que sus hijas tira "FOREIGN KEY constraint failed" y, como el
                    // error se capturaba por tabla, el reset se confirmaba a medias.
                    // Fondo de kiosco y bitácora de divisas: hijos primero (FK a inventarios/usuarios).
                    'seller_fund_recoveries', 'seller_fund_losses', 'seller_fund_events',
                    'seller_fund_parts', 'seller_funds', 'divisas_audit_log',
                    'cash_reconciliations', 'cash_entries', 'cash_operations', 'cash_accounts',
                    'fx_requests', 'cash_rollout',
                    'entry_doc_items', 'entry_docs', 'entry_stock_movements',
                    'admin_periods', 'banker_deliveries', 'bonuses', 'blacklisted_emails',
                    'price_changes', 'price_batches', 'product_tag_map', 'product_tags',
                    'sale_items', 'sales', 'expenses', 'returns', 'purchases', 'purchase_items',
                    'losses', 'transfers', 'transfer_items', 'cash_injections',
                    'currency_purchases', 'cash_deliveries', 'external_income', 'cash_physical_counts',
                    'wage_payments', 'wage_requests', 'notifications', 'inventory_counts',
                    'nexus_nodes', 'nexus_audit_log', 'nexus_deleted_nodes',
                    'product_images', 'product_inventory', 'products',
                    'inventories',
                    'sales_sessions',
                    // Yoe (11-sep): el reset TOTAL también borra las empresas —
                    // quedan 0 empresas + 0 inventarios (la '1 empresa' no sobrevive).
                    'companies'
                ];

        const deleted = {};
                const deleteErrors = [];
                db.exec('BEGIN TRANSACTION');
                // FIX Módulo 5 (2026-12-12): las tablas se referencian en círculo
                // (sales_sessions.wage_payment_id ↔ wage_payments.session_id, y los fondos
                // apuntan a sesiones e inventarios). Sin diferir las claves foráneas, el
                // reset abortaba SIEMPRE con ROLLBACK y no borraba nada.
                try { db.pragma('defer_foreign_keys = ON'); } catch (e) { /* versión vieja de SQLite */ }
                try {
                    tablesToClear.forEach(table => {
                        try {
                            const info = db.prepare(`DELETE FROM ${table}`).run();
                            deleted[table] = info.changes;
                        } catch (e) {
                            // NO tragarse el error: si una tabla falla, el reset es parcial.
                            // Se acumula y se aborta con ROLLBACK antes del COMMIT.
                            deleted[table] = 'error: ' + e.message;
                            deleteErrors.push(`${table}: ${e.message}`);
                        }
                    });

                    // Usuarios: conservar SOLO al dueño (role='owner' o email=ADMIN_EMAIL)
                    const ownerCount = db.prepare(`
                        DELETE FROM users WHERE role != 'owner' AND LOWER(email) != LOWER(?)
                    `).run(ADMIN_EMAIL).changes;
                    deleted['users'] = ownerCount;

                    // Yoe (10-sep): los settings de salario de apertura son DATO OPERATIVO con período,
                    // no configuración — si sobreviven al reset, Control de Efectivo re-inyecta egresos
                    // fantasma del negocio anterior (ej. -3500 MSH post-reset). Se eliminan con el resto.
                    try {
                        const salaryCleared = db.prepare("DELETE FROM settings WHERE key LIKE 'admin_salary_opening_%' OR key LIKE 'bag_opening_override_%' OR key LIKE '{%'").run().changes;
                                                if (salaryCleared > 0) deleted['settings.admin_salary_opening'] = salaryCleared;
                    } catch (e) {
                        deleted['settings.admin_salary_opening'] = 'error: ' + e.message;
                        deleteErrors.push('settings.admin_salary_opening: ' + e.message);
                    }

                    // Reiniciar AUTOINCREMENT
                    tablesToClear.forEach(table => {
                        try {
                            db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(table);
                        } catch (e) {}
                    });

                    // Un reset incompleto NO se confirma: rollback total y error visible.
                    if (deleteErrors.length > 0) {
                        throw new Error('Reset incompleto, se revirtió todo: ' + deleteErrors.join(' | '));
                    }
                    db.exec('COMMIT');
                    try { db.pragma('defer_foreign_keys = OFF'); } catch (e) {}
                } catch (txErr) {
                    try { db.exec('ROLLBACK'); } catch (_) {}
                    throw txErr;
                }

        // 3. Cerrar sesiones activas: al dueño también se le revoca el token de sesión
        //    (debe volver a loguearse; queda autorizado porque su usuario sigue en la DB)
        try {
            db.prepare('UPDATE users SET session_token = NULL WHERE role = ?').run('owner');
        } catch (e) {
            logError("POST /api/factory-reset (session cleanup)", e);
        }

        // 4. Limpiar imágenes subidas (productos) — quedan fuera del reset para que no queden huérfanas
        try {
            if (fs.existsSync(uploadDir)) {
                fs.rmSync(uploadDir, { recursive: true });
                fs.mkdirSync(uploadDir, { recursive: true });
            }
        } catch (e) {
            logError("POST /api/factory-reset (uploads)", e);
        }

        res.json({
            ok: true,
            backup_created: backupCreated,
            backup_name: backupName,
            deleted
        });
    } catch (e) {
        logError("POST /api/factory-reset", e);
        res.status(500).json({ error: e.message });
    }
});

// Health check endpoint
// QA-CAJA-12 (auditoría ChatGPT): cuando corre en sandbox el health declara QUÉ base está
// sirviendo. Sin esto, un servidor viejo en el mismo puerto pasaba el chequeo y las pruebas
// corrían contra otra cosa. En producción la respuesta no cambia.
app.get('/api/health', (req, res) => {
    const payload = { status: 'ok', timestamp: new Date().toISOString() };
    if (process.env.MCH_QA_SANDBOX === '1') {
        payload.sandbox = true;
        payload.db_path = dbPath;
        payload.pid = process.pid;
        payload.run_id = process.env.MCH_QA_RUN_ID || null;
    }
    res.json(payload);
});

// Serve static frontend in both Production and Local Network mode
// Enables phones on the local LAN/WiFi to load the pre-built PWA bundle directly from Node server
const clientDistPath = process.env.FRONTEND_DIR || path.join(__dirname, '../client/dist');

if (fs.existsSync(clientDistPath)) {
    console.log('[Server] Serving static PWA frontend from:', clientDistPath);
    app.use(express.static(clientDistPath, {
        setHeaders: (res, filePath) => {
            if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
                res.setHeader('Service-Worker-Allowed', '/');
                res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
        }
    }));
    
    // SPA fallback - serve index.html for all non-API routes
    app.use((req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
            return next();
        }
        // Check if file exists in dist, serve it directly
        const filePath = path.join(clientDistPath, req.path);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            return res.sendFile(filePath);
        }
        // Otherwise serve index.html for SPA routing
        res.sendFile(path.join(clientDistPath, 'index.html'));
    });
} else {
    // Fallback if dist doesn't exist
    console.log('[Server] Running in API-only mode (build dist not found)');
    app.get('/', (req, res) => {
        res.json({
            message: 'Miss Chulerías API Server',
            status: 'running',
            documentation: '/api/health'
        });
    });
}

// --- ENDPOINTS DE LOGGING AUDITABLE ---
app.post('/api/logs', (req, res) => {
    try {
        const b = req.body || {};
        const { level = 'info', context = 'CLIENT', message = '', details = null,
                ts = null, cid = null, session = null, user = null, path: clientPath = null } = b;
        const det = (details && typeof details === 'object') ? details
            : (details != null ? { raw: String(details) } : {});
        writeAppLog(level, context, message, Object.assign({}, det, {
            cid: cid || req.cid || req.headers['x-correlation-id'] || null,
            session: session, user: user, path: clientPath,
            client_ts: ts || undefined
        }));
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Lista archivos de log disponibles (app.log + rotados)
app.get('/api/logs/files', authenticate, requireAdmin, (req, res) => {
    try {
        const files = fs.readdirSync(logsDir)
            .filter(f => f.endsWith('.log'))
            .map(f => { const st = fs.statSync(path.join(logsDir, f)); return { name: f, size: st.size, mtime: st.mtime }; })
            .sort((a, b) => b.mtime - a.mtime);
        res.json({ files });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/logs', authenticate, requireAdmin, (req, res) => {
    try {
        const { level = '', ctx = '', q = '', cid = '', from = '', to = '',
                limit = '500', file = 'app.log', order = 'desc' } = req.query;
        const safeFile = /^[a-zA-Z0-9._-]+\.log$/.test(file) ? file : 'app.log';
        const logFile = path.join(logsDir, safeFile);
        if (!fs.existsSync(logFile)) { return res.json({ logs: [], total: 0, file: safeFile }); }
        const levels = String(level).split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
        const fromTs = from ? new Date(from).getTime() : 0;
        const toTs = to ? new Date(to).getTime() : Infinity;
        const ql = String(q).toLowerCase();
        const ctxl = String(ctx).toLowerCase();
        const out = [];
        for (const line of fs.readFileSync(logFile, 'utf8').split('\n')) {
            if (!line.trim()) continue;
            let e;
            try { e = JSON.parse(line); }
            catch (_) {
                const m = line.match(/^\[(.*?)\]\s*\[(.*?)\]\s*\[(.*?)\]\s*(.*)$/);
                e = m ? { ts: m[1], level: m[2], ctx: m[3], msg: m[4], cid: null, session: null, user: null, path: null, details: {}, legacy: true }
                      : { ts: null, level: 'INFO', ctx: 'RAW', msg: line, cid: null, session: null, user: null, path: null, details: {}, legacy: true };
            }
            if (levels.length && !levels.includes(String(e.level).toUpperCase())) continue;
            if (ctxl && !String(e.ctx || '').toLowerCase().includes(ctxl)) continue;
            if (cid && String(e.cid || '') !== String(cid)) continue;
            if (e.ts) { const t = new Date(e.ts).getTime(); if (t < fromTs || t > toTs) continue; }
            if (ql && !(String(e.msg) + ' ' + JSON.stringify(e.details || {})).toLowerCase().includes(ql)) continue;
            out.push(e);
        }
        const lim = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 5000);
        const sliced = out.slice(-lim);
        if (order === 'desc') sliced.reverse();
        // FIX 2026-11-30: el event log guarda el ID numérico del usuario, así que
        // la columna USUARIO mostraba "4" en vez de "yoelbritomachado". Se resuelve
        // el username en una sola consulta y se expone también como userName.
        try {
            // FIX QA-20 (2026-12-01): el cliente manda `user` como USERNAME
            // (eventLog.getLogUser), no como id, así que la columna USUARIO
            // mostraba "#yoelbritomachado". Ahora se resuelve por id Y por username.
            const ids = [...new Set(sliced.map(l => l.user).filter(u => u !== null && u !== undefined && u !== '').map(String))];
            if (ids.length) {
                const ph = ids.map(() => '?').join(',');
                const rows = db.prepare(`SELECT id, username FROM users WHERE id IN (${ph}) OR lower(username) IN (${ph})`).all(...ids, ...ids.map(v => v.toLowerCase()));
                const nameById = new Map(rows.map(r => [String(r.id), r.username]));
                const nameByName = new Map(rows.map(r => [String(r.username).toLowerCase(), r.username]));
                for (const l of sliced) {
                    if (l.user === null || l.user === undefined || l.user === '') { l.userName = null; continue; }
                    const key = String(l.user);
                    l.userName = nameById.get(key) || nameByName.get(key.toLowerCase()) || `#${key}`;
                }
            }
        } catch (_) { /* la resolución de nombre nunca debe romper el visor de logs */ }
        res.json({ logs: sliced, total: out.length, file: safeFile });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ENTRADAS como documento histórico (routes)
require('./entry_docs')({ db, app, logError, authenticate, requireEditor });

// --- MIGRACIÓN EXCEL-03: price_batches (cabecera de lote para idempotencia) ---
try {
    const pcCols = db.prepare("PRAGMA table_info(price_changes)").all().map(c => c.name);
    if (!pcCols.includes('batch_id')) {
        db.exec("ALTER TABLE price_changes ADD COLUMN batch_id TEXT");
        console.log("Migración EXCEL-03: columna batch_id agregada a price_changes");
    }
    db.exec(`CREATE TABLE IF NOT EXISTS price_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_id TEXT UNIQUE,
        date TEXT,
        user TEXT,
        percent REAL,
        mode TEXT,
        group_desc TEXT,
        affected INTEGER,
        note TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    console.log("Migración EXCEL-03: tabla price_batches verificada/creada");
} catch (e) { console.warn("Migración EXCEL-03 (price_batches):", e.message); }

// EXCEL-03: Aumentos y rebajas de precios MASIVOS (routes)
require('./routes_prices_bulk')({ db, app, logError, authenticate, requireAdmin });

// EXCEL-07/08/09: Cierre de período y pago al administrador
require('./routes_admin_period')({ db, app, logError, authenticate, requireAdmin });

// EXCEL-11: Historial cronológico de Control de Efectivo (solo lectura)
require('./routes_cash_ledger')({ db, app, logError, authenticate });

// CASH-COMPANY: Ledger de efectivo por empresa (saldos, historial read-only, traspasos owner)
require('./routes_cash_company_ledger')({ db, app, logError, authenticate });

// EXCEL-12: Gamificación + Bonos por hitos (post-venta + status + settings)
require('./routes_bonuses')({ db, app, logError, authenticate, checkAdmin });

// EXCEL-10: Entrega de divisas a banquero (custodio)
require('./routes_banker')({ db, app, logError, authenticate, requireAdmin });
const fundRoutes = require('./routes_fund')({ db, app, logError, authenticate, requireAdmin });

// Start Server
app.listen(port, () => {
    console.log(`Server listening at http://localhost:${port}`);
});

