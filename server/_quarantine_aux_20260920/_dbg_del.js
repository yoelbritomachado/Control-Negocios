const Database = require('better-sqlite3');
const db = new Database('C:/Users/Yoe_Laptop/AppData/Local/Temp/crm_qa/inventory_qa.db');
const T = db.prepare("SELECT session_token FROM users WHERE username='qa_admin'").get().session_token;
(async () => {
  // recrear una compra limpia para probar el DELETE
  const inv = db.prepare("SELECT id FROM inventories ORDER BY id LIMIT 1").get().id;
  const prod = db.prepare("SELECT product_id FROM product_inventory WHERE inventory_id=? LIMIT 1").get(inv).product_id;
  let r = await fetch('http://127.0.0.1:3102/api/purchases', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + T }, body: JSON.stringify({ supplier: 'QA-DGB', items: [{ product_id: prod, quantity: 1, cost_price: 5 }], total: 5, inventory_id: inv }) });
  const j = await r.json();
  console.log('POST', r.status, JSON.stringify(j));
  r = await fetch('http://127.0.0.1:3102/api/purchases/' + j.id, { method: 'DELETE', headers: { 'Authorization': 'Bearer ' + T } });
  const t = await r.text();
  console.log('DELETE', r.status, t.slice(0, 300));
})();
