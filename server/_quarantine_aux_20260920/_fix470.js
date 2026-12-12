const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
const L = fs.readFileSync(p, 'utf8').split('\n');
// linea 470 (1-based): "        } else {" -> "        else {"
console.log('antes: ' + JSON.stringify(L[469]));
L[469] = '        else {\r';
fs.writeFileSync(p, L.join('\n'));
console.log('FIX-470 OK');
// ver el tercer middleware (1895-1930) para validar el allowlist
for (let i = 1895; i <= 1935; i++) console.log(i + ': ' + L[i-1].replace(/\r$/, ''));
