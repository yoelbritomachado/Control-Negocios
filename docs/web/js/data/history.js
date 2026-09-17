/* data/history.js — cronología completa del CRM Michulerías.
   Fuentes: git log (D:\mch_crm_full), docs/HISTORIAL_EVOLUCION_CRM.md,
   mch_crm_historial_recuperado.md, MASTER_TASKLIST.md, KANBAN.md.
   Cada hito lleva source. Sin estado ni pendientes mezclados. */
window.HUB_DATA = window.HUB_DATA || {};
window.HUB_DATA.history = {
  phases: [
    { id: 'fase-0', name: 'Fase 0 — Génesis', range: '24 dic 2025 – 4 ago 2026',
      desc: 'Primeros commits (24/12/2025, e2c8b3b), login premium, roles en español (25/12/2025), app.js monolítica con POS/inventario/gastos (19-26 ene 2026), carga masiva de inventarios reales desde CSV (Almacén, MCH 1, MCH 2), migración a Firebase abortada, refactor a arquitectura client/server (15/02/2026). Rescate del sistema viejo desde backups .mnx y separación de entornos; la idea del CRM nace de los Excel de control de Yoe.',
      source: 'git log e2c8b3b..5da8718 · mch_crm_historial_recuperado.md (Fase 0)' },
    { id: 'fase-1', name: 'Fase 1 — CRM base y reglas de negocio', range: '8 – 15 ago 2026',
      desc: 'Sesión = un día de trabajo (medianoche = corte), Efectivo Total en Caja calculado y no editable, fondo heredado. Núcleo POS con idempotencia. Fix stock en POS y carrito (864eef9..66705db).',
      source: 'git log feb-ago 2026 · HISTORIAL_EVOLUCION_CRM.md' },
    { id: 'fase-15', name: 'Fase 1.5 — Nexus Node e instalación', range: '20 – 22 ago 2026',
      desc: 'Canvas jerárquico nodal Dueño→Empresa→Almacén→POS→Vendedor (0ec4848, 18/02) con conectores estilo DaVinci, touch móvil, auditoría. Módulo de Traslados completo (9b1139c). Instalación BAT: fix acentos, junction, Vite preserveSymlinks.',
      source: 'git log 1427255..fbe60b3 · mch_crm_historial_recuperado.md (Fase 1.5)' },
    { id: 'fase-2', name: 'Fase 2 — Offline real', range: '24 – 27 ago 2026',
      desc: 'Offline PWA sync + IndexedDB, QR transfer/sales handshake, POS de contingencia y asistente MichuSourcing (7781272). Optimización de carga inmediata, SessionGuard y fallback Service Worker (fbe60b3). Política de despedida de vendedores sin borrar estadísticas.',
      source: 'git log 7781272, fbe60b3 · KANBAN.md (28/08)' },
    { id: 'fase-3', name: 'Fase 3 — Sprints paralelos', range: '28 ago – 5 sep 2026',
      desc: 'Sprints con subagentes paralelos; KANBAN.md como tracking. Trabajo acumulado: Nexus, usuarios, offline sync, QR, dashboard (d4b433a). Fixes de arqueo con fondo inicial, idempotencia anti-doble-clic, guard anti-doble-clic en checkout (ba0de99, 72424ce).',
      source: 'git log d4b433a..72424ce · MASTER_TASKLIST.md' },
    { id: 'fase-3b', name: 'Fase 3-bis — Excel híbrido → Control de Efectivo', range: '6 – 10 sep 2026',
      desc: 'Fase A: control por negocio MCH/M&R, entregas con divisa, Efectivo USA, salario admin apertura (77748af). Fase B: inventario valorizado + rebajas/aumentos auditados (e95ccd6). Reset de Fábrica REAL + flujo reset multiempresa (9a6ac40, f213fbf). Selector de Empresa + inventarios linkeados (cab32c7). Incidente egresos fantasma resuelto (f91792b). Saldo heredado + ajuste solo Dueño (cd1ec38).',
      source: 'git log 77748af..f91792b · MASTER_TASKLIST.md' },
    { id: 'fase-4', name: 'Fase 4 — Arquitectura híbrida multi-empresa', range: '8 – 11 sep 2026',
      desc: 'Control por moneda 4 bolsas + gastos híbridos + offline + physical count (6dccf1b). DEV-06 auditoría de devoluciones en arqueo (2ee05fa). SES-02/03/04 salarios y redondeo (7ae66b5, b69caac). UI móvil: WiFi, deep linking, aviso medianoche (ab7ce00). Badge ONLINE/OFFLINE en ticket (0f2d4b8). QA E2E 18/18 PASS. Reconciliación Delta Sync purga fantasmas (f568528, de01375). Importación exige empresa destino + tipo almacén/POS (eead245, bcc05b2). Reset borra empresas (7963128).',
      source: 'git log 6dccf1b..bcc05b2 · MASTER_TASKLIST.md' },
    { id: 'fase-5', name: 'Fase 5 — G9 Análisis + migración MNX + bloque EXCEL', range: '12 – 13 sep 2026',
      desc: 'Página /analisis + endpoint /api/analysis con P&L on-the-fly (a85a9ed). Nexus: alineación por árbol real (93f2635), pop-up al desconectar (2f1a787). ENTR-01..05 entradas históricas del almacén (63d5e60..ad467fb). Bloque EXCEL-01..12 dictado por Yoe vía 2 audios: historial salarios, historial divisas, precios masivos, etiquetas, historiales de precios, cierre de período admin, validación solapes, pago admin, banquero custodio, ledger de caja, gamificación — todo hecho y mergeado a main el 13/09 (3184f0d..d6c4db1). Atlas y evolución interactiva documentados (a74b466).',
      source: 'git log a85a9ed..d6c4db1 · MASTER_TASKLIST.md (bloques EXCEL marcados 13/09)' },
    { id: 'fase-6', name: 'Fase 6 — Empresas y puente Nexus', range: '14 – 16 sep 2026',
      desc: 'Puente determinista Nexus→companies: nodo empresa crea empresa real + business propio (80b260a, 14/09 — empresa "Leo" id=2, negocio LEO). Fase-empresas: puente bidireccional Nexus ↔ empresas/inventarios + reglas 14-sep (fc34d41, 16/09). Última actividad de código al 16/09. Sin commits el 15-16/09 salvo fc34d41 (16/09); operación diaria: cierres, tareas de Yaisel, corrección de vales con discrepancias $10 y $2.900.',
      source: 'git log 80b260a, fc34d41 · mch_crm_historial_recuperado.md (Fase 6)' }
  ],
  milestones: [
    { date: '2025-12-24', title: 'Initial commit — génesis del proyecto', desc: 'Primeros archivos del control de negocios (app monolítica).', source: 'git log e2c8b3b', minor: true },
    { date: '2025-12-25', title: 'Login premium + roles en español', desc: 'Integración login premium PR2, traducción de roles (Boss/Dueño).', source: 'git log e04f1ac, a3fc892', minor: true },
    { date: '2026-01-18/19', title: 'POS e inventario funcional sobre datos reales', desc: 'Persistencia, seed de productos, optimización de imágenes, modal de producto rediseñado, dashboard.', source: 'git log 8020ac5..109e21d', minor: true },
    { date: '2026-01-23/24', title: 'Estabilización + carga masiva CSV real', desc: 'Parches de estabilidad, inyección de inventarios reales (ALM/MCH1/MCH2), hotfixes v10.x del POS, modularización app.js.', source: 'git log 63d8074..1031e29', minor: true },
    { date: '2026-01-25/26', title: 'Network Editor (germen de Nexus) + cierre de día', desc: 'Node editor estilo DaVinci, flujo End of Day Closure con conteo de caja y salario.', source: 'git log d76c205..664db45', minor: true },
    { date: '2026-02-16', title: 'Refactor client/server + migración legacy MNX', desc: 'Estructura client/server, POS glassmorphism, migración .mnx (venta/compra/merma), gastos con tipos, historial nativo, Railway.', source: 'git log 5da8718..e8a56c1', minor: true },
    { date: '2026-02-17', title: 'Auth, roles, gastos y buscador modular', desc: 'Sistema de gastos con tipos y método de pago, SearchBar modular, returns module, middleware auth.', source: 'git log 9fc4f5b..d388b59', minor: true },
    { date: '2026-02-18', title: 'Nexus completo + Traslados + historial de ventas', desc: 'Sistema nodal completo, módulo de traslados, historial de ventas con edición, SafeImage, selector de rol.', source: 'git log 0ec4848..9b1139c', minor: true },
    { date: '2026-02-19/20', title: 'Railway + PWA opcional + fixes móviles', desc: 'Deploy Railway, wa-sqlite externo, touch móvil, stock en dropdown de búsqueda.', source: 'git log b978fd5..66705db', minor: true },
    { date: '2026-08-21', title: 'Sincronización de módulos y limpieza legacy', desc: 'Gestión, usuarios, traslados; limpieza de scripts e imágenes obsoletas.', source: 'git log 1427255, d42d6f8', minor: true },
    { date: '2026-08-24', title: 'Offline real: PWA sync + QR handshake', desc: 'IndexedDB + PWA, QR transfer/sales, POS contingencia. Fase 2 cerrada.', source: 'git log 7781272' },
    { date: '2026-09-03', title: 'Perf POS + arqueo + dashboard offline-cache', desc: 'Anti-doble-clic, idempotencia, arqueo suma fondo inicial, trabajo acumulado Nexus/usuarios/offline.', source: 'git log ba0de99, 72424ce, d4b433a' },
    { date: '2026-09-08', title: 'Control por moneda + salarios en cierre + UI móvil', desc: '4 bolsas MN/USD/EUR/transf., gastos híbridos/offline, DEV-06 en arqueo, SES-02/03/04, WiFi + deep linking + aviso medianoche.', source: 'git log 6dccf1b..b69caac' },
    { date: '2026-09-09', title: 'Excel híbrido Fase A/B (MCH vs M&R)', desc: 'Control por negocio, entregas con divisa, Efectivo USA, salario admin apertura; inventario valorizado.', source: 'git log 77748af, e95ccd6' },
    { date: '2026-09-10', title: 'Reset de Fábrica real + selector de empresas', desc: 'Reset REAL con sandbox, flujo reset multiempresa, selector de Empresa, fix egresos fantasma post-reset.', source: 'git log 9a6ac40..cab32c7, f91792b' },
    { date: '2026-09-11', title: 'QA 18/18 + saldo heredado + importación con empresa', desc: 'Badge ONLINE/OFFLINE (0f2d4b8), saldo auto-heredado + override Dueño (cd1ec38), reconciliación Delta Sync, importación exige empresa destino + tipo almacén/POS, reset borra empresas, header responsive.', source: 'git log 0f2d4b8..bcc05b2' },
    { date: '2026-09-12', title: 'Nexus: árbol real + confirmación al desconectar', desc: 'Alineación vertical por árbol (sub-árboles, no filas globales) y pop-up de consecuencias al desconectar nodo.', source: 'git log 93f2635, 2f1a787' },
    { date: '2026-09-13', title: 'G9 Análisis + ENTR-01..05 + EXCEL-01..12 completos', desc: '/analisis P&L on-the-fly (a85a9ed); entradas históricas del almacén con importador idempotente; bloque EXCEL dictado por audios: salarios, divisas, precios masivos, etiquetas, historiales de precios, período admin, solapes, pago admin, banquero, ledger, gamificación — todo merged a main. Atlas + evolución documentados.', source: 'git log a85a9ed..d6c4db1 · MASTER_TASKLIST.md' },
    { date: '2026-09-14', title: 'Puente Nexus→companies (empresa "Leo")', desc: 'Nodo empresa en Nexus crea empresa real + business propio; validación dinámica. Empresa Leo id=2, negocio LEO. Última feature de código documentada antes del cierre.', source: 'git log 80b260a' },
    { date: '2026-09-16', title: 'fc34d41 — fase empresas: puente bidireccional Nexus ↔ empresas', desc: 'feat(fase-empresas): puente bidireccional Nexus <-> empresas/inventarios + reglas 14-sep. Último commit registrado; el resto del día fue operación (cierres 14/9 y 15/9, corrección de vales con discrepancias $10 y $2.900).', source: 'git log fc34d41' }
  ]
};
