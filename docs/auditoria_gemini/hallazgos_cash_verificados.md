# Caja / Control de Efectivo — hallazgos verificados con datos reales

Verificación independiente del modulo de caja (requerimiento 3 y 4 de `requerimientos_yoe.md`).
Fecha: 02/12/2026. Commit: `5465db8`. Base: `server/inventory.db` abierta en modo solo-lectura.

## Evidencia de la API

`GET /api/cash-control?range=all` (autenticado como dueño, consolidado sin filtro de negocio):

- bolsa `mn`: `saldo_anterior` 2.000 · `ingresos` 45.538.690 · `egresos` 9.750 · `saldo` 45.530.940
- `opening_balance`: **0**
- `closing_balance`: **45.532.690**
- `period.label`: **"Mes en curso"** (aunque `range=all`)

## Verificación con SQL directo (solo-lectura, sin escribir nada)

| Concepto | Valor en la base | Cuadra con la API |
|---|---|---|
| Ventas efectivo (`SUM(cash_amount)` de todas las ventas) | 45.538.690 | si, exacto |
| Gastos (`SUM(expenses.amount_cash)`) | 450 | si |
| Devoluciones aprobadas (`SUM(returns.amount_returned)`, status=approved) | 5.550 | si |
| Compras de divisas (`SUM(currency_purchases.amount_mn)`) | 3.750 | si |
| Inyecciones (`cash_injections`) | 0 | si |
| Fondo inicial (`SUM(sessions.initial_cash)`, 8 sesiones) | 8.550 | no se usa en la respuesta |

La bolsa `mn` es aritméticamente perfecta: 2.000 + 45.538.690 − 9.750 = 45.530.940,
y sus egresos son 450 + 5.550 + 3.750 = 9.750. Aquí no hay defecto.

## Hallazgo 1 — dos balances con bases distintas; impacto pendiente de confirmar

`server/index.js:5300-5301` calcula el resumen legacy:

```js
const totalExpenseCash = (expenses.cash || 0) + (returnsCash.cash || 0);
const closingBalance = openingBalance + totalIncomeCash - totalExpenseCash;
```

Las compras de divisas (`currencyPurchases`) no entran en `totalExpenseCash`. Resultado medido:
`closing_balance = 0 + 45.538.690 − 6.000 = 45.532.690`. La bolsa `mn` sí resta 3.750 de divisas,
pero comienza con `saldo_anterior = 2.000`: `2.000 + 45.538.690 − 9.750 = 45.530.940`.
**La diferencia exacta es 1.750, no 3.750**: el resumen legacy excluye 3.750 de divisas y también
usa un saldo inicial 2.000 menor. La afirmación previa «informa 3.750 de más» fue errónea.

Pendiente: comprobar si alguna pantalla vigente consume este `closing_balance` como efectivo
disponible. `CashLedger.jsx:140` usa un campo con ese nombre, pero pertenece a otro endpoint de
ledger; la coincidencia de nombre no demuestra que consuma `GET /api/cash-control`.

## Hallazgo 2 (medio) — dos conceptos de "saldo inicial" en la misma respuesta

- `opening_balance` = `leftover_cash` de la ultima sesión cerrada **anterior al rango** (`index.js:5087`).
  Con `range=all` el rango empieza en 1970, no hay sesión previa → **0**.
- `bolsas.mn.saldo_anterior` = **2.000**, calculado por `computeBags` com otra lógica.

Dos campos distintos que un consumidor puede leer como el mismo dato. Con `range=all`,
la diferencia medida entre los balances es 1.750: se excluyen 3.750 de divisas y se parte
con 2.000 menos de saldo inicial.

## Hallazgo 3 (cosmético) — etiqueta de período equivocada

`index.js:5409`: el mapa de etiquetas no tiene `all` ni `last_month`, así que ambos caen en
`'Mes en curso'`. Medido: `range=all` devuelve `label: "Mes en curso"` con `start: 1970-01-01`.
El dueño ve "mes en curso" en una pantalla que en realidad suma toda la historia.

## Nota de contexto

La interfaz de escritura legada de Control de Efectivo está oculta por `LEGACY_CASH_UI_ENABLED = false`
(`CashControlPage.jsx:42`), y la pantalla principal opera con el ledger nuevo. El impacto visual
de los campos del endpoint legacy sigue sin verificar; no asignar gravedad económica hasta
rastrear consumidores concretos.

## Puertas abiertas para la auditoría

1. `SUM(sessions.initial_cash)` = 8.550 contra un `saldo_anterior` de 2.000: definir cuál es el
   fondo que debe heredarse y si la herencia actual pierde plata entre sesiones.
2. Varias sesiones con `inventory_id` nulo o fuera del catálogo (`almacen`, `mis_ch_1`): verificar
   si son datos de prueba o basura que contamina los totales consolidados.
3. `payment_method='transfer'` no aparece en ninguna venta (0 ventas) pero la bolsa transfer muestra
   1.000 de ingreso: sale de la venta mixta. Confirmar que el arqueo espera eso.
