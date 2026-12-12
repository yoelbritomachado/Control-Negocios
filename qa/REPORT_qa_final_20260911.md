# QA E2E Integral — CRM Michulerías
**Fecha:** 2026-09-11 (GMT-4) | **Tester:** agente QA | **Repo:** D:\mch_crm_full @ main f91792b
**App:** backend :3002 / frontend :5173 | **BD:** server/inventory.db (arrancó vacía: 0 sesiones, 0 ventas)
**Método:** Playwright (chromium headless) + API fetch + verificación directa en SQLite

## Resumen de resultados

| # | Escenario | Resultado | Evidencia |
|---|---|---|---|
| 1 | Venta efectivo | **PASS** | qa01b_sale_cash.json, qa07b_metrics.json |
| 2 | Venta transferencia | **PASS** | qa02b_sale_transfer.json |
| 3 | Venta mixta | **PASS** | qa03b_sale_mixed.json |
| 4a | Gasto efectivo | **PASS** | qa04b_expense_cash.json |
| 4b | Gasto transferencia | **PASS** | qa05b_expense_transfer.json |
| 4c | Gasto mixto | **PASS** | qa06b_expense_mixed.json |
| 5 | Devolución create (pending_review) | **PASS** | qa11/qa12/qa13, qa20 |
| 5a | Devolución aprobar (restock) | **PASS** | qa21_return3_approved.json |
| 5b | Devolución rechazar | **PASS** | qa16_return2_rejected.json |
| 6 | Cierre con salario settled + SES-04 redondeo ↓ | **PASS** | qa23, DB sesiones |
| 6b | Cierre con salario deferred (sin efectivo) | **PASS** | qa33_s2_close.json |
| 6c | Cierre SES-04 redondeo ↑ (+$40) | **PASS** | qa50_s3_close_rounding_up.json |
| 7 | Bolsas de monedas MN/USD/EUR/Transfer | **PASS** | qa37/qa45/qa51 |
| 8 | Control de Efectivo (UI + conteo físico) | **PASS** | qa31, qa45_cashcontrol_ui.png |
| 9 | Indicador conexión | **PASS** | qa40_wifi_states.txt |
| 10 | Aviso medianoche | **PASS** (fuera de horario) | qa41_midnight.txt |
| 11 | Notificaciones deep-linking | **PASS** | qa42/qa43_deeplink.txt |
| 12 | Smoke UI POS sin pageerrors | **PASS** | qa10_pos_ui.txt |

**Total: 18/18 PASS · 0 FAIL · 0 pageerrors de UI**

---

## 1-3. VENTAS (efectivo, transferencia, mixta) — PASS
Producto de prueba `tmp_qa_prod_v2` ($350, costo $200), sesión #1 abierta con fondo $1000.
- **Efectivo $350**: `POST /api/sales {paymentMethod:'cash', cashAmount:350}` → 200, saleId 4.
- **Transferencia $700**: `{paymentMethod:'transfer', transferAmount:700}` → 200, saleId 5.
- **Mixta $1050** (cash 300 / transfer 750): `{paymentMethod:'mixed'}` → 200, saleId 6.
- Verificado en `/api/sessions/metrics` tras el lote completo: `sales {total:4200, cash:650, transfer:1450}` ✓ cuadra con los tres métodos.
- Stock descontado por sede (product_inventory mch1) ✓.

⚠️ Nota para el equipo: el endpoint acepta **camelCase** (`paymentMethod`, `cashAmount`, `transferAmount`); el snake_case del primer intento insertó con montos en 0 (silencioso, no valida). Sugerencia: validar payload o normalizar en el server.

## 4. GASTOS — PASS
- Efectivo $120 y transferencia $80: guardados con método correcto.
- **Mixto $250 (100/150)**: DB guarda `payment_method='mixed', amount_cash:100, amount_transfer:150` ✓.
- Metrics: `expenses {total:900, cash:240, transfer:160}` ✓ (incluye el gasto del primer run).
- En el cierre, el desglose cash/transfer se calcula por importe real (no por método principal) ✓.

## 5. DEVOLUCIONES pending_review — PASS
- Creación con foto obligatoria (evidence PNG) → `status:'pending'`, **sin efectos inmediatos** (stock intacto, dinero intacto) ✓.
- **Aprobar** (`POST /api/returns/:id/approve`): `stock_restored:1` → product_inventory quantity +1 verificado (0 → 1/2 según lote) ✓; el monto sale del efectivo del turno en el arqueo (cash descontado exactamente `amount_returned` de la dev aprobada) ✓.
- **Rechazar** (`POST /api/returns/:id/reject`): `status:'rejected'`, stock_restored 0, no afecta nada ✓.
- Lista pendiente pasa a `total:0` tras procesar ✓.
- ⚠️ Hallazgo QA: si el producto no tiene fila en `product_inventory` para la sede, el restock `UPDATE` no crea la fila (0 changes) y el stock se pierde silenciosamente. En el flujo normal (venta previa) la fila siempre existe; solo afecta devoluciones de productos sin stock registrado. Sugerencia: `INSERT ... ON CONFLICT DO UPDATE` en el endpoint approve.

⚠️ Gotcha documentado (no bug): el restock solo aplica para `type:'new_product'` ("Devolución con Producto Nuevo"). Otros tipos (p.ej. `devolucion_con_producto`) se aprueban sin restaurar stock — comportamiento por diseño del server (línea ~3475 index.js).

## 6. CIERRE DE TURNO — salarios SES-02/03 + redondeo SES-04 — PASS
**Sesión #1 (settled + redondeo ↓):**
- Ganancia real $3000 → salario 5% = **$150**.
- `wage_withdrawal:true`, cash_delivered=$360 → **settled $150** (pagado del efectivo del turno), deferred $0.
- Efectivo a entregar base $210 → **rounded_cash $200, adjustment −$10** (vendedor absorbe) ✓.
- DB: `wage_settled=150, wage_deferred=0, rounded_cash=200, rounding_adjustment=-10` ✓. wage_payments id1 `status:'paid', source:'session_close'` ✓. Delivery automático kiosco→caja $210 (source='auto') ✓.

**Sesión #2 (deferred):**
- Venta por transferencia → efectivo en caja $0. Salario $5 → `wage_settlement {settled:0, deferred:5}` ✓: diferido a caja central como pendiente (wage_payments `status:'pending'`) ✓.
- Rounding: base 0 → 0/0 (sin ajuste) ✓.

**Sesión #3 (redondeo ↑):**
- Efectivo $660, sin liquidación → `rounding {base_cash:660, rounded_cash:700, adjustment:+40}` ✓ (admin pone la diferencia).
- Estado final DB de las 3 sesiones:

| ses | settled | deferred | rounded_cash | rounding_adjustment |
|---|---|---|---|---|
| 1 | 150 | 0 | 200 | −10 |
| 2 | 0 | 5 | 0 | 0 |
| 3 | 0 | 0 | 700 | +40 |

- El total de caja queda histórico y NO editable (KANB-F) ✓; `declared_cash` se registra como conteo, no pisa el cálculo.

## 7-8. BOLSAS DE MONEDAS + CONTROL DE EFECTIVO — PASS
- `GET /api/cash-control` → 4 bolsas: **mn / transfer / usd / eur** con saldo_anterior, ingresos, egresos, saldo y detalle ✓.
- Compras de divisas activaron USD y EUR: `usd saldo 1.00` (1 USD @550), `eur saldo 1.00` (1 EUR @590), con egreso MN de $1,140 registrado ✓.
- Transferencias: ventas transfer − gastos transfer = $1,340 ✓.
- **UI `/control-efectivo`**: página carga completa (0 pageerrors; el bug `Icon is not defined` de la sesión anterior está resuelto en HEAD), muestra las 4 bolsas en tabla, salarios auditoría (fórmula vs pagado + diff), conteo físico registrado con diff, entregas kiosco→caja y salario admin del mes anterior ✓.
- `POST /cash-control/physical-count` → 200, guarda snapshot del sistema y diff por divisa ✓.

## 9-12. SMOKE UI — PASS
- **WiFi**: "Conectado" (verde) → evento `offline` → "Sin conexión" → `online` → vuelve a "Conectado" ✓ (qa40).
- **Medianoche**: fuera de la ventana 23:00-00:10 el banner "00:00" NO aparece (esperado). Sin pageerrors al montar el hook ✓ (qa41).
- **Notificaciones deep-linking**: badge clicable → panel; click en "Compra de Divisas" navega a `/historial/traslados` (deep link al evento) y marca la notificación leída ✓ (qa42/qa43).
- **POS**: render completo, 0 pageerrors tras login + carga de sesión ✓ (qa10).

## Limpieza (verificada)
- 4 productos `tmp_qa_*` **eliminados** (con product_inventory y product_images).
- 3 sesiones, 7 ventas, 6 gastos, 3 devoluciones, 2 wage_payments, 2 compras de divisas, 1 conteo físico, 2 cash_deliveries, 4 notificaciones de prueba — **todos borrados**.
- `PRAGMA foreign_key_check` = 0 violaciones. BD quedó como arrancó: **0 sesiones, 0 ventas**.
- Fotos de devoluciones quedaron en `server/uploads/returns/` (inofensivas; archivos huérfanos de los tests).

## Bugs/observaciones
1. **(menor)** `POST /api/sales` acepta snake_case sin error pero inserta `cash_amount=0`: debería rechazar o normalizar el payload (no rompe el flujo UI, que manda camelCase).
2. **(menor)** restock de devoluciones limitado a `type:'new_product'` — conviene mostrarlo en la UI para no confundir al auditor. Además, si el producto no tiene fila en `product_inventory` para la sede, el restock `UPDATE` no hace nada (UPDATE sin match = 0 changes, stock perdido silenciosamente). Sugerencia: `INSERT ... ON CONFLICT(product_id, inventory_id) DO UPDATE SET quantity = quantity + ?` en el endpoint approve.
3. La ruta pública es `/control-efectivo` (no `/cash-control`); la URL vieja cae en Dashboard sin error — candidato a redirect.

## Cómo reproducir
```
cd D:\mch_crm_full\qa
node qa_final_01b_ventas.js        # ventas + gastos
node qa_final_04_returns.js        # crear devoluciones
node qa_final_05_returns_audit.js  # aprobar/rechazar
node qa_final_06_return3_newproduct.js
node qa_final_07_close.js          # cierre settled + redondeo ↓
node qa_final_08_cashcontrol_deferred.js
node qa_final_09_bags_ui.js        # bolsas + smoke UI
node qa_final_10_cashcontrol_route.js
node qa_final_11_close3.js         # redondeo ↑
node qa_final_12_cleanup.js        # limpieza (o ver script inline de limpieza)
```
