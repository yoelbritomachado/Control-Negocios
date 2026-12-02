const fs = require('fs');
const rb = fs.readFileSync('D:/mch_crm_full/server/routes_banker.js', 'utf8');
const i = rb.indexOf('getSettingNum');
console.log('--- getSettingNum def ---');
// buscar su definicion
const L = rb.split('\n');
for (let n = 0; n < L.length; n++) if (/function getSettingNum|getSettingNum =/.test(L[n])) { for (let j = n; j < n + 8; j++) console.log((j+1) + ': ' + L[j].replace(/\r$/, '')); break; }
console.log('--- usos de BANKER_THRESHOLD en routes_banker ---');
L.forEach((l, n) => { if (l.includes('BANKER_THRESHOLD')) console.log((n+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 110)); });
const Database = require('better-sqlite3');
const db = new Database('D:/mch_crm_full/server/inventory.db', { readonly: true });
console.log('settings BANKER_THRESHOLD:', JSON.stringify(db.prepare("SELECT key,value FROM settings WHERE key='BANKER_THRESHOLD'").get()));
