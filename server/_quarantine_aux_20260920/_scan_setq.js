const fs = require('fs'), path = require('path');
function walk(d, out) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx|js)$/.test(e.name)) out.push(p);
  }
}
const files = []; walk('D:/mch_crm_full/client/src', files);
for (const f of files) {
  const L = fs.readFileSync(f, 'utf8').split('\n');
  L.forEach((l, n) => {
    if (/\.(set|append)\(\s*['"]quantity['"]/.test(l) && !/MermasPage/.test(f)) console.log(f + ':' + (n+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 90));
  });
}
console.log('scan done');
