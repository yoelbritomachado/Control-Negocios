# Salarios y cierres — hallazgos verificados con datos reales

Verificación independiente del módulo de salarios (requerimientos 6, 7 y 8 de `requerimientos_yoe.md`).
Fecha: 02/12/2026. Commit: `5465db8`. Base: `server/inventory.db` en modo solo-lectura.

## Fórmula real en el código

`server/index.js:2752-2753` (y repetida en 3101-3102, 3912-3913, 10663-10664, 12467, 12609):

```js
const totalProfit = salesData.total_sales - salesData.total_cost;
const wage = totalProfit > 0 ? (totalProfit * 0.05) : 0; // 5% of profit
```

El salario es **5 % de la GANANCIA** de la sesión, no de las ventas.

## Hallazgo 1 (política, alto) — la base del salario contradice al dueño

El requerimiento 8 dice: "Salarios por cortes/% de ventas (5 %/3 % históricos del Excel)".
El código aplica 5 % de la **ganancia**.

Diferencia medida en la sesión 17: ventas 6.000, costo 0 → ganancia 6.000 (en esta base de prueba
el costo está en cero, así que coinciden). Con costos reales la brecha es la del margen: con un
margen del 35 %, pagar 5 % de ganancia da 1.750 en vez de 5 % de ventas = 5.000 sobre una venta de
100.000. **La diferencia es de dinero real del vendedor.** No lo puedo resolver yo: es una decisión
de Yoe cuál de las dos bases rige, y después se ajusta código o requerimiento.

## Hallazgo 2 (datos, alto) — una sesión pagó 191 más de lo que ella misma registró

Sesión 17: `sales_sessions.wage_amount = 300` (5 % de 6.000), pero el pago vinculado
(`wage_payments.id = 8`, `wage_payment_id = 8`) es de **491**.

El detalle del pago dice "Liquidado en cierre de sesión #17" y su `paid_from_session` es 17: es un
único pago de 491 por una sesión cuyo salario propio era 300. Los 191 de diferencia coinciden
exactamente con la suma de salarios pendientes de las sesiones 8, 9 y 10 (47,5 + 95 + 48,5 = 191).
Es decir: **el acumulado se liquidó en un solo registro a nombre de la sesión que cerraba**, en vez
de saldarse sesión por sesión.

Esto ya está corregido en el código actual: `index.js:2808-2851` (QA-T19, 01/12) salda cada sesión
previa con su propio registro, y se comprueba en los pagos 9, 10 y 11, creados 8 minutos después
(18:51) cada uno con su sesión correcta. Por lo tanto el 191 es **un dato histórico inconsistente**,
no un defecto vivo del código — pero sigue en la base y cualquier informe que sume
`wage_amount` de sesiones contra `wage_payments.amount` va a mostrar esa diferencia.

## Hallazgo 3 (media, real y vivo) — `requested_at` se guarda en UTC y `paid_at` en hora local

Medido en los cuatro pagos:

```text
id 8   requested_at 2026-12-01 23:43:01   paid_at 2026-12-01 18:43:01
id 9   requested_at 2026-12-01 23:51:10   paid_at 2026-12-01 18:51:10
id 10  requested_at 2026-12-01 23:51:10   paid_at 2026-12-01 18:51:10
id 11  requested_at 2026-12-01 23:51:10   paid_at 2026-12-01 18:51:10
```

Siempre exactamente 5 horas de diferencia (EST = UTC−5). Causa raíz confirmada en el esquema:

```sql
requested_at DATETIME DEFAULT CURRENT_TIMESTAMP
```

`CURRENT_TIMESTAMP` de SQLite es **UTC**, mientras que el código inserta `paid_at` con
`sessionTime` en hora local (`index.js:2833-2836` no envía `requested_at`, así que toma el default).
Efecto: en cualquier lista de salarios aparece "solicitado" DESPUÉS de "pagado", y todo cálculo de
"tiempo hasta el pago" sale negativo. Encaja con el pendiente ya conocido "Origen de fecha
configurable (server/internet/dispositivo)".

## Hallazgo 4 (política, medio) — los salarios no se redondean a centenas

Requerimiento 7: "precios masivos y salarios a centenas (±100), nunca 3.250".
Pagos reales: 48,5 · 95,0 · 48,5 · 491,0. Ninguno es múltiplo de 100, y dos tienen decimales.
El redondeo a centenas existe, pero solo para el efectivo entregado al cerrar
(`roundedCash = Math.round(deliveredCash / 100) * 100`), no para el salario.
Decisión pendiente para Yoe: ¿el redondeo aplica al salario del vendedor o solo al efectivo del cierre?

## Lo que sí está bien

- El tope de seguridad existe: nunca liquida más que el efectivo disponible (`index.js:2803-2804`).
- El saldo se salda sesión por sesión desde la más vieja (`2813-2851`), lo que evita el pago doble
  que describe el propio comentario QA-T19.
- La sesión 10 pagó 48,5 y no 50 porque su ganancia era 970 (ventas 1.000 − costo 30): la
  fórmula es consistente consigo misma.
- `wage_requests` está vacía y no hay pagos huérfanos: no se detectaron salarios sin sesión.
