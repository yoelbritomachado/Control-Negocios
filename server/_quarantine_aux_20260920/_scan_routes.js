const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8').split('\n');
// rutas definidas ANTES de app.use(authenticate) (línea ~456)
for (let i = 0; i < 460; i++) {
  const m = src[i].match(/app\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/);
  if (m) console.log((i + 1) + ': ' + m[1].toUpperCase() + ' ' + m[2]);
}
console.log('--- uso de getFallbackUser ---');
src.forEach((l, i) => { if (l.includes('getFallbackUser()')) console.log((i + 1) + ': ' + l.trim().slice(0, 100)); });
