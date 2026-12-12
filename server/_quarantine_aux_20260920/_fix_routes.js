const fs = require('fs');
const p = 'D:/mch_crm_full/client/src/App.jsx';
let S = fs.readFileSync(p, 'utf8');

// 1) import
const oldImp = "import { InventoryGate, TransferGate } from './components/EnablementGuard';";
let altImp = null;
if (!S.includes(oldImp)) {
  const m = S.match(/import \{[^}]*InventoryGate[^}]*\} from '[^']*EnablementGuard[^']*';/);
  if (!m) { console.log('NO-MATCH import'); process.exit(1); }
  altImp = m[0];
}
const impLine = altImp || oldImp;
S = S.replace(impLine, impLine.replace('InventoryGate, TransferGate', 'InventoryGate, TransferGate, RoleGate, WarehouseGate'));

const repl = [
  ['<Route path="entradas" element={<EntradasPage />} />',
   '<Route path="entradas" element={<WarehouseGate><EntradasPage /></WarehouseGate>} />'],
  ['<Route path="compras" element={<PurchasesPage />} />',
   '<Route path="compras" element={<RoleGate requireEditor feature="Compras"><PurchasesPage /></RoleGate>} />'],
  ['<Route path="usuarios" element={<UsersPage />} />',
   '<Route path="usuarios" element={<RoleGate requireAdmin feature="Usuarios"><UsersPage /></RoleGate>} />'],
  ['<Route path="admin/periodos" element={<AdminPeriodPage />} />',
   '<Route path="admin/periodos" element={<RoleGate requireAdmin feature="Cierre de Periodo"><AdminPeriodPage /></RoleGate>} />'],
  ['<Route path="admin/banquero" element={<BankerCustodyPage />} />',
   '<Route path="admin/banquero" element={<RoleGate requireAdmin feature="Banquero"><BankerCustodyPage /></RoleGate>} />'],
  ['<Route path="nexus" element={<NexusManager />} />',
   '<Route path="nexus" element={<RoleGate requireAdmin feature="Nexus"><NexusManager /></RoleGate>} />'],
];
for (const [o, n] of repl) {
  if (!S.includes(o)) { console.log('NO-MATCH ruta: ' + o.slice(0, 50)); process.exit(1); }
  S = S.replace(o, n);
}
fs.writeFileSync(p, S);
console.log('OK rutas con guards');
