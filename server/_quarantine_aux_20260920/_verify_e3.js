// Verificacion funcional E3 contra QA (puerto 3102). No imprime tokens.
const Database = require('better-sqlite3');
const db = new Database('C:/Users/Yoe_Laptop/AppData/Local/Temp/crm_qa/inventory_qa.db', { readonly: true });
const tok = (u) => db.prepare("SELECT session_token FROM users WHERE username=?").get(u).session_token;
const T = tok('qa_admin');
const inv = db.prepare("SELECT id FROM inventories ORDER BY id LIMIT 1").get().id;
const prod = db.prepare("SELECT product_id, quantity FROM product_inventory WHERE inventory_id=? ORDER BY quantity DESC LIMIT 1").get(inv);
const BASE = 'http://127.0.0.1:3102';
const stockOf = () => db.prepare("SELECT quantity FROM product_inventory WHERE product_id=? AND inventory_id=?").get(prod.product_id, inv).quantity;
async function req(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + T }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
(async () => {
  const before = stockOf();
  // 1) crear compra con inventory_id real
  let r = await req('POST', '/api/purchases', { supplier: 'QA-E3', items: [{ product_id: prod.product_id, quantity: 5, cost_price: 10 }], total: 50, inventory_id: inv });
  console.log('POST compra ->', r.status, 'id=' + r.json.id);
  const persisted = db.prepare("SELECT inventory_id FROM purchases WHERE id=?").get(r.json.id).inventory_id;
  console.log('inventory_id persistido:', persisted, persisted === inv ? 'OK' : 'FAIL');
  const afterBuy = stockOf();
  console.log('stock', before, '->', afterBuy, afterBuy === before + 5 ? 'OK' : 'FAIL');
  // 2) DELETE sin inventory_id en body (reproduccion exacta de E3)
  r = await req('DELETE', '/api/purchases/' + r.json.id);
  console.log('DELETE compra (sin body) ->', r.status);
  const afterDel = stockOf();
  console.log('stock', afterBuy, '->', afterDel, afterDel === before ? 'OK-REVERTIDO' : 'FAIL-NO-REVIRTIO');
  // 3) DELETE con inventario invalido -> 400
  r = await req('POST', '/api/purchases', { supplier: 'QA-E3b', items: [{ product_id: prod.product_id, quantity: 2, cost_price: 10 }], total: 20, inventory_id: inv });
  const id2 = r.json.id;
  db.prepare("UPDATE purchases SET inventory_id='inventario_fantasma' WHERE id=?").run(id2);
  r = await req('DELETE', '/api/purchases/' + id2);
  console.log('DELETE con inventario invalido ->', r.status, r.status === 400 ? 'OK' : 'FAIL');
  db.prepare("DELETE FROM purchase_items WHERE purchase_id=?").run(id2);
  db.prepare("DELETE FROM purchases WHERE id=?").run(id2);
  // revertir el +2 de la compra 2 en el stock para dejar la DB limpia
  db.prepare("UPDATE product_inventory SET quantity = quantity - 2 WHERE product_id=? AND inventory_id=?").run(prod.product_id, inv);
  console.log('stock final:', stockOf(), stockOf() === before ? 'OK-LIMPIO' : 'AVISO');
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
