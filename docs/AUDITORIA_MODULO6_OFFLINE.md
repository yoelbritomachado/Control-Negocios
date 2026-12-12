# Auditoría Módulo 6 — Offline, gates de UI y CORS

Fecha: 2026-12-12 · Rama `wip/qa-dic01` · PR #3

## Qué se revisó

El módulo 6 cubre lo que protege al negocio cuando la red falla o cuando alguien
escribe una URL que no le corresponde: cola offline del POS, idempotencia del QR
de traslado, los gates de rol de la interfaz y la lista de orígenes permitidos
para el navegador.

## Problemas encontrados y corregidos

| # | Severidad | Problema | Corrección |
| --- | --- | --- | --- |
| 1 | P1 | `RoleGate` con `requireAdmin` **nunca** evaluaba la condición: `ok` quedaba en `true`, así que un vendedor que escribía `/usuarios`, `/admin/fondos` o `/admin/banquero` veía la pantalla completa de administración | `requireAdmin → isAdmin` en `EnablementGuard.jsx`; `useRole` pasa a *fail-closed* (sin rol guardado asume Vendedor) |
| 2 | P1 | Reaplicar el mismo lote QR de traslado volvía a **sumar** stock al destino (20 → 22 → 25) y no descontaba del origen | Un lote ya `received` responde `duplicate:true, applied:false`; el alta descuenta del origen |
| 3 | P2 | La lista `allowedOrigins` era decorativa: cualquier origen desconocido terminaba en `callback(null, true)` y solo dejaba un `console.warn('…permitido en desarrollo')`, llenando el log de ruido | `isAllowedOrigin()` real: lista explícita + `localhost`/`127.0.0.1` + `*.ts.net` + CGNAT `100.x`; el resto se deniega (`CORS: origen denegado`) |

## Evidencia de las pruebas

`qa/test_modulo6_offline.js` — **15/15**

| Comprobación | Resultado |
| --- | --- |
| Venta offline con la misma clave local | Una sola fila en `sales`; el reenvío devuelve la misma venta |
| QR de traslado reenviado | `duplicate:true`, stock sin cambios |
| QR de traslado nuevo | Descuenta del almacén y suma al kiosco (saldos cuadran) |
| Merma y devolución offline | Se aplican una sola vez |

Preflight CORS medido con `curl -X OPTIONS` sobre un snapshot `VACUUM INTO`
(puerto 3098) y luego sobre producción (`:3002`):

| Origen enviado | Respuesta | `Access-Control-Allow-Origin` |
| --- | --- | --- |
| `https://evil.example` | 200 (manejador de respaldo) | **ausente** → el navegador bloquea |
| `http://100.125.242.78:3002` | 204 | reflejado |
| `http://localhost:5173` | 204 | reflejado |
| `https://laptop-yoe.tail86c2a0.ts.net:10000` | 204 | reflejado |

## Verificación visual

Recorrido con `ego-browser` sobre una copia sandbox de la base: 10 páginas como
Dueño, 5 como Administradora y 5 como Vendedora, con capturas en `docs/capturas/`.
El vendedor recibe "Acceso restringido" en `/usuarios`; la administradora ve
`/admin/fondos` con "REPORTE DE HOY" y "PENDIENTES DE DECIDIR" y **sin** el bloque
de pérdidas que es exclusivo del Dueño.

## Riesgo residual

El CORS deniega orígenes ajenos, pero el CRM no valida la cabecera `Origin` en
peticiones sin navegador (curl, scripts). Eso no es un control de acceso: la
autorización sigue dependiendo del token de sesión, que es lo correcto.
