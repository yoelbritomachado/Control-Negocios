# Auditoría Módulo 5 — Permisos, carnet y reset de fábrica

Fecha: 2026-12-12 · Rama `wip/qa-dic01` · Evidencia: `qa/test_modulo5_roles.js` (23/23) y `qa/test_modulo5b_reset.js` (9/9).

## Hallazgos corregidos

### 1. La nómina entera estaba sin barrera (P1)

`GET /api/wages/diff?period=` respondía **200 a cualquier sesión, incluida la de una vendedora**, y devolvía salarios pagados y formula de todos los trabajadores con nombre. Ahora exige `authenticate + checkAdmin`; la vendedora recibe 403 y sin sesión no responde nada.

### 2. El reset de fábrica no funcionaba (P0)

`POST /api/factory-reset` abortaba **siempre** con ROLLBACK: al borrar las tablas aparecían `FOREIGN KEY constraint failed` en `sales`, `wage_payments`, `inventories`, `sales_sessions` y `companies`, porque las referencias son circulares (`sales_sessions.wage_payment_id ↔ wage_payments.session_id`, fondos → sesiones e inventarios). Se corrigió difiriendo las claves foráneas dentro de la transacción (`defer_foreign_keys = ON` + `OFF` al confirmar). Además el reset ahora también limpia las tablas nuevas del fondo de kiosco y la bitácora de divisas, que quedaban como datos huérfanos.

### 3. El carnet de identidad era opcional (P1)

Ni el servidor ni la pantalla lo exigían: se podía registrar a una persona sin número ni foto. Ahora:

- `POST /api/users` responde 400 si falta el número o la foto del carnet (la comprobación de rol va primero: un admin que intenta crear un dueño sigue recibiendo 403).
- `PATCH /api/users/:id` no permite borrar una foto de carnet ya cargada.
- `UsersPage` valida ambos datos antes de enviar, con el mensaje que ve la persona que registra.

## Verificado sin cambios

| Comprobación | Resultado |
| --- | --- |
| Vendedor bloqueado en usuarios, banquero, divisas, fondos y nómina | 403 en las siete rutas |
| Vendedor no se asciende | `PATCH /api/users/:id` 403 y `profile/me` no cambia el rol |
| Admin no crea dueños ni administradores | 403; sí crea vendedores con carnet |
| Privacidad de la banca | Dueño 200 con saldo, admin 403 y `my-summary` sin saldo |
| Token inventado | 401 |
| Reset preserva configuración y respaldos | `settings` intacto, usuarios intactos, ZIP viejo en `BACKUP_DIR` intacto |

## Nota sobre el cubrefranco

El cubrefranco (vendedor conectado a dos o más puntos de venta) es hoy una **etiqueta visual en Nexus**: se dibuja cuando el nodo del vendedor tiene dos padres. No hay restricción de datos que lo impida ni que lo exija, y la regla del fondo ya impide que una persona tenga dos posiciones de fondo al mismo tiempo (una por kiosco). No se agregó bloqueo para no romper el caso real de quien cubre dos sedes.
