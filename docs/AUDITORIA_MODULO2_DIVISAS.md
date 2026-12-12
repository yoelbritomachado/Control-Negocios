# Auditoría Módulo 2 — Divisas globales

Fecha: 2026-12-12 · Rama `wip/qa-dic01` · Evidencia: `qa/test_divisas_auditoria.js` (14/14) y consultas de solo lectura a `server/inventory.db`.

## Qué se verificó

| Punto | Resultado | Evidencia |
| --- | --- | --- |
| La compra queda ligada a la sesión | OK | `POST /api/currency-purchase` escribe `session_id`, `user_id`, `date` | 
| Saldo global único | OK | `SUM(amount_divisas)` sobre todas las compras de la moneda, sin filtro por empresa ni kiosco: el valor subió 5 al comprar 5 USD en una sola sesión |
| Efecto exacto en caja | OK | Compra de 5 USD a 400 = 2.000 MN; `/api/sessions/available-cash` pasó de 5.000 a 3.000 |
| Historial global | OK | `GET /api/history/currency-purchases` con filtros `from/to/currency/user/status`, solo Dueño/Admin |
| Rechazo de montos inválidos | OK | `parseMoney` + regla `> 0` y arqueo canónico `computeSessionCash()` antes de escribir |

## Hallazgo corregido (P1)

`DELETE /api/currency-purchases/:id` borraba la fila sin rastro. Una compra descuenta efectivo del kiosco y suma a la bolsa global de la banca; borrarla de un día ya cerrado alteraba caja y banca históricas sin dejar evidencia. Como la regla del dueño es que **las divisas son un ticket de auditoría**, se corrigió así:

1. Nueva tabla `divisas_audit_log` (`server/divisas_audit.js`, esquema idempotente `P1_DIVISAS_AUDIT_001`) con la fila completa en JSON, actor, rol, sesión, estado de la sesión y motivo.
2. El borrado de una compra perteneciente a una sesión **cerrada** responde 400 y no se ejecuta; el ajuste se registra, no se destruye.
3. Consulta de la bitácora: `GET /api/history/divisas-audit?limit=` (Dueño/Admin).

## Pendiente conocido

- La bitácora no tiene pantalla todavía; se consulta por API. Se montará junto al historial de divisas en el Módulo 6 (revisión visual).
