// QA-CAJA-04 — Bootstrap de la base SANDBOX para las pruebas de caja.
// Copia la base real (solo lectura) a .qa_sandbox/inventory.db y crea el usuario
// qa_caja + un producto de prueba con stock en la sede de pruebas. NUNCA escribe
// en la base de producción: la copia usa el backup de SQLite desde una conexión readonly.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Database = require('../server/node_modules/better-sqlite3');

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const SRC = process.env.MCH_PROD_DB || path.join(repo, 'server', 'inventory.db');
const DIR = process.env.MCH_QA_SANDBOX_DIR || path.join(repo, '.qa_sandbox');
const DST = path.join(DIR, 'inventory.db');
const INV = process.env.MCH_QA_INVENTORY || 'mis_ch_1';

assert.ok(fs.existsSync(SRC), `No existe la base de producción: ${SRC}`);
assert.notEqual(path.resolve(SRC), path.resolve(DST), 'La base sandbox no puede ser la de producción');

const prodCounts = () => {
  const ro = new Database(SRC, { readonly: true });
  const c = {
    ventas: ro.prepare('SELECT COUNT(*) c FROM sales').get().c,
    sesiones: ro.prepare('SELECT COUNT(*) c FROM sales_sessions').get().c,
    gastos: ro.prepare('SELECT COUNT(*) c FROM expenses').get().c,
    usuarios: ro.prepare('SELECT COUNT(*) c FROM users').get().c,
    productos: ro.prepare('SELECT COUNT(*) c FROM products').get().c,
  };
  ro.close();
  return c;
};

const before = prodCounts();
const BASELINE = path.join(DIR, 'prod_baseline.json');

if (process.argv?.includes('--check-only') || process.argv?.includes('-c')) {
  // QA-CAJA-13 (auditoría ChatGPT): el chequeo compara contra la línea base guardada en el
  // bootstrap; antes solo imprimía los conteos y la comparación quedaba a ojo.
  let baseline = null;
  if (fs.existsSync(BASELINE)) baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  const diffs = baseline
    ? Object.keys(before).filter(k => baseline[k] !== before[k]).map(k => ({ tabla: k, baseline: baseline[k], ahora: before[k] }))
    : [];
  const ok = baseline ? diffs.length === 0 : true;
  console.log(JSON.stringify({ ok, check_only: true, baseline_presente: !!baseline, produccion: before, diffs }, null, 2));
  process.exit(ok ? 0 : 1);
}

fs.mkdirSync(DIR, { recursive: true });
for (const f of ['inventory.db', 'inventory.db-wal', 'inventory.db-shm']) {
  const p = path.join(DIR, f);
  if (fs.existsSync(p)) fs.rmSync(p);
}
// QA-CAJA-14 (auditoría ChatGPT): copiar el archivo con copyFileSync sobre una base en WAL
// puede perder transacciones ya confirmadas que aún viven en el -wal. Se usa la API de backup
// de better-sqlite3, que abre una conexión readonly y produce una copia consistente.
{
  const srcDb = new Database(SRC, { readonly: true, fileMustExist: true });
  await srcDb.backup(DST);
  srcDb.close();
}

const db = new Database(DST);
db.pragma('journal_mode = WAL');

const inv = db.prepare('SELECT id FROM inventories WHERE id = ?').get(INV);
assert.ok(inv, `La sede ${INV} no existe en la copia`);

// Usuario de pruebas (PIN en texto plano, igual que el login real).
let qa = db.prepare("SELECT id FROM users WHERE LOWER(username) = 'qa_caja'").get();
if (!qa) {
  const info = db.prepare(`
    INSERT INTO users (username, email, pin, role, can_edit, is_verified, authorized_to_work, inventory_id, is_archived, created_at)
    VALUES ('qa_caja', 'qa_caja@local.test', '4321', 'seller', 1, 1, 1, ?, 0, datetime('now','localtime'))
  `).run(INV);
  qa = { id: info.lastInsertRowid };
} else {
  db.prepare("UPDATE users SET pin = '4321', role = 'seller', authorized_to_work = 1, is_archived = 0, inventory_id = ? WHERE id = ?").run(INV, qa.id);
}
// El login real exige OTP para dispositivos nuevos; el dispositivo de pruebas es de confianza.
db.prepare("UPDATE users SET two_factor_enabled = 0, trusted_devices = '[\"qa-dev\"]', last_ip = '127.0.0.1' WHERE id = ?").run(qa.id);

// Producto de pruebas con stock real para poder generar una venta verdadera por API.
let prod = db.prepare("SELECT id FROM products WHERE code = 'QA-CAJA-001'").get();
if (!prod) {
  const info = db.prepare(`
    INSERT INTO products (name, quantity, cost_mx, sale_price_manual, description, code, inventory_id)
    VALUES ('Producto QA Caja', 1000, 1500, 2500, 'Producto de pruebas de caja (sandbox)', 'QA-CAJA-001', ?)
  `).run(INV);
  prod = { id: info.lastInsertRowid };
}
// Mantener precios de referencia estables aunque el producto ya exista.
db.prepare("UPDATE products SET cost_mx = 1500, sale_price_manual = 2500 WHERE id = ?").run(prod.id);
db.prepare(`
  INSERT INTO product_inventory (product_id, inventory_id, quantity) VALUES (?, ?, 1000)
  ON CONFLICT(product_id, inventory_id) DO UPDATE SET quantity = 1000
`).run(prod.id, INV);

db.close();

const after = prodCounts();
assert.deepEqual(after, before, `La base de PRODUCCIÓN cambió durante el bootstrap: ${JSON.stringify({ before, after })}`);

// Línea base de producción para que --check-only compare automáticamente al final de la corrida.
fs.writeFileSync(BASELINE, JSON.stringify(before, null, 2));

console.log(JSON.stringify({
  ok: true,
  sandbox_db: DST,
  user: 'qa_caja', pin: '4321', inventory: INV,
  product_id: prod.id,
  produccion_intacta: before,
}, null, 2));
