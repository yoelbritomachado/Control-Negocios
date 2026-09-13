// Setup de datos de prueba en la DB del server de test (correr desde server/)
const Database = require('better-sqlite3');
const db = new Database('C:/Users/Yoe_Laptop/AppData/Local/Temp/test_entradas.db');
const inv = db.prepare("SELECT id FROM inventories WHERE type='warehouse' LIMIT 1").get();
db.prepare('DELETE FROM entry_doc_items').run(); db.prepare('DELETE FROM entry_docs').run();
db.prepare('DELETE FROM sale_items').run(); db.prepare('DELETE FROM sales').run();
db.prepare('DELETE FROM product_inventory').run(); db.prepare("DELETE FROM products WHERE name='Prod Test Entradas'").run();
const p = db.prepare("INSERT INTO products (name, quantity, cost_mx, sale_price_manual) VALUES ('Prod Test Entradas',0,10,30)").run();
const pid = p.lastInsertRowid;
db.prepare('INSERT INTO product_inventory (product_id,inventory_id,quantity) VALUES (?,?,15)').run(pid, inv.id);
db.prepare("INSERT INTO sales (total,items_count,date,inventory_id) VALUES (300,1,'2026-09-13',?)").run(inv.id);
const sid = db.prepare('SELECT id FROM sales ORDER BY id DESC LIMIT 1').get().id;
db.prepare('INSERT INTO sale_items (sale_id,product_id,quantity,price,cost) VALUES (?,?,10,30,10)').run(sid, pid);
console.log('setup OK pid=' + pid + ' inv=' + inv.id);
