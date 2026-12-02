const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
let s = fs.readFileSync(p, 'utf8');
let n = 0;

// 1) authenticate(): sin token -> 401 (antes: fallback al owner)
const old1 = `    // If no token, create a default user with a valid existing ID
    if (!token) {
        req.user = getFallbackUser();
        return next();
    }`;
const new1 = `    // FIX E1 (2026-09-20): sin token -> 401. El fallback silencioso al owner
    // permitia escribir en la API sin autenticacion (PUT /api/settings anonimo
    // persistia valores atribuidos al owner). El frontend ya maneja 401/403
    // limpiando la sesion y mostrando el login (api.js interceptor).
    if (!token) {
        return res.status(401).json({ error: 'No autenticado. Inicia sesion.' });
    }`;
if (s.includes(old1)) { s = s.replace(old1, new1); n++; } else console.log('NO-MATCH old1');

// 2) middleware global duplicado: sin token -> 401
const old2 = `        if (!token) {
            req.user = getFallbackUser();
        } else {`;
const new2 = `        if (!token) {
            // FIX E1 (2026-09-20): ver comentario en authenticate()
            return res.status(401).json({ error: 'No autenticado. Inicia sesion.' });
        } else {`;
if (s.includes(old2)) { s = s.replace(old2, new2); n++; } else console.log('NO-MATCH old2');

// 3) /api/health como endpoint publico (health checks sin sesion)
const oldA = `    if (req.path.startsWith('/api/login') || req.path.startsWith('/api/register') || req.path.startsWith('/api/auth')) {
        return next();
    }`;
const newA = `    if (req.path.startsWith('/api/login') || req.path.startsWith('/api/register') || req.path.startsWith('/api/auth') || req.path === '/api/health') {
        return next();
    }`;
let c = 0;
while (s.includes(oldA)) { s = s.replace(oldA, newA); c++; }
console.log('allowlist reemplazada en ' + c + ' sitios');

fs.writeFileSync(p, s);
console.log('FIX-E1 aplicado en ' + n + '/2 bloques');
// node --check
