const fs = require('fs');
const p = 'D:/mch_crm_full/docs/index.html';
let S = fs.readFileSync(p, 'utf8');
const oldS = '<li>DEV-06 auditoría de devoluciones → ✅ dentro del arqueo de cierre (<code>PendingReturnsAudit</code> en CloseSessionModal)</li>';
if (!S.includes(oldS)) { console.log('NO-MATCH'); process.exit(1); }
S = S.replace(oldS, '<li>DEV-06 auditoría de devoluciones → ✅ dentro del arqueo de cierre (<code>PendingReturnsAudit</code> definido en <code>POSLayout.jsx</code> y renderizado dentro de <code>CloseSessionModal</code>)</li>');
fs.writeFileSync(p, S);
console.log('OK error-12');
