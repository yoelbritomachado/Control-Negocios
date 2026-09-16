## Mecánica Offline

### IndexedDB `mch_local_db` (client/src/lib/localDB.js, DB_VERSION=3)
| Store | Propósito |
|---|---|
| products | Caché maestro del catálogo (búsqueda offline en POS y devoluciones); reconciliación delta con deleteProductsLocal (:93). |
| pending_sales | Cola de ventas offline (índices sync_status, created_at) — savePendingSale :200, markSaleSynced :235. |
| pending_transfers | Cola de traslados offline — savePendingTransfer :375, applyLocalTransferStock :428 (aplica stock localmente al enviar/recibir). |
| nexus_nodes | Caché de nodos Nexus (:509/:524). |
| users | Caché de usuarios/roles (:537). |
| meta | Config/metadata local (último sync, usuario activo). |
| pending_returns | Devoluciones offline para auditoría (DEV-06) — savePendingReturn :141, markReturnSynced :176. |
| pending_expenses | Gastos offline 100% (EXP-01) — savePendingExpense :286, markExpenseSynced :324. |
| expense_types | Caché de tipos de gasto (:348/:362) para registrar gastos sin red. |

### autoSyncEngine (client/src/lib/autoSyncEngine.js, 348 líneas)
- performFullSync (:40): 1) sube pending_sales a POST /api/sales con isOfflineSync+offlineId (sanitiza items); 2) pending_transfers (si status 'received' → POST /api/transfers/qr-import action 'apply', si nuevo → POST /api/transfers); 2.5) pending_expenses → POST /api/expenses con payment_method + amount_cash/transfer; 3) flushOfflineLogs() (telemetría, lib/telemetryLogger.js); 4) precacheo maestro: productos (GET /api/products), usuarios, nexus/nodes?active=true, + descarga imágenes de productos (50 primeras) y avatares a Cache Storage 'images-cache'.
- initAutoSyncEngine (:300): dispara sync en evento 'online', visibilitychange-visible, focus, polling adaptativo cada 6s si hay pendientes / 20s idle, e intento inicial a los 800ms. Notifica eventos vía listeners (notifySync :27).
- Devoluciones offline: sync dedicado en autoSyncEngine.js:220-262 (estado pending → aprobación en arqueo).

### PWA / Service Worker
- vite-plugin-pwa (client/vite.config.js:10-126): manifest 'Miss Chulerías POS' (iconos 192/512 maskable), workbox generateSW con maximumFileSizeToCacheInBytes 4MiB, navigateFallback '/index.html' con denylist /api y /uploads, cleanupOutdatedCaches, skipWaiting+clientsClaim, runtimeCaching CacheFirst para navegaciones ('html-cache') y 'images-cache'.
- Registro: client/src/main.jsx:16 registerSW({immediate:true}) con onNeedRefresh/onOfflineReady.
- client/public/sw-custom.js + manifest.webmanifest (index.html:14).
- Arquitectura offline adicional: client/src/offline/ (provider.jsx, database.js, sync.js, usePOSOffline.js, hooks.js) con componentes OfflineStatusBar, PendingOperationsModal, PWAInstallPrompt, SyncButton, hook usePWAInstall.
- QR offline: client/src/lib/qrOfflineService.js + modales QRGeneratorModal/QRScannerModal/QRScanResultModal; badge ONLINE/OFFLINE impreso en el ticket.
- AuthGuard (App.jsx:33-46): permite entrar sin token si navigator.onLine=false y existe rol cacheado `mch_current_role`.