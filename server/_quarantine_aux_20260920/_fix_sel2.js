const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
const L = fs.readFileSync(p, 'utf8').split('\n');
// Estado actual (1-based): 8323 `let query = \``, 8324 SELECT...// FIX E2, 8325..., 8326..., 8327..., 8328 FROM, 8329 `;`
// 1) insertar comentario JS antes de `let query`
L.splice(8322, 0, '    // FIX E2 (2026-09-20): SELECT sin pin ni last_ip\r');
// ahora (1-based): 8323 comentario, 8324 `let query`, 8325 SELECT con //, ...
// 2) limpiar la linea del SELECT (quitar el // dentro del SQL)
const iSel = 8324; // 0-based de la linea "SELECT..." (1-based 8325)
L[iSel] = '      SELECT id, username, email, role, can_edit, is_banned, is_verified,\r';
fs.writeFileSync(p, L.join('\n'));
const R = fs.readFileSync(p, 'utf8').split('\n');
for (let i = 8321; i <= 8332; i++) console.log((i+1) + ': ' + R[i].replace(/\r$/, ''));
