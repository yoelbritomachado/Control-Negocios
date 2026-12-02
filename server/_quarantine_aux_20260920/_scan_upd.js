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
  const S = fs.readFileSync(f, 'utf8');
  if (/updateProduct\(/.test(S) && !/src\/api\.js$/.test(f)) {
    console.log('=== ' + f);
    const L = S.split('\n');
    L.forEach((l, n) => { if (/updateProduct\(/.test(l)) {
      for (let j = Math.max(0, n - 25); j < Math.min(L.length, n + 3); j++) {
        const t = L[j].replace(/\r$/, '');
        if (/append\(['"]quantity['"]|quantity/.test(t)) console.log('  ' + (j+1) + ': ' + t.trim().slice(0, 110));
      }
      console.log('  --');
    }});
  }
}
