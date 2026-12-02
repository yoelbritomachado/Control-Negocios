const fs = require('fs');
const p = 'D:/mch_crm_full/client/src/lib/localDB.js';
let S = fs.readFileSync(p, 'utf8');
const oldS = "const stores = ['products', 'pending_sales', 'pending_transfers', 'nexus_nodes', 'users', 'meta'];";
if (!S.includes(oldS)) { console.log('NO-MATCH'); process.exit(1); }
S = S.replace(oldS, "const stores = ['products', 'pending_sales', 'pending_transfers', 'pending_returns', 'pending_expenses', 'expense_types', 'nexus_nodes', 'users', 'meta']; // FIX error-9 (2026-09-20): incluir todos los stores offline");
fs.writeFileSync(p, S);
console.log('OK error-9');
