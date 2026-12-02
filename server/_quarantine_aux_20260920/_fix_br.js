const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
let S = fs.readFileSync(p, 'utf8');
const oldS = "    { key: 'BANKER_THRESHOLD', value: 1000 } // FIX error-2 (2026-09-20): seed del umbral del banquero\r\n";
if (S.includes(oldS)) {
  S = S.replace(oldS, "    { key: 'BANKER_THRESHOLD', value: 1000 } // FIX error-2 (2026-09-20): seed del umbral del banquero\r\n];\r\n");
  console.log('OK cierre');
} else console.log('NO-MATCH');
fs.writeFileSync(p, S);
