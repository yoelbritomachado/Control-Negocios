const fs = require('fs'), path = require('path');
function walk(d, out) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!/node_modules/.test(p)) walk(p, out); }
    else if (/\.(jsx|js)$/.test(e.name)) out.push(p);
  }
}
const files = []; walk('D:/mch_crm_full/client/src', files);
for (const f of files) {
  const S = fs.readFileSync(f, 'utf8');
  if (/PendingReturnsAudit/.test(S)) {
    const hasDef = /function PendingReturnsAudit|const PendingReturnsAudit/.test(S);
    console.log((hasDef ? 'DEF ' : 'REF ') + f);
  }
}
