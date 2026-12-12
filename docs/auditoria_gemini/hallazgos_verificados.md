# Hallazgos de Gemini verificados contra el código real

Ciclo de auditoría externa (Gemini) — ejecutor: MichuSourcing.
Commit de referencia: `5465db8` (rama `main`). Fecha: 02/12/2026.

Cada hallazgo del auditor se contrasta con el código antes de aceptarlo. Los números
de línea que cita Gemini vienen de fragmentos que envió el propio ejecutor en turnos
anteriores; el archivo real (`POSLayout.jsx`, 3 137 líneas) tiene otras coordenadas.

## Ronda 1 — POS, función `processPayment` (`client/src/components/POSLayout.jsx`)

| # | Hallazgo (Gemini) | Gravedad que le dio | Veredicto | Evidencia |
|---|---|---|---|---|
| 1 | El `catch (networkError)` guarda como offline también los 4xx/5xx | alta | **FALSO — ya corregido** | líneas 1608-1615: si `networkError.response` existe se re-lanza y se muestra el error real |
| 2 | La guarda anti doble-cobro depende de estado React, no de un `useRef` | alta | **FALSO — ya corregido** | `checkoutLockRef` en 1554-1560; se libera en el `finally` (1690) |
| 3 | Un timeout de 10 s después de que el servidor procesó duplica la venta | alta | **PARCIAL — mitigado** | la cola offline guarda `idempotency_key` (1627) y `autoSyncEngine` reenvía la MISMA clave como `offlineId` + `idempotencyKey` (117-121). Lo que queda es UX: el cajero ve "guardada offline" aunque el servidor ya la tenga |
| 4 | Si `method !== 'mixed'` pero hay ambos montos, se clasifica como `transfer` | media | **NO ALCANZABLE** | `PaymentModal` elige `mixed` cuando ambos son > 0 (60-65). La rama de `POSLayout` (1576-1582) es redundante: candidata a limpieza, no a bug |
| 5 | Sin validación aritmética en el cliente (total > 0, efectivo + transferencia, vuelto) | media | **PARCIAL** | el servidor valida y recalcula (2197-2258 de `server/index.js`); solo queda que el error aparece después del viaje al servidor |
| 6 | El payload no envía ningún campo de descuento | media | **FALSO** | `discount` viaja en el payload online (1604) y en la cola (1626); `autoSyncEngine` lo mapea (114, 98-101) y el servidor lo aplica con permiso `pos_discounts` (2203-2233) |
| 7 | camelCase online vs snake_case offline produce inconsistencia al sincronizar | media | **FALSO por diseño** | snake_case es el formato de la cola local; `autoSyncEngine` traduce a camelCase al sincronizar (104-122) |
| 8 | Sin respaldo para `paymentData.idempotencyKey` si llega `undefined` | media | **FALSO en el flujo real** | `PaymentModal` la genera siempre (`pay_<ms>_<rand>`, línea 67); la sincronización cae a `local_id` (120) |
| 9 | El chequeo de IDs temporales usa `item.id`, mientras `completedSale` usa `product_id || id` | baja | **ACEPTADO** | puede bloquear una venta válida, no corrompe datos. Pendiente decidir si se alinea a `product_id` |

## Lección de la ronda

El auditor trabajó sobre un fragmento con coordenadas viejas y con dos correcciones del
01/12 ya aplicadas. **Enviar siempre el archivo completo y actual**, no un fragmento
recortado: un fragmento desfasado produce entre 60 % y 70 % de hallazgos ya resueltos,
lo que quema turnos y desgasta la credibilidad de la auditoría.

## Hallazgo operativo del canal

Gemini **no puede abrir archivos de Google Drive** desde el hilo de auditoría (se queda
en "Determining file accessibility limitations"). El canal válido es pegar el contenido
en el mensaje; los `.txt` de Drive quedan como archivo de registro de la entrega.
