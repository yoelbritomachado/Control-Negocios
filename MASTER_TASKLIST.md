# 📋 LISTA MAESTRA — Michulerías CRM (D:\mch_crm_full)

> **Lista viva de trabajo** — persistente en disco y en memoria Engram (`moltbot_bunker`).
> Yoe va dictando items; se agregan al final de "Pendientes". Al completar, se mueven a "Hecho (reciente)" con fecha.
> Prioridad acordada con Yoe: la marcamos 🔥 cuando él la pide explícitamente para ya.

**Última actualización:** 2026-10-16 — agregado el replanteamiento funcional por fases de Control de Efectivo en `docs/CONTROL_EFECTIVO_REPLANTEAMIENTO.md`. No implica aprobación ni implementación; EXCEL-10/11 y los demás estados históricos se conservan sin cambios.

---

## ✅ HECHO Y VERIFICADO (código presente + build OK)

### 🧱 Bloque A — Núcleo POS & Rendimiento
- [x] **POS-01** Cuello de botella en checkout → eliminado (queries preparadas 1 sola vez por ticket; commit `ba0de99`)
- [x] **POS-02** Anti-doble clic + idempotencia → columna `idempotency_key` + índice único; POST duplicado = 1 venta (commit `72424ce`)
- [x] **POS-03** Fondo Inicial de Caja → `initial_cash` + `cash_injections` + carryover por sede (ver KANB-F)

### 🔄 Bloque B — Devoluciones & Mermas (PARCIAL)
- [x] **DEV-01 búsqueda offline** — implementada (SearchDropdown + IndexedDB, sin bloqueo de red)
- [x] **DEV-02 buscador modular** — `SearchDropdown` reutilizable
- [x] **DEV-03 contención dropdown** — implementada en el componente
- [x] **DEV-04 registro 100% offline + fotos** — `ReturnsModule.jsx` con captura de foto (`capture="environment"`) y evidencia fotográfica
- [x] **DEV-05 devolución con producto sin existencia / antiguo** — presente en ReturnsModule (tipos new/damaged/used con efecto stock)
- [x] **DEV-06 auditoría de devoluciones** — VERIFICADO 11/09 (merge b68c342): `PendingReturnsAudit` vive **dentro del CloseSessionModal (arqueo del cierre)**, no en pestaña separada. Componente `client/src/components/POSLayout.jsx:35-100` (carga `/returns/pending` + aprobar/rechazar), gate Dueño/Admin `POSLayout.jsx:516`, montado en el modal de cierre `POSLayout.jsx:774-782`. Store offline `pending_returns` en `client/src/lib/localDB.js:50-52` + sync `client/src/lib/autoSyncEngine.js:220-262`. QA: escenario 6 PASS en `qa/REPORT_session2_scenarios_5_12.md`.

### 💰 Bloque C — Gastos & Divisas (COMPLETO)
- [x] **EXP-01 tipos de gasto offline (IndexedDB)** — VERIFICADO 11/09 (merge b68c342): stores `expense_types` (caché maestro, `client/src/lib/localDB.js:63-64`) y `pending_expenses` (cola offline, `localDB.js:56-57`, DB_VERSION=3). Caché en `saveExpenseTypesLocal`/`getExpenseTypesLocal` (`localDB.js:335-352`); fallback offline en el selector de tipos del ExpenseModal (`client/src/components/POSLayout.jsx:263-281`); gastos offline encolados con `savePendingExpense` (`localDB.js:270-290`) desde el catch del POST (`POSLayout.jsx:2555-2565`) y sincronizados por `autoSyncEngine.js:139-167` (sube con `payment_method`, `amount_cash/transfer`, `offlineId`). Precacheo de tipos en `autoSyncEngine.js:215`.
- [x] **EXP-02 gastos con pago híbrido (efectivo/transferencia/mixto)** — VERIFICADO 11/09 (merge b68c342): selector efectivo/transferencia/mixto con desglose en el ExpenseModal (`client/src/components/POSLayout.jsx:395-450`; desglose mixto `:434-440`, payload con `amount_cash`/`amount_transfer` `:315-319`). Server: columnas `payment_method`, `amount_cash`, `amount_transfer` en expenses (migración idempotente `server/index.js:5203-5204`) e INSERT `server/index.js:3357`; el arqueo del cierre ya parte el gasto mixto: `WHEN e.payment_method = 'mixed' THEN COALESCE(e.amount_cash,0)` (`server/index.js:3923, 3978`). Config de tipos con método de pago en `client/src/components/ExpenseTypesConfig.jsx:219-283`.
- [x] **FX-01 compra de divisas** — `CurrencyPurchaseModal.jsx` (USD/EUR/MXN, tasa default de settings, editable; ticket feed; descuenta MN de la caja en el momento); fix arqueo suma fondo inicial (`ba0de99`)

### 📊 Bloque D — Cierre de Turno & Salarios (COMPLETO)
- [x] **SES-01 arqueo financiero matemático** — Ventas−Gastos±Devoluciones por método; total calculado NO editable (a pedido de Yoe)
- [x] **SES-02 salario vendedor acumulado + checkbox cobro** — FUSIONADO (merge 01764ca): sección en CloseSessionModal con acumulado turno/histórico + checkbox
- [x] **SES-03 liquidación salario desde efectivo del turno** — FUSIONADO: settled vs deferred verificado E2E (venta 400 → wage 20 → efectivo 480)
- [x] **SES-04 redondeo a centenas ±$100** — FUSIONADO (15a41dd, merge SES-04); ver commit `b69caac`

### 📱 Bloque E — Interfaz Móvil, Header & Tickets (COMPLETO)
- [x] **UI-03 rediseño tickets** — badge ONLINE/OFFLINE ausente → se usa "Venta contingencia" en stock ≤ 0 (pendiente decisión de Yoe sobre badge visible)
- [x] **UI-04 barra filtros sticky en inventario** — presente (sticky top-0 en ProductGrid/PurchaseSection)
- [x] **UI-01 indicador móvil de conexión** — FUSIONADO (merge c3dbad6): ConnectionIndicator.jsx + useConnectionStatus.js en header
- [x] **UI-02 notificaciones deep linking** — FUSIONADO: clic en notificación navega al evento y marca leída
- [x] **Aviso medianoche vendedor** — FUSIONADO: useMidnightWarning.js (banner desde 23:00)

### ⚙️ KANB-F/G/D + Fixes (verificados en vivo)
- [x] **KANB-E panel de salarios** — ubicación verificada 11/09: `client/src/components/WageRequestsPanel.jsx`, modal montado en POSLayout (`POSLayout.jsx:2731-2735`, botón con badge de pendientes `:2484`); endpoints `/api/wages/request|pay|pending|diff|my-summary` (`server/index.js:2735-3050`); auditoría Diff de salarios en `CashControlPage.jsx:191,762`; salario de apertura admin en `server/index.js:3773-4568`.
- [x] **KANB-F Parte 1** — fondo heredado + inyecciones en apertura/cierre; destino SOLO decisión (no editable)
- [x] **KANB-F Parte 2** — página Control de Efectivo (`/control-efectivo`), 5/5 rangos OK con datos reales
- [x] **KANB-G** — auto-cierre de sesiones a medianoche + stale-on-boot (verificado: sesión #2 auto-cerrada)
- [x] **KANB-D** — auditoría de sesiones `pending_review` (badge + filtro + aprobación)
- [x] Fix crashes: `finalCash` (CloseSessionModal) y `sale.inventory` null (backfill DB + invLabel fallback)
- [x] **Partículas al confirmar swipe** — `BurstFeedback.jsx` integrado en `SwipeToConfirm` (aprobación verde/check, eliminación rojo/menos, estallido de 12 chispas; overlay fuera del carril + acción diferida 600ms)
- [x] **Venta Rápida/Contingencia eliminada** del header (orden 05/09, confirmada en código)

---

## 📌 PENDIENTES REALES (actualizado 13/09/2026)

### 📦 ENTRADAS como documento histórico (dictado por Yoe 13/09 tarde) — ✅ COMPLETADO 13/09 (commit ad467fb + ff-merge a main)
Fuente de referencia (NO tocado, solo lectura): `D:\J work\Inventarios\Entradas` (DB server/inventory.db). Implementado en el CRM:
- [x] **ENTR-01** Tablas `entry_docs` + `entry_doc_items` (source: legacy=histórico sin stock / crm=suma stock) + API `/api/entry-docs` (server/entry_docs.js).
- [x] **ENTR-02** Importación one-shot idempotente: 4 entradas / 246 ítems (Feb MEX 67, USA marzo 52, USA mayo 66, Mex Julio 61) + 410 imágenes a server/uploads. Sistema viejo intacto.
- [x] **ENTR-03** Pestaña "Historial de entradas" en EntradasPage (EntradasHistorial.jsx): selector, detalle, edición inline, badge IMPORTADA/CRM.
- [x] **ENTR-04** Edición validada contra ventas (sale_items): 400 con mensaje explicativo si baja de lo vendido; ajuste de stock solo en entradas crm, nunca negativo. E2E 12/12 PASS.
- [x] **ENTR-05** Ubicaciones del CRM intactas (inventories=6); legacy no toca product_inventory. Informe: qa/INFORME_entradas_historico.md.

1. **Origen de fecha configurable** — server local / internet / dispositivo. En espera de VPS. (único pendiente técnico)
2. ~~**Resumen y Análisis (G9/Fase C)**~~ ✅ 13/09: página `/analisis` (AnalysisPage.jsx) + endpoint `/api/analysis?from&to&business` — P&L on-the-fly por período (semana/mes/mes pasado/año/personalizado) SIN saldos arrastrados: ventas netas (−devoluciones), inversión (entradas), gastos efectivo/transf., salarios, mermas a precio venta, rebajas/aumentos, divisas, entregas, ganancias parciales (COGS real de sale_items), ganancias netas, rentabilidad % y serie diaria. Filtro por negocio MCH/M&R o consolidado. Verificado E2E con datos reales (2026: ventas 12.769.650, ganancia neta 11.795.828, rentabilidad 92.4%).
2. ~~QA E2E integral~~ ✅ 11/09: 18/18 PASS, 0 FAIL, 0 pageerrors — `qa/REPORT_qa_final_20260911.md` + `qa/qa_verify_rerun.log` (25 HTTP 200, restock OK, redondeo SES-04 verificado: 660→700 +40)
3. ~~UI-03 badge ONLINE/OFFLINE~~ ✅ commit `0f2d4b8` — badge derivado de `idempotency_key` (OFFLINE_REF), build + verify ok:true
4. ~~DEV-06~~ ✅ en arqueo de cierre (b68c342) · ~~EXP-01~~ ✅ IndexedDB (b68c342) · ~~EXP-02~~ ✅ híbrido (b68c342) · ~~SES-04~~ ✅ fusionado (15a41dd) · ~~SES-02/03~~ ✅ (01764ca) · ~~Control moneda~~ ✅ (b68c342/77748af) · ~~FASE_EMPRESAS_SELECTOR~~ ✅ (cab32c7) · ~~FASE_RESET_MULTIEMPRESA~~ ✅ (f213fbf) · ~~inventario valorizado Fase B~~ ✅ (e95ccd6)

---


### 🧾 Bloque EXCEL — funcionalidades del Excel de control al CRM (dictado por Yoe 13/09/2026, audio)
> Contexto: Excel de control tiene 3 hojas — "Registros Diarios" (6 tablas: Ventas Diarias, Salarios MCH, Compra de Divisas MCH, Compra de Divisas M&R, Rebajas/Aumentos de precios, Totales por negocio), "Control de Efectivo" (2 tablas espejo por negocio: arqueo por moneda MN/USD/EUR/Transferencias + Efectivo Entregado en USA + Salario Admin mes anterior) y "Resumen y Análisis" (Resumen Mensual MCH + Ventas Posibles/Conciliación de inventario valorizado). Cubierto ya por CRM: ventas diarias (POS), compra de divisas (modal existente). Lo siguiente es lo NUEVO:

- [x] **EXCEL-01 ✅ Historial de Salarios** — HECHO 13/09 (merge a main): pestaña /historial/salarios (HistoryWagesPage, solo Dueño/Admin), tabla con fecha/a quién/monto/método/moneda/negocio/nota, endpoint GET /api/wages/history con filtros fecha/negocio/trabajador/estado, migración idempotente currency/business en wage_payments. Stat en Análisis: total salarios pagados global y por negocio. **Redondeo SES-04 VERIFICADO ya aplicado** en /api/wages/pay (no hizo falta código nuevo).
- [x] **EXCEL-02 ✅ Historial de Compras de Divisas** — HECHO 13/09 (merge a main): pestaña /historial/divisas (HistoryCurrencyPage, solo Dueño/Admin), endpoint GET /api/history/currency-purchases con filtros fecha/moneda/usuario, migración columna `reason` en currency_purchases + input opcional "Razón/Descripción" en CurrencyPurchaseModal. Stat por moneda en Análisis. Divisas = GLOBAL (regla respetada).
- [x] **EXCEL-03 ✅ Aumentos y Rebajas masivos** — HECHO 13/09 (merge a main): pestaña "Precios" en Inventario (PricesPage, solo Dueño/Admin): filtros combinables (etiqueta vía /api/product-tags, categoría, rango precio, solo-en-cero), vista previa, % + redondeo OBLIGATORIO a 100 en 100 (precios DB: min 10, max 44.000, prom ~2.247 CUP → múltiplo 100 correcto), modo individual, POST /api/prices/bulk transaccional idempotente por batch_id (server/routes_prices_bulk.js), registro en price_changes + price_batches (datos listos para EXCEL-06).
- [x] **EXCEL-04 ✅ Etiquetas de productos** — HECHO 13/09 (merge a main): tablas product_tags + product_tag_map (migración idempotente), endpoints /api/product-tags CRUD, asignación via /api/products/:id/tag, fallback "Misceláneas", selector + creación inline en ProductForm (solo Dueño/Admin), badge en grilla, filtro ?tag= en /api/products.
- [x] **EXCEL-05 ✅ Historial de precios por producto** — HECHO 13/09 (merge a main): panel de historial en modo individual de PricesPage (fecha, quién, anterior→nuevo, %, lote si masivo), GET /api/prices/history?product_id= paginado, vista SOLO LECTURA 'Cambios de precios' en Análisis.
- [x] **EXCEL-06 ✅ Historial de Aumentos y Rebajas** — HECHO 13/09 (merge a main): sub-sección 'Historial' en pestaña Precios, eventos expandibles (acordeón con desglose de productos), GET /api/prices/batches?from&to= con detalle por batch_id.
- [x] **EXCEL-07 ✅ Cierre de período del Admin** — HECHO 13/09 (merge a main): AdminPeriodPage (solo admin/dueño), botón Cerrar período + informe automático (ventas brutas/netas por negocio, devoluciones, ingresos cash/transfer, mercancía comprada, entradas almacén, gastos, salarios), tabla admin_periods + histórico de períodos cerrados (routes_admin_period.js).
- [x] **EXCEL-08 ✅ Validación de solapes** — HECHO 13/09 (merge a main): overlapCheck contra wage_payments source='admin_period' → avisa "del X al Y ya te fue pagado… te falta por cobrar Z" + NO bloquea ("el dueño decide si paga"); endpoint /api/admin-periods/overlap-check; dueño paga con POST /api/admin-periods/:id/pay (requireOwner).
- [x] **EXCEL-09 ✅ Pago al administrador** — HECHO 13/09 (merge a main): slide SwipeToConfirm, moneda MN (default) o USD con conversión a tasa RATE_USD_MN de settings y descuento de caja USD (no MN), monto redondeado a centenas antes de convertir, registro en wage_payments source='admin_period'.

**Nota de Yoe**: NO implementar todavía — primero absorbe y organiza; viene otro audio con más detalle de Hoja 2 (Control de Efectivo) y Hoja 3 (Resumen y Análisis).


### 💵 Bloque EXCEL-2 — Hoja 2 "Control de Efectivo" + pago admin + gamificación (dictado Yoe 13/09/2026, 2º audio)

- [ ] **EXCEL-07 🔥 Cierre de período del Administrador** — pestaña exclusiva del admin: botón "Cerrar período" (él decide cuándo, como el vendedor solicita su pago). Genera informe automático del mes: cuánto se vendió, cuánto se ingresó, mercancía comprada, entradas al almacén — TODO el cierre del mes, coherente.
- [ ] **EXCEL-08 🔥 Validación de períodos solapados** — al solicitar pago (admin o vendedor), el sistema verifica contra períodos ya cobrados: si hay días doble-pagados lo avisa ("del 25 al 31 ya te fue pagado; estás solicitando 1→15, te faltan por cobrar del 1 al 10" ajustado al caso); NO bloquea (el acuerdo puede ser no cobrar esos días — ej. lo cubrió otro), solo informa. El DUEÑO puede editar las fechas antes de pagar; el dueño decide si paga o no.
- [ ] **EXCEL-09 🔥 Pago al administrador** — slide de pago (el mismo de deslizar ya existente). Dueño elige: efectivo o transferencia, y moneda (default: MN + efectivo; puede cambiar a USD). Si paga en USD: conversión matemática del monto a la tasa del día y se descuenta de la caja USD (no de MN). El pago se descuenta de Control de Efectivo en la moneda elegida.
- [x] **EXCEL-10 ✅ Entrega de Divisas a banquero (custodio)** — HECHO 13/09 (merge a main): BankerCustodyPage (solo admin/dueño), saldos USD caja vs custodia, entrega con SwipeToConfirm (solo DUEÑO, transaccional, valida monto ≤ USD disponible), umbral BANKER_THRESHOLD configurable (default 1000) con aviso visual al alcanzarse, tabla banker_deliveries + historial con filtros (routes_banker.js, bolsa USD replicando computeBags para que el arqueo cuadre).
- [x] **EXCEL-11 ✅ Historial de Control de Efectivo** — HECHO 13/09 (merge a main): vista cronológica unificada SOLO LECTURA por bolsa/moneda/mes en CashControlPage: saldo inicial heredado → ventas por día, gastos, devoluciones, divisas, salarios, inyecciones, ajustes → saldo final (GET /api/cash-control/ledger, routes_cash_ledger.js).
- [x] **EXCEL-12 ✅ Gamificación + Bonos** — HECHO 13/09 (merge a main): tabla bonuses + hook post-venta en routes_bonuses.js; hitos configurables en Settings (SELLER_BONUS_THRESHOLD=30000/AMOUNT=1000, ADMIN_BONUS_THRESHOLD=40000/AMOUNT); GET /api/bonuses/status para barra de progreso; cliente: BonusProgress (barra vistosa al cerrar venta), BonusCelebration (beep Web Audio + toast + partículas vía BurstFeedback), verificación también al abrir la app; panel 'Bonus de trabajador' en SettingsPage.
- [ ] **EXCEL-13 Notificaciones mejoradas** — la campanita con punto rojo actual es muy floja; rediseñar (prioridad media, después del sonido).
- [ ] **EXCEL-14 Rediseño visual de Análisis (boceto GPT)** — el diseño actual no coincide con la imagen/boceto aprobado (hecho por GPT). Trabajar MÁS ADELANTE: hacer las estadísticas más atractivas visualmente. Agregado como tarea pendiente explícita.
- [ ] **PERMISOS**: todo lo del admin (cierre, entregas de divisas, solicitud de pago) es visible SOLO para admin y dueño; el vendedor no ve nada de esto. La ventana del vendedor ya está hecha y funcional — no tocar por ahora.

**Nota Yoe**: el resumen mensual del Excel (Hoja 3) ya está cubierto por Análisis del CRM; si al comparar aparece algo del Excel que falte, agregarlo. NO implementar nada aún — este chat queda como registro; se continúa en chat nuevo.

### 💵 Replanteamiento de Control de Efectivo — revisión antes de implementar (16/10/2026)

- [ ] **CASH-REDESIGN-00 — Resolver decisiones funcionales**: revisar `docs/CONTROL_EFECTIVO_REPLANTEAMIENTO.md` y confirmar monedas/transferencia, bolsas admin/dueño, permisos, fechas, inversiones y referencia exacta del Excel. **No implementar hasta aprobación explícita del dueño.**
- [ ] **CASH-REDESIGN-01 — Modelo de saldos iniciales y auditoría**: saldo real de apertura por bolsa/moneda, ajustes posteriores como eventos con autor, fecha efectiva/captura y motivo, sin borrado silencioso; definir convivencia con herencia/override actual.
- [ ] **CASH-REDESIGN-02 — Separación de tesorería y caja operativa**: visibilidad admin limitada a fondos operativos; tesorería del dueño privada; transferencias enlazadas ida/vuelta con validación y atomicidad.
- [ ] **CASH-REDESIGN-03 — Fondos de inversión**: asignar desde tesorería, registrar usos y devoluciones/sobrantes sin doble contabilizar salida o gasto.
- [ ] **CASH-REDESIGN-04 — Compra de divisas con origen/destino**: captura POS o independiente, comprador, fecha efectiva y captura, fuente, método, tasa, moneda/importe recibido, destino y auditoría; resolver acceso/revisión por rol.
- [ ] **CASH-REDESIGN-05 — Historial, estadísticas y transición**: conciliar contra Excel, migración/fecha de corte y balances legados, controles de regresión y plan de restauración antes de activación.

**Estado:** solo especificación y plan funcional; pendientes de decisión/aprobación. No reemplazan ni cambian estados marcados como hechos en EXCEL-10/11, ni autorizan código, esquema o migración. Detalle, criterios y preguntas abiertas: `docs/CONTROL_EFECTIVO_REPLANTEAMIENTO.md`.

## ❓ CONFLICTOS / DECISIONES PENDIENTES (actualizado 11/09/2026)

1. ~~**SES-02 vs Bloque D**~~ — RESUELTO: integrado al cierre (SES-02/03, 01764ca) + panel aparte `WageRequestsPanel.jsx` para solicitudes KANB-E.
2. ~~**UI-03 ticket**~~ — RESUELTO 11/09: badge ONLINE/OFFLINE visible en ticket (commit `0f2d4b8`).
3. ~~**DEV-06**~~ — RESUELTO: la aprobación de devoluciones quedó **dentro del arqueo del cierre** (`PendingReturnsAudit` en CloseSessionModal, `POSLayout.jsx:774-782`), no en pestaña separada. Si Yoe quiere una pestaña de auditoría dedicada, es trabajo nuevo.
4. ~~**Control definitivo por moneda**~~ — RESUELTO 11/09 (commit cd1ec38): saldo anterior **auto-heredado** del histórico calculado, con **ajuste editable SOLO por el Dueño** (delta ± por bolsa/negocio/mes, endpoint `/api/cash-control/bag-opening-override` con guard owner + auditoría set_by/set_at/note; UI: badge "ajuste" + input +/- solo para isOwner).
5. ~~**Prioridad global**~~ — CERRADO 11/09: QA E2E (18/18 PASS), UI-03 (0f2d4b8) y saldo heredado+override (cd1ec38) terminados. Pendiente único técnico: origen de fecha configurable (espera VPS).

---

## ⚙️ REGLAS DE NEGOCIO FIJAS (acordadas — no re-discutir)

- La sesión es UN día de trabajo: dura menos de un día, nunca más. Medianoche = corte.
- El Efectivo Total en Caja es un **valor calculado** — jamás editable.
- El destino del efectivo al cerrar es una **decisión binaria**: entregar todo al admin O dejar todo de fondo.
- El fondo dejado se hereda automáticamente a la próxima apertura de esa sede (MCH1/MCH2) y se acepta implícitamente (no reversible).
- Las inyecciones de efectivo y el fondo inicial son parte de la caja; salen de ella al usarse (gasto/divisa/devolución).
- Sesiones abiertas = dinero circulante: NO entra al saldo final hasta cierre + aprobación admin.
- Las compras de divisas descuentan de la caja en el momento.
- Comisiones vendedor: 5% de la ganancia real.
- `hermes verify` debe mantenerse `ok: true`; lint sin errores críticos.
- BD activa: `server/inventory.db`. Backend: `server/index.js` (puerto 3002). Frontend: Vite 5173.

## 🔧 NOTAS TÉCNICAS

- Backend reinicio: matar PID del puerto 3002 → `Start-Process node index.js -WorkingDirectory D:\mch_crm_full\server`
- `hermes verify --json` se cuelga si va sin `--skip-start` (phase start sin teardown) → usar `hermes verify --skip-start` o `--json --skip-start` (PASS ~25s); runtime boot = arrancar server + poll `/api/health`
- Migraciones de columnas: `PRAGMA table_info` + `ALTER TABLE` idempotente en arranque del server
- Fuentes históricas consultadas: estado de DB de sesiones (24 sesiones CRM), KANBAN.md 28/08, sesiones 01/09 y 02/09 (KANB-A/B/C), 05/09 (estado del Kanban), commits `ba0de99`/`72424ce`/`d4b433a`