/* data/rules.js — reglas de negocio vigentes, consolidadas y sin duplicados.
   Fuente: docs/_mat_reglas_negocio.md + MASTER_TASKLIST.md (§REGLAS DE NEGOCIO FIJAS)
   + DIVISAS_KANBAN.md (regla de oro del disponible). Cada regla con source.
   Sin ítems ya resueltos mezclados. */
window.HUB_DATA = window.HUB_DATA || {};
window.HUB_DATA.rules = [
  {
    group: 'Sesiones y caja',
    items: [
      { rule: 'La sesión es UN día de trabajo: dura menos de un día, nunca más. Medianoche = corte. Auto-cierre programado a 00:00:05 para no competir con el borde; sesiones abiertas pasan a revisión automática con nota "Auto-cierre medianoche" (index.js:9070, :8987-9053).', source: '_mat_reglas_negocio.md · index.js:9070' },
      { rule: 'El Efectivo Total en Caja es un valor CALCULADO — jamás editable.', source: 'MASTER_TASKLIST.md §REGLAS · _mat_reglas_negocio.md' },
      { rule: 'El destino del efectivo al cerrar es binario: entregar TODO al admin O dejar TODO de fondo.', source: 'MASTER_TASKLIST.md §REGLAS' },
      { rule: 'El fondo dejado se hereda automáticamente a la próxima apertura de esa sede y se acepta implícitamente (no reversible).', source: 'MASTER_TASKLIST.md §REGLAS' },
      { rule: 'Las inyecciones de efectivo y el fondo inicial son parte de la caja; salen de ella al usarse (gasto/divisa/devolución).', source: 'MASTER_TASKLIST.md §REGLAS' },
      { rule: 'Sesiones abiertas = dinero circulante: NO entra al saldo final hasta cierre + aprobación admin.', source: 'MASTER_TASKLIST.md §REGLAS' },
      { rule: 'Disponible = fondo inicial + inyecciones + ventas efectivo − gastos − devoluciones − compras de divisas (regla de oro del arqueo).', source: 'DIVISAS_KANBAN.md (fix post-deploy 17:08)' },
      { rule: 'Saldo inicial de bolsa auto-heredado del ledger con ajuste ± SOLO Dueño (bag-opening-override con set_by/set_at/note auditados).', source: 'cd1ec38 · _mat_reglas_negocio.md' }
    ]
  },
  {
    group: 'Dinero y divisas',
    items: [
      { rule: 'Las compras de divisas descuentan de la caja en el momento, y son GLOBAL (no por negocio).', source: 'MASTER_TASKLIST.md §REGLAS · MASTER_TASKLIST (EXCEL-02)' },
      { rule: 'Tasa USD: settings RATE_USD_MN default 550 (index.js:9226, 9312, seed :10214). Usada en conversión de pagos admin en USD (descuenta de caja USD, no MN) y en análisis. En producción llegó a fijarse 750.', source: '_mat_reglas_negocio.md · DIVISAS_KANBAN.md' },
      { rule: 'BANKER_THRESHOLD default 1000 (routes_banker.js:91): cuando el saldo USD de bolsa ≥ umbral, should_deliver=true y se muestra aviso; entrega solo DUEÑO, transaccional, valida monto ≤ USD disponible.', source: '_mat_reglas_negocio.md · routes_banker.js:91' }
    ]
  },
  {
    group: 'Salarios y pagos',
    items: [
      { rule: 'Comisión/salario vendedor: 5% de la ganancia real (totalProfit * 0.05 — index.js:2379, 2677, 3467, 9015, 10502). Variante /api/wages/diff: 5% de las VENTAS del corte — index.js:3164-3166.', source: '_mat_reglas_negocio.md · MASTER_TASKLIST §REGLAS' },
      { rule: 'Redondeo a centenas (±100): pago final de cierre roundedCash = Math.round(deliveredCash/100)*100 (index.js:2504-2508); pago admin Math.round(amt/100)*100 antes de convertir (index.js:4922-4923).', source: '_mat_reglas_negocio.md (SES-04)' },
      { rule: 'source de wage_payments: "session_close" (pago al aprobar cierre, index.js:2447-2458) vs "admin_period" (pago de período admin, EXCEL-09, usado por overlap-check :4232-4241). El overlap NO bloquea, solo informa (decisión del dueño).', source: '_mat_reglas_negocio.md · MASTER_TASKLIST (EXCEL-08)' },
      { rule: 'Bonus thresholds (EXCEL-12, routes_bonuses.js:51-54): SELLER_BONUS_THRESHOLD=30000 CUP ventas/día → 1000; ADMIN_BONUS_THRESHOLD=40000 salario acumulado/mes → 5000. Configurables en settings; hook post-venta + verificación al abrir la app.', source: '_mat_reglas_negocio.md · routes_bonuses.js:51-54' }
    ]
  },
  {
    group: 'Precios y catálogo',
    items: [
      { rule: 'Precios masivos (routes_prices_bulk.js:11): mínimo y múltiplo de 100 OBLIGATORIO — Math.max(100, Math.round(n/100)*100); lote transaccional idempotente por batch_id.', source: '_mat_reglas_negocio.md · routes_prices_bulk.js:11' },
      { rule: 'source de entry_docs: TEXT DEFAULT "legacy" (entry_docs.js:13); importador idempotente legacy_ref con índice único parcial (import_legacy_entradas.js:59-74). Las entradas legacy no tocan stock; las crm sí.', source: '_mat_reglas_negocio.md · MASTER_TASKLIST (ENTR-01..05)' },
      { rule: 'Etiquetas: fallback "Misceláneas"; filtro ?tag= en /api/products (EXCEL-04).', source: 'MASTER_TASKLIST (EXCEL-04)' }
    ]
  },
  {
    group: 'Negocios y sedes',
    items: [
      { rule: 'Business MCH vs M&R (Fase A): BUSINESS_VALUES=["MCH","M&R"] (index.js:91). Mapa sede→negocio: mch1/mch2/alm→MCH; mr1/mr2/alm_mr→M&R (businessOfInventory :100). Migración idempotente agrega columna business a inventories y cash_physical_counts (default MCH). Cada bolsa de Control de Efectivo es por negocio+moneda.', source: '_mat_reglas_negocio.md · index.js:91-122' },
      { rule: 'NO existe DELETE /api/companies — prohibido (index.js:8756).', source: '_mat_reglas_negocio.md · index.js:8756' },
      { rule: 'Puente Nexus ↔ empresas (14-sep, fc34d41/80b260a): nodo empresa en Nexus crea empresa real + business propio; bidireccional con selector de empresas/inventarios.', source: 'git log 80b260a, fc34d41' },
      { rule: 'Jerarquía: Dueño→Empresa→Almacén→POS→Vendedor. El vendedor elige 1 POS al login y vende solo ahí; el almacén no vende (almacén bloquea POS; historial de ventas no aplica al almacén).', source: 'mch_crm_historial_recuperado.md · _mat_problemas_resueltos.md (17/08)' },
      { rule: 'Solo los kioscos son punto de venta; almacenes cuelgan directos de empresa en Nexus (e75fc65).', source: 'git log e75fc65' }
    ]
  },
  {
    group: 'Roles y permisos',
    items: [
      { rule: 'Roles: owner (dueño) > admin > seller. checkAdmin/requireAdmin (:373/:387) para gestión; requireEditor (:394) para editor de contenido; requireOwner solo en pago admin-period y entregas al banquero.', source: '_mat_reglas_negocio.md · _mat_endpoints_by_module.md' },
      { rule: 'Seller: ve POS, sus salarios (my-summary), historiales de venta/mermas/traslados; NO ve gestión de usuarios, cierres de período, banquero, salarios ajenos ni divisas.', source: '_mat_reglas_negocio.md' },
      { rule: 'Todo lo del admin (cierre, entregas de divisas, solicitud de pago) visible SOLO para admin y dueño. La ventana del vendedor está hecha y funcional — no tocar por ahora.', source: 'MASTER_TASKLIST.md (PERMISOS)' },
      { rule: 'AuthGuard (App.jsx:33-46): permite entrar sin token si navigator.onLine=false y existe rol cacheado mch_current_role.', source: '_mat_offline_stores.md' }
    ]
  },
  {
    group: 'Operación e infraestructura',
    items: [
      { rule: 'BD activa: server/inventory.db. Backend: server/index.js (puerto 3002). Frontend: Vite 5173.', source: 'MASTER_TASKLIST.md §NOTAS TÉCNICAS · _mat_notes.md' },
      { rule: 'Migraciones de columnas: PRAGMA table_info + ALTER TABLE idempotente en arranque del server.', source: 'MASTER_TASKLIST.md §NOTAS TÉCNICAS' },
      { rule: 'hermes verify debe usarse con --skip-start (phase start sin teardown); runtime boot = arrancar server + poll /api/health.', source: 'MASTER_TASKLIST.md §NOTAS TÉCNICAS · _mat_notes.md' },
      { rule: 'Al detectar internet se sincroniza automáticamente "sí o sí"; el botón manual es solo complementario.', source: '_mat_problemas_resueltos.md (28/08)' },
      { rule: 'El factory-reset respeta el flag once-only y borra los settings operativos (admin_salary_opening_*) para evitar egresos fantasma post-reset; el reset también borra empresas.', source: 'f91792b, 7963128 · _mat_problemas_resueltos.md (10-11/09)' },
      { rule: 'Origen de datos históricos legacy (D:\\J work\\Inventarios\\Entradas): SOLO LECTURA, nunca tocar.', source: 'mch_crm_historial_recuperado.md (tema 7) · MASTER_TASKLIST (ENTR)'
      }
    ]
  }
];
