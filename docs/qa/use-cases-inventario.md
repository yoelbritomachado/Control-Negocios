# QA — Inventario y Precios

**Ejecutado**: 19/09/2026 · Playwright contra http://localhost:3002 · usuario qa_ag2 · datos solo entidades "QA TEST" (limpiadas al final de cada caso).

## Casos de uso verificados

| # | Caso de uso | Resultado |
|---|---|---|
| 1 | Login qa_ag2 (usuario + PIN 1234) | ✅ OK — redirige a la app, sesión recordada, rol Dueño, inventario activo ALMACÉN. |
| 2 | Crear producto nuevo (fix inventory_id) | ✅ OK — "QA TEST Producto Alpha" (stock 10, PV $100) aparece en el listado de ALMACÉN; catálogo 1592→1593. El fix de hoy funciona: el producto nuevo recibe el inventory_id del inventario activo. |
| 3 | Editar producto | 🐛 **INV-01** — el precio manual se actualizó ($100→$120, confirmado en DB) pero el stock NO (quedó 10 aunque el confirm decía "Stock: 10 ➔ 12"). El server `PUT /api/products/:id` ignora `quantity` por diseño; el modal de edición ofrece el campo y lo menciona en el confirm → cambio fantasma. |
| 4 | Etiquetas de producto (EXCEL-04) | ✅ con observación — asignar "QA Etiqueta" desde el modal la persiste en `product_tag_map` (verificado en DB). **Pero** el listado no muestra badge de etiqueta ni el filtro del toolbar la incluye (solo colores legacy Roja/Azul/...). |
| 5 | Galería de imágenes | ✅ OK — SUBIR FOTO → crop (reactEasyCrop) → "Recortar y Usar" → GALERÍA (1/5) → 4 variantes persistidas en `product_images` (med/sm/thumb/orig). Badge de foto visible en la fila del listado. |
| 6 | Confirm de edición | ✅ OK — confirm nativo "⚠️ ATENCIÓN: modificando manualmente..." antes de aplicar cambios. (Ver INV-01: menciona stock que luego no se aplica.) |
| 7 | Aumento/rebaja masiva (EXCEL-03) con producto QA | ✅ con observación — modo "Producto individual": vista previa (afectados 1, cambio efectivo 1), aplicar +10% persiste en `price_changes` (old 120 → new 100, redondeo a centenas más cercano: 132→100) + lote en `price_batches` (`bulk-…`, mode single, affected 1). **Ojo**: el redondeo es al múltiplo de 100 MÁS CERCANO (Math.round), no hacia arriba — con precios <150 un "+10%" puede resultar rebaja efectiva. |
| 8 | Historial por producto (EXCEL-05) | ✅ OK — panel "HISTORIAL DE PRECIOS DEL PRODUCTO" en modo individual muestra fecha, usuario, 100→120. |
| 9 | Historial por lote (EXCEL-06) | ✅ OK — "Historial de aumentos y rebajas" lista los batches (fecha, usuario, %, INDIVIDUAL/MASIVO, productos afectados, descripción del grupo) con filtros de fecha. |
| 10 | /inventario-valorizado (Fase B) | ✅ OK — "Ventas Posibles" $7.123.800 (ALMACÉN 80 ítems · 1514 uds), secciones de conteo físico y cambios de precio presentes, sin errores de consola. |
| 11 | Traslado ALMACÉN → MIS CH. 1 (QA) | ✅ OK — creado (pending, created_by correcto del fallback), stock origen 10→9; **recepción** desde MIS CH. 1 (botón ✅ en /historial/traslados con inventario destino activo): stock destino 0→1, status received; **reversión** vía "Reversión Inteligente": stock restaurado (origen 10, destino 0), status reverted con nota. |
| 12 | Limpieza de entidades QA | ✅ OK — borrados producto QA TEST, etiqueta "QA Etiqueta", imágenes (DB + 4 archivos en uploads), price_changes/batch, traslado #3, inventario "QA ALM" (basura de este run) y notificaciones asociadas. Verificado 0 filas residuales. |

## 1. Login
Pasos: logout del usuario previo → /login → llenar "Correo Gmail o Usuario"=qa_ag2 y PIN=1234 → Enter.
Resultado: ✅ ingreso correcto, `mch_current_user_name=qa_ag2`, rol owner. Evidencia: consola sin errores (2 warnings de PWA).

## 2. Crear producto (fix inventory_id)
Pasos: /inventario → botón "Nuevo" → formulario (nombre, cantidad 10, PV manual 100) → "Guardar Producto" → buscar "QA TEST".
Resultado: ✅ fila `QA TEST Producto Alpha | Sin código | 10 | $100.00 | MANUAL` visible en ALMACÉN, catálogo 1592→1593. Evidencia: listado filtrado + contador.

### ⚠️ Hallazgo de sesión (INC-01)
Durante la sesión, la página se recargó sola varias veces aterrizando en rutas distintas (/analisis, /historial*, /configuracion) sin interacción del usuario. Instrumentado pushState/replaceState/pagehide: no se pudo reproducir con instrumentación activa (posible Service Worker / restauración de ruta). **A seguir de cerca** — si reproduce en uso real, revisar `AutoSyncEngine` y el SW de la PWA.


## 3. Editar producto
Pasos: fila → botón ✏️ → cambiar PV 100→120 → "Actualizar" → confirm nativo → aceptar.
Resultado: ✅ PV actualizado a $120 (verificado en UI y DB `products.sale_price_manual`). Evidencia: fila + SELECT en inventory.db.

### ⚠️ INV-01 (medio): edición de stock silenciosamente ignorada
El modal de edición permite cambiar STOCK y el confirm avisa "Stock: 10 ➔ 12", pero el PUT /api/products/:id del server NO actualiza `quantity` (los cambios de stock van por otro flujo). El usuario cree que cambió el stock y no cambió nada. Fix sugerido: deshabilitar/ocultar el campo stock en modo edición, o aplicar el delta vía el endpoint de ajustes. Evidencia: confirm "10 ➔ 12" aceptado → DB siguió en 10.

## 4. Etiquetas de producto (EXCEL-04)
Pasos: modal editar → select ETIQUETA → "QA Etiqueta" → Actualizar → confirm.
Resultado: ✅ persistido en `product_tag_map` (tag_id 2) y visible en el filtro de Precios. Observación: el listado de /inventario no muestra badge de etiqueta ni filtro por tags (solo colores legacy).

## 5. Galería de imágenes
Pasos: modal editar → SUBIR FOTO → PNG 1px → crop (reactEasyCrop) → "Recortar y Usar" → GALERÍA 1/5 → Actualizar.
Resultado: ✅ 4 variantes persistidas en `product_images` (med/sm/thumb/orig) + badge de foto en la fila. Evidencia: SELECT product_images + archivos en server/uploads.

## 6. Precios: aumento individual (EXCEL-03/05/06)
Pasos: pestaña 💲 Precios → modo "Producto individual" → select QA TEST → % 10 → vista previa → Aplicar +10%.
Resultado: ✅ con observación. Vista previa: "QA TEST: 120 → 100, Dif -20". Aplicado: price_changes (old 120 → new 100) + price_batches (mode single, affected 1). Historial por producto (EXCEL-05) e historial por lote (EXCEL-06) muestran el cambio y el batch correctamente.
### ⚠️ INV-03 (bajo): redondeo a centenas MÁS CERCANO, no hacia arriba
`roundToHundreds` usa Math.round(x/100)*100. Con precios <150 un "+10%" produce rebaja efectiva (120+10% = 132 → 100). El copy "nunca 3.250 → 3.300" sugiere redondeo hacia arriba; para precios en centenas de CUP ambos coinciden, pero conviene decidir la regla y documentarla.

## 7. /inventario-valorizado (Fase B)
Pasos: sidebar → /inventario-valorizado.
Resultado: ✅ carga sin errores. "Ventas Posibles" $7.123.800 (ALMACÉN: 80 ítems · 1514 uds). Secciones de conteo físico y cambios de precio presentes.

## 8. Traslado ALMACÉN → MIS CH. 1
Pasos: /traslados → origen ALMACÉN, destino MIS CH. 1 → buscar "QA TEST" → agregar (1 ud) → Enviar Traslado.
- Creación ✅: alert "Traslado creado exitosamente", transfer id=3 pending, stock origen 10→9, transfer_items correcto.
- Recepción ✅: activar MIS CH. 1 en el selector → /historial/traslados → botón ✅ "Recibir y confirmar ingreso" → alert éxito, status received, stock destino 0→1.
- Reversión ✅: botón ↩ "Revertir / Cancelar traslado" → modal "Reversión Inteligente" (verifica existencias: "todas las unidades disponibles y serán restituidas") → Confirmar → alert éxito, status reverted con nota, stock restaurado (origen 10, destino 0).

### ⚠️ INV-02 (medio): atribución de usuario incorrecta (fallback owner)
Las acciones del browser con sesión qa_ag2 (edición de precio, cambios de precios masivos, traslado) se registran con usuario `yoelbritomachado` / id 4 en `price_changes.changed_by` y `transfers.created_by`, no con qa_ag2 (id 24). Causa raíz: el client no manda Authorization (localStorage `mch_token` vacío) y el server cae al fallback owner. Distorsiona auditoría: cualquier QA/usuario anónimo figura como el dueño. Evidencia: users table (24=qa_ag2) vs DB rows.

## 9. Limpieza
Borrados (con backup previo en Temp): producto QA TEST, etiqueta "QA Etiqueta", product_tag_map, product_images (+4 archivos uploads), price_changes (2), price_batches del run, transfer #3 + transfer_items, inventario "QA ALM" (basura creada hoy 09:13), notificaciones 14/15. Verificado: 0 filas residuales para todas.
