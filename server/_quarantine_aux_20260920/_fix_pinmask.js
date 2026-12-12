const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
const L = fs.readFileSync(p, 'utf8').split('\n');
let n = 0;
for (let i = 0; i < L.length; i++) {
  const t = L[i].replace(/\r$/, '').trim();
  if (t === "pin: u.pin ? '••••' : ''," || t === "pin: user.pin ? '••••' : '',") {
    L.splice(i, 1); i--; n++;
  }
}
fs.writeFileSync(p, L.join('\n'));
console.log('lineas pin enmascarado eliminadas: ' + n);
