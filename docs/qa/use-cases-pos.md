# QA POS — Miss Chulerías CRM (qa_ag1)

App: http://localhost:3002 · Build fresco con fixes · Fecha: 2026-09-19

## Casos de uso

| # | Caso de uso | Pasos | Resultado | Evidencia |
|---|-------------|-------|-----------|-----------|
| 1 | Login POS (qa_ag1) | Cerrar sesión previa (qa_agente) → /login → usuario qa_ag1 + PIN 1234 → submit | OK — entra a la app (redirect a /) | URL cambió a / sin error |
| 2 | Acceso a /pos según tipo de inventario | Con inventario activo ALMACÉN (warehouse): /pos redirige a /entradas; con MIS CH. 1 (kiosk): aparece link "Punto de Venta" e "Historial de Ventas" | OK (comportamiento esperado según App.jsx InventoryAwarePOS) | localStorage mch_inventory=almacen_2 → redirect /entradas; con mis_ch_1_2 → links visibles |
| 3 | Iniciar turno en POS | /pos → modal Iniciar Turno → efectivo inicial $1000 → ABRIR SESIÓN | OK — POS activo: carrito vacío, TOTAL $0, botones Guardar/Cobrar, panel Tickets y ventas del turno, barra BONUS visible ($0/$30.000 vendedor, $0/$40.000 admin) | texto de pantalla tras abrir turno |
| 4 | Búsqueda de producto en POS | Escribir "ARETES PERLA" en Buscar producto | OK — "1 resultado", tarjeta con nombre, stock 34 y precio $300.00 | texto pantalla |
| 5 | Agregar al carrito (clic en resultado) | Clic en resultado de búsqueda | OK — carrito: ARETES PERLA x1, TOTAL $300.00, stock visible baja a 33 | mch_cart en localStorage |
| 6 | Sumar cantidad (+) | Clic botón "+" 2 veces | OK — qty 2, TOTAL $600.00, stock UI 32, mch_cart actualizado | mch_cart quantity:2 |
| 7 | Restar cantidad (−) | Clic botón "−" 1 vez | OK — qty 1, TOTAL $300.00, stock UI 33 | pantalla |
| 8 | Agregar 2do producto | Buscar "ANILLOS 4" → clic resultado | OK — carrito con 2 ítems ($300 + $2000 = $2300) | mch_cart |
| 9 | Quitar ítem del carrito | Clic botón eliminar (rose) en ARETES PERLA | OK — queda solo ANILLOS 4 x1, TOTAL $2000 | mch_cart |
| 10 | Cobrar — PaymentModal abre | Clic Cobrar con carrito $2000 | OK — modal "Cobrar Venta", TOTAL $2000.00, inputs Efectivo (2000.00) / Transferencia, Recibido/Total/Limpiar/CONFIRMAR | pantalla |
| 11 | Pago mixto + vuelto | Transferencia 1200 → efectivo baja auto a 800.00; luego efectivo 1000 → Recibido $2200, Cambio $200.00 | OK — cálculo mixto y cambio correctos | pantalla modal |
| 12 | Confirmar venta mixta | Clic CONFIRMAR | OK con observación — Venta #4206 creada ONLINE $2000.00, carrito vaciado, stock server-side 12→11 verificado por API; el API registra payment_method="mixed" (cash 1000 + transfer 1200) correctamente, PERO el ticket en UI muestra label "EFECTIVO" siendo mixto (bug cosmético de label) | GET /api/history/sales → ticket 4206 mixed |
| 13 | QR de venta | Clic QR en ticket 4206 → modal "Código QR de Venta / Sincronización" → Copiar código crudo → Cerrar | OK — payload copiable `MCH\|SALE\|1/1\|eNpVjsFKw0AURX9F7vpF3oxp...` | clipboard capturado |
| 14 | Borrar ticket / anular venta | Clic Borrar en ticket → Confirmar | **FALLO (corregido y VERIFICADO)** — antes: UI borraba el ticket solo del estado local y la venta seguía en el server (causa: `handleDeleteSale` tenía `// TODO: Llamar al backend`). Fix: llama `api.delete(\`/sales/${saleId}\`)`. **Re-verify con vite dev (5199)**: venta QA #4207 ($300) creada y borrada → ticket eliminado del server (historial queda sin 4207) y stock de ARETES PERLA restaurado 33→34 | GET /api/history/sales + GET /api/products post-delete |
| 15 | Fix anulación de venta (server ya tenía DELETE /api/sales/:id que devuelve stock y valida sesión abierta) | Patch POSLayout.jsx `handleDeleteSale` → `await api.delete(\`/sales/${saleId}\`)` + manejo de error con ConfirmModal | VERIFICADO EN RUNTIME — esbuild transform OK + flujo completo probado en vite dev (ver caso 14) | diff en POSLayout.jsx L1447 |

## Cleanup post-QA

- Venta QA #4206 ($2000 mixta) y #4207 ($300 efectivo) eliminadas del server vía DELETE /api/sales (stock restaurado: ANILLOS 4 → 12, ARETES PERLA → 34).
- Turno QA (session 6, qa_ag1, MIS CH. 1) queda ABIERTO con 0 tickets — cerrarlo o reutilizarlo en próxima QA.

## Pendientes (no cubiertos en esta sesión)

- Efectivo con redondeo a centenas (PaymentModal, ej. cobrar $2300 con $2400).
- Pago solo transferencia y pago solo efectivo (el mixto quedó probado).
- Ticket temporal con nombre (botón Guardar / mch_saved_sales).
- Devoluciones (Devolución → Procesar; descuenta del efectivo del turno).
- Descuentos por producto (discount_percent — soportado en offline DB, flujo UI pendiente).
- Sincronización offline / IndexedDB (mch_cart en localStorage OK, IndexedDB no auditada).

## Verificación OFFLINE→SYNC end-to-end (19/09, sesión posterior del agente principal)

Simulación real con server APAGADO (proceso muerto, puerto 3002 sin listener) y pestaña viva con sesión iniciada (usuario qa_verif, MIS CH. 1):

| Caso | Resultado | Evidencia |
|---|---|---|
| Venta online (server arriba) | ✅ OK | venta #4208, $150 cash, user_id=qa_verif (30), mis_ch_1_2, stock sede 10→9 |
| Reload de página con server caído | ✅ sin crash | app carga desde IndexedDB (mch_local_db: 1593 productos cacheados); etiquetas de inventario degradadas "Sin empresa" (MEJORA-1) |
| Búsqueda offline de producto | ⚠️ parcial | aparece en grid pero con "S/C / Stock: 0 (Venta contingencia)" — el cache por-sede no trae quantity (MEJORA-2) |
| Venta offline (server caído) | ✅ OK | alerta "⚡ Venta Guardada Offline"; registro commit en IndexedDB `pending_sales` verificado inmediatamente (local_id=offline_sale_…nhfx0, status=pending) |
| Reconexión + autoSync | ✅ OK | polling del AutoSyncEngine subió la venta SOLO en ~6-10s: status=synced, server_id=4209; server la guardó con notes=[OFFLINE_REF:…], stock sede 9→8, atribución correcta a qa_verif |
| Login SIN server | ❌ bloqueante esperado | no hay login offline: si la sesión expira sin internet, no se puede entrar (las tablets deben mantener sesión; considerar PIN local cacheado) |
| QR dispositivo→dispositivo | ⚠️ no verificado en vivo | código presente (UnifiedSyncModal genera QR; POST /transfers/qr-import en server); falta prueba con 2 dispositivos reales |
| Pérdida anómala de la 1ª venta offline | 🐛 sospecha de entorno de pruebas | en el 1er intento el contexto del navegador murió (tab→about:blank) y la venta desapareció de la cola; el re-test con pestaña viva persistió bien. En tablet real Chrome persiste IndexedDB a disco tras commit — riesgo bajo, pero probar en hardware real (modo avión, PWA instalada) |

## SOBREGIRO-01: conflicto de stock entre 2 dispositivos offline (19/09, arreglado y verificado)

**Escenario simulado**: producto con stock 3; dispositivo A vende 2 offline, dispositivo B vende 2 offline del mismo SKU; ambos sincronizan al volver la conexión.

| Caso | Resultado | Evidencia |
|---|---|---|
| Sincronización A (stock 3→1) | ✅ venta aceptada | venta #4213, sin warnings |
| Sincronización B (stock 1→**-1**) | ✅ venta aceptada + **aviso generado** | venta #4214, `stock_warnings:[{product_id, name, inventory_id, quantity_left:-1}]` en la respuesta |
| Retry de A (mismo offlineId) | ✅ **dedupe**: misma venta #4213, stock sin doble descuento | índice único `idempotency_key` + catch de carrera |
| Venta C sobre producto ya negativo | ✅ aceptada, sin notificación duplicada | solo avisa en el cruce a negativo |
| Notificación al owner/admin | ✅ 2 filas (owner real + admin), campanita del Header | `notifications.type='stock_shortfall'`, data con product/sede/déficit/sale_id |

**Diseño**: el server NUNCA rechaza una venta por falta de stock (el dinero y la mercancía ya cambiaron de manos — rechazarla rompería la realidad contable). En su lugar: acepta, permite stock negativo temporal, y en el cruce a negativo inserta una notificación `stock_shortfall` para owner/admin con los datos para mandar entrada/traslado. SQLite (better-sqlite3) serializa las escrituras: dos sincronizaciones simultáneas no corrompen el stock, solo lo dejan negativo — que es exactamente lo que pasó físicamente.
**Pendiente (MEJORA-3)**: resaltar en rojo el stock negativo en la página de Inventario; y el toast `stock_warnings` en el POS del dispositivo que sincroniza.

## Notas

- La sesión inicial del navegador estaba como qa_agente; se cerró sesión y se ingresó con qa_ag1.
- POSMenu (sidebar) es gated por tipo de inventario: POS solo visible en kioscos.
- Server vivo PID 94620 no fue tocado (ninguna instancia nueva lanzada).
- Nada se commiteó a git.
