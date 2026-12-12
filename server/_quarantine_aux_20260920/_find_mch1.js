const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
// buscar los fallbacks 'mch1'
for (let i = 0; i < L.length; i++) {
  if (L[i].includes("'mch1'") || L[i].includes('"mch1"')) console.log((i+1) + ': ' + L[i].replace(/\r$/, '').trim().slice(0, 130));
}
