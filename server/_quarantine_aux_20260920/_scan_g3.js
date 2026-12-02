const fs = require('fs');
const S = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8');
const i = S.indexOf("app.post('/api/purchases'");
console.log('POST /api/purchases:', JSON.stringify(S.slice(i, i + 130)));
const sb = fs.readFileSync('D:/mch_crm_full/client/src/components/Sidebar.jsx', 'utf8');
sb.split('\n').forEach((l, n) => { if (/activeIsWarehouse/.test(l) && /=/.test(l)) console.log('SB' + (n+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 150)); });
const ur = fs.readFileSync('D:/mch_crm_full/client/src/hooks/useRole.js', 'utf8');
const m = ur.match(/isAdmin.{0,140}/s);
console.log('isAdmin:', m ? m[0].slice(0, 140) : 'no-encontrado');
