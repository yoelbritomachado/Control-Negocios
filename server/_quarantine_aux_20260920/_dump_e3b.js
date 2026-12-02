const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
const show = (a, b) => { for (let i = a; i <= b; i++) console.log(i + ': ' + L[i-1].replace(/\r$/, '')); };
console.log('=== migracion purchases 5375-5400 ==='); show(5375, 5400);
console.log('=== schema returns ===');
for (let i = 0; i < L.length; i++) if (/CREATE TABLE IF NOT EXISTS returns/.test(L[i])) { show(i+1, i+22); break; }
console.log('=== sales tiene inventory_id? ===');
for (let i = 0; i < L.length; i++) if (/CREATE TABLE IF NOT EXISTS sales \(/.test(L[i])) { for (let j = i; j < i+25; j++) if (/inventory/.test(L[j])) console.log((j+1) + ': ' + L[j].replace(/\r$/,'')); break; }
