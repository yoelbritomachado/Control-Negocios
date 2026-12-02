const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
const L = fs.readFileSync(p, 'utf8').split('\n');
for (let i = 8318; i <= 8332; i++) console.log((i+1) + ': ' + L[i].replace(/\r$/, ''));
