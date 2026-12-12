const fs = require('fs'), path = require('path');
function walk(d, out) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx|js)$/.test(e.name)) out.push(p);
  }
}
const files = []; walk('D:/mch_crm_full/client/src', files);
console.log('--- componentes Gate ---');
files.filter(f => /Gate/.test(f)).forEach(f => console.log(f));
// menu items del Sidebar con roles
const sb = fs.readFileSync('D:/mch_crm_full/client/src/components/Sidebar.jsx', 'utf8');
const L = sb.split('\n');
console.log('--- menu items ---');
L.forEach((l, n) => { if (/path:\s*['"]\//.test(l)) console.log((n+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 100)); });
