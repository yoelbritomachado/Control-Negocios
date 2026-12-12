const fs = require('fs');
const api = fs.readFileSync('D:/mch_crm_full/client/src/api.js', 'utf8').split('\n');
console.log(api.slice(0, 60).map((l, i) => (i + 1) + ': ' + l).join('\n'));
console.log('=== LoginPage: como hace login ===');
const lp = fs.readFileSync('D:/mch_crm_full/client/src/pages/LoginPage.jsx', 'utf8').split('\n');
lp.forEach((l, i) => { if (/fetch|api\.|login|token/i.test(l)) console.log((i + 1) + ': ' + l.trim().slice(0, 130)); });
