const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
let S = fs.readFileSync(p, 'utf8');
const oldS = "    { key: 'MARGIN_MULTIPLIER', value: 3.5 }\r\n];";
if (S.includes(oldS)) {
  S = S.replace(oldS, "    { key: 'MARGIN_MULTIPLIER', value: 3.5 },\r\n    { key: 'BANKER_THRESHOLD', value: 1000 } // FIX error-2 (2026-09-20): seed del umbral del banquero");
  console.log('OK seed');
} else console.log('NO-MATCH seed');
fs.writeFileSync(p, S);
// backfill directo en produccion (INSERT OR IGNORE = no destructivo)
const Database = require('better-sqlite3');
const db = new Database('D:/mch_crm_full/server/inventory.db');
const r = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('BANKER_THRESHOLD', '1000')").run();
console.log('backfill produccion, cambios:', r.changes);
console.log('valor:', db.prepare("SELECT value FROM settings WHERE key='BANKER_THRESHOLD'").get().value);
