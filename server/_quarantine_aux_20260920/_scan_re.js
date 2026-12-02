const fs = require('fs');
const S = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8');
const L = S.split('\n');
L.forEach((l, n) => {
  if (/function requireEditor|const requireEditor|requireEditor =/.test(l)) {
    for (let j = n; j < Math.min(n + 10, L.length); j++) console.log((j+1) + ': ' + L[j].replace(/\r$/, ''));
    console.log('---');
  }
});
