const fs = require('fs');
const p = 'D:/mch_crm_full/client/public/sw-custom.js';
console.log('existe:', fs.existsSync(p));
if (fs.existsSync(p)) {
  const S = fs.readFileSync(p, 'utf8');
  console.log('bytes:', S.length);
  console.log(S.slice(0, 800));
}
// referencias en el proyecto
const path = require('path');
function walk(d, out) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const pp = path.join(d, e.name);
    if (e.isDirectory()) { if (!/node_modules|dist/.test(pp)) walk(pp, out); }
    else if (/\.(js|jsx|html|json)$/.test(e.name)) out.push(pp);
  }
}
const files = []; walk('D:/mch_crm_full/client', files); walk('D:/mch_crm_full/server', files);
for (const f of files) {
  if (/sw-custom/.test(f)) continue;
  const S = fs.readFileSync(f, 'utf8');
  if (S.includes('sw-custom')) console.log('REFERENCIA:', f);
}
console.log('scan refs done');
// vite.config PWA
const v = fs.readFileSync('D:/mch_crm_full/client/vite.config.js', 'utf8');
console.log('=== vite.config.js ===');
console.log(v);
