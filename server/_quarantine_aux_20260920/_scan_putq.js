const fs = require('fs'), path = require('path');
function walk(d, out) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx|js)$/.test(e.name)) out.push(p);
  }
}
const files = []; walk('D:/mch_crm_full/client/src', files);
for (const f of files) {
  const S = fs.readFileSync(f, 'utf8');
  // buscar PUT a /api/products/ con quantity en el cuerpo cercano
  const lines = S.split('\n');
  lines.forEach((l, n) => {
    if (/\/api\/products\//.test(l) && /put/i.test(S.slice(Math.max(0, S.indexOf(l) - 200), S.indexOf(l)))) {
      // imprimir contexto
    }
  });
}
// enfoque simple: buscar "quantity" dentro de archivos que hacen PUT a products
for (const f of files) {
  const S = fs.readFileSync(f, 'utf8');
  if (/\.put\(['"`]\/api\/products\//.test(S) || /api\.put\(['"`][^'"]*products\//.test(S)) {
    const hasQ = /quantity/.test(S);
    console.log(path.basename(f), '| PUT products:', true, '| menciona quantity:', hasQ);
  }
}
