const fs = require('fs');
const S = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8');
const L = S.split('\n');
// buscar el res.json final del login con el objeto user
for (let i = 0; i < L.length; i++) {
  if (/user:\s*\{/.test(L[i]) && i > 7300 && i < 7450) {
    for (let j = i; j < Math.min(i + 20, L.length); j++) console.log((j+1) + ': ' + L[j].replace(/\r$/, ''));
    console.log('=====');
  }
}
