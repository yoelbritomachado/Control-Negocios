const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
let S = fs.readFileSync(p, 'utf8');
const old1 = "        const { id } = req.params;\r\n        const { inventory_id } = req.body;";
if (S.includes(old1)) {
  S = S.replace(old1, "        const { id } = req.params;\r\n        const { inventory_id } = req.body || {}; // FIX E3: DELETE puede venir sin body");
  console.log('OK destructure');
} else console.log('NO-MATCH destructure');
const old2 = "const revertInvId = purchase.inventory_id || req.body.inventory_id;";
if (S.includes(old2)) {
  S = S.replace(old2, "const revertInvId = purchase.inventory_id || (req.body || {}).inventory_id;");
  console.log('OK revertInvId');
} else console.log('NO-MATCH revertInvId');
fs.writeFileSync(p, S);
console.log('ESCRITO');
