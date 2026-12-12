const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
for (let i = 4844; i <= 4945; i++) console.log((i+1) + ': ' + L[i].replace(/\r$/, ''));
