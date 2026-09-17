/* data/state.js — estado actual verificado por módulo, EXCLUSIVAMENTE desde
   las matrices docs/_mat_*.md (endpoints, SQLite, offline stores, páginas).
   Cada dato lleva source. Conteo DB con filas actuales (PRAGMA read-only). */
window.HUB_DATA = window.HUB_DATA || {};
window.HUB_DATA.state = {
  backendNote: 'server/index.js ~11.5k líneas + módulos externos montados al final: entry_docs.js (:11471), routes_prices_bulk (:11496), routes_admin_period (:11499), routes_cash_ledger (:11502), routes_bonuses (:11505), routes_banker (:11508); /uploads estático. Middleware: authenticate (:~370), checkAdmin (:373), requireAdmin (:387), requireEditor (:394); requireOwner local en routes_admin_period.js:232 y routes_banker.js:75.',
  source: '_mat_endpoints_by_module.md',
  modules: [
    {
      id: 'auth', name: 'Auth / Usuarios',
      endpoints: ['POST /api/login', 'POST /api/register', 'POST /api/auth/send-otp', 'POST /api/auth/verify-otp', 'GET /api/auth/me', 'GET|POST /api/auth/security-config', 'PATCH /api/auth/2fa', 'GET /api/users', 'GET /api/users/:id', 'POST /api/users', 'PATCH /api/users/:id', 'PATCH /api/users/profile/me', 'DELETE /api/users/:id', 'POST /api/users/upload-media'],
      sqlite: [{ t: 'users', rows: 2, note: 'usuarios y roles' }, { t: 'blacklisted_emails', note: 'bloqueo de registros' }],
      offline: [{ s: 'users', note: 'caché de usuarios/roles (:537)' }],
      pages: ['/login (LoginPage.jsx — OTP 2FA opcional)', '/usuarios (UsersPage.jsx — admin/owner)'],
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md · _mat_offline_stores.md · _mat_pages.md'
    },
    {
      id: 'pos', name: 'POS / Ventas',
      endpoints: ['GET /api/products', 'GET /api/products/sync (delta sync)', 'GET /api/products?tag= (filtro EXCEL-04)', 'POST /api/products', 'PUT /api/products/:id', 'DELETE /api/products/:id', 'POST /api/products/bulk-delete', 'POST /api/products/unify', 'PUT /api/products/:id/tag', 'POST /api/sales (idempotencia por idempotency_key, index.js:1960-2071)', 'DELETE /api/sales/:id', 'POST /api/sales/qr-import', 'GET /api/history/sales', 'GET /api/history/sales/:id/detail', 'DELETE /api/history/sales/:id'],
      sqlite: [{ t: 'products', rows: 1592, note: 'catálogo (POS, inventario, offline cache)' }, { t: 'product_images', rows: 0, note: 'galería' }, { t: 'sales', rows: 2171, note: 'con idempotency_key' }, { t: 'sale_items', rows: 28232, note: 'líneas de venta' }, { t: 'sales_sessions', rows: 1, note: 'sesiones de caja (activa/histórica)' }, { t: 'cash_injections', note: 'fondo inicial/inyecciones de sesión' }],
      offline: [{ s: 'products', note: 'caché maestro del catálogo; reconciliación delta con deleteProductsLocal (:93)' }, { s: 'pending_sales', note: 'cola de ventas offline — savePendingSale :200, markSaleSynced :235' }],
      pages: ['/pos (POSPage vía GatedPOS — solo sedes kiosk)', '/historial/ventas (HistorySalesPage)'],
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md · _mat_offline_stores.md · _mat_pages.md'
    },
    {
      id: 'sesiones', name: 'Sesiones de caja',
      endpoints: ['POST /api/sessions/open', 'POST /api/sessions/close', 'POST /api/sessions/:id/approve (requireAdmin)', 'POST /api/sessions/send-for-review', 'GET /api/sessions/status · /metrics · /carryover · /available-cash · /pending-count (requireAdmin) · /pending-review · /currency-purchases', 'POST /api/sessions/inject-cash', 'GET /api/sessions/injections', 'DELETE /api/sessions/injections/:id'],
      sqlite: [],
      offline: [],
      pages: ['Cierre/arqueo integrado en POS (CloseSessionModal)', 'KANB-D: auditoría sesiones pending_review (badge + filtro + aprobación)'],
      source: '_mat_endpoints_by_module.md · MASTER_TASKLIST.md'
    },
    {
      id: 'inventario', name: 'Inventario / Entradas / Traslados / Devoluciones / Mermas',
      endpoints: ['GET /api/inventories', 'POST /api/inventories', 'POST /api/inventory/adjustment', 'GET /api/inventory-value', 'GET|POST /api/inventory-counts', 'GET|POST|PATCH|PUT|DELETE /api/entry-docs (requireEditor — server/entry_docs.js)', 'GET /api/transfers · /:id · /:id/reversal-check', 'POST /api/transfers', 'PUT /api/transfers/:id', 'POST /api/transfers/:id/receive · /:id/reject · /:id/revert', 'POST /api/transfers/qr-import', 'GET /api/returns/pending', 'POST /api/returns', 'POST /api/returns/:id/approve · /:id/reject', 'GET|POST /api/mermas', 'DELETE /api/mermas/:id', 'GET /api/history/losses'],
      sqlite: [{ t: 'product_inventory', rows: 620, note: 'stock por sede' }, { t: 'inventories', rows: 6, note: 'mch1, mch2, alm, mr1, mr2, alm_mr — con columna business' }, { t: 'purchases', rows: 648, note: '+ purchase_items (5270)' }, { t: 'transfers', rows: 1, note: '+ transfer_items (2)' }, { t: 'returns', rows: 0, note: 'devoluciones con evidencia (DEV-04/06)' }, { t: 'losses', rows: 459, note: 'mermas' }, { t: 'entry_docs', rows: 4, note: '+ entry_doc_items (246); source DEFAULT legacy + legacy_ref idempotente' }],
      offline: [{ s: 'pending_transfers', note: 'cola de traslados — savePendingTransfer :375, applyLocalTransferStock :428' }, { s: 'pending_returns', note: 'devoluciones offline (DEV-06) — savePendingReturn :141, markReturnSynced :176' }],
      pages: ['/inventario (InventoryPage vía GatedInventory; pestaña Precios solo Dueño/Admin)', '/entradas (EntradasPage — almacén + admin/owner)', '/traslados (TrasladosPage vía GatedTransfers)', '/mermas (MermasPage)', '/historial/traslados (HistoryPurchasesPage)', '/historial/mermas (HistoryMermasPage)', '/inventario-valorizado (InventoryValuePage)'],
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md · _mat_offline_stores.md · _mat_pages.md'
    },
    {
      id: 'gastos', name: 'Gastos',
      endpoints: ['POST /api/expenses (payment_method + amount_cash/transfer mixto, index.js:3357)', 'DELETE /api/expenses/:id', 'GET|POST /api/expense-types', 'PUT|DELETE /api/expense-types/:id', 'POST /api/external-income (:4756)'],
      sqlite: [{ t: 'expenses', note: 'payment_method, amount_cash, amount_transfer' }, { t: 'expense_types', rows: 4, note: 'seed' }, { t: 'external_income', note: 'ingresos externos' }],
      offline: [{ s: 'pending_expenses', note: 'gastos offline 100% (EXP-01) — savePendingExpense :286, markExpenseSynced :324' }, { s: 'expense_types', note: 'caché de tipos de gasto (:348/:362)' }],
      pages: ['Gastos dentro del POS (ExpenseModal con híbrido efectivo/transferencia/mixto)'],
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md · _mat_offline_stores.md'
    },
    {
      id: 'divisas', name: 'Divisas',
      endpoints: ['POST /api/currency-purchase (:3866 — descuenta de caja al momento)', 'DELETE /api/currency-purchases/:id (requireAdmin)', 'GET /api/history/currency-purchases (checkAdmin, con filtros y analítica por moneda — EXCEL-02)', 'GET /api/sessions/currency-purchases'],
      sqlite: [{ t: 'currency_purchases', note: 'compras de divisas; columna reason (EXCEL-02)' }],
      offline: [],
      pages: ['Modal CurrencyPurchaseModal en POS', '/historial/divisas (HistoryCurrencyPage — solo Dueño/Admin)'],
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md · MASTER_TASKLIST.md (EXCEL-02)'
    },
    {
      id: 'salarios', name: 'Salarios / Wages',
      endpoints: ['GET /api/wages/my-summary (:2831)', 'GET /api/wages/pending (checkAdmin :3103)', 'GET /api/wages/diff (:3129 — fórmula 5% de ventas del corte)', 'GET /api/wages/history (checkAdmin :3193, filtros fecha/negocio/trabajador/estado — EXCEL-01)', 'POST /api/wages/:id/pay (checkAdmin :2948)', 'POST /api/wages/request', 'GET /api/wage-requests (:3010)', 'GET /api/wage-requests/pending-count (requireAdmin :3045)', 'PATCH /api/wage-requests/:id/review'],
      sqlite: [{ t: 'wage_payments', note: "source: 'session_close' | 'admin_period'" }, { t: 'wage_requests', note: 'solicitudes de pago del vendedor/admin' }],
      offline: [],
      pages: ['/historial/salarios (HistoryWagesPage — solo Dueño/Admin)', 'Panel WageRequestsPanel montado en POSLayout'],
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md · _mat_pages.md'
    },
    {
      id: 'cash', name: 'Cash-control / Efectivo',
      endpoints: ['GET /api/cash-control (:4317)', 'GET /api/cash-control/physical-counts (:4027)', 'POST /api/cash-control/physical-count (:4046)', 'GET|PUT /api/cash-control/bag-opening-override (:4837/:4853 — ajuste solo owner con auditoría)', 'GET|PUT /api/cash-control/admin-salary (:4894/:4910)', 'GET /api/cash-control/ledger (routes_cash_ledger.js:21 — EXCEL-11)', 'POST /api/cash-deliveries (:4704)', 'GET /api/cash-deliveries (:4739)'],
      sqlite: [{ t: 'cash_physical_counts', note: 'columna business — conteos por bolsa/negocio/moneda' }, { t: 'cash_deliveries', note: 'entregas de efectivo al admin' }],
      offline: [],
      pages: ['/control-efectivo (CashControlPage — bolsas por negocio/moneda, conteo físico, ledger EXCEL-11)'],
      note: 'Los saldos de bolsas del Control de Efectivo NO tienen tabla propia de saldo: son calculados (ledger routes_cash_ledger.js) con conteos físicos + override auditado.',
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md'
    },
    {
      id: 'admin-periods', name: 'Admin-periods / Banquero / Bonos / Precios',
      endpoints: ['GET /api/admin-periods/preview (:245, requireAdmin)', 'POST /api/admin-periods/close (:262)', 'GET /api/admin-periods (:288)', 'GET /api/admin-periods/overlap-check (:317)', 'POST /api/admin-periods/:id/request-payment (:333, requireAdmin)', 'POST /api/admin-periods/:id/pay (:392, requireOwner — MN default o USD con RATE_USD_MN y redondeo a centenas :4922-4923)', 'GET /api/admin-periods/rate (:472)', 'GET /api/banker/summary (:85, requireAdmin — threshold BANKER_THRESHOLD default 1000)', 'GET|POST /api/banker/deliveries (:109/:160 — POST requireOwner, transaccional)', 'POST /api/bonuses/check (:222)', 'GET /api/bonuses/status (:233)', 'GET|PUT /api/bonuses/settings (:246/:251 — defaults SELLER 30000/1000, ADMIN 40000/5000)', 'GET /api/prices/bulk-preview (:17, requireAdmin)', 'POST /api/prices/bulk (:67 — transaccional idempotente por batch_id, redondeo OBLIGATORIO a múltiplo de 100)', 'GET /api/prices/categories · /history?product_id= · /batches · /batches/:batchId', 'GET|POST /api/product-tags · PUT|DELETE /api/product-tags/:id'],
      sqlite: [{ t: 'admin_periods', note: 'períodos cerrados del admin (EXCEL-07)' }, { t: 'banker_deliveries', note: 'entregas de USD al custodio (EXCEL-10)' }, { t: 'bonuses', note: 'bonos gamificados (EXCEL-12)' }, { t: 'price_changes', note: 'historial por producto (EXCEL-05)' }, { t: 'price_batches', note: 'lotes de aumentos/rebajas masivos (EXCEL-06)' }, { t: 'product_tags', rows: 1, note: "seed 'Misceláneas' + product_tag_map (EXCEL-04)" }],
      offline: [],
      pages: ['/admin/periodos (AdminPeriodPage — EXCEL-07/08/09)', '/admin/banquero (BankerCustodyPage — EXCEL-10)', "Pestaña 'Precios' en Inventario (PricesPage — EXCEL-03/05/06)"],
      note: '/api/prices/*, /api/admin-periods/* y /api/banker/* viven en módulos externos server/routes_*.js, no en index.js.',
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md · MASTER_TASKLIST.md (EXCEL-01..12)'
    },
    {
      id: 'sistema', name: 'Análisis / Sistema / Multi-empresa / Nexus',
      endpoints: ['GET /api/analysis', 'GET /api/dashboard/stats', 'GET /api/notifications (:3322) · PUT /api/notifications/:id/read · /read-all', 'GET|POST /api/logs', 'GET|PUT /api/settings', 'GET /api/health', 'GET|POST /api/backup/* + selective-reset (:11104) + factory-reset (:11289, respeta flag once-only)', 'GET /api/admin/mnx/status · check-mnx · check-mnx-old · csv-historial/status', 'POST /api/admin/upload-mnx · upload-mnx-old · mnx/upload-inspect · mnx/import-modular · extract-local-mnx · migrate-legacy · csv-historial/import (requireAdmin)', 'GET|POST|PATCH|DELETE /api/nexus/nodes (+ /:id/archive · /:id/restore)', 'GET /api/companies (:8761)', 'POST /api/companies (:8779, requireEditor)', 'PUT /api/companies/:id · /:id/logo', 'REGLA: NO EXISTE DELETE /api/companies/:id — prohibido (index.js:8756)'],
      sqlite: [{ t: 'settings', rows: 7, note: 'RATE_USD_MN, thresholds bonus, BANKER_THRESHOLD, admin salary, flags (incl. once-only del factory-reset)' }, { t: 'system_config', rows: 4, note: 'config interna' }, { t: 'companies', rows: 2, note: 'multi-empresa (MCH + Leo id=2, sin DELETE)' }, { t: 'notifications', rows: 2, note: 'campanita' }, { t: 'inventory_counts', note: 'conteos de inventario' }, { t: 'nexus_nodes', rows: 12, note: '+ nexus_audit_log (3861)' }],
      offline: [{ s: 'nexus_nodes', note: 'caché de nodos Nexus (:509/:524)' }, { s: 'meta', note: 'config/metadata local (último sync, usuario activo)' }],
      pages: ['/ (AnalysisPage — dashboard/análisis con P&L on-the-fly, EXCEL-05/06 solo lectura)', '/nexus (NexusManager — canvas nodal)', '/admin/migracion (MigrationTool)', '/admin/historial-legacy (LegacyHistoryPage, lazy)', '/historial (hub)', '/configuracion (SettingsPage — bonus thresholds, RATE_USD_MN, tipos de gasto)'],
      source: '_mat_endpoints_by_module.md · _mat_sqlite_tables.md · _mat_offline_stores.md · _mat_pages.md · git log 80b260a (Leo id=2)'
    },
    {
      id: 'offline', name: 'Arquitectura Offline (transversal)',
      endpoints: [],
      sqlite: [],
      offline: [{ s: 'IndexedDB mch_local_db (DB_VERSION=3)', note: '9 stores: products, pending_sales, pending_transfers, nexus_nodes, users, meta, pending_returns, pending_expenses, expense_types' }, { s: 'autoSyncEngine.js (348 líneas)', note: 'performFullSync (:40): sube ventas/traslados/gastos, flushOfflineLogs, precacheo maestro + imágenes; initAutoSyncEngine (:300): sync en online/visibility/focus, polling adaptativo 6s/20s, intento a 800ms' }, { s: 'PWA (vite-plugin-pwa)', note: "manifest 'Miss Chulerías POS' (iconos 192/512 maskable), workbox generateSW 4MiB, navigateFallback con denylist /api y /uploads, CacheFirst html/images" }, { s: 'client/src/offline/', note: 'provider.jsx, database.js, sync.js, usePOSOffline.js, OfflineStatusBar, PendingOperationsModal, PWAInstallPrompt, SyncButton' }, { s: 'QR offline', note: 'qrOfflineService.js + modales QR; badge ONLINE/OFFLINE impreso en el ticket' }, { s: 'AuthGuard', note: 'App.jsx:33-46 — permite entrar sin token si navigator.onLine=false y existe rol cacheado mch_current_role' }],
      pages: ['Transversal a todas las páginas privadas'],
      source: '_mat_offline_stores.md · _mat_endpoints_by_module.md'
    }
  ],
  counts: {
    backendLines: '~11.5k líneas en server/index.js + 6 módulos externos',
    dbFile: 'server/inventory.db (SQLite)',
    frontendPages: '25 archivos de página en client/src/pages',
    ports: 'Backend :3002 · Frontend Vite :5173',
    source: '_mat_endpoints_by_module.md · _mat_notes.md'
  }
};
