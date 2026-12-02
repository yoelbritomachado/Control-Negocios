const fs = require('fs');
// FIX error-11: assets PWA mal referenciados
const p = 'D:/mch_crm_full/client/vite.config.js';
let S = fs.readFileSync(p, 'utf8');
const oldS = "includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'mask-icon.svg'],";
if (!S.includes(oldS)) { console.log('NO-MATCH vite'); process.exit(1); }
S = S.replace(oldS, "includeAssets: ['favicon.png', 'apple-touch-icon.png', 'icons/mask-icon.svg'], // FIX error-11 (2026-09-20): rutas reales en public/");
fs.writeFileSync(p, S);
console.log('OK error-11');
// FIX error-10: sw-custom.js obsoleto sin referencias -> mover al backup (no borrar)
const src = 'D:/mch_crm_full/client/public/sw-custom.js';
const dst = 'D:/mch_crm_full/_backup_pre_fix_20260920-1530/sw-custom.js';
fs.copyFileSync(src, dst);
fs.unlinkSync(src);
console.log('OK error-10: movido a backup');
