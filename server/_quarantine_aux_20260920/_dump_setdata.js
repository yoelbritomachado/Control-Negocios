const Database = require('better-sqlite3');
const db = new Database('D:/mch_crm_full/server/inventory.db', { readonly: true });
// claves que parecen JSON (empiezan con { o [)
const rows = db.prepare("SELECT key, substr(value,1,80) AS v FROM settings WHERE key LIKE '{%' OR key LIKE '[%' OR value LIKE 'bag_opening%' OR value LIKE 'admin_salary%'").all();
console.log('anomalas:', JSON.stringify(rows, null, 1).slice(0, 2000));
// muestra claves de apertura para contexto
const ap = db.prepare("SELECT key, substr(value,1,60) AS v FROM settings WHERE key LIKE '%opening%' OR key LIKE '%apertura%' LIMIT 20").all();
console.log('opening:', JSON.stringify(ap, null, 1).slice(0, 2500));
