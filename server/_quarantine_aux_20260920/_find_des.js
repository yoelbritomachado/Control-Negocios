const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
for (let i = 0; i < L.length; i++) if (L[i].includes("const { inventory_id } = req.body")) console.log((i+1) + ': ' + JSON.stringify(L[i]));
