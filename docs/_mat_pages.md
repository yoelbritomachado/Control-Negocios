## Páginas / Rutas del Frontend (client/src/App.jsx:109-155 + Sidebar.jsx:61-95)

### Públicas
| Ruta | Página | Acceso | Qué hace |
|---|---|---|---|
| /login | LoginPage.jsx | todos | Login con usuario/contraseña (+OTP 2FA opcional); setea rol en localStorage (`mch_current_role`). |

### Privadas (AuthGuard App.jsx:33-46; permite acceso offline con rol cacheado)
| Ruta | Página | Acceso | Qué hace |
|---|---|---|---|
| / (index) | AnalysisPage.jsx (671 líneas) | todos (módulos sensibles filtran por rol) | Dashboard de análisis: ventas, ganancias, gastos, divisas, top productos, historial de cambios de precios (solo lectura, EXCEL-05/06). |
| /dashboard | → Navigate a / | — | Redirect (App.jsx:122). |
| /pos | POSPage.jsx vía GatedPOS (App.jsx:83) | seller/admin/owner — solo en sedes type 'kiosk' (InventoryAwarePOS bloquea en almacén) | Punto de venta: carrito, cobros, gastos, divisas, cierre de sesión, arqueo. |
| /entradas | EntradasPage.jsx | almacén (almacOnly en Sidebar) + admin/owner | Documentos de entrada de mercancía al almacén (entry_docs, con items y PDF). |
| /inventario | InventoryPage.jsx vía GatedInventory (InventoryGate, EnablementGuard.jsx) | todos (gestión sensible solo admin) | Catálogo, CRUD productos, etiquetas, ajustes de stock, pestaña Precios (PricesPage solo Dueño/Admin). |
| /compras | PurchasesPage.jsx | admin/owner | Registro de compras de mercancía (legacy, se documenta como traslados/entradas). |
| /usuarios | UsersPage.jsx | admin/owner (isAdmin) | CRUD usuarios, roles owner/admin/seller, activar/desactivar, cambio de rol rápido. |
| /admin/migracion | MigrationTool.jsx (component) | admin | Importación legacy: upload/inspect .mnx, import-modular, CSV historial. |
| /admin/historial-legacy | LegacyHistoryPage.jsx (lazy) | admin | Visualización de datos históricos migrados. |
| /historial | HistoryPage.jsx | todos | Hub de historiales. |
| /historial/ventas | HistorySalesPage.jsx | todos | Historial de ventas con detalle. |
| /historial/traslados | HistoryPurchasesPage.jsx | todos | Historial de traslados y entradas ( redirects desde /historial/compras, /historial-compras, /historial-traslados). |
| /historial/mermas | HistoryMermasPage.jsx | todos | Historial de mermas. |
| /historial/salarios | HistoryWagesPage.jsx | admin/owner (adminOnly Sidebar) | Historial de pagos de salarios (wage_payments). |
| /historial/divisas | HistoryCurrencyPage.jsx | admin/owner (adminOnly) | Historial de compras de divisas. |
| /mermas | MermasPage.jsx | todos | Registro de pérdidas/mermas. |
| /traslados | TrasladosPage.jsx vía GatedTransfers (TransferGate) | admin/owner (adminOnly Sidebar); seller recibe por QR | Traslados de stock entre sedes/almacén, QR, recepción, reversión. |
| /configuracion | SettingsPage.jsx | todos (paneles bonus/gamificación admin) | Settings generales, RATE_USD_MN, bonus thresholds, tipos de gasto, panel 'Bonus de trabajador'. |
| /control-efectivo | CashControlPage.jsx | admin/owner para gestión; seller ve su alcance limitado (isAdmin/isOwner gates en líneas 60/353/451/553) | Control de Efectivo: bolsas por negocio/moneda, conteo físico, saldo heredado + ajuste (solo owner), salario admin, historial ledger (EXCEL-11). |
| /admin/periodos | AdminPeriodPage.jsx | admin (vista informe) + owner (pago, gates líneas 41/174/347/411) | Cierre de período del admin (EXCEL-07/08/09): preview, cerrar, overlap-check, pago con SwipeToConfirm. |
| /admin/banquero | BankerCustodyPage.jsx | admin (consulta) + owner (entrega, gate línea 34/183) | Custodia de divisas: saldos USD caja vs banquero, entrega SwipeToConfirm, umbral BANKER_THRESHOLD (EXCEL-10). |
| /inventario-valorizado | InventoryValuePage.jsx | todos | Valorización del inventario (costo vs precio de venta). |
| /nexus | NexusManager (client/src/nexus/NexusManager.jsx) | admin/owner (adminOnly Sidebar) | Canvas nodal Nexus: nodos, grafo, auditoría. |
| * | → Navigate / | — | Fallback. |

Selector de sede/empresa vive en Sidebar (menuItems/históricos con flags adminOnly/almacOnly/kioskOnly, Sidebar.jsx:61-95, filtrado :659/:705). Multi-empresa: selector de companies con CreateCompanyForm.