const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
// buscar settings metadata de apertura: buscar "apertura" cerca de settings
for (let i = 0; i < L.length; i++) {
  if (/apertura/i.test(L[i]) && /settings|metadata|INSERT|VALUES/.test(L[i])) console.log((i+1) + ': ' + L[i].replace(/\r$/, '').trim().slice(0, 140));
}
console.log('--- BANKER_THRESHOLD ---');
for (let i = 0; i < L.length; i++) if (L[i].includes('BANKER_THRESHOLD')) console.log((i+1) + ': ' + L[i].replace(/\r$/, '').trim().slice(0, 140));
