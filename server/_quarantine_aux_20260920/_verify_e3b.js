// Verificacion funcional E3 (v2). Conexion writable para limpieza.
const Database = require('better-sqlite3');
const db = new Database('C:/Users/Yoe_Laptop/AppData/Local/Temp/crm_qa/inventory_qa.db');
const T = db.prepare("SELECT session_token FROM users WHERE username='qa_admin'").get().session_token;
const BASE = 'http://127.0.0.1:3102';
async function req(method, path, body, rawBody) {
  const h = { 'Authorization': 'Bearer ' + T };
  let b;
  if (rawBody !== undefined) { b = rawBody; }
  else if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(BASE + path, { method, headers: h, body: b });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
(async () => {
  const inv = db.prepare("SELECT id FROM inventories ORDER BY id LIMIT 1").get().id;
  const pr = db.prepare("SELECT product_id, quantity FROM product_inventory WHERE inventory_id=? AND quantity > 10 LIMIT 1").get(inv);
  const stockOf = () => db.prepare("SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?").get(pr.product_id, inv).quantity;
  const before = stockOf();
  let r = await req('POST', '/api/purchases', { supplier: 'QA-E3', items: [{ product_id: pr.product_id, quantity: 5, cost_price: 10 }], total: 50, inventory_id: inv });
  const pid = r.json.id;
  console.log('POST compra ->', r.status, 'id=' + pid);
  const persisted = db.prepare("SELECT inventory_id FROM purchases WHERE id=?").get(pid).inventory_id;
  console.log('persistido:', persisted, persisted === inv ? 'OK' : 'FAIL');
  console.log('stock', before, '->', stockOf(), stockOf() === before + 5 ? 'OK' : 'FAIL');
  r = await req('DELETE', '/api/purchases/' + pid, null, undefined); // sin body
  console.log('DELETE sin body ->', r.status);
  console.log('stock ->', stockOf(), stockOf() === before ? 'OK-REVERTIDO' : 'FAIL');
  // inventario invalido -> 400
  r = await req('POST', '/api/purchases', { supplier: 'QA-E3b', items: [{ product_id: pr.product_id, quantity: 2, cost_price: 10 }], total: 20, inventory_id: inv });
  const pid2 = r.json.id;
  db.prepare("UPDATE purchases SET inventory_id='fantasma' WHERE id=?").run(pid2);
  r = await req('DELETE', '/api/purchases/' + pid2);
  console.log('DELETE inventario invalido ->', r.status, r.status === 400 ? 'OK' : 'FAIL');
  db.prepare("DELETE FROM purchase_items WHERE purchase_id=?").run(pid2);
  db.prepare("DELETE FROM purchases WHERE id=?").run(pid2);
  db.prepare("UPDATE product_inventory SET quantity = quantity - 2 WHERE product_id=? AND inventory_id=?").run(pr.product_id, inv);
  console.log('stock final:', stockOf(), stockOf() === before ? 'OK-LIMPIO' : 'AVISO');
  // limpiar compras de debug anteriores (1290,1292) si existen
  for (const id of [1290, 1292]) {
    const p = db.prepare("SELECT * FROM purchases WHERE id=?").get(id);
    if (p) {
      const items = db.prepare("SELECT * FROM purchase_items WHERE purchase_id=?").all(id);
      for (const it of items) db.prepare("UPDATE product_inventory SET quantity = quantity - ? WHERE product_id=? AND inventory_id=?").run(it.quantity, it.product_id, p.inventory_id || inv);
      db.prepare("DELETE FROM purchase_items WHERE purchase_id=?").run(id);
      db.prepare("DELETE FROM purchases WHERE id=?").run(id);
      console.log('limpieza compra', id, 'OK');
    }
  }
  console.log('stock tras limpieza:', stockOf());
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
