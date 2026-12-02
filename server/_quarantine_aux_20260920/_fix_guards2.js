const fs = require('fs');
const p = 'D:/mch_crm_full/client/src/components/EnablementGuard.jsx';
let S = fs.readFileSync(p, 'utf8');

const oldImp = "import { Package, Truck, ArrowRight } from 'lucide-react';";
if (!S.includes(oldImp)) { console.log('NO-MATCH imports'); process.exit(1); }
S = S.replace(oldImp, "import { Package, Truck, ArrowRight, ShieldAlert, Warehouse } from 'lucide-react';\r\nimport { useRole } from '../hooks/useRole';");

const gates = [
"/**",
" * FIX (2026-09-20, errores 5/6/7): gates de ROL para acceso directo por URL.",
" * El menu lateral ya ocultaba estas vistas (adminOnly / almacOnly), pero la URL",
" * directa las renderizaba igual. Ahora muestran un empty-state amigable.",
" *",
" * - RoleGate requireAdmin: solo owner/admin (usuarios, nexus, admin/*).",
" * - RoleGate requireEditor: owner/admin o can_edit=1 (compras; espeja requireEditor del backend).",
" * - WarehouseGate: solo con inventario de tipo 'warehouse' activo (entradas; espeja almacOnly del menu).",
" * Defensivo: si el rol o la lista de inventarios aun no se conocen, no se bloquea.",
" */",
"export function RoleGate({ children, requireAdmin = false, requireEditor = false, feature = 'esta vista' }) {",
"    const { isAdmin, user } = useRole();",
"    const canEdit = user && (user.can_edit === 1 || user.canEdit === 1 || user.canEdit === true);",
"    let ok = true;",
"    if (requireAdmin) ok = !!isAdmin;",
"    else if (requireEditor) ok = !!isAdmin || !!canEdit;",
"    if (ok) return children;",
"    const need = requireAdmin ? 'administrador' : 'edicion';",
"    return (",
"        <EmptyState",
"            icon={ShieldAlert}",
'            title="Acceso restringido"',
'            hint={feature + " requiere permisos de " + need + ". Pedi acceso al dueno o administrador."}',
'            testid="empty-state-role"',
"        />",
"    );",
"}",
"",
"export function WarehouseGate({ children, feature = 'Entradas' }) {",
"    const { currentInventory } = useCart();",
"    const list = useInventoriesList();",
"    // Sin datos de inventarios: no bloquear (no sabemos el estado real).",
"    if (!Array.isArray(list)) return children;",
"    const found = list.find(i => String(i.id) === String(currentInventory));",
"    const t = (found && found.type) || null;",
"    const isWh = t ? t === 'warehouse' : currentInventory === 'alm';",
"    if (isWh) return children;",
"    return (",
"        <EmptyState",
"            icon={Warehouse}",
'            title={feature + " es solo para almacen"}',
'            hint="Selecciona un inventario de tipo almacen en Inventario Activo del menu lateral para usar esta vista."',
'            testid="empty-state-warehouse"',
"        />",
"    );",
"}",
""
].join("\r\n");

if (!S.endsWith('\n')) S += '\n';
S += gates;
fs.writeFileSync(p, S);
console.log('OK gates, lineas:', S.split('\n').length);
