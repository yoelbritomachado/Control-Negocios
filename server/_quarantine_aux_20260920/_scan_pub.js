const fs = require('fs'), path = require('path');
function walk(d, out, base) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out, base);
    else out.push(path.relative(base, p));
  }
}
const out = []; walk('D:/mch_crm_full/client/public', out, 'D:/mch_crm_full/client/public');
console.log(out.join('\n'));
