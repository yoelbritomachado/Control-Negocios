/* data/visuals.js — series con datos VERIFICABLES (sin KPIs inventados).
   Cada serie cita su source. Imágenes de galería: assets existentes (copia local en ../assets). */
window.HUB_DATA = window.HUB_DATA || {};
window.HUB_DATA.visuals = {
  /* Cantidad de commits por fase — contados de git log (421 commits totales). */
  commitsByPhase: {
    title: 'Volumen de trabajo: commits por fase (421 commits totales)',
    source: 'git log --oneline (D:\\mch_crm_full) — conteo por rangos de fecha',
    unit: 'raw',
    series: [
      { label: 'Fase 0 · Génesis (dic25–ago26)', value: 214 },
      { label: 'Fase 1–2 · Base + offline (8–27 ago)', value: 9 },
      { label: 'Fase 3 · Sprints (28 ago–5 sep)', value: 5 },
      { label: 'Fase 3-bis/4 · Excel híbrido (6–11 sep)', value: 27 },
      { label: 'Fase 5 · G9 + ENTR + EXCEL (12–13 sep)', value: 159 },
      { label: 'Fase 6 · Empresas (14–16 sep)', value: 2 }
    ],
    legend: [
      { label: 'Fase 0 (23 meses de historia pre-CRM)', color: '#a371f7' },
      { label: 'Fase 5 (13/09: mayor sprint de features)', color: '#00c2a8' }
    ],
    anchor: 'chart-commits'
  },
  /* Tablas SQLite con filas actuales (PRAGMA read-only sobre server/inventory.db). */
  dbTables: {
    title: 'Filas actuales por tabla clave (SQLite server/inventory.db)',
    source: '_mat_sqlite_tables.md (PRAGMA read-only)',
    unit: 'raw',
    series: [
      { label: 'sale_items', value: 28232 },
      { label: 'nexus_audit_log', value: 3861 },
      { label: 'purchase_items', value: 5270 },
      { label: 'sales', value: 2171 },
      { label: 'products', value: 1592 },
      { label: 'product_inventory', value: 620 },
      { label: 'losses', value: 459 },
      { label: 'purchases', value: 648 },
      { label: 'entry_doc_items', value: 246 }
    ],
    anchor: 'chart-db'
  },
  /* Pendientes por estado — derivado 1 a 1 de HUB_DATA.pending. */
  pendingByStatus: {
    title: 'Pendientes por estado (clasificación actual)',
    source: 'docs/web/js/data/pending.js (cruce contra _mat_pendientes_no_hechos.md + MASTER_TASKLIST)',
    donut: true,
    series: [
      { label: 'HECHO', value: 9, color: '#3fb950' },
      { label: 'PENDIENTE', value: 8, color: '#f85149' },
      { label: 'PAUSADO', value: 4, color: '#d29922' },
      { label: 'BLOQUEADO', value: 1, color: '#a371f7' }
    ],
    anchor: 'chart-pending'
  },
  /* Antes / Ahora — cambios verificables. */
  beforeAfter: [
    {
      topic: 'Documentación',
      before: ['3 HTML contradictorios (index, Atlas, Evolución)', 'Pendientes ya resueltos mezclados con abiertos', 'Fase 14-sep (fc34d41) sin documentar', 'EXCEL-03/05/06 y EXCEL-07/08/09 ambiguos en la web'],
      ahora: ['Una única web oficial multipágina (este hub)', 'Estado, reglas y pendientes separados y con source', 'fc34d41 (16/09) en la cronología con git log', 'EXCEL-01..12 marcados HECHOS con commits; 13/14 pendientes'],
      source: 'openspec/changes/crm-documentation-hub/proposal.md · mch_crm_historial_recuperado.md (brechas 1-5)'
    },
    {
      topic: 'Control de Efectivo',
      before: ['Egresos fantasma tras reset (−3.500 MCH / −2.100 M&R)', 'Saldos de bolsas sin historial ni ajuste', 'Una sola bolsa global'],
      ahora: ['Reset borra settings operativos; cash-control verificado 0/0/0', 'Ledger cronológico por bolsa/moneda/mes (EXCEL-11) + ajuste solo Dueño (cd1ec38)', 'Bolsas por negocio MCH/M&R × moneda MN/USD/EUR/transf.'],
      source: '_mat_problemas_resueltos.md · git 77748af, cd1ec38, d6c4db1'
    },
    {
      topic: 'Períodos del admin',
      before: ['Cierre y pago del admin inexistentes (solo dictados por audio)', 'Sin validación de solapes'],
      ahora: ['/admin/periodos: preview, cerrar, overlap-check, pago con SwipeToConfirm en MN/USD (EXCEL-07/08/09, 13/09)', 'El overlap NO bloquea, solo informa (decisión del dueño)'],
      source: 'MASTER_TASKLIST.md (EXCEL-07/08/09 [x]) · git ae2ea9e'
    },
    {
      topic: 'Offline',
      before: ['Ventas/traslados offline perdidos ("no pueden subirse")', 'Sync solo manual'],
      ahora: ['autoSyncEngine: sync automático sí o sí al detectar internet (polling adaptativo 6s/20s)', '9 stores IndexedDB + reconciliación delta que purga fantasmas (f568528)'],
      source: '_mat_problemas_resueltos.md · git f568528, de01375'
    },
    {
      topic: 'Multi-empresa',
      before: ['Una empresa implícita; importación sin destino', 'Nexus desconectado de companies'],
      ahora: ['MCH vs M&R (business en inventories/cash_physical_counts)', 'Importación exige empresa + tipo almacén/POS; reset borra empresas', 'Puente bidireccional Nexus ↔ empresas (fc34d41, empresa "Leo" id=2)'],
      source: 'git 80b260a, fc34d41, eead245, 7963128'
    }
  ],
  /* Galería: screenshots existentes en docs/assets (referencias relativas ../assets/). */
  gallery: [
    { img: '../assets/00_home.png', title: 'Home / Análisis', cap: 'Dashboard de análisis (AnalysisPage).' },
    { img: '../assets/01_after_login.png', title: 'Tras el login', cap: 'Vista inicial autenticada.' },
    { img: '../assets/pos.png', title: 'POS', cap: 'Punto de venta principal.' },
    { img: '../assets/pos_kiosco.png', title: 'POS kiosco', cap: 'Modo kiosco en sede de venta.' },
    { img: '../assets/pos_carrito.png', title: 'Carrito', cap: 'Carrito del POS.' },
    { img: '../assets/pos_cobro_modal.png', title: 'Modal de cobro', cap: 'Cobro con pago híbrido.' },
    { img: '../assets/pos_gastos_modal.png', title: 'Modal de gastos', cap: 'Gastos (EXP-01/02).' },
    { img: '../assets/pos_devolucion_modal.png', title: 'Devolución', cap: 'Devolución con evidencia (DEV-04/06).' },
    { img: '../assets/pos_inyectar_modal.png', title: 'Inyección de caja', cap: 'Fondo inicial / inyecciones.' },
    { img: '../assets/control_efectivo.png', title: 'Control de Efectivo', cap: 'Bolsas por negocio/moneda + ledger (EXCEL-11).' },
    { img: '../assets/inventario.png', title: 'Inventario', cap: 'Catálogo con etiquetas (EXCEL-04).' },
    { img: '../assets/traslados.png', title: 'Traslados', cap: 'Traslados entre sedes con QR.' },
    { img: '../assets/entradas.png', title: 'Entradas (almacén)', cap: 'Documentos de entrada (ENTR-01..05).' },
    { img: '../assets/usuarios.png', title: 'Usuarios', cap: 'Roles owner/admin/seller.' },
    { img: '../assets/configuracion.png', title: 'Configuración', cap: 'Settings: tasas, bonus, tipos de gasto.' },
    { img: '../assets/nexus.png', title: 'Nexus', cap: 'Canvas nodal (Dueño→Empresa→Almacén→POS).' },
    { img: '../assets/nexus_manager.png', title: 'Nexus Manager', cap: 'Edición del grafo de empresas.' },
    { img: '../assets/historial_ventas.png', title: 'Historial de ventas', cap: 'Historial con detalle.' },
    { img: '../assets/historial_salarios.png', title: 'Historial de salarios', cap: 'wage_payments (EXCEL-01).' }
  ],
  /* Arquitectura técnica (resumen textual trazable). */
  architecture: [
    { layer: 'Frontend', desc: 'React + Vite (client/), 25 páginas, PWA con workbox (CacheFirst html/images, navigateFallback), IndexedDB mch_local_db (DB_VERSION=3, 9 stores), autoSyncEngine (348 líneas, polling adaptativo).', source: '_mat_offline_stores.md · _mat_pages.md' },
    { layer: 'Backend', desc: 'Node/Express server/index.js (~11.5k líneas) + 6 módulos externos (entry_docs, prices_bulk, admin_period, cash_ledger, bonuses, banker). Middleware authenticate/checkAdmin/requireAdmin/requireEditor; requireOwner en admin-period y banker. Puerto 3002.', source: '_mat_endpoints_by_module.md · _mat_notes.md' },
    { layer: 'Base de datos', desc: 'SQLite server/inventory.db: ~30 tablas (POS, dinero, salarios, precios, Nexus, sistema). Migraciones idempotentes PRAGMA + ALTER TABLE en arranque. Saldo de bolsas calculado (no tabla).', source: '_mat_sqlite_tables.md · MASTER_TASKLIST §NOTAS' },
    { layer: 'Offline / QR', desc: 'Colas pending_sales/returns/expenses/transfers; sync automático al detectar internet; QR offline con badge ONLINE/OFFLINE impreso en ticket; AuthGuard permite acceso offline con rol cacheado.', source: '_mat_offline_stores.md' },
    { layer: 'Migración legacy', desc: 'Importador .mnx modular (replace/merge/create) con inspección previa, empresa destino obligatoria y tipo almacén/POS; entry_docs con source legacy/crm e idempotencia legacy_ref; centro de importación /admin/migracion.', source: '_mat_endpoints_by_module.md · git eead245, bcc05b2' }
  ]
};
