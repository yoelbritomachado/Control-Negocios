const fs = require('fs'), path = require('path');
function walk(d, out) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/CartProvider\.jsx$/.test(e.name)) out.push(p);
  }
}
const out = []; walk('D:/mch_crm_full/client/src', out);
console.log(out);
if (out[0]) {
  const L = fs.readFileSync(out[0], 'utf8').split('\n');
  for (let i = 55; i < 115; i++) console.log((i+1) + ': ' + (L[i] || '').replace(/\r$/, ''));
}
