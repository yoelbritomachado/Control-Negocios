// --- EXCEL-03: Aumentos y rebajas de precios MASIVOS ---
// Redondeo OBLIGATORIO a 100 en 100 (regla de negocio de Yoe: nunca 3.250 ni 3.258).
// Magnitud real observada en DB (server/inventory.db, 1592 productos, CUP/MN):
//   min 10, promedio ~2247, max 44000 → centenas es el múltiplo correcto.
// Único matiz: 5 productos entre 1 y 150 CUP pasarían a 100/200 (10→100 con piso
// mínimo de 100). No hay precios < 10, por lo que nunca se redondea a 0.
// Reutilizable también desde el cliente (mismo algoritmo) y futuro EXCEL-06.
function roundToHundreds(x) {
    const n = Number(x) || 0;
    if (n <= 0) return 0;
    return Math.max(100, Math.round(n / 100) * 100);
}

module.exports = ({ db, app, logError, authenticate, requireAdmin }) => {
// Vista previa: mismos filtros combinables que la pestaña Precios, sin mutar nada.
// GET /api/prices/bulk-preview?tagId=&categoryId=&minPrice=&maxPrice=&onlyZeroStock=1&inventoryId=
app.get('/api/prices/bulk-preview', authenticate, requireAdmin, (req, res) => {
    try {
        const { tagId, categoryId, minPrice, maxPrice, onlyZeroStock, inventoryId, search } = req.query;
        let query = "SELECT id, name, code, sale_price_manual, cost_mx FROM products";
        const params = [];
        const wheres = [];

        if (tagId !== undefined && tagId !== '' && String(tagId) !== 'all') {
            if (String(tagId) === 'none') {
                wheres.push("id NOT IN (SELECT product_id FROM product_tag_map)");
            } else {
                wheres.push("id IN (SELECT product_id FROM product_tag_map WHERE tag_id = ?)");
                params.push(Number(tagId));
            }
        }
        if (categoryId !== undefined && categoryId !== '' && String(categoryId) !== 'all') {
            wheres.push("inventory_id = ?");
            params.push(String(categoryId));
        }
        if (minPrice !== undefined && minPrice !== '' && !isNaN(Number(minPrice))) {
            wheres.push("sale_price_manual >= ?");
            params.push(Number(minPrice));
        }
        if (maxPrice !== undefined && maxPrice !== '' && !isNaN(Number(maxPrice))) {
            wheres.push("sale_price_manual <= ?");
            params.push(Number(maxPrice));
        }
        if (String(onlyZeroStock) === '1' || String(onlyZeroStock) === 'true') {
            // "Solo productos en cero": stock total en cero (o producto sin filas de stock).
            wheres.push("(SELECT COALESCE(SUM(quantity), 0) FROM product_inventory WHERE product_id = products.id) = 0");
        }
        if (search && String(search).trim()) {
            wheres.push("(lower(name) LIKE ? OR lower(code) LIKE ?)");
            const s = `%${String(search).trim().toLowerCase()}%`;
            params.push(s, s);
        }
        if (wheres.length) query += " WHERE " + wheres.join(" AND ");
        query += " ORDER BY name ASC LIMIT 2000";

        const rows = db.prepare(query).all(params);
        res.json({ count: rows.length, products: rows });
    } catch (e) {
        logError("GET /api/prices/bulk-preview", e);
        res.status(500).json({ error: e.message });
    }
});

// Aplicar cambio masivo. Transaccional + idempotente por batch_id:
// si el batch_id ya fue procesado, se devuelve el resultado original sin tocar precios.
// POST /api/prices/bulk { batch_id, mode: 'group'|'single', product_ids?, filters?, percent, note? }
app.post('/api/prices/bulk', authenticate, requireAdmin, (req, res) => {
    try {
        const { batch_id, mode, product_ids, filters, percent } = req.body || {};
        const pct = Number(percent);
        if (!batch_id || typeof batch_id !== 'string') {
            return res.status(400).json({ error: 'batch_id requerido (idempotencia).' });
        }
        if (!isFinite(pct) || pct === 0 || pct <= -100) {
            return res.status(400).json({ error: 'percent inválido (ej. 10 o -50; nunca 0 ni ≤ -100).' });
        }

        // Idempotencia por lote: batch ya aplicado → devolver lo registrado.
        const existing = db.prepare("SELECT * FROM price_batches WHERE batch_id = ?").get(batch_id);
        if (existing) {
            const details = db.prepare(
                "SELECT product_id, sku, name, old_price, new_price FROM price_changes WHERE batch_id = ?"
            ).all(batch_id);
            return res.json({
                success: true, idempotent: true, batch: existing, changes: details
            });
        }

        // Resolver el grupo de productos (mismos filtros que preview) o lista individual.
        let rows = [];
        if (mode === 'single' || Array.isArray(product_ids)) {
            const ids = (product_ids || []).map(Number).filter(Number.isInteger);
            if (!ids.length) return res.status(400).json({ error: 'product_ids vacío.' });
            const qs = ids.map(() => '?').join(',');
            rows = db.prepare(`SELECT id, name, code, sale_price_manual FROM products WHERE id IN (${qs})`).all(ids);
        } else if (filters) {
            const { tagId, categoryId, minPrice, maxPrice, onlyZeroStock, search } = filters;
            let query = "SELECT id, name, code, sale_price_manual FROM products";
            const params = [];
            const wheres = [];
            if (tagId !== undefined && tagId !== '' && String(tagId) !== 'all') {
                if (String(tagId) === 'none') {
                    wheres.push("id NOT IN (SELECT product_id FROM product_tag_map)");
                } else {
                    wheres.push("id IN (SELECT product_id FROM product_tag_map WHERE tag_id = ?)");
                    params.push(Number(tagId));
                }
            }
            if (categoryId !== undefined && categoryId !== '' && String(categoryId) !== 'all') {
                wheres.push("inventory_id = ?");
                params.push(String(categoryId));
            }
            if (minPrice !== undefined && minPrice !== '' && !isNaN(Number(minPrice))) {
                wheres.push("sale_price_manual >= ?"); params.push(Number(minPrice));
            }
            if (maxPrice !== undefined && maxPrice !== '' && !isNaN(Number(maxPrice))) {
                wheres.push("sale_price_manual <= ?"); params.push(Number(maxPrice));
            }
            if (String(onlyZeroStock) === '1' || String(onlyZeroStock) === 'true') {
                wheres.push("(SELECT COALESCE(SUM(quantity), 0) FROM product_inventory WHERE product_id = products.id) = 0");
            }
            if (search && String(search).trim()) {
                wheres.push("(lower(name) LIKE ? OR lower(code) LIKE ?)");
                const s = `%${String(search).trim().toLowerCase()}%`;
                params.push(s, s);
            }
            if (wheres.length) query += " WHERE " + wheres.join(" AND ");
            query += " ORDER BY name ASC LIMIT 2000";
            rows = db.prepare(query).all(params);
        } else {
            return res.status(400).json({ error: "Se requiere mode 'single' con product_ids o 'group' con filters." });
        }

        const now = new Date().toISOString();
        const user = req.user?.username || req.user?.email || 'desconocido';
        const groupDesc = mode === 'single'
            ? `Individual (${rows.length} producto(s))`
            : `Grupo: ${JSON.stringify(filters || {})}`;

        const updProduct = db.prepare("UPDATE products SET sale_price_manual = ?, updated_at = ? WHERE id = ?");
        const insChange = db.prepare(`INSERT INTO price_changes
            (date, business, location_id, product_id, sku, name, old_price, new_price, diff, change_type, user, batch_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        const insBatch = db.prepare(`INSERT INTO price_batches
            (batch_id, date, user, percent, mode, group_desc, affected, note)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

        let applied = 0;
        const changes = [];
        const business = 'MCH';

        const tx = db.transaction(() => {
            insBatch.run(batch_id, now, user, pct, mode || 'group', groupDesc, rows.length, req.body?.note || null);
            for (const p of rows) {
                const oldPrice = Number(p.sale_price_manual) || 0;
                const raw = oldPrice * (1 + pct / 100);
                const newPrice = roundToHundreds(raw);
                if (newPrice === oldPrice) continue; // sin cambio efectivo (ej. 0 → 0)
                updProduct.run(newPrice, now, p.id);
                insChange.run(now, business, null, p.id, p.code || null, p.name, oldPrice, newPrice,
                    newPrice - oldPrice, pct > 0 ? 'aumento_masivo' : 'rebaja_masiva', user, batch_id);
                applied++;
                changes.push({ product_id: p.id, sku: p.code, name: p.name, old_price: oldPrice, new_price: newPrice });
            }
            db.prepare("UPDATE price_batches SET affected = ? WHERE batch_id = ?").run(applied, batch_id);
        });
        tx();

        res.json({ success: true, idempotent: false, batch_id, percent: pct, affected: applied, changes });
    } catch (e) {
        logError("POST /api/prices/bulk", e);
        res.status(500).json({ error: e.message });
    }
});

// Categorías = inventarios (el selector de categoría usa los inventarios existentes).
app.get('/api/prices/categories', authenticate, requireAdmin, (req, res) => {
    try {
        const rows = db.prepare("SELECT id, name FROM inventories ORDER BY name ASC").all();
        res.json(rows);
    } catch (e) {
        logError("GET /api/prices/categories", e);
        res.status(500).json({ error: e.message });
    }
});

// --- EXCEL-05/06: Historiales de precios (solo lectura) ---

// GET /api/prices/history?product_id=X&page=1&limit=20
// Historial de cambios de precio de un producto (paginado simple, más nuevo primero).
app.get('/api/prices/history', authenticate, (req, res) => {
    try {
        const productId = Number(req.query.product_id);
        if (!Number.isInteger(productId) || productId <= 0) {
            return res.status(400).json({ error: 'product_id inválido.' });
        }
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
        const page = Math.max(1, Number(req.query.page) || 1);
        const offset = (page - 1) * limit;
        const total = db.prepare("SELECT COUNT(*) AS n FROM price_changes WHERE product_id = ?").get(productId).n;
        const changes = db.prepare(
            `SELECT pc.id, pc.date, pc.user, pc.old_price, pc.new_price, pc.diff, pc.change_type, pc.batch_id,
                    pb.percent, pb.mode, pb.group_desc
             FROM price_changes pc
             LEFT JOIN price_batches pb ON pb.batch_id = pc.batch_id
             WHERE pc.product_id = ?
             ORDER BY pc.date DESC, pc.id DESC
             LIMIT ? OFFSET ?`
        ).all(productId, limit, offset);
        const product = db.prepare("SELECT id, name, sale_price_manual FROM products WHERE id = ?").get(productId) || null;
        res.json({ product_id: productId, product, page, limit, total, changes });
    } catch (e) {
        logError("GET /api/prices/history", e);
        res.status(500).json({ error: e.message });
    }
});

// GET /api/prices/batches?from=YYYY-MM-DD&to=YYYY-MM-DD
// Eventos de cambio (masivo e individual) con totales; incluye negocios afectados.
app.get('/api/prices/batches', authenticate, (req, res) => {
    try {
        const { from, to } = req.query;
        const clauses = [];
        const params = [];
        if (from && /^\d{4}-\d{2}-\d{2}/.test(String(from))) { clauses.push("substr(b.date, 1, 10) >= ?"); params.push(String(from).slice(0, 10)); }
        if (to && /^\d{4}-\d{2}-\d{2}/.test(String(to))) { clauses.push("substr(b.date, 1, 10) <= ?"); params.push(String(to).slice(0, 10)); }
        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const batches = db.prepare(
            `SELECT b.*, 
                    (SELECT COUNT(DISTINCT pc.product_id) FROM price_changes pc WHERE pc.batch_id = b.batch_id) AS products_affected,
                    (SELECT COUNT(*) FROM price_changes pc WHERE pc.batch_id = b.batch_id) AS changes_count,
                    (SELECT COALESCE(SUM(pc.new_price - pc.old_price), 0) FROM price_changes pc WHERE pc.batch_id = b.batch_id) AS total_diff
             FROM price_batches b ${where}
             ORDER BY b.date DESC, b.rowid DESC
             LIMIT 500`
        ).all(params);
        // Negocios afectados por lote (price_changes.business)
        const bizRows = db.prepare(
            `SELECT pc.batch_id, pc.business, COUNT(*) AS n
             FROM price_changes pc
             GROUP BY pc.batch_id, pc.business`
        ).all();
        const byBatch = {};
        for (const r of bizRows) (byBatch[r.batch_id] = byBatch[r.batch_id] || []).push(r.business);
        res.json({
            batches: batches.map(b => ({ ...b, businesses: [...new Set(byBatch[b.batch_id] || [])] }))
        });
    } catch (e) {
        logError("GET /api/prices/batches", e);
        res.status(500).json({ error: e.message });
    }
});

// GET /api/prices/batches/:batch_id — detalle de productos de un lote.
app.get('/api/prices/batches/:batchId', authenticate, (req, res) => {
    try {
        const batch = db.prepare("SELECT * FROM price_batches WHERE batch_id = ?").get(req.params.batchId);
        if (!batch) return res.status(404).json({ error: 'Lote no encontrado.' });
        const changes = db.prepare(
            "SELECT id, product_id, sku, name, old_price, new_price, diff, change_type, user, date, business FROM price_changes WHERE batch_id = ? ORDER BY name ASC"
        ).all(req.params.batchId);
        res.json({ batch, changes });
    } catch (e) {
        logError("GET /api/prices/batches/:batchId", e);
        res.status(500).json({ error: e.message });
    }
});

// EXCEL-03 (fin)

};
