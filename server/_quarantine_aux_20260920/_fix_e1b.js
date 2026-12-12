const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
const L = fs.readFileSync(p, 'utf8').split('\n'); // conserva \r al final
const set = (n, txt) => { L[n - 1] = txt + '\r'; };

// E1a: authenticate() sin token -> 401 (linea 436-439)
set(436, "    // FIX E1 (2026-09-20): sin token -> 401. El fallback silencioso al owner");
set(437, "    // permitia escribir en la API sin autenticacion. El frontend ya maneja");
set(438, "    // 401/403 limpiando la sesion y mostrando el login (api.js).");
set(439, "    if (!token) { return res.status(401).json({ error: 'No autenticado. Inicia sesion.' }); }");
// linea 440 era "    }" -> ahora cierra el if de una linea; la vieja 439 "return next();" y 440 "}" sobran
// Reconstruimos: eliminamos las lineas viejas 439(return next) y 440(})
L.splice(439, 2); // quita indices 439,440 (1-based) -> ahora el bloque ocupa 436-439

// E1b: middleware global duplicado. Tras el splice, las lineas se movieron -2:
// vieja 471 -> 469, vieja 472 -> 470
// Verificamos contenido antes de tocar
const dump = (n) => console.log(n + ': ' + JSON.stringify(L[n - 1]));
dump(469); dump(470); dump(471);
if (L[469].includes('if (!token) {') && L[470].includes('getFallbackUser()')) {
  L[469] = "        if (!token) { return res.status(401).json({ error: 'No autenticado. Inicia sesion.' }); } // FIX E1\r";
  L.splice(470, 1); // quita la vieja linea getFallbackUser();
  console.log('E1b OK');
} else console.log('E1b NO-MATCH');

// E1c: /api/health publico en ambos allowlists (buscar por contenido, no por numero)
let c = 0;
for (let i = 0; i < L.length; i++) {
  if (L[i].includes("req.path.startsWith('/api/auth')) {")) {
    L[i] = L[i].replace("req.path.startsWith('/api/auth')) {", "req.path.startsWith('/api/auth') || req.path === '/api/health') {");
    c++;
  }
}
console.log('allowlist: ' + c + ' sitios');
fs.writeFileSync(p, L.join('\n'));
console.log('ESCRITO');
