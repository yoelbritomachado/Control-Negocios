// ============================================================
// ENTRADAS como documento histórico (ENTR-01 / ENTR-05)
// Las entradas viejas importadas NO crean ubicaciones ni tocan
// product_inventory. Las entradas NUEVAS del CRM además suman
// stock al almacén (flujo existente) y se guardan acá.
// ============================================================
module.exports = ({ db, app, logError, authenticate, requireEditor }) => {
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

// Helper: total vendido de un producto (para validación de edición)
const getSoldQtyForProduct = db.prepare(`
  SELECT COALESCE(SUM(si.quantity), 0) AS sold
  FROM sale_items si WHERE si.product_id = ?
`);

// Listar entradas históricas
app.get('/api/entry-docs', authenticate, (req, res) => {
    try {
        const docs = db.prepare(`
            SELECT d.*, COUNT(i.id) AS items_count,
                   COALESCE(SUM(i.quantity), 0) AS total_quantity
            FROM entry_docs d
            LEFT JOIN entry_doc_items i ON i.entry_doc_id = d.id
            GROUP BY d.id
            ORDER BY d.doc_date DESC, d.id DESC
        `).all();
        res.json(docs);
    } catch (e) {
        logError("GET /api/entry-docs", e);
        res.status(500).json({ error: e.message });
    }
});

// Crear entrada nueva desde el CRM (suma stock en el almacén indicado)
app.post('/api/entry-docs', authenticate, requireEditor, (req, res) => {
    try {
        const { name, doc_date, business, notes, inventory_id, items } = req.body || {};
        if (!name || !String(name).trim()) {
            return res.status(400).json({ error: 'El nombre de la entrada es obligatorio.' });
        }
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'La entrada necesita al menos un ítem.' });
        }

        const tx = db.transaction(() => {
            const insDoc = db.prepare(`
                INSERT INTO entry_docs (name, doc_date, source, business, notes)
                VALUES (?, ?, 'crm', ?, ?)
            `).run(String(name).trim(), doc_date || new Date().toISOString().slice(0, 10), business || 'MCH', notes || '');
            const docId = Number(insDoc.lastInsertRowid);

            const insItem = db.prepare(`
                INSERT INTO entry_doc_items (entry_doc_id, product_id, name, quantity, cost_mx, sale_price_manual, label_color, image, images_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            const upsertStock = db.prepare(`
                INSERT INTO product_inventory (product_id, inventory_id, quantity, updated_at)
                VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(product_id, inventory_id) DO UPDATE SET
                    quantity = quantity + excluded.quantity,
                    updated_at = CURRENT_TIMESTAMP
            `);

            for (const it of items) {
                const qty = Number(it.quantity) || 0;
                if (qty <= 0) continue;
                let productId = it.product_id ? Number(it.product_id) : null;

                // Si no vino product_id, intentar matchear por nombre exacto
                if (!productId && it.name) {
                    const match = db.prepare('SELECT id FROM products WHERE lower(name) = lower(?) ORDER BY id LIMIT 1').get(String(it.name).trim());
                    productId = match ? match.id : null;
                }

                insItem.run(docId, productId, String(it.name || 'Producto').trim(), qty,
                    Number(it.cost_mx) || 0, Number(it.sale_price_manual) || 0,
                    it.label_color || 'none', it.image || null,
                    it.images ? JSON.stringify(it.images) : null);

                // Sumar stock solo si mapea a producto real + ubicación real
                if (productId && inventory_id) {
                    const invExists = db.prepare('SELECT id FROM inventories WHERE id = ?').get(String(inventory_id));
                    if (invExists) {
                        upsertStock.run(productId, String(inventory_id), qty);
                    }
                }
            }
            return docId;
        });

        const docId = tx();
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(docId);
        res.status(201).json(doc);
    } catch (e) {
        logError("POST /api/entry-docs", e);
        res.status(500).json({ error: 'No se pudo crear la entrada: ' + e.message });
    }
});

// Detalle de una entrada con sus ítems (+ info de vendido para el editor)
app.get('/api/entry-docs/:id', authenticate, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        const items = db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id = ? ORDER BY id').all(doc.id);
        const soldMap = {};
        for (const it of items) {
            if (it.product_id) {
                soldMap[it.product_id] = getSoldQtyForProduct.get(it.product_id).sold;
            }
        }
        res.json({ ...doc, items, sold_map: soldMap });
    } catch (e) {
        logError("GET /api/entry-docs/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// Actualizar encabezado de la entrada
app.patch('/api/entry-docs/:id', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        const { name, doc_date, notes } = req.body || {};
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
        logError("PATCH /api/entry-docs/:id", e);
        res.status(500).json({ error: e.message });
    }
});

// Editar ítems de una entrada histórica con validación contra ventas
app.put('/api/entry-docs/:id/items', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });

        const { name, doc_date, notes, items } = req.body || {};
        if (!Array.isArray(items)) {
            return res.status(400).json({ error: 'Formato inválido: se espera un array de ítems.' });
        }

        // Validaciones ANTES de escribir
        const existingItems = db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id = ?').all(doc.id);
        const existingById = new Map(existingItems.map(i => [i.id, i]));

        for (const it of items) {
            const qty = Number(it.quantity);
            if (Number.isNaN(qty) || qty < 0) {
                return res.status(400).json({ error: `Cantidad inválida para "${it.name || 'ítem'}": tiene que ser un número mayor o igual a cero.` });
            }
            const prev = it.id ? existingById.get(Number(it.id)) : null;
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

            const stockDiffs = [];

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
                const productId = it.product_id ? Number(it.product_id) : null;
                if (it.id && existingById.has(Number(it.id))) {
                    const prev = existingById.get(Number(it.id));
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
                    if (doc.source === 'crm' && prev.product_id) {
                        stockDiffs.push({ product_id: prev.product_id, diff: qty - prev.quantity });
                    }
                } else {
                    insItem.run(doc.id, productId, String(it.name || 'Producto').trim(), qty,
                        Number(it.cost_mx) || 0, Number(it.sale_price_manual) || 0,
                        it.label_color || 'none', it.image || null,
                        it.images ? JSON.stringify(it.images) : null);
                    if (doc.source === 'crm' && productId) {
                        stockDiffs.push({ product_id: productId, diff: qty });
                    }
                }
            }

            for (const prev of existingItems) {
                if (!incomingIds.has(prev.id)) {
                    if (doc.source === 'crm' && prev.product_id) {
                        stockDiffs.push({ product_id: prev.product_id, diff: -prev.quantity });
                    }
                    delItem.run(prev.id, doc.id);
                }
            }

            // Aplicar ajustes de stock SIN dejar negativos (solo entradas 'crm')
            if (doc.source === 'crm' && stockDiffs.length > 0) {
                const getStocks = db.prepare('SELECT inventory_id, quantity FROM product_inventory WHERE product_id = ?');
                const setStock = db.prepare('UPDATE product_inventory SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND inventory_id = ?');
                const insStock = db.prepare('INSERT INTO product_inventory (product_id, inventory_id, quantity, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)');
                const MAIN_WAREHOUSE = 'almacen_2';
                for (const { product_id, diff } of stockDiffs) {
                    if (diff === 0) continue;
                    const stocks = getStocks.all(product_id);
                    if (diff > 0) {
                        const target = stocks.find(s => s.inventory_id === MAIN_WAREHOUSE) || stocks[0];
                        if (target) {
                            setStock.run(target.quantity + diff, product_id, target.inventory_id);
                        } else {
                            insStock.run(product_id, MAIN_WAREHOUSE, diff);
                        }
                    } else {
                        let remaining = -diff;
                        const ordered = [...stocks].sort((a, b) =>
                            (b.inventory_id === MAIN_WAREHOUSE) - (a.inventory_id === MAIN_WAREHOUSE));
                        for (const s of ordered) {
                            if (remaining <= 0) break;
                            const take = Math.min(s.quantity, remaining);
                            if (take > 0) {
                                setStock.run(s.quantity - take, product_id, s.inventory_id);
                                remaining -= take;
                            }
                        }
                    }
                }
            }
        });

        tx();
        const itemsOut = db.prepare('SELECT * FROM entry_doc_items WHERE entry_doc_id = ? ORDER BY id').all(doc.id);
        res.json({ ...db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(doc.id), items: itemsOut });
    } catch (e) {
        logError("PUT /api/entry-docs/:id/items", e);
        res.status(500).json({ error: 'No se pudo guardar la entrada: ' + e.message });
    }
});

// Eliminar entrada histórica completa
app.delete('/api/entry-docs/:id', authenticate, requireEditor, (req, res) => {
    try {
        const doc = db.prepare('SELECT * FROM entry_docs WHERE id = ?').get(req.params.id);
        if (!doc) return res.status(404).json({ error: 'Entrada no encontrada.' });
        db.prepare('DELETE FROM entry_docs WHERE id = ?').run(doc.id);
        res.json({ success: true });
    } catch (e) {
        logError("DELETE /api/entry-docs/:id", e);
        res.status(500).json({ error: e.message });
    }
});

};
