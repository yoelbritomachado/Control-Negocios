const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
let S = fs.readFileSync(p, 'utf8');
const rep = (oldStr, newStr, tag) => {
  if (!S.includes(oldStr)) { console.log('NO-MATCH ' + tag); return; }
  S = S.replace(oldStr, newStr);
  console.log('OK ' + tag);
};
const NL = '\r\n';

// --- FIX E3a: POST /api/purchases persiste inventory_id real ---
rep(
  "INSERT INTO purchases (supplier, total, currency, exchange_rate, user_id, notes, payment_method)" + NL +
  "                VALUES (?, ?, ?, ?, ?, ?, ?)",
  "INSERT INTO purchases (supplier, total, currency, exchange_rate, user_id, notes, payment_method, inventory_id)" + NL +
  "                VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  'E3a-insert-cols'
);
rep(
  "                notes || ''," + NL + "                payment_method || 'cash'" + NL + "            );",
  "                notes || ''," + NL + "                payment_method || 'cash'," + NL + "                fallbackInv // FIX E3 (2026-09-20): persistir el inventario real usado" + NL + "            );",
  'E3a-insert-vals'
);

// --- FIX E3b: DELETE /api/purchases/:id usa el inventory_id persistido, valida, nunca 'mch1' ---
rep(
  "        const purchase = db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);" + NL +
  "        if (!purchase) {" + NL +
  "            return res.status(404).json({ error: 'Compra no encontrada' });" + NL +
  "        }",
  "        const purchase = db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);" + NL +
  "        if (!purchase) {" + NL +
  "            return res.status(404).json({ error: 'Compra no encontrada' });" + NL +
  "        }" + NL +
  "        // FIX E3 (2026-09-20): usar el inventario REAL persistido en la compra. El fallback" + NL +
  "        // 'mch1' no existe y hacia que el revert no tocara ninguna fila (stock inflado en silencio)." + NL +
  "        const revertInvId = purchase.inventory_id || req.body.inventory_id;" + NL +
  "        const revertInvOk = revertInvId && db.prepare('SELECT 1 FROM inventories WHERE id = ?').get(revertInvId);" + NL +
  "        if (!revertInvOk) {" + NL +
  "            return res.status(400).json({ error: 'Inventario de la compra no valido o no especificado. Indica inventory_id.' });" + NL +
  "        }",
  'E3b-delete-validate'
);
rep(
  "                revertInventory.run(item.quantity, item.product_id, inventory_id || 'mch1');",
  "                revertInventory.run(item.quantity, item.product_id, revertInvId); // FIX E3",
  'E3b-delete-run'
);

// --- FIX E3c: returns approve — resolver inventario desde la venta (no 'mch1' hardcodeado) ---
rep(
  "        let items = [];" + NL + "        try { items = JSON.parse(ret.items_json || '[]'); } catch (_) { items = []; }",
  "        let items = [];" + NL + "        try { items = JSON.parse(ret.items_json || '[]'); } catch (_) { items = []; }" + NL +
  "        // FIX E3 (2026-09-20): el inventario de origen es el de la venta original, no 'mch1'" + NL +
  "        const saleInvId = ret.sale_id ? db.prepare('SELECT inventory_id FROM sales WHERE id = ?').get(ret.sale_id)?.inventory_id : null;",
  'E3c-saleinv'
);
rep(
  "                const invId = items[0]?.inventory_id || 'mch1';",
  "                const invId = items[0]?.inventory_id || saleInvId; // FIX E3" + NL +
  "                if (!invId) throw new Error('Devolucion sin inventario de origen determinable.');",
  'E3c-items-inv'
);
rep(
  "                    stockStmt.run(1, ret.product_id, 'mch1');",
  "                    if (!saleInvId) throw new Error('Devolucion sin inventario de origen determinable.'); // FIX E3" + NL +
  "                    stockStmt.run(1, ret.product_id, saleInvId);",
  'E3c-legacy-inv'
);

// --- FIX E3d: sale delete — sin fallback 'mch1'; 400 si no hay inventario ---
rep(
  "        const tx = db.transaction(() => {" + NL + "            // Devolver stock",
  "        // FIX E3 (2026-09-20): nunca revertir a un inventario inventado ('mch1' no existe)." + NL +
  "        if (!sale.inventory_id || !db.prepare('SELECT 1 FROM inventories WHERE id = ?').get(sale.inventory_id)) {" + NL +
  "            return res.status(400).json({ error: 'La venta no tiene un inventario valido asociado; no se puede revertir el stock.' });" + NL +
  "        }" + NL +
  "        const tx = db.transaction(() => {" + NL + "            // Devolver stock"
);
rep(
  "                updateStock.run(it.quantity, it.product_id, sale.inventory_id || 'mch1');",
  "                updateStock.run(it.quantity, it.product_id, sale.inventory_id); // FIX E3",
  'E3d-run'
);

fs.writeFileSync(p, S);
console.log('ESCRITO E3');
