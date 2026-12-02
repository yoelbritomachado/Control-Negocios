const fs = require('fs');
const S = fs.readFileSync('D:/mch_crm_full/client/src/hooks/useRole.js', 'utf8');
// ultimo return del hook (el objeto exportado)
const idx = S.lastIndexOf('return {');
console.log(S.slice(idx, idx + 700));
// activeInventoryType en Sidebar: de donde sale?
const sb = fs.readFileSync('D:/mch_crm_full/client/src/components/Sidebar.jsx', 'utf8');
const L = sb.split('\n');
L.forEach((l, n) => { if (/activeInventoryType/.test(l) && /const|useState|useMemo|=/.test(l)) console.log('SB' + (n+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 150)); });
