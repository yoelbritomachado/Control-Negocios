const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
L.forEach((l, i) => { if (l.includes('/api/users')) console.log((i+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 120)); });
