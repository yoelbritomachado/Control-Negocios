const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
console.log('--- 430-480 ---');
for (let i = 430; i <= 482; i++) console.log(i + ': ' + L[i-1].replace(/\r$/, ''));
console.log('--- 1895-1910 ---');
for (let i = 1895; i <= 1910; i++) console.log(i + ': ' + L[i-1].replace(/\r$/, ''));
