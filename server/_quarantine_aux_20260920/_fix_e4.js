const fs = require('fs');
const p = 'D:/mch_crm_full/server/index.js';
let S = fs.readFileSync(p, 'utf8');
const oldS = "app.put('/api/products/:id', authenticate, requireEditor, productImageUpload.array('images', 5), asy";
const i = S.indexOf(oldS);
if (i < 0) { console.log('NO-MATCH'); process.exit(1); }
const j = S.indexOf('try {', i);
const anchor = "    try {\r\n        const { id } = req.params;\r\n        const { name, cost_mx, sale_price_manual, description, label_color, code, deletedImages } = req.body;";
if (!S.includes(anchor)) { console.log('NO-MATCH anchor'); process.exit(1); }
S = S.replace(anchor,
"    try {\r\n" +
"        // FIX E4 (2026-09-20): quantity NO es un campo de products (el stock vive en product_inventory por sede).\r\n" +
"        // Rechazarlo de forma explicita en vez de ignorarlo en silencio.\r\n" +
"        if (req.body && req.body.quantity !== undefined) {\r\n" +
"            return res.status(400).json({ error: 'quantity no se puede modificar aqui. Usa POST /api/inventory/adjustment con { product_id, inventory_id, quantity, type: set|add|subtract }.' });\r\n" +
"        }\r\n" +
"        const { id } = req.params;\r\n" +
"        const { name, cost_mx, sale_price_manual, description, label_color, code, deletedImages } = req.body;");
fs.writeFileSync(p, S);
console.log('OK E4');
