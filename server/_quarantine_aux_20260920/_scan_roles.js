const fs = require('fs'), path = require('path');
function walk(d, out) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx|js)$/.test(e.name)) out.push(p);
  }
}
const files = []; walk('D:/mch_crm_full/client/src', files);
const ur = files.find(f => /useRole|RoleContext/.test(f));
console.log('role hook:', ur);
if (ur) console.log(fs.readFileSync(ur, 'utf8').slice(0, 1500));
// menu gating en Sidebar
const sb = fs.readFileSync('D:/mch_crm_full/client/src/components/Sidebar.jsx', 'utf8');
const L = sb.split('\n');
L.forEach((l, n) => { if (/role|Role|admin|owner|seller|warehouse|vendedor|almacen/i.test(l) && /menu|item|visible|show|gate|if/i.test(l)) console.log('SB ' + (n+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 120)); });
