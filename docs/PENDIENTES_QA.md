# COLA DE QA — CRM Miss Chulerías

> Este archivo es la fuente de verdad del trabajo pendiente. Lo lee el agente (y el cron)
> en cada pasada: toma el primer `- [ ]`, lo ejecuta COMPLETO (probar, arreglar, verificar,
> documentar en `docs/AUDITORIA_CRM_2026-11-30.md`) y lo marca `- [x]`.
>
> Reglas: nunca borrar datos reales sin respaldo; compilar y reiniciar cuando se toque
> `server/*.js`; verificar contra el bundle servido, no solo el fuente.
>
> Estado: EN CURSO — la fuente de verdad operativa es `.qa-loop/queue.json` (máquina de estados).
> Este archivo es el espejo legible.
>
> Estado: EN CURSO — no cerrar la sesión hasta que no queden `- [ ]`.

- [x] Cierre de período: preview y cierre cuadran; pago al administrador descuenta la caja y entra en el informe por negocio

- [x] Salarios: pagar una solicitud del vendedor ahora descuenta la caja (source central/admin_period)

- [x] Rutas: las 23 páginas cargan, 0 error boundaries, títulos correctos
- [x] Header: badge de inventario ya no se corta
- [x] POS: modal de ticket (Cancelar / Guardar / Escape / anti-duplicado)
- [x] POS: candado anti doble-cobro (`checkoutLockRef`)
- [x] POS: venta rechazada por el servidor ya no se guarda como offline
- [x] POS: venta mixta (efectivo + transferencia)
- [x] Gastos: restan de la caja y suman al efectivo
- [x] Caja: `range=week` devuelve los gastos correctos
- [x] Stock: venta descuenta en la sede correcta
- [x] Stock: espejo `products.quantity` unificado y recalculado
- [x] Devoluciones: aprobar restaura stock y sincroniza el espejo
- [x] Mermas: descuentan stock (orden del recálculo corregido) y se revierten al borrar
- [x] Traslados: crear → recibir → revertir devuelve el stock exacto
- [x] Caja: `POST /api/cash-deliveries` con `requireAdmin`
- [x] Usuarios: crear, archivar, permisos sin escalada
- [x] Banco: devoluciones del banquero como asiento negativo

## Pendiente ⬜

- [x] **1. Salarios** — `POST /api/wages/request` → aprobar → `POST /api/wages/:id/pay`: verificar que el pago reste de la caja y quede atado a la sesión
- [x] **2. Cierre de período** — `/api/admin-periods/preview` y cierre real: comprobar que `wage_payments` entra en el asiento
- [x] **3. Divisas** — compra y venta de divisas: tasas aplicadas, efecto en caja, historial
- [x] **4. Compras** — alta, historial y borrado de compras
- [x] **5. POS efectivo** — venta simple en efectivo de punta a punta
- [x] **6. POS transferencia** — venta simple por transferencia
- [x] **7. POS descuento** — descuento por producto y por total (¿viaja en el payload?)
- [x] **8. POS devolución** — devolución iniciada desde el punto de venta
- [x] **9. POS pagar gasto** — registrar un gasto desde el POS y ver la caja bajar
- [x] **10. Entradas** — registrar entrada de mercancía, documentos adjuntos, historial
- [x] **11. Traslados UI** — crear, recibir y revertir desde la pantalla (no solo API)
- [x] **12. Mermas UI** — alta desde pantalla con evidencia
- [x] **13. Banquero UI** — entregar, devolver, umbral de custodia
- [x] **14. Inventario** — crear, editar y eliminar producto con galería
- [x] **15. Precios** — cambio masivo de precios y su reflejo en el POS
- [x] **16. Nexus** — nodos, autorización para trabajar, borrado a papelera
- [x] **17. Configuración** — tasas de cambio y ajustes del negocio
- [x] **18. Análisis y Dashboard** — que las cifras cuadren contra la base de datos
- [x] **19. Cierre de sesión (arqueo)** — cierre real desde la UI con conteo de efectivo
- [x] **20. Registro de sucesos** — que los eventos queden registrados y se lean bien
