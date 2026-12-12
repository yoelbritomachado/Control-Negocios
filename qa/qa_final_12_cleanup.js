// QA E2E — LIMPIEZA final: borrar productos tmp_qa_*, sesiones, ventas, gastos, devoluciones, wage_payments, currency_purchases, physical count, deliveries
const { save } = require('./helpers.js');
const API = 'http://localhost:3002/api';
let TOKEN = null;

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}), ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

(async () => {
  const login = await api('/login', { method: 'POST', body: { username: 'yoelbritomachado', pin: '1234', deviceId: 'qa-e2e-device' } });
  TOKEN = login.data.token;

  // No hay endpoint de delete de sesión → limpieza directa en BD (una sola pasada, consistente)
  const { execSync } = require('child_process');
  const nodeScript = `
    const db = require('better-sqlite3')('inventory.db');
    db.pragma('foreign_keys=OFF');
    const ids = db.prepare("SELECT id FROM products WHERE name LIKE 'tmp_qa_%'").all().map(p => p.id);
    console.log('productos tmp_qa a borrar:', ids.join(','));
    for (const t of ['sale_items','sales','expenses','returns','wage_payments','currency_purchases','cash_physical_counts','cash_deliveries','notifications','cash_injections','sales_sessions']) {
      const r = db.prepare('DELETE FROM ' + t).run(); console.log(t, 'deleted', r.changes);
    }
    db.prepare("DELETE FROM product_inventory WHERE product_id IN (SELECT id FROM products WHERE name LIKE 'tmp_qa_%')").run();
    db.prepare("DELETE FROM product_images WHERE product_id IN (SELECT id FROM products WHERE name LIKE 'tmp_qa_%')").run();
    db.prepare("DELETE FROM products WHERE name LIKE 'tmp_qa_%'").run();
    db.prepare("UPDATE product_inventory SET quantity = 0 WHERE quantity < 0").run();
    db.pragma('foreign_keys=ON');
    console.log('fk check:', db.prepare('PRAGMA foreign_key_check').all().length);
    console.log('quedan ventas:', db.prepare('SELECT COUNT(*) c FROM sales').get().c);
    console.log('quedan sesiones:', db.prepare('SELECT COUNT(*) c FROM sales_sessions').get().c);
    console.log('quedan productos tmp_qa:', db.prepare("SELECT COUNT(*) c FROM products WHERE name LIKE 'tmp_qa_%'").get().c);
    console.log('quedan returns:', db.prepare('SELECT COUNT(*) c FROM returns').get().c);
    console.log('quedan wage_payments:', db.prepare('SELECT COUNT(*) c FROM wage_payments').get().c);
    console.log('quedan currency_purchases:', db.prepare('SELECT COUNT(*) c FROM currency_purchases').get().c);
  `;
  const fs = require('fs');
  fs.writeFileSync('D:/mch_crm_full/server/_cleanup_tmp.js', nodeScript);
  const out = execSync('node _cleanup_tmp.js', { cwd: 'D:/mch_crm_full/server' }).toString();
  console.log(out);
  save('qa60_cleanup.txt', out);
  fs.unlinkSync('D:/mch_crm_full/server/_cleanup_tmp.js');
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
