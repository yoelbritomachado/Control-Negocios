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
  const i = S.indexOf('exportLocalDataBackup');
  if (i > 0 && /function exportLocalDataBackup|const exportLocalDataBackup|exportLocalDataBackup =/.test(S)) {
    console.log('DEF:', f);
    const L = S.split('\n');
    let ln = S.slice(0, i).split('\n').length - 1;
    for (let j = ln; j < Math.min(ln + 45, L.length); j++) console.log((j+1) + ': ' + L[j].replace(/\r$/, ''));
  }
}
