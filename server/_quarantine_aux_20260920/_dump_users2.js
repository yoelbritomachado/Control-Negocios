const fs = require('fs');
// checkAdmin
const L = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
for (let i = 376; i < 392; i++) console.log((i+1) + ': ' + L[i].replace(/\r$/, ''));
// que campos usa UsersPage
const up = fs.readFileSync('D:/mch_crm_full/client/src/pages/UsersPage.jsx', 'utf8');
const fields = ['pin', 'dni_number', 'dni_front', 'dni_back', 'phone', 'address', 'last_ip', 'avatar_url', 'permissions'];
for (const f of fields) {
  const uses = up.split('\n').filter((l, i) => l.includes('.' + f) || l.includes("['" + f + "']") || l.includes('"' + f + '"')).length;
  console.log('UsersPage usa .' + f + ': ' + uses + ' veces');
}
// otros consumidores de GET /api/users
const { execSync } = require('child_process');
try {
  const out = execSync('grep -rn "api/users" D:/mch_crm_full/client/src --include=*.jsx --include=*.js -l', { encoding: 'utf8' });
  console.log('archivos que llaman /api/users:\n' + out);
} catch (e) { console.log('grep sin resultados'); }
