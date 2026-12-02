const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
const L = fs.readFileSync(p, 'utf8').split('\n');
const get = (n) => L[n-1].replace(/\r$/, '');
const set = (n, t) => { L[n-1] = t + '\r'; };

// 1) GET /api/users: exigir admin/owner
console.log('8319: ' + get(8319).trim().slice(0, 70));
set(8319, "app.get('/api/users', authenticate, requireAdmin, (req, res) => { // FIX E2: antes solo authenticate");
// 2) SELECT sin pin ni last_ip
console.log('8324: ' + get(8324).trim().slice(0, 80));
set(8324, "      SELECT id, username, email, role, can_edit, is_banned, is_verified, // FIX E2: sin pin");
console.log('8325: ' + get(8325).trim().slice(0, 80));
console.log('8326: ' + get(8326).trim().slice(0, 80));
set(8326, "              two_factor_enabled, permissions, created_at,"); // quita last_ip
// 3) GET /api/users/:id: exigir admin/owner (el pin ya sale enmascarado, pero expone PII)
console.log('8376: ' + get(8376).trim().slice(0, 70));
set(8376, "app.get('/api/users/:id', authenticate, requireAdmin, (req, res) => { // FIX E2");
fs.writeFileSync(p, L.join('\n'));
console.log('FIX-E2 escrito');
