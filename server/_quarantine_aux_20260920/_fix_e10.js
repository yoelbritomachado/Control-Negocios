const fs = require('fs');
const p = 'D:/mch_crm_full/client/src/components/Sidebar.jsx';
let S = fs.readFileSync(p, 'utf8');
const oldS =
"                        setDynamicInventories(mapped);\r\n" +
"                        writeInventoryCache(mapped);\r\n" +
"                        // Lista vac\u00eda (post-reset): limpiar cache offline para no mostrar sedes fantasma.\r\n" +
"                        if (data.length === 0) clearOfflineDB();\r\n" +
"                        // Regla Yoe (14-sep): empresa CON inventarios nunca queda sin activo.\r\n";
if (!S.includes(oldS)) { console.log('NO-MATCH'); process.exit(1); }
const newS =
"                        setDynamicInventories(mapped);\r\n" +
"                        writeInventoryCache(mapped);\r\n" +
"                        // FIX E10 (2026-09-20): con empresa aun desconocida (realActiveCompanyId null,\r\n" +
"                        // primer render antes de cargar empresas) la lista NO es autoritativa: poblar\r\n" +
"                        // la lista pero NO tocar la seleccion guardada (evita que un reload en /pos\r\n" +
"                        // cambie el inventario a mapped[0] y redirija a /entradas).\r\n" +
"                        if (realActiveCompanyId == null) return;\r\n" +
"                        // Lista vac\u00eda (post-reset): limpiar cache offline para no mostrar sedes fantasma.\r\n" +
"                        if (data.length === 0) clearOfflineDB();\r\n" +
"                        // Regla Yoe (14-sep): empresa CON inventarios nunca queda sin activo.\r\n";
S = S.replace(oldS, newS);
fs.writeFileSync(p, S);
console.log('OK E10');
