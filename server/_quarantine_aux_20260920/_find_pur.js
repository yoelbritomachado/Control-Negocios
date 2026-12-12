const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
// localizar POST y DELETE de purchases
for (let i = 0; i < L.length; i++) {
  if (/app\.(post|delete)\(['"`]\/api\/purchases/.test(L[i])) console.log((i+1) + ': ' + L[i].replace(/\r$/, '').trim().slice(0, 100));
}
