
    const db = require('better-sqlite3')('inventory.db');
    const ids = db.prepare("SELECT id FROM products WHERE name LIKE 'tmp_qa_%'").all().map(p => p.id);
    console.log('productos tmp_qa a borrar:', ids.join(','));
    db.prepare("DELETE FROM product_inventory WHERE product_id IN (SELECT id FROM products WHERE name LIKE 'tmp_qa_%')").run();
    db.prepare("DELETE FROM product_images WHERE product_id IN (SELECT id FROM products WHERE name LIKE 'tmp_qa_%')").run();
    db.prepare("DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales) OR product_id IN (" + (ids.join(',') || '0') + ")").run();
    db.prepare("DELETE FROM sales").run();
    db.prepare("DELETE FROM expenses WHERE description LIKE 'tmp_qa%'").run();
    db.prepare("DELETE FROM returns WHERE notes LIKE 'QA-DEV%'").run();
    db.prepare("DELETE FROM wage_payments WHERE source = 'session_close' AND session_id IN (SELECT id FROM sales_sessions WHERE initial_cash IN (1000,0) AND notes LIKE 'QA%')").run();
    db.prepare("DELETE FROM wage_payments WHERE notes LIKE 'Liquidado en cierre de sesión %' AND amount IN (150)").run();
    db.prepare("DELETE FROM currency_purchases WHERE session_id IN (SELECT id FROM sales_sessions)").run();
    db.prepare("DELETE FROM cash_physical_counts WHERE notes LIKE 'tmp_qa%'").run();
    db.prepare("DELETE FROM cash_deliveries WHERE note LIKE '%cierre sesión %' OR session_id IS NOT NULL").run();
    db.prepare("DELETE FROM notifications WHERE title IN ('Liquidación de salario en cierre','Compra de Divisas')").run();
    db.prepare("DELETE FROM sales_sessions").run();
    // reset de saldos de product_inventory que quedaron ennegativos
    db.prepare("UPDATE product_inventory SET quantity = 0 WHERE quantity < 0").run();
    console.log('quedan ventas:', db.prepare('SELECT COUNT(*) c FROM sales').get().c);
    console.log('quedan sesiones:', db.prepare('SELECT COUNT(*) c FROM sales_sessions').get().c);
    console.log('quedan productos tmp_qa:', db.prepare("SELECT COUNT(*) c FROM products WHERE name LIKE 'tmp_qa_%'").get().c);
    console.log('quedan returns:', db.prepare('SELECT COUNT(*) c FROM returns').get().c);
    console.log('quedan wage_payments:', db.prepare('SELECT COUNT(*) c FROM wage_payments').get().c);
    console.log('quedan currency_purchases:', db.prepare('SELECT COUNT(*) c FROM currency_purchases').get().c);
  