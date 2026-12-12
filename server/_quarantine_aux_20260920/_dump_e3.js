const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
const show = (a, b) => { for (let i = a; i <= b; i++) console.log(i + ': ' + L[i-1].replace(/\r$/, '')); };
console.log('=== 3630-3650 (endpoint?) ==='); show(3630, 3650);
console.log('=== 3730-3760 (returns) ==='); show(3730, 3760);
console.log('=== 3830-3855 (sale delete) ==='); show(3830, 3855);
// schema purchases: tiene inventory_id?
for (let i = 0; i < L.length; i++) if (/CREATE TABLE.*purchases/.test(L[i])) { console.log('purchases schema @' + (i+1)); show(i+1, i+16); break; }
