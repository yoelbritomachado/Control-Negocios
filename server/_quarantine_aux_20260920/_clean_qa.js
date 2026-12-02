const Database = require('better-sqlite3');
const db = new Database('C:/Users/Yoe_Laptop/AppData/Local/Temp/crm_qa/inventory_qa.db');
const qas = db.prepare("SELECT id, supplier, inventory_id FROM purchases WHERE supplier LIKE 'QA-%'").all();
console.log('compras QA pendientes:', JSON.stringify(qas));
for (const p of qas) {
  const items = db.prepare("SELECT product_id, quantity FROM purchase_items WHERE purchase_id=?").all(p.id);
  for (const it of items) {
    db.prepare("UPDATE product_inventory SET quantity = quantity - ? WHERE product_id=? AND inventory_id=?").run(it.quantity, it.product_id, p.inventory_id);
  }
  db.prepare("DELETE FROM purchase_items WHERE purchase_id=?").run(p.id);
  db.prepare("DELETE FROM purchases WHERE id=?").run(p.id);
  console.log('revertida+eliminada', p.id);
}
// verificar que no queden compras QA
console.log('restantes:', db.prepare("SELECT COUNT(*) c FROM purchases WHERE supplier LIKE 'QA-%'").get().c);
