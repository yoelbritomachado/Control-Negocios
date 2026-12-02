const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
// INSERT de POST /api/returns
for (let i = 3650; i < 3700; i++) {
  const t = L[i].replace(/\r$/, '');
  if (/INSERT INTO returns|inventory_id|items_json/.test(t)) console.log((i+1) + ': ' + t.trim().slice(0, 120));
}
