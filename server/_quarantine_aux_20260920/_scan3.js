const fs = require('fs');
const src = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
let n = 0;
for (let i = 0; i < 456; i++) { if (/app\.(get|post|put|patch|delete|use)\(/.test(src[i])) { n++; console.log((i+1) + ': ' + src[i].trim().slice(0, 90)); } }
console.log('TOTAL antes de linea 456: ' + n);
