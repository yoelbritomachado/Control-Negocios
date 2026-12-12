const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
for (let i = 0; i < L.length; i++) {
  if (/app\.get\(['"`]\/api\/users['"`]/.test(L[i])) {
    for (let j = i; j < Math.min(i + 22, L.length); j++) console.log((j+1) + ': ' + L[j].replace(/\r$/, ''));
    console.log('---');
  }
}
// checkAdmin definition
for (let i = 0; i < L.length; i++) {
  if (/const checkAdmin|function checkAdmin|checkAdmin =/.test(L[i])) { console.log('checkAdmin @' + (i+1) + ': ' + L[i].replace(/\r$/,'')); break; }
}
