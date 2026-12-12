const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
const L = fs.readFileSync(p, 'utf8').split('\n');
// E1b: lineas 1-based 469-471
if (L[468].includes('if (!token) {') && L[469].includes('getFallbackUser()')) {
  L[468] = "        if (!token) { return res.status(401).json({ error: 'No autenticado. Inicia sesion.' }); } // FIX E1\r";
  L.splice(469, 1);
  console.log('E1b OK');
} else { console.log('E1b NO-MATCH'); console.log(JSON.stringify(L[468])); console.log(JSON.stringify(L[469])); }
// donde quedaron los 3 allowlist
for (let i = 0; i < L.length; i++) if (L[i].includes("req.path === '/api/health'")) console.log('allowlist linea ' + (i+1) + ': ' + L[i].trim().slice(0,60));
fs.writeFileSync(p, L.join('\n'));
console.log('ESCRITO');
