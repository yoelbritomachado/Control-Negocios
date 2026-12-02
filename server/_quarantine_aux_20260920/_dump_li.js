const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
for (let i = 7330; i < 7345 && i < L.length; i++) console.log((i+1) + ': ' + L[i].replace(/\r$/, ''));
