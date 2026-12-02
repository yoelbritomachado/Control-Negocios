const fs = require('fs');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
// endpoints de ajuste de stock/inventario
for (let i = 0; i < L.length; i++) {
  const t = L[i].replace(/\r$/, '');
  if (/app\.(put|post|patch)\(['"`]\/api\/(inventory|products|stock)/.test(t)) console.log((i+1) + ': ' + t.trim().slice(0, 100));
}
console.log('--- PUT /api/products/:id ---');
for (let i = 0; i < L.length; i++) {
  if (/app\.put\(['"`]\/api\/products\/:id['"`]/.test(L[i])) {
    for (let j = i; j < Math.min(i + 40, L.length); j++) console.log((j+1) + ': ' + L[j].replace(/\r$/, ''));
    break;
  }
}
