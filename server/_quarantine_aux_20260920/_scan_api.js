const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/client/src/api.js', 'utf8').split('\n');
L.forEach((l, n) => { if (/products/.test(l)) console.log((n+1) + ': ' + l.replace(/\r$/, '').trim().slice(0, 130)); });
