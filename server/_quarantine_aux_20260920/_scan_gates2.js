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
  if (/function InventoryGate|const InventoryGate|function TransferGate|const TransferGate/.test(S)) console.log('GATE DEF:', f);
}
// definiciones completas de entradas/compras + filtrado adminOnly
const sb = fs.readFileSync('D:/mch_crm_full/client/src/components/Sidebar.jsx', 'utf8');
const L = sb.split('\n');
[66,67,68,69,70,71,72,73,74,75,76].forEach(n => console.log((n+1) + ': ' + L[n].replace(/\r$/, '').trim().slice(0, 130)));
console.log('--- filtro ---');
L.forEach((l, n) => { if (/adminOnly/.test(l)) console.log((n+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 130)); });
