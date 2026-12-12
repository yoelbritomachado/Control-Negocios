# Auditoría Módulo 3 — Salarios y redondeo

Fecha: 2026-12-12 · Rama `wip/qa-dic01` · Evidencia: `qa/test_salario_formula.js` (17/17), build del cliente OK.

## Hallazgo corregido (P0 de negocio)

El CRM pagaba **5% de la ganancia** (`(ventas − costo) × 0.05`) en las tres rutas que calculan el salario, y lo mismo en los espejos del cliente. La fórmula del dueño (§15, Excel "Control Septiembre 2026") es:

```
salario = ventas del corte × margen de ganancia × (5% MCH / 3% M&R)
```

con margen = (Rentabilidad − 1) / Rentabilidad → MCH 1 − 1/3.3 = **0.696969697**, M&R 1 − 1/1.65 = **0.39**.

Consecuencias del código anterior:
- la base era la ganancia, no las ventas del corte;
- M&R cobraba 5% como MCH en vez de 3%;
- no se redondeaba a centenas.

## Qué quedó implementado

| Pieza | Detalle |
| --- | --- |
| `server/wage_rules.js` | Única fuente de verdad: `computeWage({ business, salesTotal })` → margen, tasa, valor crudo y valor redondeado a centenas. Tasas y márgenes ajustables con `WAGE_RATE_MCH`, `WAGE_RATE_MR`, `WAGE_FACTOR_MCH`, `WAGE_FACTOR_MR` en `settings` (si no existen, usan los valores del Excel) |
| Cierre de sesión | `wage_amount` persistido con la fórmula nueva |
| Envío a revisión y métricas de la sesión (`currentWage`) | misma fórmula |
| `GET /api/wages/diff` | la columna `formula` y por tanto la alerta `diff` ahora comparan contra la fórmula real por empresa, no contra un 5% plano de ventas |
| `client/src/lib/wageFormula.js` | espejo exacto para el cálculo offline y la vista del POS |
| `POSLayout.jsx` | los tres puntos que calculaban `profit * 0.05` usan el espejo |

## Verificación

- MCH 26.500 de ventas → 923,48 crudo → **900** persistido (múltiplo de 100).
- M&R 26.500 de ventas → 310,05 crudo → **300**.
- Pago del salario: `source='central'`, `status='paid'` → sale de la caja central (corrección del 2026-12-01 confirmada por prueba).
- Cierre real por HTTP en sandbox con 26.500 en ventas mixtas (10.000 efectivo + 5.000 transferencia + 11.500 efectivo).

## Nota para el dueño

Los salarios **ya pagados** no se recalculan: la fórmula nueva aplica desde el próximo cierre. Si se quiere comparar lo pagado históricamente contra la fórmula correcta, `GET /api/wages/diff?period=AAAA-MM` muestra la diferencia por trabajador y empresa.
