const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
for (let i = 8374; i < 8405; i++) console.log((i+1) + ': ' + L[i].replace(/\r$/, ''));
// ADMIN_EMAIL
for (let i = 0; i < 120; i++) if (L[i].includes('ADMIN_EMAIL')) { console.log('ADMIN_EMAIL @' + (i+1) + ': ' + L[i].replace(/\r$/,'').trim().slice(0,100)); break; }
