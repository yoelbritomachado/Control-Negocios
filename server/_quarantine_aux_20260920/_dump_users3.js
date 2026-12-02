const fs = require('fs');
const up = fs.readFileSync('D:/mch_crm_full/client/src/pages/UsersPage.jsx', 'utf8').split('\n');
up.forEach((l, i) => { if (l.includes('.pin')) console.log((i+1) + ': ' + l.trim().slice(0, 140)); });
console.log('=== middlewares en rutas /api/users ===');
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
L.forEach((l, i) => {
  const m = l.match(/app\.(get|post|put|patch|delete)\(['"`]\/api\/users[^'"`]*['"`]\s*,(.*)$/);
  if (m) console.log((i+1) + ': ' + m[1].toUpperCase() + ' ' + m[0].slice(0, 110));
});
