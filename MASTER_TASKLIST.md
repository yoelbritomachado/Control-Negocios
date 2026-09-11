# 📋 LISTA MAESTRA — Michulerías CRM (D:\mch_crm_full)

> **Lista viva de trabajo** — persistente en disco y en memoria Engram (`moltbot_bunker`).
> Yoe va dictando items; se agregan al final de "Pendientes". Al completar, se mueven a "Hecho (reciente)" con fecha.
> Prioridad acordada con Yoe: la marcamos 🔥 cuando él la pide explícitamente para ya.

**Última actualización:** 2026-09-11 (verificación contra código real: commits f91792b..b68c342; EXP-01/02 y DEV-06 confirmados implementados)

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

## 📌 PENDIENTES REALES (actualizado 11/09/2026 noche — post QA E2E + UI-03)

1. **Origen de fecha configurable** — server local / internet / dispositivo. En espera de VPS. (único pendiente técnico)
2. ~~QA E2E integral~~ ✅ 11/09: 18/18 PASS, 0 FAIL, 0 pageerrors — `qa/REPORT_qa_final_20260911.md` + `qa/qa_verify_rerun.log` (25 HTTP 200, restock OK, redondeo SES-04 verificado: 660→700 +40)
3. ~~UI-03 badge ONLINE/OFFLINE~~ ✅ commit `0f2d4b8` — badge derivado de `idempotency_key` (OFFLINE_REF), build + verify ok:true
4. ~~DEV-06~~ ✅ en arqueo de cierre (b68c342) · ~~EXP-01~~ ✅ IndexedDB (b68c342) · ~~EXP-02~~ ✅ híbrido (b68c342) · ~~SES-04~~ ✅ fusionado (15a41dd) · ~~SES-02/03~~ ✅ (01764ca) · ~~Control moneda~~ ✅ (b68c342/77748af) · ~~FASE_EMPRESAS_SELECTOR~~ ✅ (cab32c7) · ~~FASE_RESET_MULTIEMPRESA~~ ✅ (f213fbf) · ~~inventario valorizado Fase B~~ ✅ (e95ccd6)

---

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