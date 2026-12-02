const fs = require('fs');
const S = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8');
// buscar el login: que campos devuelve del usuario
const i = S.indexOf("app.post('/api/login'");
console.log(S.slice(i, i + 200).replace(/\r/g, ''));
const L = S.split('\n');
let ln = S.slice(0, i).split('\n').length - 1;
for (let j = ln; j < Math.min(ln + 60, L.length); j++) {
  const t = L[j].replace(/\r$/, '');
  if (/can_edit|res\.json|user\s*[:=]/.test(t)) console.log((j+1) + ': ' + t.trim().slice(0, 130));
}
// y que guarda el frontend en mch_user_data
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = d + '/' + e.name;
    if (e.isDirectory()) { if (!/node_modules/.test(p)) walk(p); }
    else if (/\.(jsx|js)$/.test(p)) files.push(p);
  }
})('D:/mch_crm_full/client/src');
for (const f of files) {
  const c = fs.readFileSync(f, 'utf8');
  if (/mch_user_data/.test(c) && /setItem/.test(c)) {
    const ll = c.split('\n');
    ll.forEach((l, n) => { if (/mch_user_data/.test(l) && /setItem/.test(l)) console.log('SAVE ' + f + ':' + (n+1) + ': ' + l.trim().slice(0, 150)); });
  }
}
