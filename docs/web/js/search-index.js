/* AUTO-GENERADO por tools/build-search-index.js — no editar a mano */
window.HUB_SEARCH_INDEX = [
 {
  "page": "history.html",
  "title": "Fase: Fase 0 — Génesis",
  "text": "24 dic 2025 – 4 ago 2026. Primeros commits (24/12/2025, e2c8b3b), login premium, roles en español (25/12/2025), app.js monolítica con POS/inventario/gastos (19-26 ene 2026), carga masiva de inventarios reales desde CSV (Almacén, MCH 1, MCH 2), migración a Firebase abortada, refactor a arquitectura c",
  "anchor": "fase-0"
 },
 {
  "page": "history.html",
  "title": "Fase: Fase 1 — CRM base y reglas de negocio",
  "text": "8 – 15 ago 2026. Sesión = un día de trabajo (medianoche = corte), Efectivo Total en Caja calculado y no editable, fondo heredado. Núcleo POS con idempotencia. Fix stock en POS y carrito (864eef9..66705db). [Fuente: git log feb-ago 2026 · HISTORIAL_EVOLUCION_CRM.md]",
  "anchor": "fase-1"
 },
 {
  "page": "history.html",
  "title": "Fase: Fase 1.5 — Nexus Node e instalación",
  "text": "20 – 22 ago 2026. Canvas jerárquico nodal Dueño→Empresa→Almacén→POS→Vendedor (0ec4848, 18/02) con conectores estilo DaVinci, touch móvil, auditoría. Módulo de Traslados completo (9b1139c). Instalación BAT: fix acentos, junction, Vite preserveSymlinks. [Fuente: git log 1427255..fbe60b3 · mch_crm_hist",
  "anchor": "fase-15"
 },
 {
  "page": "history.html",
  "title": "Fase: Fase 2 — Offline real",
  "text": "24 – 27 ago 2026. Offline PWA sync + IndexedDB, QR transfer/sales handshake, POS de contingencia y asistente MichuSourcing (7781272). Optimización de carga inmediata, SessionGuard y fallback Service Worker (fbe60b3). Política de despedida de vendedores sin borrar estadísticas. [Fuente: git log 77812",
  "anchor": "fase-2"
 },
 {
  "page": "history.html",
  "title": "Fase: Fase 3 — Sprints paralelos",
  "text": "28 ago – 5 sep 2026. Sprints con subagentes paralelos; KANBAN.md como tracking. Trabajo acumulado: Nexus, usuarios, offline sync, QR, dashboard (d4b433a). Fixes de arqueo con fondo inicial, idempotencia anti-doble-clic, guard anti-doble-clic en checkout (ba0de99, 72424ce). [Fuente: git log d4b433a..",
  "anchor": "fase-3"
 },
 {
  "page": "history.html",
  "title": "Fase: Fase 3-bis — Excel híbrido → Control de Efectivo",
  "text": "6 – 10 sep 2026. Fase A: control por negocio MCH/M&R, entregas con divisa, Efectivo USA, salario admin apertura (77748af). Fase B: inventario valorizado + rebajas/aumentos auditados (e95ccd6). Reset de Fábrica REAL + flujo reset multiempresa (9a6ac40, f213fbf). Selector de Empresa + inventarios link",
  "anchor": "fase-3b"
 },
 {
  "page": "history.html",
  "title": "Fase: Fase 4 — Arquitectura híbrida multi-empresa",
  "text": "8 – 11 sep 2026. Control por moneda 4 bolsas + gastos híbridos + offline + physical count (6dccf1b). DEV-06 auditoría de devoluciones en arqueo (2ee05fa). SES-02/03/04 salarios y redondeo (7ae66b5, b69caac). UI móvil: WiFi, deep linking, aviso medianoche (ab7ce00). Badge ONLINE/OFFLINE en ticket (0f",
  "anchor": "fase-4"
 },
 {
  "page": "history.html",
  "title": "Fase: Fase 5 — G9 Análisis + migración MNX + bloque EXCEL",
  "text": "12 – 13 sep 2026. Página /analisis + endpoint /api/analysis con P&L on-the-fly (a85a9ed). Nexus: alineación por árbol real (93f2635), pop-up al desconectar (2f1a787). ENTR-01..05 entradas históricas del almacén (63d5e60..ad467fb). Bloque EXCEL-01..12 dictado por Yoe vía 2 audios: historial salarios,",
  "anchor": "fase-5"
 },
 {
  "page": "history.html",
  "title": "Fase: Fase 6 — Empresas y puente Nexus",
  "text": "14 – 16 sep 2026. Puente determinista Nexus→companies: nodo empresa crea empresa real + business propio (80b260a, 14/09 — empresa \"Leo\" id=2, negocio LEO). Fase-empresas: puente bidireccional Nexus ↔ empresas/inventarios + reglas 14-sep (fc34d41, 16/09). Última actividad de código al 16/09. Sin comm",
  "anchor": "fase-6"
 },
 {
  "page": "history.html",
  "title": "Hito 2025-12-24: Initial commit — génesis del proyecto",
  "text": "Primeros archivos del control de negocios (app monolítica). [Fuente: git log e2c8b3b]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2025-12-25: Login premium + roles en español",
  "text": "Integración login premium PR2, traducción de roles (Boss/Dueño). [Fuente: git log e04f1ac, a3fc892]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-01-18/19: POS e inventario funcional sobre datos reales",
  "text": "Persistencia, seed de productos, optimización de imágenes, modal de producto rediseñado, dashboard. [Fuente: git log 8020ac5..109e21d]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-01-23/24: Estabilización + carga masiva CSV real",
  "text": "Parches de estabilidad, inyección de inventarios reales (ALM/MCH1/MCH2), hotfixes v10.x del POS, modularización app.js. [Fuente: git log 63d8074..1031e29]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-01-25/26: Network Editor (germen de Nexus) + cierre de día",
  "text": "Node editor estilo DaVinci, flujo End of Day Closure con conteo de caja y salario. [Fuente: git log d76c205..664db45]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-02-16: Refactor client/server + migración legacy MNX",
  "text": "Estructura client/server, POS glassmorphism, migración .mnx (venta/compra/merma), gastos con tipos, historial nativo, Railway. [Fuente: git log 5da8718..e8a56c1]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-02-17: Auth, roles, gastos y buscador modular",
  "text": "Sistema de gastos con tipos y método de pago, SearchBar modular, returns module, middleware auth. [Fuente: git log 9fc4f5b..d388b59]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-02-18: Nexus completo + Traslados + historial de ventas",
  "text": "Sistema nodal completo, módulo de traslados, historial de ventas con edición, SafeImage, selector de rol. [Fuente: git log 0ec4848..9b1139c]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-02-19/20: Railway + PWA opcional + fixes móviles",
  "text": "Deploy Railway, wa-sqlite externo, touch móvil, stock en dropdown de búsqueda. [Fuente: git log b978fd5..66705db]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-08-21: Sincronización de módulos y limpieza legacy",
  "text": "Gestión, usuarios, traslados; limpieza de scripts e imágenes obsoletas. [Fuente: git log 1427255, d42d6f8]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-08-24: Offline real: PWA sync + QR handshake",
  "text": "IndexedDB + PWA, QR transfer/sales, POS contingencia. Fase 2 cerrada. [Fuente: git log 7781272]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-03: Perf POS + arqueo + dashboard offline-cache",
  "text": "Anti-doble-clic, idempotencia, arqueo suma fondo inicial, trabajo acumulado Nexus/usuarios/offline. [Fuente: git log ba0de99, 72424ce, d4b433a]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-08: Control por moneda + salarios en cierre + UI móvil",
  "text": "4 bolsas MN/USD/EUR/transf., gastos híbridos/offline, DEV-06 en arqueo, SES-02/03/04, WiFi + deep linking + aviso medianoche. [Fuente: git log 6dccf1b..b69caac]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-09: Excel híbrido Fase A/B (MCH vs M&R)",
  "text": "Control por negocio, entregas con divisa, Efectivo USA, salario admin apertura; inventario valorizado. [Fuente: git log 77748af, e95ccd6]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-10: Reset de Fábrica real + selector de empresas",
  "text": "Reset REAL con sandbox, flujo reset multiempresa, selector de Empresa, fix egresos fantasma post-reset. [Fuente: git log 9a6ac40..cab32c7, f91792b]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-11: QA 18/18 + saldo heredado + importación con empresa",
  "text": "Badge ONLINE/OFFLINE (0f2d4b8), saldo auto-heredado + override Dueño (cd1ec38), reconciliación Delta Sync, importación exige empresa destino + tipo almacén/POS, reset borra empresas, header responsive. [Fuente: git log 0f2d4b8..bcc05b2]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-12: Nexus: árbol real + confirmación al desconectar",
  "text": "Alineación vertical por árbol (sub-árboles, no filas globales) y pop-up de consecuencias al desconectar nodo. [Fuente: git log 93f2635, 2f1a787]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-13: G9 Análisis + ENTR-01..05 + EXCEL-01..12 completos",
  "text": "/analisis P&L on-the-fly (a85a9ed); entradas históricas del almacén con importador idempotente; bloque EXCEL dictado por audios: salarios, divisas, precios masivos, etiquetas, historiales de precios, período admin, solapes, pago admin, banquero, ledger, gamificación — todo merged a main. Atlas + evo",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-14: Puente Nexus→companies (empresa \"Leo\")",
  "text": "Nodo empresa en Nexus crea empresa real + business propio; validación dinámica. Empresa Leo id=2, negocio LEO. Última feature de código documentada antes del cierre. [Fuente: git log 80b260a]",
  "anchor": "hitos"
 },
 {
  "page": "history.html",
  "title": "Hito 2026-09-16: fc34d41 — fase empresas: puente bidireccional Nexus ↔ empresas",
  "text": "feat(fase-empresas): puente bidireccional Nexus <-> empresas/inventarios + reglas 14-sep. Último commit registrado; el resto del día fue operación (cierres 14/9 y 15/9, corrección de vales con discrepancias $10 y $2.900). [Fuente: git log fc34d41]",
  "anchor": "hitos"
 },
 {
  "page": "state.html",
  "title": "Módulo: Auth / Usuarios",
  "text": "Endpoints: POST /api/login; POST /api/register; POST /api/auth/send-otp; POST /api/auth/verify-otp; GET /api/auth/me; GET|POST /api/auth/security-config; PATCH /api/auth/2fa; GET /api/users; GET /api/users/:id; POST /api/users; PATCH /api/users/:id; PATCH /api/users/profile/me; DELETE /api/users/:id",
  "anchor": "mod-auth"
 },
 {
  "page": "state.html",
  "title": "Módulo: POS / Ventas",
  "text": "Endpoints: GET /api/products; GET /api/products/sync (delta sync); GET /api/products?tag= (filtro EXCEL-04); POST /api/products; PUT /api/products/:id; DELETE /api/products/:id; POST /api/products/bulk-delete; POST /api/products/unify; PUT /api/products/:id/tag; POST /api/sales (idempotencia por ide",
  "anchor": "mod-pos"
 },
 {
  "page": "state.html",
  "title": "Módulo: Sesiones de caja",
  "text": "Endpoints: POST /api/sessions/open; POST /api/sessions/close; POST /api/sessions/:id/approve (requireAdmin); POST /api/sessions/send-for-review; GET /api/sessions/status · /metrics · /carryover · /available-cash · /pending-count (requireAdmin) · /pending-review · /currency-purchases; POST /api/sessi",
  "anchor": "mod-sesiones"
 },
 {
  "page": "state.html",
  "title": "Módulo: Inventario / Entradas / Traslados / Devoluciones / Mermas",
  "text": "Endpoints: GET /api/inventories; POST /api/inventories; POST /api/inventory/adjustment; GET /api/inventory-value; GET|POST /api/inventory-counts; GET|POST|PATCH|PUT|DELETE /api/entry-docs (requireEditor — server/entry_docs.js); GET /api/transfers · /:id · /:id/reversal-check; POST /api/transfers; PU",
  "anchor": "mod-inventario"
 },
 {
  "page": "state.html",
  "title": "Módulo: Gastos",
  "text": "Endpoints: POST /api/expenses (payment_method + amount_cash/transfer mixto, index.js:3357); DELETE /api/expenses/:id; GET|POST /api/expense-types; PUT|DELETE /api/expense-types/:id; POST /api/external-income (:4756). Tablas SQLite: expenses — payment_method, amount_cash, amount_transfer; expense_typ",
  "anchor": "mod-gastos"
 },
 {
  "page": "state.html",
  "title": "Módulo: Divisas",
  "text": "Endpoints: POST /api/currency-purchase (:3866 — descuenta de caja al momento); DELETE /api/currency-purchases/:id (requireAdmin); GET /api/history/currency-purchases (checkAdmin, con filtros y analítica por moneda — EXCEL-02); GET /api/sessions/currency-purchases. Tablas SQLite: currency_purchases —",
  "anchor": "mod-divisas"
 },
 {
  "page": "state.html",
  "title": "Módulo: Salarios / Wages",
  "text": "Endpoints: GET /api/wages/my-summary (:2831); GET /api/wages/pending (checkAdmin :3103); GET /api/wages/diff (:3129 — fórmula 5% de ventas del corte); GET /api/wages/history (checkAdmin :3193, filtros fecha/negocio/trabajador/estado — EXCEL-01); POST /api/wages/:id/pay (checkAdmin :2948); POST /api/",
  "anchor": "mod-salarios"
 },
 {
  "page": "state.html",
  "title": "Módulo: Cash-control / Efectivo",
  "text": "Endpoints: GET /api/cash-control (:4317); GET /api/cash-control/physical-counts (:4027); POST /api/cash-control/physical-count (:4046); GET|PUT /api/cash-control/bag-opening-override (:4837/:4853 — ajuste solo owner con auditoría); GET|PUT /api/cash-control/admin-salary (:4894/:4910); GET /api/cash-",
  "anchor": "mod-cash"
 },
 {
  "page": "state.html",
  "title": "Módulo: Admin-periods / Banquero / Bonos / Precios",
  "text": "Endpoints: GET /api/admin-periods/preview (:245, requireAdmin); POST /api/admin-periods/close (:262); GET /api/admin-periods (:288); GET /api/admin-periods/overlap-check (:317); POST /api/admin-periods/:id/request-payment (:333, requireAdmin); POST /api/admin-periods/:id/pay (:392, requireOwner — MN",
  "anchor": "mod-admin-periods"
 },
 {
  "page": "state.html",
  "title": "Módulo: Análisis / Sistema / Multi-empresa / Nexus",
  "text": "Endpoints: GET /api/analysis; GET /api/dashboard/stats; GET /api/notifications (:3322) · PUT /api/notifications/:id/read · /read-all; GET|POST /api/logs; GET|PUT /api/settings; GET /api/health; GET|POST /api/backup/* + selective-reset (:11104) + factory-reset (:11289, respeta flag once-only); GET /a",
  "anchor": "mod-sistema"
 },
 {
  "page": "state.html",
  "title": "Módulo: Arquitectura Offline (transversal)",
  "text": "Endpoints: . Tablas SQLite: . Offline: IndexedDB mch_local_db (DB_VERSION=3) — 9 stores: products, pending_sales, pending_transfers, nexus_nodes, users, meta, pending_returns, pending_expenses, expense_types; autoSyncEngine.js (348 líneas) — performFullSync (:40): sube ventas/traslados/gastos, flush",
  "anchor": "mod-offline"
 },
 {
  "page": "state.html",
  "title": "Backend — composición",
  "text": "server/index.js ~11.5k líneas + módulos externos montados al final: entry_docs.js (:11471), routes_prices_bulk (:11496), routes_admin_period (:11499), routes_cash_ledger (:11502), routes_bonuses (:11505), routes_banker (:11508); /uploads estático. Middleware: authenticate (:~370), checkAdmin (:373),",
  "anchor": ""
 },
 {
  "page": "state.html",
  "title": "Conteos del sistema",
  "text": "{\"backendLines\":\"~11.5k líneas en server/index.js + 6 módulos externos\",\"dbFile\":\"server/inventory.db (SQLite)\",\"frontendPages\":\"25 archivos de página en client/src/pages\",\"ports\":\"Backend :3002 · Frontend Vite :5173\",\"source\":\"_mat_endpoints_by_module.md · _mat_notes.md\"}",
  "anchor": ""
 },
 {
  "page": "rules.html",
  "title": "Regla (Sesiones y caja)",
  "text": "La sesión es UN día de trabajo: dura menos de un día, nunca más. Medianoche = corte. Auto-cierre programado a 00:00:05 para no competir con el borde; sesiones abiertas pasan a revisión automática con nota \"Auto-cierre medianoche\" (index.js:9070, :8987-9053). [Fuente: _mat_reglas_negocio.md · index.j",
  "anchor": "regla-sesiones-y-caja-0"
 },
 {
  "page": "rules.html",
  "title": "Regla (Sesiones y caja)",
  "text": "El Efectivo Total en Caja es un valor CALCULADO — jamás editable. [Fuente: MASTER_TASKLIST.md §REGLAS · _mat_reglas_negocio.md]",
  "anchor": "regla-sesiones-y-caja-1"
 },
 {
  "page": "rules.html",
  "title": "Regla (Sesiones y caja)",
  "text": "El destino del efectivo al cerrar es binario: entregar TODO al admin O dejar TODO de fondo. [Fuente: MASTER_TASKLIST.md §REGLAS]",
  "anchor": "regla-sesiones-y-caja-2"
 },
 {
  "page": "rules.html",
  "title": "Regla (Sesiones y caja)",
  "text": "El fondo dejado se hereda automáticamente a la próxima apertura de esa sede y se acepta implícitamente (no reversible). [Fuente: MASTER_TASKLIST.md §REGLAS]",
  "anchor": "regla-sesiones-y-caja-3"
 },
 {
  "page": "rules.html",
  "title": "Regla (Sesiones y caja)",
  "text": "Las inyecciones de efectivo y el fondo inicial son parte de la caja; salen de ella al usarse (gasto/divisa/devolución). [Fuente: MASTER_TASKLIST.md §REGLAS]",
  "anchor": "regla-sesiones-y-caja-4"
 },
 {
  "page": "rules.html",
  "title": "Regla (Sesiones y caja)",
  "text": "Sesiones abiertas = dinero circulante: NO entra al saldo final hasta cierre + aprobación admin. [Fuente: MASTER_TASKLIST.md §REGLAS]",
  "anchor": "regla-sesiones-y-caja-5"
 },
 {
  "page": "rules.html",
  "title": "Regla (Sesiones y caja)",
  "text": "Disponible = fondo inicial + inyecciones + ventas efectivo − gastos − devoluciones − compras de divisas (regla de oro del arqueo). [Fuente: DIVISAS_KANBAN.md (fix post-deploy 17:08)]",
  "anchor": "regla-sesiones-y-caja-6"
 },
 {
  "page": "rules.html",
  "title": "Regla (Sesiones y caja)",
  "text": "Saldo inicial de bolsa auto-heredado del ledger con ajuste ± SOLO Dueño (bag-opening-override con set_by/set_at/note auditados). [Fuente: cd1ec38 · _mat_reglas_negocio.md]",
  "anchor": "regla-sesiones-y-caja-7"
 },
 {
  "page": "rules.html",
  "title": "Regla (Dinero y divisas)",
  "text": "Las compras de divisas descuentan de la caja en el momento, y son GLOBAL (no por negocio). [Fuente: MASTER_TASKLIST.md §REGLAS · MASTER_TASKLIST (EXCEL-02)]",
  "anchor": "regla-dinero-y-divisas-0"
 },
 {
  "page": "rules.html",
  "title": "Regla (Dinero y divisas)",
  "text": "Tasa USD: settings RATE_USD_MN default 550 (index.js:9226, 9312, seed :10214). Usada en conversión de pagos admin en USD (descuenta de caja USD, no MN) y en análisis. En producción llegó a fijarse 750. [Fuente: _mat_reglas_negocio.md · DIVISAS_KANBAN.md]",
  "anchor": "regla-dinero-y-divisas-1"
 },
 {
  "page": "rules.html",
  "title": "Regla (Dinero y divisas)",
  "text": "BANKER_THRESHOLD default 1000 (routes_banker.js:91): cuando el saldo USD de bolsa ≥ umbral, should_deliver=true y se muestra aviso; entrega solo DUEÑO, transaccional, valida monto ≤ USD disponible. [Fuente: _mat_reglas_negocio.md · routes_banker.js:91]",
  "anchor": "regla-dinero-y-divisas-2"
 },
 {
  "page": "rules.html",
  "title": "Regla (Salarios y pagos)",
  "text": "Comisión/salario vendedor: 5% de la ganancia real (totalProfit * 0.05 — index.js:2379, 2677, 3467, 9015, 10502). Variante /api/wages/diff: 5% de las VENTAS del corte — index.js:3164-3166. [Fuente: _mat_reglas_negocio.md · MASTER_TASKLIST §REGLAS]",
  "anchor": "regla-salarios-y-pagos-0"
 },
 {
  "page": "rules.html",
  "title": "Regla (Salarios y pagos)",
  "text": "Redondeo a centenas (±100): pago final de cierre roundedCash = Math.round(deliveredCash/100)*100 (index.js:2504-2508); pago admin Math.round(amt/100)*100 antes de convertir (index.js:4922-4923). [Fuente: _mat_reglas_negocio.md (SES-04)]",
  "anchor": "regla-salarios-y-pagos-1"
 },
 {
  "page": "rules.html",
  "title": "Regla (Salarios y pagos)",
  "text": "source de wage_payments: \"session_close\" (pago al aprobar cierre, index.js:2447-2458) vs \"admin_period\" (pago de período admin, EXCEL-09, usado por overlap-check :4232-4241). El overlap NO bloquea, solo informa (decisión del dueño). [Fuente: _mat_reglas_negocio.md · MASTER_TASKLIST (EXCEL-08)]",
  "anchor": "regla-salarios-y-pagos-2"
 },
 {
  "page": "rules.html",
  "title": "Regla (Salarios y pagos)",
  "text": "Bonus thresholds (EXCEL-12, routes_bonuses.js:51-54): SELLER_BONUS_THRESHOLD=30000 CUP ventas/día → 1000; ADMIN_BONUS_THRESHOLD=40000 salario acumulado/mes → 5000. Configurables en settings; hook post-venta + verificación al abrir la app. [Fuente: _mat_reglas_negocio.md · routes_bonuses.js:51-54]",
  "anchor": "regla-salarios-y-pagos-3"
 },
 {
  "page": "rules.html",
  "title": "Regla (Precios y catálogo)",
  "text": "Precios masivos (routes_prices_bulk.js:11): mínimo y múltiplo de 100 OBLIGATORIO — Math.max(100, Math.round(n/100)*100); lote transaccional idempotente por batch_id. [Fuente: _mat_reglas_negocio.md · routes_prices_bulk.js:11]",
  "anchor": "regla-precios-y-cat-logo-0"
 },
 {
  "page": "rules.html",
  "title": "Regla (Precios y catálogo)",
  "text": "source de entry_docs: TEXT DEFAULT \"legacy\" (entry_docs.js:13); importador idempotente legacy_ref con índice único parcial (import_legacy_entradas.js:59-74). Las entradas legacy no tocan stock; las crm sí. [Fuente: _mat_reglas_negocio.md · MASTER_TASKLIST (ENTR-01..05)]",
  "anchor": "regla-precios-y-cat-logo-1"
 },
 {
  "page": "rules.html",
  "title": "Regla (Precios y catálogo)",
  "text": "Etiquetas: fallback \"Misceláneas\"; filtro ?tag= en /api/products (EXCEL-04). [Fuente: MASTER_TASKLIST (EXCEL-04)]",
  "anchor": "regla-precios-y-cat-logo-2"
 },
 {
  "page": "rules.html",
  "title": "Regla (Negocios y sedes)",
  "text": "Business MCH vs M&R (Fase A): BUSINESS_VALUES=[\"MCH\",\"M&R\"] (index.js:91). Mapa sede→negocio: mch1/mch2/alm→MCH; mr1/mr2/alm_mr→M&R (businessOfInventory :100). Migración idempotente agrega columna business a inventories y cash_physical_counts (default MCH). Cada bolsa de Control de Efectivo es por n",
  "anchor": "regla-negocios-y-sedes-0"
 },
 {
  "page": "rules.html",
  "title": "Regla (Negocios y sedes)",
  "text": "NO existe DELETE /api/companies — prohibido (index.js:8756). [Fuente: _mat_reglas_negocio.md · index.js:8756]",
  "anchor": "regla-negocios-y-sedes-1"
 },
 {
  "page": "rules.html",
  "title": "Regla (Negocios y sedes)",
  "text": "Puente Nexus ↔ empresas (14-sep, fc34d41/80b260a): nodo empresa en Nexus crea empresa real + business propio; bidireccional con selector de empresas/inventarios. [Fuente: git log 80b260a, fc34d41]",
  "anchor": "regla-negocios-y-sedes-2"
 },
 {
  "page": "rules.html",
  "title": "Regla (Negocios y sedes)",
  "text": "Jerarquía: Dueño→Empresa→Almacén→POS→Vendedor. El vendedor elige 1 POS al login y vende solo ahí; el almacén no vende (almacén bloquea POS; historial de ventas no aplica al almacén). [Fuente: mch_crm_historial_recuperado.md · _mat_problemas_resueltos.md (17/08)]",
  "anchor": "regla-negocios-y-sedes-3"
 },
 {
  "page": "rules.html",
  "title": "Regla (Negocios y sedes)",
  "text": "Solo los kioscos son punto de venta; almacenes cuelgan directos de empresa en Nexus (e75fc65). [Fuente: git log e75fc65]",
  "anchor": "regla-negocios-y-sedes-4"
 },
 {
  "page": "rules.html",
  "title": "Regla (Roles y permisos)",
  "text": "Roles: owner (dueño) > admin > seller. checkAdmin/requireAdmin (:373/:387) para gestión; requireEditor (:394) para editor de contenido; requireOwner solo en pago admin-period y entregas al banquero. [Fuente: _mat_reglas_negocio.md · _mat_endpoints_by_module.md]",
  "anchor": "regla-roles-y-permisos-0"
 },
 {
  "page": "rules.html",
  "title": "Regla (Roles y permisos)",
  "text": "Seller: ve POS, sus salarios (my-summary), historiales de venta/mermas/traslados; NO ve gestión de usuarios, cierres de período, banquero, salarios ajenos ni divisas. [Fuente: _mat_reglas_negocio.md]",
  "anchor": "regla-roles-y-permisos-1"
 },
 {
  "page": "rules.html",
  "title": "Regla (Roles y permisos)",
  "text": "Todo lo del admin (cierre, entregas de divisas, solicitud de pago) visible SOLO para admin y dueño. La ventana del vendedor está hecha y funcional — no tocar por ahora. [Fuente: MASTER_TASKLIST.md (PERMISOS)]",
  "anchor": "regla-roles-y-permisos-2"
 },
 {
  "page": "rules.html",
  "title": "Regla (Roles y permisos)",
  "text": "AuthGuard (App.jsx:33-46): permite entrar sin token si navigator.onLine=false y existe rol cacheado mch_current_role. [Fuente: _mat_offline_stores.md]",
  "anchor": "regla-roles-y-permisos-3"
 },
 {
  "page": "rules.html",
  "title": "Regla (Operación e infraestructura)",
  "text": "BD activa: server/inventory.db. Backend: server/index.js (puerto 3002). Frontend: Vite 5173. [Fuente: MASTER_TASKLIST.md §NOTAS TÉCNICAS · _mat_notes.md]",
  "anchor": "regla-operaci-n-e-infraestructura-0"
 },
 {
  "page": "rules.html",
  "title": "Regla (Operación e infraestructura)",
  "text": "Migraciones de columnas: PRAGMA table_info + ALTER TABLE idempotente en arranque del server. [Fuente: MASTER_TASKLIST.md §NOTAS TÉCNICAS]",
  "anchor": "regla-operaci-n-e-infraestructura-1"
 },
 {
  "page": "rules.html",
  "title": "Regla (Operación e infraestructura)",
  "text": "hermes verify debe usarse con --skip-start (phase start sin teardown); runtime boot = arrancar server + poll /api/health. [Fuente: MASTER_TASKLIST.md §NOTAS TÉCNICAS · _mat_notes.md]",
  "anchor": "regla-operaci-n-e-infraestructura-2"
 },
 {
  "page": "rules.html",
  "title": "Regla (Operación e infraestructura)",
  "text": "Al detectar internet se sincroniza automáticamente \"sí o sí\"; el botón manual es solo complementario. [Fuente: _mat_problemas_resueltos.md (28/08)]",
  "anchor": "regla-operaci-n-e-infraestructura-3"
 },
 {
  "page": "rules.html",
  "title": "Regla (Operación e infraestructura)",
  "text": "El factory-reset respeta el flag once-only y borra los settings operativos (admin_salary_opening_*) para evitar egresos fantasma post-reset; el reset también borra empresas. [Fuente: f91792b, 7963128 · _mat_problemas_resueltos.md (10-11/09)]",
  "anchor": "regla-operaci-n-e-infraestructura-4"
 },
 {
  "page": "rules.html",
  "title": "Regla (Operación e infraestructura)",
  "text": "Origen de datos históricos legacy (D:\\J work\\Inventarios\\Entradas): SOLO LECTURA, nunca tocar. [Fuente: mch_crm_historial_recuperado.md (tema 7) · MASTER_TASKLIST (ENTR)]",
  "anchor": "regla-operaci-n-e-infraestructura-5"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] DEV-06: Auditoría de devoluciones",
  "text": "Ticket pendiente en sesión para aprobación/rechazo de Dueño/Admin en el arqueo. VERIFICADO 11/09 (merge b68c342): PendingReturnsAudit dentro del CloseSessionModal. (módulo: Devoluciones, prioridad: —) [Fuente: _mat_pendientes_no_hechos.md · MASTER_TASKLIST.md (DEV-06 [x]) · git b68c342]",
  "anchor": "pend-DEV-06"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] SES-02: Salario vendedor en el cierre (acumulado + checkbox cobro)",
  "text": "WageRequestsPanel existe y está integrado; salario vendedor en CloseSessionModal (merge 01764ca). (módulo: Cierre/Salarios, prioridad: —) [Fuente: _mat_pendientes_no_hechos.md · MASTER_TASKLIST.md (SES-02 [x]) · git 7ae66b5, 01764ca]",
  "anchor": "pend-SES-02"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] SES-03: Liquidación del salario desde el efectivo del turno",
  "text": "Settled vs deferred verificado E2E (venta 400 → wage 20 → efectivo 480). (módulo: Cierre/Salarios, prioridad: —) [Fuente: MASTER_TASKLIST.md (SES-03 [x]) · git 7ae66b5]",
  "anchor": "pend-SES-03"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] SES-04: Redondeo a centenas ±$100 + desglose de pago por administración",
  "text": "Fusionado (merge 15a41dd, commit b69caac); el bloque EXCEL-01 ya lo incluía y quedó cerrado. (módulo: Cierre/Salarios, prioridad: —) [Fuente: _mat_pendientes_no_hechos.md · MASTER_TASKLIST.md (SES-04 [x]) · git b69caac]",
  "anchor": "pend-SES-04"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] CASH-MONEDA: Control de Efectivo definitivo por moneda (MN/USD/EUR/Transferencias)",
  "text": "Parcial → completado: Fase A backend (77748af) + control por moneda 4 bolsas (6dccf1b) + saldo heredado + ajuste solo Dueño (cd1ec38). Faltan las hojas 2 y 3 \"extra\" del Excel de Yoe (diferidas por decisión expresa). (módulo: Cash-control, prioridad: —) [Fuente: _mat_pendientes_no_hechos.md · MASTER",
  "anchor": "pend-CASH-MONEDA"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] EXP-01: Gastos offline (IndexedDB)",
  "text": "Stores pending_expenses + expense_types; sync en autoSyncEngine (merge b68c342). (módulo: Gastos, prioridad: —) [Fuente: _mat_pendientes_no_hechos.md · MASTER_TASKLIST.md (EXP-01 [x]) · git b68c342]",
  "anchor": "pend-EXP-01"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] EXP-02: Gastos con pago híbrido efectivo/transferencia/mixto",
  "text": "Columnas payment_method/amount_cash/amount_transfer + ExpenseModal híbrido (merge b68c342). (módulo: Gastos, prioridad: —) [Fuente: MASTER_TASKLIST.md (EXP-02 [x]) · git b68c342]",
  "anchor": "pend-EXP-02"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] UI-01: Indicador móvil de conexión WiFi en el header",
  "text": "ConnectionIndicator.jsx + useConnectionStatus.js en header (merge c3dbad6). (módulo: UI, prioridad: —) [Fuente: MASTER_TASKLIST.md (UI-01 [x]) · git ab7ce00]",
  "anchor": "pend-UI-01"
 },
 {
  "page": "pending.html",
  "title": "[HECHO] UI-02: Notificaciones con deep linking",
  "text": "Clic en notificación navega al evento y marca leída (merge c3dbad6). (módulo: UI, prioridad: —) [Fuente: MASTER_TASKLIST.md (UI-02 [x]) · git ab7ce00]",
  "anchor": "pend-UI-02"
 },
 {
  "page": "pending.html",
  "title": "[BLOQUEADO] FECHA-ORIGEN: Origen de fecha configurable (server/internet/dispositivo)",
  "text": "Único pendiente técnico estructural. En espera de VPS. (módulo: Infraestructura, prioridad: media) [Fuente: _mat_pendientes_no_hechos.md · MASTER_TASKLIST.md (pendiente 1)]",
  "anchor": "pend-FECHA-ORIGEN"
 },
 {
  "page": "pending.html",
  "title": "[PAUSADO] EXCEL-H2-H3: 2ª parte del backlog EXCEL (Hoja 2 \"Control de Efectivo\" y Hoja 3 \"Resumen y Análisis\" restante)",
  "text": "NO implementada aún por decisión expresa de Yoe: \"primero absorbe y organiza; viene otro audio con más detalle\". Hoja 3 ya está mayormente cubierta por /analisis. (módulo: Excel, prioridad: según Yoe) [Fuente: _mat_pendientes_no_hechos.md · MASTER_TASKLIST.md (nota Yoe)]",
  "anchor": "pend-EXCEL-H2-H3"
 },
 {
  "page": "pending.html",
  "title": "[PAUSADO] WAIS-PARSER: Parser de mensajes de WhatsApp de Yaisel (control de efectivo diario)",
  "text": "Explícitamente pausado por Yoe: \"Lo del parser de mensajes WhatsApp de Yaisel no lo haremos por ahora\". Retomable vía mini-app Telegram o /control-efectivo del CRM. (módulo: Integraciones, prioridad: —) [Fuente: _mat_pendientes_no_hechos.md]",
  "anchor": "pend-WAIS-PARSER"
 },
 {
  "page": "pending.html",
  "title": "[PENDIENTE] UI-ANALISIS: Rediseño completo de /análisis con gráficos (boceto aprobado vía Codex)",
  "text": "Implementación iniciada (P&L on-the-fly a85a9ed) pero sin cerrar al 13-14/09; corresponde con EXCEL-14. (módulo: Análisis, prioridad: media) [Fuente: _mat_pendientes_no_hechos.md · MASTER_TASKLIST.md (EXCEL-14)]",
  "anchor": "pend-UI-ANALISIS"
 },
 {
  "page": "pending.html",
  "title": "[PENDIENTE] DNI-SEGURIDAD: Seguridad de los documentos de identidad (DNI frente/dorso) subidos de usuarios",
  "text": "Yoe: \"eso tenemos que verlo después\". (módulo: Seguridad, prioridad: baja) [Fuente: _mat_pendientes_no_hechos.md]",
  "anchor": "pend-DNI-SEGURIDAD"
 },
 {
  "page": "pending.html",
  "title": "[PENDIENTE] NEXUS-POS: Posiciones de nodos del Nexus guardadas por dispositivo",
  "text": "Pedido el 28/08; estado no confirmado como terminado. (módulo: Nexus, prioridad: baja) [Fuente: _mat_pendientes_no_hechos.md]",
  "anchor": "pend-NEXUS-POS"
 },
 {
  "page": "pending.html",
  "title": "[PAUSADO] TG-REPORTE: Reproductor/formateador del reporte diario de cierre en Telegram",
  "text": "Yoe: \"la idea que tenía era otra… lo dejamos para después, lo seguimos desarrollando después\". (módulo: Integraciones, prioridad: —) [Fuente: _mat_pendientes_no_hechos.md]",
  "anchor": "pend-TG-REPORTE"
 },
 {
  "page": "pending.html",
  "title": "[PENDIENTE] EXCEL-13: Notificaciones mejoradas (rediseño de la campanita)",
  "text": "La campanita con punto rojo actual es muy floja; rediseñar. Prioridad media, después del sonido de gamificación. (módulo: Excel, prioridad: media) [Fuente: MASTER_TASKLIST.md (EXCEL-13 [ ])]",
  "anchor": "pend-EXCEL-13"
 },
 {
  "page": "pending.html",
  "title": "[PENDIENTE] EXCEL-14: Rediseño visual de Análisis (boceto GPT)",
  "text": "El diseño actual no coincide con la imagen/boceto aprobado (hecho por GPT). Trabajar más adelante: estadísticas más atractivas visualmente. (módulo: Excel, prioridad: media) [Fuente: MASTER_TASKLIST.md (EXCEL-14 [ ])]",
  "anchor": "pend-EXCEL-14"
 },
 {
  "page": "pending.html",
  "title": "[PENDIENTE] BONUS-SONIDO: Sonido de gamificación — elección de sonidos por Yoe",
  "text": "BonusCelebration usa beep Web Audio; falta que Yoe elija los sonidos definitivos. (módulo: Gamificación, prioridad: baja) [Fuente: mch_crm_historial_recuperado.md (tema 8)]",
  "anchor": "pend-BONUS-SONIDO"
 },
 {
  "page": "pending.html",
  "title": "[PENDIENTE] HOJA3-COMP: Comparación Hoja 3 del Excel ↔ Análisis del CRM",
  "text": "Si al comparar aparece algo del Excel que falte, agregarlo. NO implementar nada aún — registro del chat. (módulo: Análisis, prioridad: baja) [Fuente: mch_crm_historial_recuperado.md (tema 8) · MASTER_TASKLIST.md (nota Yoe)]",
  "anchor": "pend-HOJA3-COMP"
 },
 {
  "page": "pending.html",
  "title": "[PAUSADO] MULTIEMPRESA-AMP: Multi-empresa ampliada (diseño aprobado)",
  "text": "Diseñada y aprobada pero NO implementar aún (decisión expresa). (módulo: Arquitectura, prioridad: —) [Fuente: mch_crm_historial_recuperado.md (tema 10)]",
  "anchor": "pend-MULTIEMPRESA-AMP"
 },
 {
  "page": "pending.html",
  "title": "[PENDIENTE] PERMISOS-VENTANA: Verificación de la ventana del vendedor (intocable)",
  "text": "La ventana del vendedor ya está hecha y funcional — no tocar por ahora; pendiente verificación formal. (módulo: Permisos, prioridad: baja) [Fuente: mch_crm_historial_recuperado.md (tema 5) · MASTER_TASKLIST.md (PERMISOS)]",
  "anchor": "pend-PERMISOS-VENTANA"
 },
 {
  "page": "visuals.html",
  "title": "QA 10/09: Egresos fantasma tras el reset: −3.500 MCH / −2.100 M&R en Control de Efectivo c",
  "text": "Egresos fantasma tras el reset: −3.500 MCH / −2.100 M&R en Control de Efectivo con la DB vacía. Solución: Causa raíz: admin_salary_opening_* en settings sobrevivía al reset de fábrica y el endpoint lo re-inyectaba como egreso. El reset ahora borra esos settings (dato operativo); settings generales p",
  "anchor": "qa-0"
 },
 {
  "page": "visuals.html",
  "title": "QA 28/08: Ventas y traslados offline no aparecían en historial ni en cierre; \"error de sin",
  "text": "Ventas y traslados offline no aparecían en historial ni en cierre; \"error de sincronización: algunas operaciones no pueden subirse\" en tableta (ids offline_6_…). Solución: Depurado por USB (\"dale caña\" por ADB) y consolidado el autoSyncEngine. Yoe exigió que el fallback de caché funcione en todas la",
  "anchor": "qa-1"
 },
 {
  "page": "visuals.html",
  "title": "QA 11/09: Sincronización manual obligatoria: al detectar internet debía sincronizarse \"aut",
  "text": "Sincronización manual obligatoria: al detectar internet debía sincronizarse \"automáticamente sí o sí\". Solución: Sync automático en evento online/visibility/focus + polling adaptativo (6s con pendientes / 20s idle); el botón quedó solo como complementario manual. [Fuente: _mat_problemas_resueltos.md",
  "anchor": "qa-2"
 },
 {
  "page": "visuals.html",
  "title": "QA 17/08: El almacén no vende pero le aparecía historial de ventas; la limpieza modular no",
  "text": "El almacén no vende pero le aparecía historial de ventas; la limpieza modular no cerraba popup ni confirmaba borrado. Solución: Quitado historial de ventas del almacén + popup de confirmación post-limpieza. [Fuente: _mat_problemas_resueltos.md]",
  "anchor": "qa-3"
 },
 {
  "page": "visuals.html",
  "title": "QA 17/08: Ventas importadas salían en 0 y crash de HistorySalesPage (TypeError: Cannot rea",
  "text": "Ventas importadas salían en 0 y crash de HistorySalesPage (TypeError: Cannot read properties of undefined (reading \"icon\")) al importar CSVs. Solución: Investigado y corregido el importador .mnx usando transaccion_item×item para precios reales. [Fuente: _mat_problemas_resueltos.md]",
  "anchor": "qa-4"
 },
 {
  "page": "visuals.html",
  "title": "QA 17/08: Importador .mnx importaba todo sin dejar elegir inventario/historiales.",
  "text": "Importador .mnx importaba todo sin dejar elegir inventario/historiales. Solución: Construido el Centro de Importación con selector por inventario; el 11/09 se agregó empresa destino y tipo almacén/punto de venta. [Fuente: _mat_problemas_resueltos.md · git eead245, bcc05b2]",
  "anchor": "qa-5"
 },
 {
  "page": "visuals.html",
  "title": "QA 18/08: MIS CH. 1 no aparecía para importar (no salía en la lista de sobreescritura del ",
  "text": "MIS CH. 1 no aparecía para importar (no salía en la lista de sobreescritura del backup). Solución: Corregido el mapeo de sedes. [Fuente: _mat_problemas_resueltos.md]",
  "anchor": "qa-6"
 },
 {
  "page": "visuals.html",
  "title": "QA 20-28/08: Nexus Node: canvas mal encuadrado y crashes (connectNodes is not a function, typ",
  "text": "Nexus Node: canvas mal encuadrado y crashes (connectNodes is not a function, typeConfig is not defined, zoom pegado al logo). Solución: Reencuadre automático al entrar, función de conexión restaurada, posición de nodos persistida. [Fuente: _mat_problemas_resueltos.md · git 93f2635, 2f1a787]",
  "anchor": "qa-7"
 },
 {
  "page": "visuals.html",
  "title": "QA 28/08: Roles inconsistentes: cambiar rol en Usuarios no se reflejaba en el header ni en",
  "text": "Roles inconsistentes: cambiar rol en Usuarios no se reflejaba en el header ni en Nexus. Solución: Unificada la sincronía de rol en tiempo real entre Usuarios, header y Nexus. [Fuente: _mat_problemas_resueltos.md]",
  "anchor": "qa-8"
 },
 {
  "page": "visuals.html",
  "title": "QA 05/09: Tablet offline desinstalada (PWA vieja).",
  "text": "Tablet offline desinstalada (PWA vieja). Solución: Desinstalar y reinstalar la PWA desde el navegador. [Fuente: _mat_problemas_resueltos.md]",
  "anchor": "qa-9"
 },
 {
  "page": "visuals.html",
  "title": "QA 03/09: Fondo fantasma en POS: aparecía efectivo de fondo sin haberlo registrado.",
  "text": "Fondo fantasma en POS: aparecía efectivo de fondo sin haberlo registrado. Solución: El fondo/inyección se registra explícitamente en el ticket de sesión. [Fuente: _mat_problemas_resueltos.md · git ba0de99]",
  "anchor": "qa-10"
 },
 {
  "page": "visuals.html",
  "title": "QA 03/09: Time-outs en móvil vía Tailscale (\"timeout of 3000ms exceeded\") al actualizar en",
  "text": "Time-outs en móvil vía Tailscale (\"timeout of 3000ms exceeded\") al actualizar en OnePlus 12. Solución: Investigado como latencia del túnel/backend, con mejora de tiempos de carga offline. [Fuente: _mat_problemas_resueltos.md]",
  "anchor": "qa-11"
 },
 {
  "page": "visuals.html",
  "title": "QA 07-10/09: Excel mensual: celdas amarillas editables vs fórmulas protegidas, #VALUE! en fil",
  "text": "Excel mensual: celdas amarillas editables vs fórmulas protegidas, #VALUE! en filas vacías, #REF! de la columna Rosita, #DIV/0! por rangos sin datos, salario \"total pagado\" sin calcular; en un caso la equivocada era la administradora (dato mal cargado). Solución: Diagnóstico caso por caso, bloqueo to",
  "anchor": "qa-12"
 },
 {
  "page": "visuals.html",
  "title": "QA 11/09: Importación sin empresa destino: tras reset, importar .mnx dejaba los datos \"flo",
  "text": "Importación sin empresa destino: tras reset, importar .mnx dejaba los datos \"flotando\". También error \"Too many parameter values were provided\". Solución: Selección de empresa destino y tipo de inventario (almacén o POS) obligatorias; insertInventory acepta company_id (7 placeholders). [Fuente: _mat",
  "anchor": "qa-13"
 },
 {
  "page": "visuals.html",
  "title": "QA 11/09: El reset no borraba empresas (\"si yo doy reset tienen que borrarse las empresas\"",
  "text": "El reset no borraba empresas (\"si yo doy reset tienen que borrarse las empresas\"). Solución: Reset extendido a empresas/sedes (reset = 0 empresas). [Fuente: _mat_problemas_resueltos.md · git 7963128]",
  "anchor": "qa-14"
 },
 {
  "page": "visuals.html",
  "title": "QA 11/09: Header responsive: botón Sincronizar y píldoras se cortaban en tablet.",
  "text": "Header responsive: botón Sincronizar y píldoras se cortaban en tablet. Solución: Patrón reutilizable HeaderActionButton + ellipsis de título. [Fuente: _mat_problemas_resueltos.md · git 7073ff3]",
  "anchor": "qa-15"
 },
 {
  "page": "visuals.html",
  "title": "QA 13/09: Caída de servidor durante los merges de los branches excel-* (la tableta mostrab",
  "text": "Caída de servidor durante los merges de los branches excel-* (la tableta mostraba \"sin conexión\"). Solución: Servidor reiniciado y verificado; merges completados a main. [Fuente: _mat_problemas_resueltos.md]",
  "anchor": "qa-16"
 },
 {
  "page": "visuals.html",
  "title": "QA 11/09: Verificación E2E integral del sistema.",
  "text": "Verificación E2E integral del sistema. Solución: QA E2E 18/18 PASS, 0 FAIL, 0 pageerrors (25 HTTP 200, restock OK, redondeo SES-04 verificado: 660→700 +40). [Fuente: qa/REPORT_qa_final_20260911.md · qa/qa_verify_rerun.log]",
  "anchor": "qa-17"
 },
 {
  "page": "visuals.html",
  "title": "QA 13/09: Validación de las entradas históricas del almacén (ENTR-04).",
  "text": "Validación de las entradas históricas del almacén (ENTR-04). Solución: E2E de API entry-docs: validación de ventas, ajuste de stock y CRUD — 12/12 PASS; E2E dinámico detecta producto/inventario de prueba y valida deltas. [Fuente: qa/INFORME_entradas_historico.md · git d712c3d, ad467fb]",
  "anchor": "qa-18"
 },
 {
  "page": "visuals.html",
  "title": "Antes/Ahora: Documentación",
  "text": "Antes: 3 HTML contradictorios (index, Atlas, Evolución); Pendientes ya resueltos mezclados con abiertos; Fase 14-sep (fc34d41) sin documentar; EXCEL-03/05/06 y EXCEL-07/08/09 ambiguos en la web. Ahora: Una única web oficial multipágina (este hub); Estado, reglas y pendientes separados y con source; ",
  "anchor": "ba-0"
 },
 {
  "page": "visuals.html",
  "title": "Antes/Ahora: Control de Efectivo",
  "text": "Antes: Egresos fantasma tras reset (−3.500 MCH / −2.100 M&R); Saldos de bolsas sin historial ni ajuste; Una sola bolsa global. Ahora: Reset borra settings operativos; cash-control verificado 0/0/0; Ledger cronológico por bolsa/moneda/mes (EXCEL-11) + ajuste solo Dueño (cd1ec38); Bolsas por negocio M",
  "anchor": "ba-1"
 },
 {
  "page": "visuals.html",
  "title": "Antes/Ahora: Períodos del admin",
  "text": "Antes: Cierre y pago del admin inexistentes (solo dictados por audio); Sin validación de solapes. Ahora: /admin/periodos: preview, cerrar, overlap-check, pago con SwipeToConfirm en MN/USD (EXCEL-07/08/09, 13/09); El overlap NO bloquea, solo informa (decisión del dueño). [Fuente: MASTER_TASKLIST.md (",
  "anchor": "ba-2"
 },
 {
  "page": "visuals.html",
  "title": "Antes/Ahora: Offline",
  "text": "Antes: Ventas/traslados offline perdidos (\"no pueden subirse\"); Sync solo manual. Ahora: autoSyncEngine: sync automático sí o sí al detectar internet (polling adaptativo 6s/20s); 9 stores IndexedDB + reconciliación delta que purga fantasmas (f568528). [Fuente: _mat_problemas_resueltos.md · git f5685",
  "anchor": "ba-3"
 },
 {
  "page": "visuals.html",
  "title": "Antes/Ahora: Multi-empresa",
  "text": "Antes: Una empresa implícita; importación sin destino; Nexus desconectado de companies. Ahora: MCH vs M&R (business en inventories/cash_physical_counts); Importación exige empresa + tipo almacén/POS; reset borra empresas; Puente bidireccional Nexus ↔ empresas (fc34d41, empresa \"Leo\" id=2). [Fuente: ",
  "anchor": "ba-4"
 },
 {
  "page": "visuals.html",
  "title": "Arquitectura — Frontend",
  "text": "React + Vite (client/), 25 páginas, PWA con workbox (CacheFirst html/images, navigateFallback), IndexedDB mch_local_db (DB_VERSION=3, 9 stores), autoSyncEngine (348 líneas, polling adaptativo). [Fuente: _mat_offline_stores.md · _mat_pages.md]",
  "anchor": "arquitectura"
 },
 {
  "page": "visuals.html",
  "title": "Arquitectura — Backend",
  "text": "Node/Express server/index.js (~11.5k líneas) + 6 módulos externos (entry_docs, prices_bulk, admin_period, cash_ledger, bonuses, banker). Middleware authenticate/checkAdmin/requireAdmin/requireEditor; requireOwner en admin-period y banker. Puerto 3002. [Fuente: _mat_endpoints_by_module.md · _mat_note",
  "anchor": "arquitectura"
 },
 {
  "page": "visuals.html",
  "title": "Arquitectura — Base de datos",
  "text": "SQLite server/inventory.db: ~30 tablas (POS, dinero, salarios, precios, Nexus, sistema). Migraciones idempotentes PRAGMA + ALTER TABLE en arranque. Saldo de bolsas calculado (no tabla). [Fuente: _mat_sqlite_tables.md · MASTER_TASKLIST §NOTAS]",
  "anchor": "arquitectura"
 },
 {
  "page": "visuals.html",
  "title": "Arquitectura — Offline / QR",
  "text": "Colas pending_sales/returns/expenses/transfers; sync automático al detectar internet; QR offline con badge ONLINE/OFFLINE impreso en ticket; AuthGuard permite acceso offline con rol cacheado. [Fuente: _mat_offline_stores.md]",
  "anchor": "arquitectura"
 },
 {
  "page": "visuals.html",
  "title": "Arquitectura — Migración legacy",
  "text": "Importador .mnx modular (replace/merge/create) con inspección previa, empresa destino obligatoria y tipo almacén/POS; entry_docs con source legacy/crm e idempotencia legacy_ref; centro de importación /admin/migracion. [Fuente: _mat_endpoints_by_module.md · git eead245, bcc05b2]",
  "anchor": "arquitectura"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Home / Análisis",
  "text": "Dashboard de análisis (AnalysisPage). (docs/assets: ../assets/00_home.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Tras el login",
  "text": "Vista inicial autenticada. (docs/assets: ../assets/01_after_login.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: POS",
  "text": "Punto de venta principal. (docs/assets: ../assets/pos.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: POS kiosco",
  "text": "Modo kiosco en sede de venta. (docs/assets: ../assets/pos_kiosco.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Carrito",
  "text": "Carrito del POS. (docs/assets: ../assets/pos_carrito.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Modal de cobro",
  "text": "Cobro con pago híbrido. (docs/assets: ../assets/pos_cobro_modal.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Modal de gastos",
  "text": "Gastos (EXP-01/02). (docs/assets: ../assets/pos_gastos_modal.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Devolución",
  "text": "Devolución con evidencia (DEV-04/06). (docs/assets: ../assets/pos_devolucion_modal.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Inyección de caja",
  "text": "Fondo inicial / inyecciones. (docs/assets: ../assets/pos_inyectar_modal.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Control de Efectivo",
  "text": "Bolsas por negocio/moneda + ledger (EXCEL-11). (docs/assets: ../assets/control_efectivo.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Inventario",
  "text": "Catálogo con etiquetas (EXCEL-04). (docs/assets: ../assets/inventario.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Traslados",
  "text": "Traslados entre sedes con QR. (docs/assets: ../assets/traslados.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Entradas (almacén)",
  "text": "Documentos de entrada (ENTR-01..05). (docs/assets: ../assets/entradas.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Usuarios",
  "text": "Roles owner/admin/seller. (docs/assets: ../assets/usuarios.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Configuración",
  "text": "Settings: tasas, bonus, tipos de gasto. (docs/assets: ../assets/configuracion.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Nexus",
  "text": "Canvas nodal (Dueño→Empresa→Almacén→POS). (docs/assets: ../assets/nexus.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Nexus Manager",
  "text": "Edición del grafo de empresas. (docs/assets: ../assets/nexus_manager.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Historial de ventas",
  "text": "Historial con detalle. (docs/assets: ../assets/historial_ventas.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Pantalla: Historial de salarios",
  "text": "wage_payments (EXCEL-01). (docs/assets: ../assets/historial_salarios.png)",
  "anchor": "galeria"
 },
 {
  "page": "visuals.html",
  "title": "Gráfico: Volumen de trabajo: commits por fase (421 commits totales)",
  "text": "Fase 0 · Génesis (dic25–ago26) = 214; Fase 1–2 · Base + offline (8–27 ago) = 9; Fase 3 · Sprints (28 ago–5 sep) = 5; Fase 3-bis/4 · Excel híbrido (6–11 sep) = 27; Fase 5 · G9 + ENTR + EXCEL (12–13 sep) = 159; Fase 6 · Empresas (14–16 sep) = 2 [Fuente: git log --oneline (D:\\mch_crm_full) — conteo por",
  "anchor": "chart-commits"
 },
 {
  "page": "visuals.html",
  "title": "Gráfico: Filas actuales por tabla clave (SQLite server/inventory.db)",
  "text": "sale_items = 28232; nexus_audit_log = 3861; purchase_items = 5270; sales = 2171; products = 1592; product_inventory = 620; losses = 459; purchases = 648; entry_doc_items = 246 [Fuente: _mat_sqlite_tables.md (PRAGMA read-only)]",
  "anchor": "chart-db"
 },
 {
  "page": "visuals.html",
  "title": "Gráfico: Pendientes por estado (clasificación actual)",
  "text": "HECHO = 9; PENDIENTE = 8; PAUSADO = 4; BLOQUEADO = 1 [Fuente: docs/web/js/data/pending.js (cruce contra _mat_pendientes_no_hechos.md + MASTER_TASKLIST)]",
  "anchor": "chart-pending"
 }
];
