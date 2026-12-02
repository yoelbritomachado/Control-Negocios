const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
for (let i = 8330; i <= 8376; i++) console.log((i+1) + ': ' + L[i].replace(/\r$/, ''));
