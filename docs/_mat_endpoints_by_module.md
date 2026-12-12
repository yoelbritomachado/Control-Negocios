## Endpoints del Backend (server/index.js ~11.5k líneas + módulos externos). Middleware: authenticate (:~370), checkAdmin (:373), requireAdmin (:387), requireEditor (:394); requireOwner local en routes_admin_period.js:232 y routes_banker.js:75. Módulos externos montados al final: entry_docs.js (:11471), routes_prices_bulk (:11496), routes_admin_period (:11499), routes_cash_ledger (:11502), routes_bonuses (:11505), routes_banker (:11508); /uploads estático.

### Auth / Usuarios
- POST /api/login, POST /api/register, POST /api/auth/send-otp, POST /api/auth/verify-otp, GET /api/auth/me, GET|POST /api/auth/security-config, PATCH /api/auth/2fa
- GET /api/users, GET /api/users/:id, POST /api/users, PATCH /api/users/:id, PATCH /api/users/profile/me, DELETE /api/users/:id, POST /api/users/upload-media

### POS / Ventas
- GET /api/products, GET /api/products/sync (delta sync), GET /api/products?tag= (filtro EXCEL-04), POST /api/products, PUT /api/products/:id, DELETE /api/products/:id, POST /api/products/bulk-delete, POST /api/products/unify, PUT /api/products/:id/tag
- POST /api/sales (idempotencia por idempotency_key, index.js:1960-2071), DELETE /api/sales/:id, POST /api/sales/qr-import
- GET /api/history/sales, GET /api/history/sales/:id/detail, DELETE /api/history/sales/:id

### Sesiones de caja
- POST /api/sessions/open, POST /api/sessions/close, POST /api/sessions/:id/approve (requireAdmin), POST /api/sessions/send-for-review
- GET /api/sessions/status, /metrics, /carryover, /available-cash, /pending-count (requireAdmin), /pending-review, /currency-purchases
- POST /api/sessions/inject-cash, GET /api/sessions/injections, DELETE /api/sessions/injections/:id

### Inventario
- GET /api/inventories, POST /api/inventories
- POST /api/inventory/adjustment, GET /api/inventory-value, GET|POST /api/inventory-counts

### Entradas (almacén) — server/entry_docs.js
- GET /api/entry-docs, GET /api/entry-docs/:id, POST /api/entry-docs (requireEditor), PATCH /api/entry-docs/:id, PUT /api/entry-docs/:id/items, DELETE /api/entry-docs/:id

### Traslados
- GET /api/transfers, GET /api/transfers/:id, GET /api/transfers/:id/reversal-check, POST /api/transfers, PUT /api/transfers/:id, POST /api/transfers/:id/receive, /:id/reject, /:id/revert, POST /api/transfers/qr-import

### Devoluciones / Mermas
- GET /api/returns/pending, POST /api/returns, POST /api/returns/:id/approve, POST /api/returns/:id/reject
- GET|POST /api/mermas, DELETE /api/mermas/:id, GET /api/history/losses

### Gastos
- POST /api/expenses (soporta payment_method + amount_cash/transfer mixto, index.js:3357), DELETE /api/expenses/:id, GET|POST /api/expense-types, PUT|DELETE /api/expense-types/:id, POST /api/external-income (:4756)

### Divisas
- POST /api/currency-purchase (:3866, descuenta de caja al momento), DELETE /api/currency-purchases/:id (requireAdmin), GET /api/history/currency-purchases (checkAdmin), GET /api/sessions/currency-purchases

### Salarios / Wages
- GET /api/wages/my-summary (:2831), GET /api/wages/pending (checkAdmin :3103), GET /api/wages/diff (:3129, fórmula 5% de ventas del corte), GET /api/wages/history (checkAdmin :3193), POST /api/wages/:id/pay (checkAdmin :2948), POST /api/wages/request
- GET /api/wage-requests (:3010), GET /api/wage-requests/pending-count (requireAdmin :3045), PATCH /api/wage-requests/:id/review

### Cash-control
- GET /api/cash-control (:4317), GET /api/cash-control/physical-counts (:4027), POST /api/cash-control/physical-count (:4046), GET|PUT /api/cash-control/bag-opening-override (:4837/:4853, ajuste solo owner con auditoría), GET|PUT /api/cash-control/admin-salary (:4894/:4910)
- GET /api/cash-control/ledger (routes_cash_ledger.js:21, EXCEL-11: ledger cronológico por bolsa/negocio/mes)
- POST /api/cash-deliveries (:4704), GET /api/cash-deliveries (:4739)

### Analysis / Dashboard
- GET /api/analysis, GET /api/dashboard/stats

### Admin-periods (routes_admin_period.js — EXCEL-07/08/09)
- GET /api/admin-periods/preview (:245, requireAdmin), POST /api/admin-periods/close (:262), GET /api/admin-periods (:288), GET /api/admin-periods/overlap-check (:317), POST /api/admin-periods/:id/request-payment (:333, requireAdmin), POST /api/admin-periods/:id/pay (:392, requireOwner; MN default o USD con conversión RATE_USD_MN y redondeo a centenas :4922-4923), GET /api/admin-periods/rate (:472)

### Banker (routes_banker.js — EXCEL-10)
- GET /api/banker/summary (:85, requireAdmin; saldos + threshold BANKER_THRESHOLD default 1000 :91 + should_deliver), GET /api/banker/deliveries (:109, requireAdmin, filtros from/to), POST /api/banker/deliveries (:160, requireOwner, transaccional, valida monto ≤ USD disponible)

### Bonuses (routes_bonuses.js — EXCEL-12)
- POST /api/bonuses/check (:222), GET /api/bonuses/status (:233, barra de progreso), GET|PUT /api/bonuses/settings (:246/:251, checkAdmin; defaults SELLER_BONUS_THRESHOLD=30000/AMOUNT=1000, ADMIN_BONUS_THRESHOLD=40000/AMOUNT=5000 :51-54); hook post-venta interno

### Prices (routes_prices_bulk.js — EXCEL-03/05/06)
- GET /api/prices/bulk-preview (:17, requireAdmin), POST /api/prices/bulk (:67, transaccional idempotente por batch_id; redondeo OBLIGATORIO a múltiplo de 100, helper :11), GET /api/prices/categories (:177), GET /api/prices/history?product_id= (:191, paginado), GET /api/prices/batches (:220), GET /api/prices/batches/:batchId (:255)

### Tags (EXCEL-04)
- GET|POST /api/product-tags, PUT|DELETE /api/product-tags/:id, PUT /api/products/:id/tag

### Notificaciones / Logs / Settings
- GET /api/notifications (:3322), PUT /api/notifications/:id/read (:3356), PUT /api/notifications/read-all (:3375)
- GET|POST /api/logs, GET /api/settings, PUT /api/settings, GET /api/health

### Backups / Factory-reset / Migración legacy
- GET /api/backup/list, GET /api/backup/download/:filename, POST /api/backup/create, POST /api/backup/restore, POST /api/backup/restore/:filename, DELETE /api/backup/:filename
- POST /api/backup/selective-reset (:11104, requireAdmin, crea safety backup pre-reset), POST /api/factory-reset (:11289, requireAdmin, respeta flag once-only en settings :216)
- GET /api/admin/mnx/status, /check-mnx, /check-mnx-old, /csv-historial/status; POST /api/admin/upload-mnx, /upload-mnx-old, /mnx/upload-inspect, /mnx/import-modular, /extract-local-mnx, /migrate-legacy, /csv-historial/import (todos requireAdmin)

### Nexus
- GET|POST /api/nexus/nodes, PATCH /api/nexus/nodes/:id, DELETE /api/nexus/nodes/:id, POST /api/nexus/nodes/:id/archive, /:id/restore (tabla nexus_audit_log para auditoría)

### Multi-empresa (business)
- GET /api/companies (:8761), POST /api/companies (:8779, requireEditor), PUT /api/companies/:id (:8794), PUT /api/companies/:id/logo (:8810). REGLA: NO EXISTE DELETE /api/companies/:id — prohibido (index.js:8756).