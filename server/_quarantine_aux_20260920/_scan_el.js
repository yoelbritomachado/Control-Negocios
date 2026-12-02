const fs = require('fs'), path = require('path');
function walk(d, out) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!/node_modules/.test(p)) walk(p, out); }
    else out.push(p);
  }
}
const files = []; walk('D:/mch_crm_full/server', files);
let refs = 0;
for (const f of files) {
  if (/error_log\.txt$/.test(f)) continue;
  const S = fs.readFileSync(f, 'utf8');
  if (S.includes('error_log.txt')) { console.log('REF:', f); refs++; }
}
console.log('refs:', refs);
const lp = 'D:/mch_crm_full/server/error_log.txt';
if (fs.existsSync(lp)) {
  const st = fs.statSync(lp);
  console.log('existe, bytes:', st.size, 'modificado:', st.mtime);
  const S = fs.readFileSync(lp, 'utf8');
  console.log('ultimas lineas:', JSON.stringify(S.slice(-300)));
} else console.log('no existe');
