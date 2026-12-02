const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
// PUT /api/settings
for (let i = 0; i < L.length; i++) {
  if (/app\.(put|post)\(['"`]\/api\/settings/.test(L[i])) {
    console.log('=== handler @' + (i+1) + ' ===');
    for (let j = i; j < Math.min(i + 45, L.length); j++) console.log((j+1) + ': ' + L[j].replace(/\r$/, ''));
    console.log('');
  }
}
