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

};

// EXCEL-03 (fin)
