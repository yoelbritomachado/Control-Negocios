const fs = require('fs');
const api = fs.readFileSync('D:/mch_crm_full/client/src/api.js', 'utf8');
// cómo se adjunta el token
api.split('\n').forEach((l, i) => {
  if (/authorization|session_token|localStorage.*token|getToken/i.test(l)) console.log('api.js:' + (i + 1) + ': ' + l.trim().slice(0, 120));
});
console.log('=== llamadas sin token posible (LoginPage y arranque) ===');
for (const f of ['D:/mch_crm_full/client/src/pages/LoginPage.jsx', 'D:/mch_crm_full/client/src/App.jsx', 'D:/mch_crm_full/client/src/main.jsx']) {
  try {
    const s = fs.readFileSync(f, 'utf8');
    s.split('\n').forEach((l, i) => {
      const m = l.match(/api\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)/);
      if (m) console.log(f.split('/').pop() + ':' + (i + 1) + ': ' + m[1] + ' ' + m[2]);
    });
  } catch (e) { console.log('NO ' + f); }
}
