// ============================================================
// ENTRADAS como documento (ENTR-01 / ENTR-05)
// BLOQUE 1 (integración del sistema externo "Entradas" — 2026-10-15):
//   backend seguro multiempresa / multialmacén. NO toca frontend.
//
//   - Migración idempotente en entry_docs: company_id, inventory_id,
//     stock_status (legacy|draft|applied|reversed), applied_at, applied_by,
//     idempotency_key (UNIQUE parcial), reversed_at, reversed_by.
//   - Los documentos LEGACY (importados del sistema viejo) quedan intactos:
//     stock_status='legacy', sin almacén asociado, nunca tocaron stock y NO se
//     borran: DELETE → 409 LEGACY_DELETE_FORBIDDEN (historia conservada).
//   - Los documentos CRM nuevos nacen 'applied': exigen empresa + almacén
//     (type='warehouse') de esa empresa, derivan 'business' del inventario/
//     empresa del lado servidor (ignoran el input del cliente) y aplican
//     documento + ítems + stock en UNA sola transacción.
//   - Editar ítems de un doc aplicado ajusta stock EXCLUSIVAMENTE en el
//     almacén persistido (doc.inventory_id). Nunca MAIN_WAREHOUSE ni stocks[0].
//   - DELETE de un doc aplicado REVIERTE el stock exacto de su almacén,
//     impide dejar negativos y marca 'reversed' conservando auditoría.
//     Nunca hay hard delete de documentos aplicados del CRM.
//
// Bloque 2 (subobjetivo OpenSpec 2.4 — anulación/archivado auditables):
//   - POST /api/entry-docs/:id/void   → anula (revierte) un documento APLICADO.
//     Motivo OBLIGATORIO (texto 1-500). Transaccional, deja movimiento 'reverse'
//     con motivo en el ledger y reverse_reason en el documento. Idempotente
//     (replay → already_reversed) e impide stock negativo. draft/legacy/archived
//     NO se anulan por acá (borrador → /archive).
//   - POST /api/entry-docs/:id/archive → archiva soft un BORRADOR no aplicado
//     (draft/pending_review/ready): status 'archived' + archive_at/archive_by/
//     archive_reason. NUNCA hard delete. applied/reversed/legacy → 409.
//   - DELETE se conserva por compatibilidad de UI, pero NO hace hard delete NUNCA:
//     applied → reversión auditada (misma lógica de void, motivo opcional);
//     draft/pending_review/ready → archivo SOFT con la MISMA semántica de /archive
//     (motivo por defecto 'Archivo desde ruta compatible'); legacy → 409
//     LEGACY_DELETE_FORBIDDEN; archived/reversed → respuesta segura/idempotente.
//     Invariante del módulo: NINGUNA ruta ejecuta DELETE FROM entry_docs ni
//     DELETE FROM entry_doc_items — el ledger y la auditoría nunca se destruyen.
//
// Bloque 3 (UI) queda fuera de este archivo.
// ============================================================
const crypto = require('crypto');

module.exports = ({ db, app, logError, authenticate, requireEditor }) => {
const log = (ctx, e) => {
    try { if (typeof logError === 'function') return logError(ctx, e); } catch (_) {}
    console.error(ctx, e);
};

// ============================================================
// 1. ESQUEMA BASE
// ============================================================
db.exec(`
  CREATE TABLE IF NOT EXISTS entry_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    doc_date TEXT,
    source TEXT NOT NULL DEFAULT 'legacy',
    business TEXT NOT NULL DEFAULT 'MCH',
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS entry_doc_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_doc_id INTEGER NOT NULL,
    product_id INTEGER,
    name TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    cost_mx REAL DEFAULT 0,
    sale_price_manual REAL DEFAULT 0,
    label_color TEXT DEFAULT 'none',
    image TEXT,
    images_json TEXT,
    FOREIGN KEY(entry_doc_id) REFERENCES entry_docs(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_entry_doc_items_doc ON entry_doc_items(entry_doc_id);
`);

// ============================================================
// 2. MIGRACIÓN IDEMPOTENTE (BLOQUE 1)
// ============================================================
// Patrón del proyecto: PRAGMA table_info + ALTER TABLE ADD COLUMN si falta.
const ENTRY_DOC_COLUMNS = [
    ['company_id', 'INTEGER'],                              // empresa dueña (NULL = legacy)
    ['inventory_id', 'TEXT'],                               // almacén donde se aplicó el stock
    ['stock_status', "TEXT NOT NULL DEFAULT 'legacy'"],      // legacy | draft | applied | reversed
    ['applied_at', 'TEXT'],                                 // ISO de aplicación de stock
    ['applied_by', 'INTEGER'],                              // users.id que aplicó
    ['idempotency_key', 'TEXT'],                            // anti-duplicado (UNIQUE parcial)
    ['reversed_at', 'TEXT'],                                // ISO de reversión (auditoría)
    ['reversed_by', 'INTEGER'],                             // users.id que revirtió
    ['metadata_json', 'TEXT'],                              // metadatos del importador/editor
    ['payload_hash', 'TEXT'],                               // detecta colisiones de idempotencia
    ['archive_at', 'TEXT'],                                 // ISO de archivado soft (auditoría)
    ['archive_by', 'INTEGER'],                              // users.id que archivó
    ['archive_reason', 'TEXT'],                             // motivo del archivado soft
    ['reverse_reason', 'TEXT'],                             // motivo de la anulación/reversión
];
try {
    const cols = db.prepare('PRAGMA table_info(entry_docs)').all().map(c => c.name);
    for (const [name, type] of ENTRY_DOC_COLUMNS) {
        if (!cols.includes(name)) {
            db.exec(`ALTER TABLE entry_docs ADD COLUMN ${name} ${type}`);
            console.log(`Migración Entradas B1: entry_docs.${name} agregada (${type})`);
        }
    }
    // La idempotencia se acota por empresa. Los documentos legacy (company_id NULL)
    // pueden repetir claves nulas sin participar del índice.
    db.exec("DROP INDEX IF EXISTS idx_entry_docs_idempotency");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_entry_docs_idempotency ON entry_docs(company_id, idempotency_key) WHERE company_id IS NOT NULL AND idempotency_key IS NOT NULL");
    db.exec("CREATE INDEX IF NOT EXISTS idx_entry_docs_status ON entry_docs(stock_status)");
} catch (e) {
    console.warn('Migración Entradas B1 (columnas/índices):', e.message);
    log('Migración Entradas B1', e);
}

// Backfill: los documentos creados por el CRM ANTES de esta migración SÍ movieron
// stock (a un almacén que no quedó registrado). Se marcan 'applied' para que la API
// nunca los borre en duro: sin warehouse conocido no se puede revertir exacto, así
// que DELETE falla explícito (fail-closed). Los 'legacy' (import del sistema viejo)
// NO se tocan: nunca movieron stock.
try {
    const info = db.prepare(`
        UPDATE entry_docs
        SET stock_status = 'applied',
            applied_at = COALESCE(applied_at, created_at)
        WHERE source = 'crm'
          AND (stock_status IS NULL OR stock_status = 'legacy')
    `).run();
    if (info.changes) {
        console.log(`Migración Entradas B1: ${info.changes} doc(s) CRM pre-migración marcados 'applied' (almacén desconocido → sin hard delete)`);
    }
} catch (e) { console.warn('Migración Entradas B1 (backfill crm→applied):', e.message); }

// Bloque 2: estado de revisión por línea + ledger inmutable de aplicación.
try {
    const itemCols = db.prepare('PRAGMA table_info(entry_doc_items)').all().map(c => c.name);
    const additions = [
        ['status', "TEXT NOT NULL DEFAULT 'matched'"],
        ['original_payload', 'TEXT'],
        ['resolution_note', 'TEXT'],
        ['resolved_at', 'TEXT'],
        ['resolved_by', 'INTEGER'],
    ];
    for (const [name, type] of additions) {
        if (!itemCols.includes(name)) db.exec(`ALTER TABLE entry_doc_items ADD COLUMN ${name} ${type}`);
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS entry_stock_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_doc_id INTEGER NOT NULL,
        entry_doc_item_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        inventory_id TEXT NOT NULL,
        delta REAL NOT NULL,
        kind TEXT NOT NULL DEFAULT 'apply',
        actor_id INTEGER,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(entry_doc_id) REFERENCES entry_docs(id),
        FOREIGN KEY(entry_doc_item_id) REFERENCES entry_doc_items(id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_entry_stock_movement_apply_item
        ON entry_stock_movements(entry_doc_item_id, kind);
      CREATE INDEX IF NOT EXISTS idx_entry_stock_movements_doc ON entry_stock_movements(entry_doc_id);
    `);
} catch (e) {
    console.warn('Migración Entradas B2:', e.message);
    log('Migración Entradas B2', e);
}

// Bloque 2.4: motivo auditable en cada movimiento de stock (void/DELETE reversión).
try {
    const mCols = db.prepare('PRAGMA table_info(entry_stock_movements)').all().map(c => c.name);
    if (mCols.length && !mCols.includes('reason')) {
        db.exec('ALTER TABLE entry_stock_movements ADD COLUMN reason TEXT');
        console.log('Migración Entradas 2.4: entry_stock_movements.reason agregada (TEXT)');
    }
} catch (e) {
    console.warn('Migración Entradas 2.4 (movements.reason):', e.message);
    log('Migración Entradas 2.4', e);
}

// ============================================================
// 3. HELPERS
// ============================================================
const STATUS = { LEGACY: 'legacy', DRAFT: 'draft', PENDING_REVIEW: 'pending_review', READY: 'ready', APPLIED: 'applied', REVERSED: 'reversed', ARCHIVED: 'archived' };
const STATUS_VALUES = Object.values(STATUS);
// Estados de un borrador NO aplicado: editables y archivables soft (nunca movieron stock).
const NON_APPLIED_STATUSES = [STATUS.DRAFT, STATUS.PENDING_REVIEW, STATUS.READY];
const MAX_REASON_LENGTH = 500;
// Motivo por defecto del archivo soft cuando el DELETE de compatibilidad (UI vieja)
// no manda motivo: el rastro auditable es idéntico al de un POST /archive explícito.
const DEFAULT_COMPAT_ARCHIVE_REASON = 'Archivo desde ruta compatible';

// Estado efectivo del documento (defensivo: filas viejas sin columna explícita).
const statusOf = (doc) => {
    const s = String((doc && doc.stock_status) || '').toLowerCase();
    if (STATUS_VALUES.includes(s)) return s;
    return (doc && doc.source === 'crm') ? STATUS.APPLIED : STATUS.LEGACY;
};

// Puente empresas/negocios: mismo módulo que usa index.js (una sola fuente de
// verdad para el código de negocio). Fallback local si no estuviera disponible.
let bridge = null;
try { bridge = require('./company_bridge'); } catch (_) { bridge = null; }
const normalizeBusinessCode = (name) => {
    if (bridge && typeof bridge.normalizeBusinessCode === 'function') return bridge.normalizeBusinessCode(name);
    return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'EMPRESA';
};

// El negocio SIEMPRE se deriva del almacén/empresa del lado servidor.
// Se ignora deliberadamente cualquier "business" que mande el cliente.
const deriveBusiness = (inv) => {
    try {
        if (bridge && typeof bridge.businessOfInventoryDynamic === 'function') {
            const b = bridge.businessOfInventoryDynamic(inv.id);
            if (b && String(b).trim()) return String(b).trim();
        }
    } catch (_) {}
    if (inv.business && String(inv.business).trim()) return String(inv.business).trim();
    if (inv.company_id) {
        const c = db.prepare('SELECT name, is_default FROM companies WHERE id = ?').get(inv.company_id);
        if (c && !c.is_default) return normalizeBusinessCode(c.name);
    }
    return 'MCH';
};

const getSoldQtyForProduct = db.prepare(`
  SELECT COALESCE(SUM(si.quantity), 0) AS sold
  FROM sale_items si WHERE si.product_id = ?
`);
const productExists = db.prepare('SELECT id FROM products WHERE id = ?');
const getStockRow = db.prepare('SELECT quantity FROM product_inventory WHERE product_id = ? AND inventory_id = ?');
const updStock = db.prepare('UPDATE product_inventory SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND inventory_id = ?');
const insStock = db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)');
// FIX 2026-12-01: `products.quantity` es un espejo legado del stock por sede. Las
// entradas solo tocaban product_inventory y el espejo quedaba congelado. Se recalcula
// desde la fuente real en cada movimiento.
const recalcMirrorQty = db.prepare(`UPDATE products SET quantity = (
  SELECT COALESCE(SUM(quantity), 0) FROM product_inventory WHERE product_id = ?
) WHERE id = ?`);

// Aplica un delta de stock en UN almacén concreto. Nunca elige "otro" almacén
// por su cuenta (eso era el bug: caía a stocks[0]/MAIN_WAREHOUSE). Si el resultado
// quedaría negativo, lanza INSUFFICIENT_STOCK y toda la transacción hace rollback.
const applyStockDelta = (productId, inventoryId, delta) => {
    const pid = Number(productId);
    const inv = String(inventoryId);
    const d = Number(delta) || 0;
    if (!pid || !inv || d === 0) return null;
    const cur = getStockRow.get(pid, inv);
    const current = cur ? Number(cur.quantity) || 0 : 0;
    const next = current + d;
    if (next < 0) {
        const err = new Error(`Stock insuficiente del producto ${pid} en el almacén '${inv}': disponible ${current}, se intentó descontar ${Math.abs(d)}.`);
        err.code = 'INSUFFICIENT_STOCK';
        err.details = { product_id: pid, inventory_id: inv, available: current, needed: Math.abs(d) };
        throw err;
    }
    if (cur) updStock.run(next, pid, inv);
    else insStock.run(pid, inv, next);
    // Mantener el espejo global alineado con la suma real de las sedes.
    try { recalcMirrorQty.run(pid, pid); } catch (_) {}
    return next;
};

// Agrega ítems por producto (la entrada puede repetir un producto en varias líneas).
const aggregateByProduct = (rows) => {
    const map = new Map();
    for (const r of rows) {
        const pid = Number(r.product_id);
        const qty = Number(r.quantity) || 0;
        if (!pid || !qty) continue;
        map.set(pid, (map.get(pid) || 0) + qty);
    }
    return map;
};

// empresa/destino son inmutables por API: cambiarlos en un doc aplicado exige
// revertir primero (regla Bloque 1). Devuelve mensaje de conflicto o null.
const destinoInmutableError = (body, doc) => {
    const checks = [
        ['company_id', doc.company_id, (v) => Number(v)],
        ['inventory_id', doc.inventory_id, (v) => (v === null || v === undefined ? null : String(v).trim())],
        ['business', doc.business, (v) => String(v).trim()],
    ];
    for (const [field, current, norm] of checks) {
        const raw = body ? body[field] : undefined;
        if (raw === undefined || raw === null || raw === '') continue;
        const incoming = norm(raw);
        if (incoming === null) continue;
        if (String(incoming) !== String(current === null || current === undefined ? '' : current)) {
            return `No se puede cambiar '${field}' de una entrada existente (empresa/destino/business son inmutables por API): revertí el documento y creá uno nuevo.`;
        }
    }
    return null;
};

const nowIso = () => new Date().toISOString();
const userIdOf = (req) => (req && req.user && req.user.id) ? Number(req.user.id) : null;
const stableJson = (value) => {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
    return JSON.stringify(value === undefined ? null : value);
};
const payloadHash = (value) => crypto.createHash('sha256').update(stableJson(value)).digest('hex');
const roleOf = (req) => String((req.user && (req.user.real_role || req.user.role)) || '').toLowerCase();
const scopedCompanyId = (req) => {
    if (['owner', 'admin', 'superadmin'].includes(roleOf(req))) return null;
    if (!req.user || !req.user.inventory_id) return undefined;
    const inv = db.prepare('SELECT company_id FROM inventories WHERE id = ?').get(req.user.inventory_id);
    return inv && inv.company_id != null ? Number(inv.company_id) : undefined;
};
const canAccessCompany = (req, companyId) => {
    const scope = scopedCompanyId(req);
    return scope === null || (scope !== undefined && Number(companyId) === scope);
};
// El histórico legacy (company_id NULL) no pertenece a ninguna empresa: se expone
// SOLO a owner/admin. Un usuario scopeado a una empresa no ve documentos sin empresa
// (fail-closed: null no matchea ninguna empresa).
const canSeeCompanylessDocs = (req) => scopedCompanyId(req) === null;
const validateCompanyWarehouse = (companyRaw, inventoryRaw) => {
    if (companyRaw === undefined || companyRaw === null || String(companyRaw).trim() === '') return { status: 400, error: 'company_id es obligatorio: toda entrada del CRM pertenece a una empresa.' };
    const companyId = Number(companyRaw);
    if (!Number.isInteger(companyId) || companyId <= 0) return { status: 400, error: `company_id inválido: '${companyRaw}'.` };
    const company = db.prepare('SELECT id, name, is_default, archived_at FROM companies WHERE id = ?').get(companyId);
    if (!company) return { status: 400, error: `La empresa ${companyId} no existe.` };
    if (company.archived_at) return { status: 422, error: `La empresa '${company.name}' está archivada: no admite entradas.` };
    if (inventoryRaw === undefined || inventoryRaw === null || String(inventoryRaw).trim() === '') return { status: 400, error: 'inventory_id es obligatorio: la entrada necesita un almacén destino.' };
    const inventoryId = String(inventoryRaw).trim();
    const inv = db.prepare('SELECT id, name, type, company_id, business FROM inventories WHERE id = ?').get(inventoryId);
    if (!inv) return { status: 400, error: `El almacén '${inventoryId}' no existe.` };
    if (String(inv.type || '').toLowerCase() !== 'warehouse') return { status: 422, error: `'${inv.name}' no es un almacén (type='${inv.type}'): las entradas solo se aplican a almacenes (warehouse), no a kioscos.` };
    if (inv.company_id == null) return { status: 422, error: `El almacén '${inv.name}' no está vinculado a ninguna empresa: no se puede aplicar la entrada.` };
    if (Number(inv.company_id) !== companyId) return { status: 422, error: `Cross-company: el almacén '${inv.name}' pertenece a la empresa ${inv.company_id}, no a la empresa ${companyId}.` };
    return { companyId, company, inventoryId, inv, business: deriveBusiness(inv) };
};
const recalculateReviewStatus = (docId) => {
    const counts = db.prepare(`SELECT SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) pending_count FROM entry_doc_items WHERE entry_doc_id=?`).get(docId);
    const next = Number(counts.pending_count) > 0 ? STATUS.PENDING_REVIEW : STATUS.READY;
    db.prepare('UPDATE entry_docs SET stock_status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(next, docId);
    return next;
};
const docWithCounts = (docId) => db.prepare(`
    SELECT d.*, COUNT(i.id) items_count,
      COALESCE(SUM(CASE WHEN i.status != 'discarded' THEN 1 ELSE 0 END),0) active_items_count,
      COALESCE(SUM(CASE WHEN i.status = 'pending' THEN 1 ELSE 0 END),0) pending_items_count,
      COALESCE(SUM(CASE WHEN i.status = 'discarded' THEN 1 ELSE 0 END),0) discarded_items_count,
      COALESCE(SUM(CASE WHEN i.status != 'discarded' THEN i.quantity ELSE 0 END),0) total_quantity
    FROM entry_docs d LEFT JOIN entry_doc_items i ON i.entry_doc_id=d.id WHERE d.id=? GROUP BY d.id
`).get(docId);

// --- Motivo auditable (void obligatorio / archive opcional) ---
// Acepta 'reason' (contrato) y 'motivo' (alias es-AR) desde body o query.
const rawReasonOf = (req) => {
    const b = (req && req.body) || {};
    const q = (req && req.query) || {};
    if (b.reason !== undefined) return b.reason;
    if (b.motivo !== undefined) return b.motivo;
    if (q.reason !== undefined) return q.reason;
    if (q.motivo !== undefined) return q.motivo;
    return undefined;
};
const parseRequiredReason = (raw) => {
    if (raw === undefined || raw === null) return { error: 'El motivo es obligatorio: tenés que indicar por qué anulás la entrada.' };
    if (typeof raw !== 'string') return { error: 'El motivo debe ser un texto.' };
    const reason = raw.trim();
    if (!reason) return { error: 'El motivo es obligatorio: no puede estar vacío ni ser solo espacios.' };
    if (reason.length > MAX_REASON_LENGTH) return { error: `El motivo es demasiado largo (máximo ${MAX_REASON_LENGTH} caracteres).` };
    return { reason };
};
const parseOptionalReason = (raw) => {
    if (raw === undefined || raw === null) return { reason: null };
    if (typeof raw !== 'string') return { error: 'El motivo debe ser un texto.' };
    const reason = raw.trim();
    if (!reason) return { reason: null };
    if (reason.length > MAX_REASON_LENGTH) return { error: `El motivo es demasiado largo (máximo ${MAX_REASON_LENGTH} caracteres).` };
    return { reason };
};

// Reversión transaccional y AUDITADA de un documento aplicado. La usan TANTO el
// void explícito COMO el DELETE de compatibilidad: ninguna ruta revierte sin dejar
// movimiento 'reverse' con motivo/usuario y sin pre-chequear que no quede negativo.
// Devuelve { ok, doc } | { replay: true } | { http, payload }.
const reverseAppliedDoc = (doc, reason, actorId) => {
    if (!doc.inventory_id) {
        return { http: 409, payload: { error: 'Entrada aplicada sin almacén registrado (documento previo a la migración): no se puede revertir el stock exacto. Requiere reversión manual; el documento no se borra.' } };
    }
    const items = db.prepare('SELECT id, product_id, quantity FROM entry_doc_items WHERE entry_doc_id = ?').all(doc.id);
    const deltas = aggregateByProduct(items);

    // Pre-chequeo: si algún producto quedaría negativo, no se toca NADA.
    const faltantes = [];
    for (const [pid, qty] of deltas) {
        const row = getStockRow.get(pid, String(doc.inventory_id));
        const current = row ? Number(row.quantity) || 0 : 0;
        if (current < qty) faltantes.push({ product_id: pid, available: current, needed: qty });
    }
    if (faltantes.length) {
        return { http: 409, payload: { error: `No se puede anular la entrada: quedaría stock negativo en el almacén '${doc.inventory_id}'. La entrada sigue aplicada.`, details: faltantes } };
    }

    const tx = db.transaction(() => {
        const fresh = db.prepare('SELECT stock_status FROM entry_docs WHERE id=?').get(doc.id);
        if (fresh && fresh.stock_status === STATUS.REVERSED) return false;   // ya revertido (replay seguro)
        // Cada línea deja su movimiento 'reverse' simétrico al 'apply', con motivo.
        const insMovement = db.prepare(`
            INSERT INTO entry_stock_movements (entry_doc_id, entry_doc_item_id, product_id, inventory_id, delta, kind, actor_id, reason)
            VALUES (?, ?, ?, ?, ?, 'reverse', ?, ?)
        `);
        for (const it of items) {
            const qty = Number(it.quantity) || 0;
            if (!it.product_id || qty === 0) continue;
            applyStockDelta(it.product_id, doc.inventory_id, -qty);
            insMovement.run(doc.id, it.id, it.product_id, doc.inventory_id, -qty, actorId, reason || null);
        }
        db.prepare(`
            UPDATE entry_docs
            SET stock_status = 'reversed', reversed_at = ?, reversed_by = ?, reverse_reason = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(nowIso(), actorId, reason || null, doc.id);
        return true;
    });

    let did;
    try { did = tx(); }
    catch (e) {
        if (e.code === 'INSUFFICIENT_STOCK') return { http: 409, payload: { error: e.message, details: e.details || null, stock_status: 'applied' } };
        if (String(e.code || '').startsWith('SQLITE_CONSTRAINT')) {
            const fresh = db.prepare('SELECT stock_status FROM entry_docs WHERE id=?').get(doc.id);
            if (fresh && fresh.stock_status === STATUS.REVERSED) return { replay: true };
            return { http: 409, payload: { error: 'La entrada ya tiene movimientos de reversión registrados: no se revierte dos veces.', stock_status: 'applied' } };
        }
        throw e;
    }
    if (did === false) return { replay: true };
    return { ok: true, doc: db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(doc.id) };
};

// ============================================================
// 4. RUTAS
// ============================================================

// Listar entradas (histórico + CRM). Incluye los campos nuevos vía d.*.
app.get('/api/entry-docs', authenticate, (req, res) => {
    try {
        const scope = scopedCompanyId(req);
        const requested = req.query.company_id !== undefined ? Number(req.query.company_id) : null;
        if (requested !== null && (!Number.isInteger(requested) || requested <= 0)) return res.status(400).json({ error: 'company_id inválido.' });
        if (requested !== null && !canAccessCompany(req, requested)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });

        const inventoryRaw = req.query.inventory_id;
        const inventoryId = inventoryRaw === undefined ? null : String(inventoryRaw).trim();
        if (inventoryId !== null && (!inventoryId || inventoryId.length > 255)) return res.status(400).json({ error: 'inventory_id inválido.' });
        let inventory = null;
        if (inventoryId !== null) {
            inventory = db.prepare('SELECT id, name, type, company_id FROM inventories WHERE id = ?').get(inventoryId);
            if (!inventory) return res.status(400).json({ error: `El almacén '${inventoryId}' no existe.` });
            if (String(inventory.type || '').toLowerCase() !== 'warehouse') return res.status(422).json({ error: `'${inventory.name}' no es un almacén (type='${inventory.type}').` });
            if (inventory.company_id == null) return res.status(422).json({ error: `El almacén '${inventory.name}' no está vinculado a ninguna empresa.` });
            if (!canAccessCompany(req, inventory.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });
            if (requested !== null && Number(inventory.company_id) !== requested) return res.status(422).json({ error: `Cross-company: el almacén '${inventory.name}' pertenece a la empresa ${inventory.company_id}, no a la empresa ${requested}.` });
        }

        const effective = requested !== null ? requested : (inventory ? Number(inventory.company_id) : scope);
        if (effective === undefined) return res.json([]);
        // Al filtrar por almacén, los documentos legacy/companyless no tienen destino y
        // no deben colarse en el resultado. Sin inventory_id se conserva el contrato previo.
        const includeCompanyless = inventoryId === null && canSeeCompanylessDocs(req);
        const conditions = [];
        const params = [];
        if (effective !== null) {
            conditions.push(includeCompanyless ? '(d.company_id = ? OR d.company_id IS NULL)' : 'd.company_id = ?');
            params.push(effective);
        }
        if (inventoryId !== null) {
            conditions.push('d.inventory_id = ?');
            params.push(inventoryId);
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const docs = db.prepare(`
            SELECT d.*, COUNT(i.id) AS items_count,
                   COALESCE(SUM(CASE WHEN i.status != 'discarded' THEN 1 ELSE 0 END),0) AS active_items_count,
                   COALESCE(SUM(CASE WHEN i.status = 'pending' THEN 1 ELSE 0 END),0) AS pending_items_count,
                   COALESCE(SUM(CASE WHEN i.status = 'discarded' THEN 1 ELSE 0 END),0) AS discarded_items_count,
                   COALESCE(SUM(CASE WHEN i.status != 'discarded' THEN i.quantity ELSE 0 END), 0) AS total_quantity
            FROM entry_docs d
            LEFT JOIN entry_doc_items i ON i.entry_doc_id = d.id
            ${where}
            GROUP BY d.id
            ORDER BY d.doc_date DESC, d.id DESC
        `).all(...params);
        res.json(docs);
    } catch (e) {
        log("GET /api/entry-docs", e);
        res.status(500).json({ error: e.message });
    }
});

// Crear entrada nueva desde el CRM.
// Requiere company_id + inventory_id (almacén 'warehouse' de ESA empresa).
// Todos los ítems deben traer product_id válido (si no → 422 y NO se crea nada).
// Doc + ítems + stock en una sola transacción. idempotency_key evita duplicados.
app.post('/api/entry-docs', authenticate, requireEditor, (req, res) => {
    try {
        const body = req.body || {};
        const { name, doc_date, notes, items } = body;

        if (!name || !String(name).trim()) {
            return res.status(400).json({ error: 'El nombre de la entrada es obligatorio.' });
        }

        // --- empresa ---
        const companyRaw = body.company_id;
        if (companyRaw === undefined || companyRaw === null || String(companyRaw).trim() === '') {
            return res.status(400).json({ error: 'company_id es obligatorio: toda entrada del CRM pertenece a una empresa.' });
        }
        const companyId = Number(companyRaw);
        if (!Number.isInteger(companyId) || companyId <= 0) {
            return res.status(400).json({ error: `company_id inválido: '${companyRaw}'.` });
        }
        // Scope por empresa ANTES de tocar la DB: un editor scopeado a otra empresa
        // recibe 403 sin escribir documento, líneas ni stock (spec: cross-company 403/422).
        if (!canAccessCompany(req, companyId)) {
            return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });
        }
        const company = db.prepare('SELECT id, name, is_default, archived_at FROM companies WHERE id = ?').get(companyId);
        if (!company) {
            return res.status(400).json({ error: `La empresa ${companyId} no existe.` });
        }
        if (company.archived_at) {
            return res.status(422).json({ error: `La empresa '${company.name}' está archivada: no admite entradas.` });
        }

        // --- almacén destino ---
        const invRaw = body.inventory_id;
        if (invRaw === undefined || invRaw === null || String(invRaw).trim() === '') {
            return res.status(400).json({ error: 'inventory_id es obligatorio: la entrada necesita un almacén destino.' });
        }
        const inventoryId = String(invRaw).trim();
        const inv = db.prepare('SELECT id, name, type, company_id, business FROM inventories WHERE id = ?').get(inventoryId);
        if (!inv) {
            return res.status(400).json({ error: `El almacén '${inventoryId}' no existe.` });
        }
        if (String(inv.type || '').toLowerCase() !== 'warehouse') {
            return res.status(422).json({ error: `'${inv.name}' no es un almacén (type='${inv.type}'): las entradas solo se aplican a almacenes (warehouse), no a kioscos.` });
        }
        if (inv.company_id === null || inv.company_id === undefined) {
            return res.status(422).json({ error: `El almacén '${inv.name}' no está vinculado a ninguna empresa: no se puede aplicar la entrada.` });
        }
        if (Number(inv.company_id) !== companyId) {
            return res.status(422).json({ error: `Cross-company: el almacén '${inv.name}' pertenece a la empresa ${inv.company_id}, no a la empresa ${companyId}.` });
        }

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'La entrada necesita al menos un ítem.' });
        }

        // --- idempotencia ---
        let idemKey = null;
        const idemRaw = body.idempotency_key;
        if (idemRaw !== undefined && idemRaw !== null && String(idemRaw).trim() !== '') {
            if (typeof idemRaw !== 'string') {
                return res.status(400).json({ error: 'idempotency_key debe ser un texto.' });
            }
            idemKey = idemRaw.trim();
            if (idemKey.length > 128) {
                return res.status(400).json({ error: 'idempotency_key demasiado larga (máximo 128 caracteres).' });
            }
        }

        // --- ítems (422: documento completo rechazado, sin doc y sin stock) ---
        const parsedItems = [];
        for (const it of items) {
            const label = (it && it.name) ? String(it.name).trim() : 'ítem';
            const rawPid = it ? it.product_id : null;
            const pid = (rawPid === undefined || rawPid === null || String(rawPid).trim() === '') ? null : Number(rawPid);
            if (!pid || !Number.isInteger(pid) || pid <= 0) {
                return res.status(422).json({ error: `Ítem "${label}": product_id es obligatorio y debe ser un id válido. No se creó el documento ni se movió stock.` });
            }
            if (!productExists.get(pid)) {
                return res.status(422).json({ error: `Ítem "${label}": el producto ${pid} no existe en el catálogo. No se creó el documento ni se movió stock.` });
            }
            const qty = Number(it.quantity);
            if (!Number.isFinite(qty) || qty <= 0) {
                return res.status(422).json({ error: `Ítem "${label}": la cantidad debe ser mayor a cero. No se creó el documento ni se movió stock.` });
            }
            parsedItems.push({
                product_id: pid,
                name: label,
                quantity: qty,
                cost_mx: Number(it.cost_mx) || 0,
                sale_price_manual: Number(it.sale_price_manual) || 0,
                label_color: it.label_color || 'none',
                image: it.image || null,
                images_json: it.images ? JSON.stringify(it.images) : null,
            });
        }

        // Idempotencia real: la misma clave con OTRO contenido NO puede devolver el documento
        // viejo como si la entrada nueva se hubiese registrado (antes se perdía en silencio y el
        // stock no se movía). Se compara el hash normalizado, igual que POST /entry-docs/drafts.
        const payloadHashValue = payloadHash({
            company_id: companyId,
            inventory_id: inventoryId,
            name: String(name).trim(),
            items: parsedItems,
        });
        if (idemKey) {
            const existing = db.prepare('SELECT * FROM entry_docs WHERE company_id = ? AND idempotency_key = ?').get(companyId, idemKey);
            if (existing) {
                if (Number(existing.company_id) !== companyId || String(existing.inventory_id) !== inventoryId) {
                    return res.status(409).json({ error: `idempotency_key '${idemKey}' ya fue usada por otra entrada (empresa/almacén distintos).` });
                }
                if (existing.payload_hash && existing.payload_hash !== payloadHashValue) {
                    return res.status(409).json({
                        error: `idempotency_key '${idemKey}' ya fue usada con otro contenido: esta entrada NO se registró. Generá una clave nueva para reintentar.`,
                        code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
                        existing_id: existing.id,
                    });
                }
                return res.status(200).json({ ...existing, duplicate: true, idempotent_replay: true });
            }
        }

        const business = deriveBusiness(inv);   // derivado: se ignora body.business
        const stockDeltas = aggregateByProduct(parsedItems);

        const tx = db.transaction(() => {
            const insDoc = db.prepare(`
                INSERT INTO entry_docs (name, doc_date, source, business, notes, company_id, inventory_id,
                                        stock_status, applied_at, applied_by, idempotency_key, payload_hash)
                VALUES (?, ?, 'crm', ?, ?, ?, ?, 'applied', ?, ?, ?, ?)
            `).run(
                String(name).trim(),
                doc_date || new Date().toISOString().slice(0, 10),
                business,
                notes || '',
                companyId,
                inventoryId,
                nowIso(),
                userIdOf(req),
                idemKey,
                payloadHashValue
            );
            const docId = Number(insDoc.lastInsertRowid);

            const insItem = db.prepare(`
                INSERT INTO entry_doc_items (entry_doc_id, product_id, name, quantity, cost_mx, sale_price_manual, label_color, image, images_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            // Ledger inmutable: TODA mutación de stock deja su movimiento (antes el POST
            // compat sumaba stock sin registrar nada, igual que la edición de aplicados).
            const insMovement = db.prepare(`
                INSERT INTO entry_stock_movements (entry_doc_id, entry_doc_item_id, product_id, inventory_id, delta, kind, actor_id)
                VALUES (?, ?, ?, ?, ?, 'apply', ?)
            `);
            for (const it of parsedItems) {
                const itemId = Number(insItem.run(docId, it.product_id, it.name, it.quantity, it.cost_mx, it.sale_price_manual, it.label_color, it.image, it.images_json).lastInsertRowid);
                insMovement.run(docId, itemId, it.product_id, inventoryId, Number(it.quantity) || 0, userIdOf(req));
            }
            for (const [pid, qty] of stockDeltas) {
                applyStockDelta(pid, inventoryId, qty);
            }
            return docId;
        });

        let docId;
        try {
            docId = tx();
        } catch (e) {
            // Carrera de idempotencia: el índice UNIQUE ganó entre el SELECT y el INSERT.
            if (idemKey && String(e.code || '').startsWith('SQLITE_CONSTRAINT')) {
                const existing = db.prepare('SELECT * FROM entry_docs WHERE company_id = ? AND idempotency_key = ?').get(companyId, idemKey);
                if (existing) {
                    if (existing.payload_hash && existing.payload_hash !== payloadHashValue) {
                        return res.status(409).json({ error: `idempotency_key '${idemKey}' ya fue usada con otro contenido: esta entrada NO se registró.`, code: 'IDEMPOTENCY_PAYLOAD_MISMATCH', existing_id: existing.id });
                    }
                    return res.status(200).json({ ...existing, duplicate: true, idempotent_replay: true });
                }
            }
            if (e.code === 'INSUFFICIENT_STOCK') {
                return res.status(409).json({ error: e.message, details: e.details || null });
            }
            throw e;
        }

        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(docId);
        const itemsOut = db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id = ? ORDER BY id').all(docId);
        res.status(201).json({ ...doc, items: itemsOut });
    } catch (e) {
        log("POST /api/entry-docs", e);
        res.status(500).json({ error: 'No se pudo crear la entrada: ' + e.message });
    }
});

// Crear borrador avanzado. Persiste TODAS las líneas, incluso desconocidas,
// y nunca mueve stock. La clave idempotente se protege también con hash del payload.
app.post('/api/entry-docs/drafts', authenticate, requireEditor, (req, res) => {
    try {
        const body = req.body || {};
        const validation = validateCompanyWarehouse(body.company_id, body.inventory_id);
        if (validation.error) return res.status(validation.status).json({ error: validation.error });
        if (!canAccessCompany(req, validation.companyId)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });
        if (!Array.isArray(body.items) || body.items.length === 0) return res.status(400).json({ error: 'El borrador necesita al menos un ítem.' });
        if (!body.idempotency_key || typeof body.idempotency_key !== 'string') return res.status(400).json({ error: 'idempotency_key es obligatoria y debe ser texto.' });
        const idemKey = body.idempotency_key.trim();
        if (!idemKey || idemKey.length > 128) return res.status(400).json({ error: 'idempotency_key inválida (1-128 caracteres).' });

        const normalized = {
            company_id: validation.companyId,
            inventory_id: validation.inventoryId,
            metadata: body.metadata || {},
            items: body.items.map(it => ({
                product_id: it && it.product_id != null && String(it.product_id).trim() !== '' ? Number(it.product_id) : null,
                name: String((it && it.name) || 'Producto').trim(),
                quantity: Number(it && it.quantity),
                cost_mx: Number(it && it.cost_mx) || 0,
                sale_price_manual: Number(it && it.sale_price_manual) || 0,
                label_color: (it && it.label_color) || 'none',
                image: (it && it.image) || null,
                images: (it && it.images) || null,
            })),
        };
        const hash = payloadHash(normalized);
        const existing = db.prepare('SELECT * FROM entry_docs WHERE company_id=? AND idempotency_key=?').get(validation.companyId, idemKey);
        if (existing) {
            if (existing.payload_hash !== hash) return res.status(409).json({ error: `idempotency_key '${idemKey}' ya fue usada con otro payload.` });
            if (!canAccessCompany(req, existing.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });
            return res.json({ ...docWithCounts(existing.id), items: db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id=? ORDER BY id').all(existing.id), duplicate: true, idempotent_replay: true });
        }

        for (const it of normalized.items) {
            if (!Number.isFinite(it.quantity) || it.quantity <= 0) return res.status(422).json({ error: `Ítem "${it.name}": la cantidad debe ser mayor a cero.` });
            if (it.product_id !== null && (!Number.isInteger(it.product_id) || it.product_id <= 0 || !productExists.get(it.product_id))) {
                return res.status(422).json({ error: `Ítem "${it.name}": product_id ${it.product_id} no existe. Para dejarlo pendiente enviá product_id=null.` });
            }
        }
        const hasPending = normalized.items.some(it => it.product_id === null);
        const initialStatus = hasPending ? STATUS.PENDING_REVIEW : STATUS.DRAFT;
        const tx = db.transaction(() => {
            const info = db.prepare(`INSERT INTO entry_docs
                (name,doc_date,source,business,notes,company_id,inventory_id,stock_status,idempotency_key,metadata_json,payload_hash)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
                String(body.name || (body.metadata && body.metadata.name) || 'Borrador de entrada').trim(),
                body.doc_date || (body.metadata && body.metadata.doc_date) || new Date().toISOString().slice(0,10),
                'crm', validation.business, body.notes || '', validation.companyId, validation.inventoryId,
                initialStatus, idemKey, JSON.stringify(body.metadata || {}), hash
            );
            const docId = Number(info.lastInsertRowid);
            const ins = db.prepare(`INSERT INTO entry_doc_items
                (entry_doc_id,product_id,name,quantity,cost_mx,sale_price_manual,label_color,image,images_json,status,original_payload)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
            normalized.items.forEach((it, idx) => ins.run(docId, it.product_id, it.name, it.quantity, it.cost_mx,
                it.sale_price_manual, it.label_color, it.image, it.images ? JSON.stringify(it.images) : null,
                it.product_id === null ? 'pending' : 'matched', JSON.stringify(body.items[idx] || {})));
            return docId;
        });
        let docId;
        try { docId = tx(); }
        catch (e) {
            if (String(e.code || '').startsWith('SQLITE_CONSTRAINT')) {
                const raced = db.prepare('SELECT * FROM entry_docs WHERE company_id=? AND idempotency_key=?').get(validation.companyId, idemKey);
                if (raced && raced.payload_hash === hash) return res.json({ ...docWithCounts(raced.id), duplicate: true, idempotent_replay: true });
                if (raced) return res.status(409).json({ error: `idempotency_key '${idemKey}' ya fue usada con otro payload.` });
            }
            throw e;
        }
        res.status(201).json({ ...docWithCounts(docId), items: db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id=? ORDER BY id').all(docId) });
    } catch (e) {
        log('POST /api/entry-docs/drafts', e);
        res.status(500).json({ error: 'No se pudo crear el borrador: ' + e.message });
    }
});

// Resolver o descartar explícitamente una línea pendiente. No mueve stock.
app.patch('/api/entry-docs/:id/items/:itemId/resolve', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id=?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        if (!canAccessCompany(req, doc.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });
        if (![STATUS.DRAFT, STATUS.PENDING_REVIEW, STATUS.READY].includes(statusOf(doc))) return res.status(409).json({ error: 'Solo se pueden revisar borradores no aplicados.' });
        const item = db.prepare('SELECT * FROM entry_doc_items WHERE id=? AND entry_doc_id=?').get(req.params.itemId, doc.id);
        if (!item) return res.status(404).json({ error: 'Ítem no encontrado en la entrada.' });
        const discard = req.body && req.body.discard === true;
        let productId = null;
        if (!discard) {
            productId = Number(req.body && req.body.product_id);
            if (!Number.isInteger(productId) || productId <= 0 || !productExists.get(productId)) return res.status(422).json({ error: 'product_id debe corresponder a un producto CRM existente.' });
        }
        const tx = db.transaction(() => {
            db.prepare(`UPDATE entry_doc_items SET product_id=?, status=?, resolution_note=?, resolved_at=?, resolved_by=? WHERE id=? AND entry_doc_id=?`)
                .run(productId, discard ? 'discarded' : 'matched', (req.body && req.body.note) || null, nowIso(), userIdOf(req), item.id, doc.id);
            return recalculateReviewStatus(doc.id);
        });
        const next = tx();
        res.json({ ...docWithCounts(doc.id), items: db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id=? ORDER BY id').all(doc.id), stock_status: next });
    } catch (e) {
        log('PATCH /api/entry-docs/:id/items/:itemId/resolve', e);
        res.status(500).json({ error: e.message });
    }
});

// Aplicar un borrador completo en una sola transacción. Reintentar un documento
// ya aplicado es una lectura idempotente: no vuelve a sumar stock ni movimientos.
app.post('/api/entry-docs/:id/apply', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id=?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        if (!canAccessCompany(req, doc.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });
        if (statusOf(doc) === STATUS.APPLIED) return res.json({ ...docWithCounts(doc.id), already_applied: true, idempotent_replay: true });
        if (![STATUS.DRAFT, STATUS.READY].includes(statusOf(doc))) return res.status(409).json({ error: `La entrada está '${statusOf(doc)}'; solo draft/ready se pueden aplicar.` });
        const validation = validateCompanyWarehouse(doc.company_id, doc.inventory_id);
        if (validation.error) return res.status(validation.status).json({ error: validation.error });
        const items = db.prepare("SELECT * FROM entry_doc_items WHERE entry_doc_id=? AND status!='discarded' ORDER BY id").all(doc.id);
        if (!items.length) return res.status(422).json({ error: 'La entrada no tiene líneas activas para aplicar.' });
        for (const it of items) {
            const qty = Number(it.quantity);
            if (!it.product_id || !productExists.get(it.product_id) || !Number.isFinite(qty) || qty <= 0 || it.status !== 'matched') {
                return res.status(422).json({ error: `La línea ${it.id} no está resuelta con product_id válido y quantity>0.` });
            }
        }
        const tx = db.transaction(() => {
            const fresh = db.prepare('SELECT stock_status FROM entry_docs WHERE id=?').get(doc.id);
            if (fresh.stock_status === STATUS.APPLIED) return false;
            if (![STATUS.DRAFT, STATUS.READY].includes(fresh.stock_status)) throw Object.assign(new Error('El estado cambió antes de aplicar.'), { code: 'STATE_CONFLICT' });
            const insMovement = db.prepare(`INSERT INTO entry_stock_movements
                (entry_doc_id,entry_doc_item_id,product_id,inventory_id,delta,kind,actor_id) VALUES (?,?,?,?,?,'apply',?)`);
            for (const it of items) {
                applyStockDelta(it.product_id, validation.inventoryId, Number(it.quantity));
                insMovement.run(doc.id, it.id, it.product_id, validation.inventoryId, Number(it.quantity), userIdOf(req));
                db.prepare("UPDATE entry_doc_items SET status='applied' WHERE id=?").run(it.id);
            }
            db.prepare(`UPDATE entry_docs SET stock_status='applied', applied_at=?, applied_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
                .run(nowIso(), userIdOf(req), doc.id);
            return true;
        });
        let applied;
        try { applied = tx(); }
        catch (e) {
            if (e.code === 'STATE_CONFLICT' || String(e.code || '').startsWith('SQLITE_CONSTRAINT')) return res.status(409).json({ error: e.message });
            throw e;
        }
        res.json({ ...docWithCounts(doc.id), applied: applied !== false, already_applied: applied === false, items: db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id=? ORDER BY id').all(doc.id) });
    } catch (e) {
        log('POST /api/entry-docs/:id/apply', e);
        res.status(500).json({ error: 'No se pudo aplicar la entrada: ' + e.message });
    }
});

// Detalle de una entrada con sus ítems (+ info de vendido para el editor)
app.get('/api/entry-docs/:id', authenticate, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        // company_id NULL (legacy) NO es "público": solo owner/admin. Antes el guard
        // `doc.company_id != null` dejaba el histórico sin empresa abierto a cualquiera.
        if (!canAccessCompany(req, doc.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });
        const items = db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id = ? ORDER BY id').all(doc.id);
        const soldMap = {};
        for (const it of items) {
            if (it.product_id) {
                soldMap[it.product_id] = getSoldQtyForProduct.get(it.product_id).sold;
            }
        }
        res.json({ ...docWithCounts(doc.id), items, sold_map: soldMap });
    } catch (e) {
        log("GET /api/entry-docs/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// Actualizar encabezado (solo nombre/fecha/notas). Empresa, almacén y business
// NO son editables por API: intentar cambiarlos devuelve 409.
app.patch('/api/entry-docs/:id', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        if (!canAccessCompany(req, doc.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });
        if ([STATUS.APPLIED, STATUS.REVERSED, STATUS.ARCHIVED].includes(statusOf(doc))) {
            return res.status(409).json({ error: 'La entrada aplicada/revertida/archivada es histórico inmutable de auditoría.' });
        }
        const body = req.body || {};
        const inmutable = destinoInmutableError(body, doc);
        if (inmutable) return res.status(409).json({ error: inmutable });

        const { name, doc_date, notes } = body;
        db.prepare(`
            UPDATE entry_docs SET
                name = ?, doc_date = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(
            name !== undefined ? String(name).trim() : doc.name,
            doc_date !== undefined ? doc_date : doc.doc_date,
            notes !== undefined ? notes : doc.notes,
            doc.id
        );
        res.json(db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(doc.id));
    } catch (e) {
        log("PATCH /api/entry-docs/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// Editar ítems de una entrada.
//  - legacy/draft/pending_review/ready: comportamiento histórico (NUNCA tocan stock).
//  - applied: PROHIBIDO (409, ENTRY_APPLIED_IMMUTABLE). El stock ya fue aplicado y
//    auditado en el almacén; editar sus líneas lo desincronizaría sin movimiento
//    compensatorio (spec: un documento applied no admite edición destructiva).
//    La corrección se hace anulando/revirtiendo la entrada y creando una nueva.
app.put('/api/entry-docs/:id/items', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        if (!canAccessCompany(req, doc.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });

        const status = statusOf(doc);
        if (status === STATUS.APPLIED) {
            return res.status(409).json({
                error: 'La entrada está aplicada: su stock ya fue registrado en el almacén y editar sus líneas lo desincronizaría sin dejar movimiento auditado. Anulá la entrada (reversión auditada) y creá una nueva, o registrá un ajuste con motivo.',
                code: 'ENTRY_APPLIED_IMMUTABLE',
                stock_status: status,
                inventory_id: doc.inventory_id || null,
            });
        }
        if (status === STATUS.REVERSED) {
            return res.status(409).json({ error: 'La entrada está revertida: es histórico inmutable de auditoría. Creá una entrada nueva en su lugar.' });
        }
        if (status === STATUS.ARCHIVED) {
            return res.status(409).json({ error: 'La entrada está archivada (soft delete auditable): no admite edición. Restaurarla no está soportado; creá una entrada nueva.' });
        }

        const body = req.body || {};
        const { name, doc_date, notes, items } = body;
        if (!Array.isArray(items)) {
            return res.status(400).json({ error: 'Formato inválido: se espera un array de ítems.' });
        }
        const inmutable = destinoInmutableError(body, doc);
        if (inmutable) return res.status(409).json({ error: inmutable });

        const existingItems = db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id = ?').all(doc.id);
        const existingById = new Map(existingItems.map(i => [i.id, i]));

        // --- Validaciones ANTES de escribir ---
        for (const it of items) {
            if (!it || typeof it !== 'object') {
                return res.status(400).json({ error: 'Formato inválido: cada ítem debe ser un objeto.' });
            }
            const qty = Number(it.quantity);
            if (Number.isNaN(qty) || qty < 0) {
                return res.status(400).json({ error: `Cantidad inválida para "${it.name || 'ítem'}": tiene que ser un número mayor o igual a cero.` });
            }
            const prev = it.id ? existingById.get(Number(it.id)) : null;
            // Validación histórica contra ventas (ENTR-05): no reducir por debajo de lo vendido.
            if (!prev || !prev.product_id) continue;
            const sold = getSoldQtyForProduct.get(prev.product_id).sold;
            if (qty < sold) {
                return res.status(400).json({
                    error: `No se puede reducir "${prev.name}" a ${qty}: ya se vendieron ${sold} unidades de ese producto. El mínimo permitido es ${sold}.`
                });
            }
        }

        const tx = db.transaction(() => {
            db.prepare(`
                UPDATE entry_docs SET name = ?, doc_date = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(
                name !== undefined ? String(name).trim() : doc.name,
                doc_date !== undefined ? doc_date : doc.doc_date,
                notes !== undefined ? notes : doc.notes,
                doc.id
            );

            const updItem = db.prepare(`
                UPDATE entry_doc_items SET
                    name = ?, quantity = ?, cost_mx = ?, sale_price_manual = ?, label_color = ?, image = ?, images_json = ?
                WHERE id = ?
            `);
            const insItem = db.prepare(`
                INSERT INTO entry_doc_items (entry_doc_id, product_id, name, quantity, cost_mx, sale_price_manual, label_color, image, images_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            const delItem = db.prepare('DELETE FROM entry_doc_items WHERE id = ? AND entry_doc_id = ?');
            const incomingIds = new Set();

            for (const it of items) {
                const qty = Number(it.quantity) || 0;
                const prev = it.id ? existingById.get(Number(it.id)) : null;
                if (prev) {
                    incomingIds.add(Number(it.id));
                    updItem.run(
                        String(it.name ?? prev.name).trim(),
                        qty,
                        it.cost_mx !== undefined ? Number(it.cost_mx) || 0 : prev.cost_mx,
                        it.sale_price_manual !== undefined ? Number(it.sale_price_manual) || 0 : prev.sale_price_manual,
                        it.label_color ?? prev.label_color,
                        it.image ?? prev.image,
                        it.images !== undefined ? JSON.stringify(it.images) : prev.images_json,
                        Number(it.id)
                    );
                } else {
                    const productId = it.product_id !== undefined && it.product_id !== null && String(it.product_id).trim() !== ''
                        ? Number(it.product_id) : null;
                    insItem.run(doc.id, productId, String(it.name || 'Producto').trim(), qty,
                        Number(it.cost_mx) || 0, Number(it.sale_price_manual) || 0,
                        it.label_color || 'none', it.image || null,
                        it.images ? JSON.stringify(it.images) : null);
                }
            }

            for (const prev of existingItems) {
                if (!incomingIds.has(prev.id)) delItem.run(prev.id, doc.id);
            }

            // El endpoint NO muta stock: los documentos aplicados están bloqueados arriba
            // y legacy/draft nunca movieron existencias.
            if (doc.source === 'crm' && [STATUS.DRAFT, STATUS.PENDING_REVIEW, STATUS.READY].includes(status)) recalculateReviewStatus(doc.id);
        });

        try {
            tx();
        } catch (e) {
            if (e.code === 'INSUFFICIENT_STOCK') {
                return res.status(409).json({ error: e.message, details: e.details || null, stock_status: status });
            }
            throw e;
        }

        const itemsOut = db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id = ? ORDER BY id').all(doc.id);
        res.json({ ...db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(doc.id), items: itemsOut });
    } catch (e) {
        log("PUT /api/entry-docs/:id/items", e);
        res.status(500).json({ error: 'No se pudo guardar la entrada: ' + e.message });
    }
});

// Eliminar entrada (COMPAT de UI, SIN hard delete — regla Bloque 2.4).
//  - applied: NUNCA hard delete. Revierte el stock exacto de su almacén con la
//    MISMA lógica auditada de /void (movimiento 'reverse' + motivo opcional).
//  - draft/pending_review/ready: NO borra. Usa la MISMA semántica de /archive
//    (soft: stock_status='archived' + archive_at/archive_by/archive_reason) con
//    motivo por defecto 'Archivo desde ruta compatible' cuando la UI vieja no
//    manda motivo: el borrador conserva fila, ítems y rastro auditable.
//  - legacy: 409 LEGACY_DELETE_FORBIDDEN — el histórico importado se conserva.
//  - reversed/archived: respuesta segura/idempotente, sin tocar la DB.
//  - Invariante del módulo: NINGUNA ruta ejecuta DELETE FROM entry_docs ni
//    DELETE FROM entry_doc_items; el ledger y la auditoría nunca se destruyen.
app.delete('/api/entry-docs/:id', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        if (!canAccessCompany(req, doc.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });

        const status = statusOf(doc);

        // Revertido: histórico inmutable de auditoría → replay idempotente.
        if (status === STATUS.REVERSED) {
            return res.json({ success: true, already_reversed: true, idempotent_replay: true, hard_deleted: false, stock_status: status, doc: docWithCounts(doc.id) });
        }

        // Archivado: ya está en soft delete auditable; esta ruta no borra nada.
        if (status === STATUS.ARCHIVED) {
            return res.status(409).json({
                error: 'La entrada está archivada (soft delete auditable): no se borra físicamente. El archivado preserva la auditoría; si querés confirmarlo repetí POST /api/entry-docs/:id/archive (idempotente).',
                code: 'ENTRY_ARCHIVED',
                stock_status: status,
            });
        }

        // Legacy: NUNCA se borra. Antes esta ruta borraba en duro el histórico
        // importado del sistema viejo y destruía su trazabilidad sin dejar rastro.
        if (status === STATUS.LEGACY) {
            return res.status(409).json({
                error: 'El documento legacy (histórico importado del sistema viejo) no se borra: se conserva como historia compatible y nunca movió stock. Para un borrador no aplicado usá el archivo soft (POST /api/entry-docs/:id/archive).',
                code: 'LEGACY_DELETE_FORBIDDEN',
                stock_status: status,
            });
        }

        // Borrador no aplicado (draft/pending_review/ready): se archiva SOFT con la
        // MISMA semántica de /archive. Nunca se borra la fila, sus ítems ni su ledger.
        if (NON_APPLIED_STATUSES.includes(status)) {
            const parsed = parseOptionalReason(rawReasonOf(req));
            if (parsed.error) return res.status(400).json({ error: parsed.error });
            const reason = parsed.reason || DEFAULT_COMPAT_ARCHIVE_REASON;
            db.prepare(`
                UPDATE entry_docs
                SET stock_status = 'archived', archive_at = ?, archive_by = ?, archive_reason = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(nowIso(), userIdOf(req), reason, doc.id);
            return res.json({
                success: true,
                archived: true,
                delete_compat: true,
                hard_deleted: false,
                stock_status: STATUS.ARCHIVED,
                archive_reason: reason,
                doc: docWithCounts(doc.id),
            });
        }

        if (status !== STATUS.APPLIED) {
            return res.status(409).json({ error: `La entrada está '${status}': no se puede borrar. Usá el flujo auditable (void/archive).`, code: 'ENTRY_NOT_DELETABLE', stock_status: status });
        }

        // --- applied: reversión auditada compartida con /void ---
        const parsed = parseOptionalReason(rawReasonOf(req));
        if (parsed.error) return res.status(400).json({ error: parsed.error });
        const out = reverseAppliedDoc(doc, parsed.reason, userIdOf(req));
        if (out.http) return res.status(out.http).json(out.payload);
        if (out.replay) {
            const cur = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(doc.id);
            return res.json({ success: true, already_reversed: true, doc: cur });
        }
        res.json({ success: true, reversed: true, hard_deleted: false, doc: out.doc });
    } catch (e) {
        log("DELETE /api/entry-docs/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// Anular (void) un documento APLICADO con MOTIVO obligatorio y reversible.
//  - Requiere `reason` (texto, 1-500). Acepta también el alias `motivo`.
//  - Solo aplicados: draft/pending_review/ready → 409 (usar /archive), legacy → 409,
//    archivado → 409. Revertido → 200 already_reversed (replay idempotente).
//  - Transaccional: revierte el stock exacto del almacén persistido, registra un
//    movimiento 'reverse' con motivo en el ledger y guarda reverse_reason + actor.
//  - Impide dejar stock negativo (409, el documento sigue applied).
//  - Scope empresarial estricto: cross-company → 403; doc sin empresa → 403.
app.post('/api/entry-docs/:id/void', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        if (!canAccessCompany(req, doc.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });

        const parsed = parseRequiredReason(rawReasonOf(req));
        if (parsed.error) return res.status(400).json({ error: parsed.error, code: 'REASON_REQUIRED' });
        const reason = parsed.reason;

        const status = statusOf(doc);

        if (status === STATUS.REVERSED) {
            return res.json({ success: true, already_reversed: true, idempotent_replay: true, doc: docWithCounts(doc.id) });
        }
        if (status === STATUS.LEGACY) {
            return res.status(409).json({ error: 'Un documento legacy (histórico sin stock) no se anula: nunca movió existencias. Si necesitás quitarlo del listado, archivá el borrador o usá el borrado compatible.', code: 'ENTRY_LEGACY_INERT' });
        }
        if (status === STATUS.ARCHIVED) {
            return res.status(409).json({ error: 'La entrada está archivada (soft delete auditable): no se puede anular.', code: 'ENTRY_ARCHIVED' });
        }
        if (NON_APPLIED_STATUSES.includes(status)) {
            return res.status(409).json({ error: 'Un borrador no aplicado no se anula: usá POST /api/entry-docs/:id/archive (archivado soft, conserva auditoría).', code: 'ENTRY_NOT_APPLIED', stock_status: status });
        }
        if (status !== STATUS.APPLIED) {
            return res.status(409).json({ error: `La entrada está '${status}': solo se anula un documento aplicado.`, stock_status: status });
        }

        const out = reverseAppliedDoc(doc, reason, userIdOf(req));
        if (out.http) return res.status(out.http).json(out.payload);
        if (out.replay) {
            return res.json({ success: true, already_reversed: true, idempotent_replay: true, doc: docWithCounts(doc.id) });
        }
        res.json({ success: true, voided: true, reversed: true, hard_deleted: false, reason, doc: out.doc });
    } catch (e) {
        log('POST /api/entry-docs/:id/void', e);
        res.status(500).json({ error: 'No se pudo anular la entrada: ' + e.message });
    }
});

// Archivar (soft) un BORRADOR no aplicado. PRESERVA auditoría: no hay hard delete.
//  - Solo draft/pending_review/ready. applied/reversed/legacy → 409.
//  - Idempotente: rearchivar → 200 already_archived.
//  - Setea stock_status='archived' + archive_at/archive_by/archive_reason.
//  - Scope empresarial estricto: cross-company → 403.
app.post('/api/entry-docs/:id/archive', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        if (!canAccessCompany(req, doc.company_id)) return res.status(403).json({ error: 'No tenés acceso a esa empresa.' });

        const parsed = parseOptionalReason(rawReasonOf(req));
        if (parsed.error) return res.status(400).json({ error: parsed.error });

        const status = statusOf(doc);

        if (status === STATUS.ARCHIVED) {
            return res.json({ success: true, already_archived: true, idempotent_replay: true, doc: docWithCounts(doc.id) });
        }
        if (status === STATUS.APPLIED) {
            return res.status(409).json({ error: 'La entrada está aplicada: no se archiva. Anulá con motivo (POST /api/entry-docs/:id/void) y creá una nueva.', code: 'ENTRY_APPLIED_IMMUTABLE', stock_status: status });
        }
        if (status === STATUS.REVERSED) {
            return res.status(409).json({ error: 'La entrada está revertida: es histórico inmutable de auditoría.', code: 'ENTRY_REVERSED_IMMUTABLE', stock_status: status });
        }
        if (status === STATUS.LEGACY) {
            return res.status(409).json({ error: 'El histórico legacy no se archiva por esta vía: se conserva como historia compatible.', code: 'ENTRY_LEGACY_INERT', stock_status: status });
        }
        if (!NON_APPLIED_STATUSES.includes(status)) {
            return res.status(409).json({ error: `La entrada está '${status}': solo se archiva un borrador no aplicado.`, stock_status: status });
        }

        db.prepare(`
            UPDATE entry_docs
            SET stock_status = 'archived', archive_at = ?, archive_by = ?, archive_reason = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(nowIso(), userIdOf(req), parsed.reason, doc.id);

        res.json({ success: true, archived: true, hard_deleted: false, doc: docWithCounts(doc.id) });
    } catch (e) {
        log('POST /api/entry-docs/:id/archive', e);
        res.status(500).json({ error: 'No se pudo archivar la entrada: ' + e.message });
    }
});

};
