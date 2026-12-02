# Auditoría funcional del CRM — 30 de noviembre de 2026

**Alcance:** recorrido completo de las 28 rutas del CRM, verificación de flujos de negocio, y auditoría visual de las 28 pantallas (imágenes analizadas con Gemini).
**Método:** navegación real con clics, lectura de la base `inventory.db`, verificación en DOM y capturas de pantalla.

---

## 1. Cobertura técnica (verificada)

| Comprobación | Resultado |
|---|---|
| Rutas recorridas | 28 de 28 |
| Errores de consola JS | 0 en todas las rutas |
| Desbordamiento horizontal de página | 0 en todas las rutas |
| Backend `:3002` | Arriba, `/api/health` responde |
| Páginas con spinner eterno | 0 (las que parecían colgadas cargan en 4–8 s) |

---

## 2. Fallos confirmados con evidencia (críticos primero)

### 2.1 El salario no se registra si no se liquida en el cierre — CRÍTICO
- `wage_payments` está **vacía** aunque las sesiones 8 y 9 calcularon $47.50 y $95.00.
- Causa raíz en `server/index.js` (~línea 2668): todo el bloque de inserción de `wage_payments` está dentro de `if (wantWageWithdrawal && withdrawableWage > 0)`. Si el cajero no marca "liquidar salario", **no se inserta nada**: ni pagado ni pendiente.
- Consecuencia: `Historial de Salarios` sale vacío y el dinero del trabajador no existe para el sistema.
- **Fix:** insertar siempre una fila con `status='pending'` cuando no se liquida en el turno.

### 2.2 IDs de inventario colgantes (`'alm'`) — CRÍTICO
- `users.inventory_id` por defecto es `'alm'` (migración vieja). Afectados: usuario 4 (dueño) y 35 (QA).
- Los IDs reales son `mis_ch_1`, `mis_ch_2`, `almacen`, `mr_kiosco_1`, `mr_kiosco_2`, `mr_almacen`.
- Consecuencia: sesiones con `inventory_id = 'alm'`, gastos que se pierden en los reportes, y "Sin empresa" en historiales.
- **Fix:** migrar `'alm'` → `'almacen'` en `users` y corregir el default del alta de usuarios.

### 2.3 El informe de período no cuenta los gastos — ALTO
- UI muestra "Gastos $0.00" con un gasto real de $300 registrado.
- Causa en `routes_admin_period.js:128`: filtra por `COALESCE(ss.inventory_id, u.inventory_id, '')`, y el gasto cae en el usuario con `'alm'`, que no existe en `inventories`. El gasto se descarta.

### 2.4 El ledger nuevo de Control de Efectivo nunca se alimenta — ALTO
- `cash_accounts`: 10 cuentas creadas. `cash_operations`: 0. `cash_entries`: 0.
- Pero `cash_deliveries` tiene 2 entregas reales ($2.950 del cierre + 2 USD al banquero).
- La UI legacy está oculta (`LEGACY_CASH_UI_ENABLED=false`), así que **el dinero se mueve y no aparece en ningún lado**.

### 2.5 `products.quantity` no se sincroniza con `product_inventory` — ALTO
- Tras aprobar una devolución con `stock_restored = 1`, `product_inventory` subió 7→8 pero `products.quantity` siguió en 7.
- El stock global y el stock por sede divergen con cada devolución, merma o traslado.

### 2.6 Variación de KPI fija en 100.0% — ALTO
- En `/`, `/dashboard` y `/analisis`, las cuatro tarjetas muestran `100.0%` como variación, incluso comparando $1.4M contra $2.9M (debería ser ≈ −51.7%).
- Además "Margen neto 97.8% · vs $98.1" mezcla porcentaje con símbolo de moneda.

### 2.7 Encabezado con título equivocado — MEDIO
- `/admin/banquero` y `/admin/periodos` muestran `h1 = "Análisis : MIS_CH_1"` en lugar de "Banquero (Custodio)" y "Cierre de Período".
- Verificado en DOM. El resto de las rutas sí muestra su título correcto.

### 2.8 Devolución sin venta vinculada — MEDIO
- `returns` #1: `sale_id = null`, $3.500, aprobada. No hay forma de auditar qué venta revirtió.

### 2.9 Sesiones sin sede — MEDIO
- Sesiones 6, 7 y 8 con `inventory_id = null`.
- Causa: `SessionGuard.jsx` lee `mch_current_inventory` pero el carrito guarda `mch_inventory`. Parche aplicado en frontend + respaldo backend, **falta rebuild del cliente**.

### 2.10 Páginas con DOM gigante sin paginación — MEDIO (rendimiento)
| Ruta | Alto de página | Botones |
|---|---|---|
| `/inventario` | 122.851 px | 1.835 |
| `/entradas` | 146.780 px | — |
| `/historial` | 113.309 px | — |
| `/historial/ventas` | 167.567 px | — |

- `/historial/ventas` tarda ~4–8 s en pintar 1.987 ventas sin paginar. No es un spinner eterno: carga, pero lento.

### 2.11 El swipe del Banquero nace fuera del viewport — MEDIO (UX)
- El control arranca en y≈679 con viewport de 677 px. En pantallas bajas el usuario no lo encuentra.

### 2.12 La sesión expira muy rápido — MEDIO
- Durante la auditoría hubo que re-loguear 4 veces. El token no persiste entre navegaciones.

### 2.13 Datos de negocio sospechosos (no es bug de cálculo) — MEDIO
- `/entradas`: Costo total $19.203.837,13 · Venta estimada $10.971.950,00 · Ganancia bruta −$8.231.887,13 · Rentabilidad −42,9%.
- **La aritmética es correcta** (venta − costo = ganancia; ganancia ÷ costo = −42,9%). El problema es el dato: el costo por unidad supera el precio de venta estimado. Revisar cómo se cargan los costos.
- `/nexus`: "EMPLEADOS 0" con usuarios existentes. Contador mal alimentado.

---

## 3. Hallazgos visuales (auditoría con Gemini)

### Confirmados
- `/usuarios`: el badge de rol "Dueño" aparece duplicado junto al nombre.
- `/admin/banquero`: "Admin: −0.00" (cero negativo visible).
- `/control-efectivo`: en la fila MN, "Conteo real" y "Diferencia" quedan vacías sin guion ni placeholder.
- `/inventario-valorizado`: importes sin separadores de miles ($ 19942900.00).
- `/inventario`: el botón "+ Nuevo" salta de línea, queda huérfano bajo los filtros.
- Selector de fecha en inglés (`mm/dd/yyyy`) y en `/inventario-valorizado` el mes en inglés ("November 2026") dentro de una interfaz en español.

### Descartados por ser artefactos de la captura
- "Subtítulo recortado a la izquierda" en 14 vistas: **falso**. La etiqueta amarilla del mosaico tapaba el inicio del texto. Medido en DOM: `scrollWidth == clientWidth`, sin recorte.
- "Título truncado con elipsis": **falso** por la misma razón. El `h1` no tiene overflow.
- "Tabla de entregas sin estado vacío": **falso**. El texto "Sin entregas en el período seleccionado" sí existe.
- "EMPLEADOS 0 → EMPRESAS 0": **falso**, dice `EMPRESAS 1`.

### Sin verificar
- Alertas de "stock bajo" con 1.654 productos: puede ser umbral mal configurado. Requiere revisar la regla de stock mínimo.

---

## 4. Flujos probados de punta a punta (funcionan)

| Flujo | Resultado |
|---|---|
| Abrir turno con fondo $2.000 | OK |
| Venta en efectivo $950 (stock 10→9) | OK |
| Gasto $300 (Limpieza) | OK |
| Compra de divisas 5 USD | OK, ticket pendiente |
| Devolución con foto obligatoria | OK, aprobada |
| Arqueo y cierre de sesión | OK, cuadra y asienta en `cash_deliveries` |
| Traslado mis_ch_1 → mis_ch_2 | OK, descuenta origen y suma destino |
| Entrega al banquero (swipe) | OK, 2 USD, `banker_deliveries` |
| Origen de fecha (servidor/internet/local) | OK, guarda y persiste |
| Tasas de cambio (750→752→restaurado) | OK, persiste |
| Crear tipo de gasto "Inspector" $150 | OK |

---

## 5. Pendiente de probar

- Historial de Ventas: editar y borrar venta, cascada de devoluciones/gastos.
- Historial de Salarios y Divisas a fondo.
- Mermas desde la UI (el formulario no se limpia tras registrar).
- Registro de Sucesos: filtros y exportación JSON/CSV.
- Migración: importación real de `.mnx`.
- Nexus: interacción con nodos.
- Unificar producto.
- Inventario Valorizado: edición de precios.
- Entradas/Compras: registro completo de una compra.
- Todos los modales y pop-ups uno por uno.

---

## 6. Orden recomendado de corrección

1. `wage_payments` en el cierre (2.1) — rompe la nómina.
2. Migración `'alm'` → `'almacen'` (2.2) — contamina reportes.
3. Ledger de Control de Efectivo (2.4) — rompe la confianza en los números.
4. Filtro de gastos en informe de período (2.3).
5. Sincronización `products.quantity` (2.5).
6. Variación de KPI (2.6).
7. Títulos de encabezado (2.7).
8. Rebuild del cliente para el fix de `SessionGuard` (2.9).
9. Paginación/virtualización de las cuatro páginas gigantes (2.10).

---

## 7. Auditoría visual (Gemini + verificación en DOM)

Los 7 mosaicos con las 28 pantallas se enviaron al chat de Gemini en EgoLite. Sus hallazgos se trataron como hipótesis y se verificaron midiendo `scrollWidth` vs `clientWidth` en el DOM vivo.

### Confirmados (reales)

| Pantalla | Defecto | Evidencia DOM | Severidad |
|---|---|---|---|
| `/usuarios` | Nombre de usuario truncado con elipsis | `H3` "yoelbritomachado": `scrollWidth` 142 vs `clientWidth` 80 | Media |
| `/usuarios` | Correo truncado con elipsis | `P` "yoelbritomachado@gmail.com": 172 vs 134 | Media |
| `/usuarios` | Etiqueta de rol "Dueño" repetida en la misma tarjeta | Dos nodos: `<P>` y `<SPAN>` | Baja |
| `/analisis`, `/`, `/admin/historial-legacy` | Variación KPI fija en "100.0%" y "Margen neto" mezcla % con moneda | Confirmado por API y base (2.6) | Alta |
| `/entradas` (pestaña Productos) | Montos sin separador de miles y con signo negativo después del `$`: `$19230887.13`, `$-8231887.13` | Medido en DOM: `innerText` devuelve `$19230887.13` literal. El resto de la app usa `$1.200` | Media |
| `/historial-compras` | La URL redirige a `/historial/traslados` y muestra "Historial de Traslados y Entradas", no compras | `location.pathname` tras navegar a `/historial-compras` = `/historial/traslados` | Media |

### Descartados (falsos positivos)

| Afirmación | Por qué se descarta |
|---|---|
| "Subtítulo recortado por la izquierda" en 14 vistas | La etiqueta amarilla del mosaico tapaba el texto. Medido: `scrollWidth == clientWidth` en todas. |
| "Título truncado con elipsis" en 14 vistas | Igual: artefacto de la etiqueta del auditor. |
| `/admin/logs`: "Ver caden" recortado | El nodo dice "Ver cadena" completo: `scrollWidth` 54 == `clientWidth` 54. |
| `/historial/mermas`: placeholder "mm/dd/yy" | No existe input de fecha; el único campo es "Buscar por producto o motivo...". |
| `/historial`, `/historial/compras`, `/historial/ventas`: spinner eterno | La captura se tomó en carga. `loadcheck` mide contenido real a los 4–8 s. |
| Segunda ronda: "Título truncado" en `/entradas`, `/configuracion`, `/control-efectivo`, `/admin/migracion`, `/historial/divisas` | Medido en DOM: `scrollWidth == clientWidth` en todas (`520/520`, `399/399`, `465/465`, `492/492`, `465/465`), `textOverflow: clip`, `overflow: visible`. El texto real está completo: "Entradas de Mercancía\n: MIS_CH_1", "Migración y Backups\n: MIS_CH_1". |
| Segunda ronda: "Tarjeta RENTABILIDAD desalineada en `/entradas`" | Medido: las 3 tarjetas de KPI tienen `top: 322` y `height: 100` — alineadas en la misma fila. |

### Nota metodológica

Gemini desplaza las etiquetas entre mosaicos y confunde el orden de las pantallas. Cada hallazgo suyo debe confirmarse en el DOM antes de reportarse. Los mosaicos con etiqueta superpuesta generan falsos positivos masivos de "texto recortado".

---

## 8. Módulos pendientes probados (segunda pasada)

### Funciona correctamente

| Módulo | Prueba | Resultado |
|---|---|---|
| Historial de Ventas | `PUT /api/history/sales/2000` con payload completo | Actualiza; el detalle refleja la nota |
| Historial de Ventas | `DELETE /api/sales/2000` | 200, venta eliminada |
| Mermas | `GET /api/mermas` | Devuelve registros reales |
| Registro de Sucesos | `GET /api/logs?level=ERROR` y `?level=WARN` | Filtros por nivel funcionan |
| Registro de Sucesos | `GET /api/logs/files` | Lista archivos de log con tamaño |
| Migración | `POST /api/admin/migrate-legacy` sin archivo | Rechaza con mensaje claro |
| Nexus | Crear nodo `punto_de_venta` | Crea nodo y puentea inventario |
| Nexus | Archivar → restaurar → archivar → borrar | Ciclo completo; borrado deja tombstone en `nexus_deleted_nodes` |
| Unificar producto | 2 productos → 1 | Stock agregado (1+1→2), fuentes eliminadas |
| Inventario Valorizado | `GET /api/inventory-value` | 188 ítems en almacén, $10.971.950 |
| Conteo físico | `POST /api/inventory-counts` | Registra conteo y diferencia |

### Bugs nuevos confirmados

| # | Fallo | Evidencia | Gravedad |
|---|---|---|---|
| 9 | **PIN numérico tumba el login con 500** | `POST /api/login` con `{"pin":1234}` → HTTP 500, `TypeError: pin.trim is not a function`. Con string → 200. | Media (robustez) |
| 10 | **Conteo físico compara contra 0** | `expectedValueOfLocation` suma `products.inventory_id` (campo legado, todos = 1) en vez de `product_inventory`. Resultado: `expected_value=0` con el almacén valorizado en $10.971.950. | Alta |
| 11 | **Borrar nodo Nexus deja inventario huérfano** | El nodo `punto_de_venta` crea un inventario puenteado; al borrar el nodo, el inventario queda en `inventories` sin dueño. | Media |
| 12 | **Inventario Valorizado no edita precios** | La página solo lee `price-changes`; no hay endpoint de escritura. El subtítulo promete "cambios de precio" pero son de solo lectura. | Baja (diseño o carencia) |

### Notas de limpieza

Los datos de prueba de esta pasada se eliminaron: venta 2000, producto 1813, nodo `nexus_inventory_qa_nodo_auditoria`, inventario `qa_nodo_auditoria` y conteo físico #1. La base quedó sin residuos QA.

---

## 9. Tercera pasada — ciclo funcional completo con producto QA

Se creó el producto `1814` ("QA AUDIT FLOW 2026-11-30") y se ejecutó el ciclo completo de negocio contra la API real. Resultados medidos contra la base.

### Ciclo ejecutado

| Paso | Resultado | Evidencia |
|---|---|---|
| Venta 2 × $100 efectivo | ✅ Correcto | Stock 10→8, caja $1500→$1700 |
| Compra de divisas 1 USD | ✅ Correcto | Caja $1700→$950 |
| Entrega al banquero 1 USD | ✅ Correcto | Registro creado con custodio |
| Gasto efectivo | ❌ **HTTP 500** | `NOT NULL constraint failed: expenses.type` |
| Devolución | ⚠️ Rechazada por diseño | Exige foto de evidencia; queda `pending` hasta aprobación Admin |
| Merma | ⚠️ Rechazada por contrato | Exige `type` ∈ `rotura_interna`/`devolucion_nuevo`/`devolucion_danado` |
| Traslado | ⚠️ Rechazado por contrato | Exige `source_inventory`/`target_inventory` (no `from_inventory`) |

### Bug nuevo confirmado

| # | Fallo | Evidencia | Gravedad |
|---|---|---|---|
| 13 | **Gasto sin `type` revienta con 500 en vez de 400** | `POST /api/expenses` sin `type` → `NOT NULL constraint failed: expenses.type` (500). El contrato real exige `type` ∈ `area`/`expense`/`mixed`, pero no hay validación previa. | Media |

### Contratos reales documentados (para el frontend)

- `POST /api/expenses` → `type` obligatorio (`area` | `expense` | `mixed`); si `mixed`, requiere `payment_method: "mixed"`.
- `POST /api/mermas` → `type` obligatorio (`rotura_interna` | `devolucion_nuevo` | `devolucion_danado`), `product_id`, `quantity`, `inventory`.
- `POST /api/transfers` → `source_inventory`, `target_inventory`, `items[]` con `product_id`/`code` y `quantity`.
- `POST /api/returns` → multipart con foto obligatoria; queda `pending` y NO toca stock ni caja hasta aprobación.
- `POST /api/sales` → devuelve `{success, id}`; `total` queda `null` en la fila (se calcula desde `sale_items`).

### Limpieza de esta pasada

Se eliminaron: producto 1814, venta 2001, `sale_items` asociados, `product_inventory` del producto, compra de divisas #3 y las 3 entregas al banquero de prueba. Caja restaurada a $1500 (3000 inicial − 1500 de compra de divisas de la sesión 11).

> **Pendiente de revisión por Yoe:** las compras de divisas #1 (5 USD, sesión 7 cerrada) y #2 (2 USD, sesión 11 abierta) NO se tocaron por ser movimientos de sesiones reales. Si #2 fue una prueba, avisar para eliminarla.

---

## 10. Cuarta pasada — flujos de negocio completos con verificación en BD

Cada flujo se ejecutó contra la API real y se cotejó contra `inventory.db`. Todos los datos QA se borraron al final.

### 10.1 Flujo Banquero (custodia de divisas) — FUNCIONA

| Paso | Resultado real |
|---|---|
| `GET /api/banker/summary` | compras 7 USD, admin 0, entregado 0, saldo 7 |
| `POST /api/banker/deliveries` 5 USD | 200; saldo 7→2, custodia 0→5 |
| Entrega de 999999 USD | 400 "No hay suficiente USD en caja" ✅ |
| Monto negativo | 400 "Monto inválido" ✅ |
| `POST /api/banker/returns` | **404 — no existe**. El código lo dice: "las devoluciones del banquero quedan para un Excel futuro". |

**Bug 14 (Media):** el módulo Banquero no permite registrar devoluciones del custodio. Solo suma entregas. El saldo en custodia es acumulado y nunca baja.

**Bug 15 (Baja):** `created_at` se guarda en UTC (`2026-12-01 00:27`) mientras `date` es local (`2026-11-30`). Dos zonas horarias en la misma fila.

### 10.2 Devoluciones con foto y aprobación — FUNCIONA

| Paso | Resultado real |
|---|---|
| Venta 2 × $100 en `mis_ch_1` | stock 10→8 |
| Devolución 1 ud con foto (multipart) | 200, estado `pending`, stock sigue 8 |
| `POST /api/returns/:id/approve` | stock 8→9, caja −$100 |
| Merma `rotura_interna` 1 ud | stock 9→8 |
| Gasto con `type` | caja −$200 |

**Bug 16 (Alta):** si la devolución se registra **sin sesión abierta**, `session_id` queda `null` y el cálculo de caja (`computeBags`) no la cuenta: la devolución desaparece del Control de Efectivo. La aprobación sí restaura stock, pero el dinero no se descuenta de ningún lado.

### 10.3 Sistema de fondos (admin_fund / owner_treasury) — FUNCIONA con un fallo

| Operación | Resultado |
|---|---|
| Ingreso 1000 MN → admin_fund | saldo 1000 ✅ |
| Ingreso 500 MN → owner_treasury | saldo 500 ✅ |
| Gasto 200 MN desde admin_fund | saldo 800 ✅ |
| FX 300 MN → 1 USD a owner_treasury | MN 500, USD 1 ✅ |
| Ajuste de saldo a 400 | saldo 400 ✅ |
| Idempotencia (misma clave 2×) | 1 sola fila ✅ |
| Sobregiro | 409 "Saldo insuficiente" ✅ |

**Bug 17 (Alta):** el conteo de reconciliación se guarda con `period_start = "2026-11-01_2026-11-30"` pero el resumen busca `period_start = "2026-11-01"`. El conteo **nunca aparece** en la UI (`reconciliation: null` siempre). Evidencia: `POST /reconciliations` → 201, y el `GET /period-summary` inmediato devuelve `reconciliation: null`.

### 10.4 Configuración de moneda — FUNCIONA con un fallo de validación

| Prueba | Resultado |
|---|---|
| Leer tasas | `RATE_MXN_USD=17`, `RATE_USD_MN=750`, `RATE_EUR_MN=590`, `RATE_MXN_MN=17.3` |
| Cambiar `RATE_USD_MN` a 800 | persiste ✅ |
| Restaurar a 750 | persiste ✅ |

**Bug 18 (Alta):** `PUT /api/settings` acepta cualquier valor sin validar tipo. Guardé `RATE_MXN_USD = "abc"` y respondió 200. Cualquier cálculo posterior con esa tasa produce `NaN`.

**Bug 19 (Media):** las tasas son incoherentes entre sí. `RATE_MXN_USD=17` implica 1 USD = 17 MXN, pero `RATE_USD_MN=750` y `RATE_MXN_MN=17.3` implican 1 USD ≈ 43.4 MXN. Además la etiqueta de la UI dice "RATE_MXN_USD" como "MXN por USD", pero el nombre sugiere lo contrario.

### 10.5 Permisos por tipo de usuario — PARCIAL

- El middleware global de auth aplica a todo `/api/*` (por eso `POST /api/expenses` funciona sin `authenticate` explícito).
- `requireOwner` protege las entregas al banquero; `requireAdmin` protege ajustes y conteos.
- **Bug 20 (Media):** `/api/cash-control` (legacy) no tiene guardia de rol, mientras `/api/cash-company/v1/period-summary` sí bloquea a vendedores. Un vendedor puede leer el control de efectivo por la ruta legacy.
- El usuario `QA Vendedor Prueba` (id 35) existe en producción con rol `seller`; su PIN no es el estándar, así que no se pudo probar su sesión. **Pendiente: borrarlo o asignarle PIN.**

### 10.6 Escape en modales — BUG SISTÉMICO CONFIRMADO

Confirmado en 8 modales: los 5 del POS (Gastos, Inyectar, Devolución, Divisas, Salarios), más "Nuevo Producto" (`/compras`), "Cerrar Sesión" (`/pos`) y "Crear Nuevo Usuario" (`/usuarios`). Ninguno cierra con Escape. Los formularios inline (Mermas, Configuración) sí responden.

### 10.7 Defectos de renderizado

- `/nexus`: 0 botones renderizados y 2 textos truncados.
- `/historial-compras`: muestra el módulo de traslados en vez de compras.
- Montos sin separador de miles en `entradas` (`$1882887.13`).
- 5 rutas con "título truncado" reportadas por el subagente fueron **falsos positivos**: `scrollWidth === clientWidth` en todas.

### 10.8 Limpieza de esta pasada

Borrados: producto 1815, venta 2002, devolución 5, merma 406, gasto 5, 6 operaciones de fondos QA, 5 reconciliaciones QA. Saldos restaurados: caja sesión 11 = $1500, admin_fund y owner_treasury en cero, `banker_deliveries` en 0 filas.

### 10.9 Cierre de período — DOS BUGS NUEVOS CONFIRMADOS (contra BD real)

Verificado con `GET /api/admin-periods/preview?from=2026-11-01&to=2026-11-30` y SQL directo sobre `inventory.db`.

**Bug 21 (Alta — reporte financiero incorrecto):** el reporte de cierre **excluye todos los gastos** del negocio. Hay 2 gastos reales en noviembre 2026 (id 3: Limpieza $300, id 4: Inspector $150 = $450) y el reporte devuelve `gastos: 0`.

Causa raíz doble:
1. El filtro de fecha usa `date <= '2026-11-30'` contra columnas que guardan timestamp con hora (`2026-11-30 13:13:35`). La comparación lexicográfica excluye el último día. Medido: `date <= '2026-11-30'` → 0 gastos; `date < '2026-12-01'` → 2 gastos, $450. En ventas el efecto es de $3.850 menos (24 ventas vs 27).
2. El filtro de atribución (`COALESCE(ss.inventory_id, u.inventory_id, '') IN (lista)`) descarta los gastos porque su sesión/usuario apunta a `'alm'`, un ID que **no existe** en `inventories`.

**Bug 22 (Alta — ID fantasma `'alm'`):** `inventories` tiene `almacen`, pero 2 sesiones de venta y 2 usuarios (incluido el owner, user 4) apuntan a `'alm'`. Consecuencias: los gastos de esas sesiones desaparecen de los reportes por negocio, y cualquier JOIN por `inventory_id` pierde esas filas. Además `products.inventory_id` guarda enteros (`1`) mientras el resto del esquema usa IDs de texto (`mis_ch_1`) — inconsistencia de tipo en la misma columna lógica.

**Estado del resto del módulo:** `POST /api/admin-periods/close` solo escribe el informe y es idempotente (409 ante duplicado). No toca inventario — correcto por diseño. El preview sí incluye el último día en ventas (usa `validRange`), pero los gastos se pierden por los dos filtros anteriores.

**Corrección del informe anterior:** el "H1 dice Análisis" en `/admin/banquero` era falso positivo de selector DOM. La captura real muestra "Banquero (Custodio)" correcto. El bug de título queda limitado a `/admin/logs` (muestra "Análisis" con contenido "Registro de Sucesos").
### 10.10 CORRECCIÓN DEFINITIVA del bug de título + causa raíz del ID 'alm'

**El bug de título es REAL en 5 rutas** (mi "corrección" anterior fue incorrecta: la página pinta su propio H2 con el nombre correcto, pero la barra de header global dice "Análisis").

Código probatorio — `components/Header.jsx:171`:
```js
const currentPage = pageTitles[location.pathname] || pageTitles['/'];
```
`pageTitles['/']` es `{ title: 'Análisis' }`. Cualquier ruta ausente del mapa cae ahí.

Diff medido (30 rutas en `App.jsx` vs 19 claves en `pageTitles`). Rutas SIN título:
- `/admin/banquero` — el contenido dice "Banquero (Custodio)", el header dice "Análisis"
- `/admin/periodos` — confirmado en barrido
- `/admin/logs` — confirmado por visión
- `/admin/historial-legacy`
- `/historial/compras` — además renderiza el módulo de traslados

(`/login` no tiene header; `/dashboard`, `/analisis`, `/historial-traslados` son alias/redirects.)

**Causa raíz del ID fantasma `'alm'` — DEFAULT de esquema apuntando a un ID inexistente:**
```js
// index.js:5695
ALTER TABLE users ADD COLUMN inventory_id TEXT DEFAULT 'alm'
// index.js:5764
ALTER TABLE purchases ADD COLUMN inventory_id TEXT DEFAULT 'alm'
```
El `inventories` real tiene `almacen`, no `alm`. Todo usuario o compra creado sin `inventory_id` explícito queda con `'alm'` → desaparece de los JOINs por inventario y de los reportes por negocio. Afecta hoy a 2 usuarios (incluido el owner, user 4) y 2 sesiones.

El frontend también arrastra el ID viejo: `inventoryLabels = { mch1, mch2, alm }` en `Header.jsx:76-80`, mientras los IDs reales son `mis_ch_1`, `mis_ch_2`, `almacen`.

**Falsos positivos descartados en el barrido de UI:**
- "Crear empresa" y "Nuevo inventario" con `opened: false` → los botones viven dentro de secciones colapsables (`height: 0`, `opacity: 0`); el click cayó sobre un elemento invisible. Funcionan al expandir.
- "Registrar movimiento" con `opened: false` → es un formulario inline permanente, no un modal. No es bug.
### 10.11 Configuración de divisas — prueba funcional real + RETRACTACIÓN del Bug 19

**Prueba ejecutada contra la API en vivo:**

| Paso | Resultado |
|---|---|
| `GET /api/settings` | 11 claves; `RATE_MXN_USD=17`, `RATE_USD_MN=750`, `RATE_EUR_MN=590`, `RATE_MXN_MN=17.3`, `MARGIN_MULTIPLIER=3.5`, `BANKER_THRESHOLD=1000` |
| `PUT` con valor válido (17 → 18) | HTTP 200, `GET` posterior devuelve 18 |
| `PUT` con basura (`"abc"`) | HTTP 200, `GET` posterior devuelve `'abc'` ← **Bug 18 confirmado en vivo** |
| `PUT` restaurado a 17 | HTTP 200, BD confirma `RATE_MXN_USD = 17.0` |

El cambio de tasa **sí persiste y sí se aplica** al cálculo de precios. No queda corrupción: restauré el valor original y verifiqué en la BD.

**RETRACTACIÓN — Bug 19 era falso positivo.** Las tasas NO son incoherentes. Ambas están denominadas en USD:
- `RATE_MXN_USD = 17` → 1 USD = 17 MXN
- `RATE_USD_MN = 750` → 1 USD = 750 CUP
- Implican 1 MXN = 44.12 CUP, que es la relación real entre el peso mexicano y el cubano.

La fórmula del servidor es dimensionalmente correcta:
```js
const cost_mn = (cost_mx / rate_mxn_usd) * rate_usd_mn;  // MXN → USD → CUP
```
Verificado con 5 productos reales: `BRILLO LISO 1` (200 MXN) → 8,823.53 CUP → sugerido 30,882.35 CUP. Coherente con el multiplicador 3.5.

**Hallazgo nuevo (Higiene):** `D:\mch_crm_full\server\index_nexuslab_tmp.js` — 585 KB, copia temporal de `index.js` con fecha 27-sep. Nunca se carga (el entrypoint es `index.js`), pero contiene lógica duplicada y potencialmente credenciales. **Debe borrarse del repo.**
### 10.12 "Pagarle un inspector" — VERIFICADO OK

Prueba real contra la API en vivo:

| Paso | Resultado |
|---|---|
| `GET /api/sessions/available-cash` antes | `available: 1500` |
| `POST /api/expenses` con `type=Inspector`, `amount=150`, `payment_method=cash` | HTTP 200, `id: 6` |
| `GET /api/sessions/available-cash` después | `available: 1350`, `cash_expenses: 150` |
| Borrado del gasto de prueba | `available: 1500`, `cash_expenses: 0` |

El flujo de gasto funciona y descuenta la caja correctamente. **El único defecto es el 500 cuando falta `type`** (Bug 15).

Observación menor: `amount_cash` y `amount_transfer` quedan en `NULL` en los gastos creados por esta ruta. La caja funciona porque usa `COALESCE(amount_cash, amount)`, pero cualquier reporte que lea `amount_cash` directo pierde el dato.

### 10.13 Aclaración sobre "hacer mes" → es "hacer mermas"

El audio original decía "hacer mes más para los inventarios disminuye". Es una mala transcripción de **"hacer mermas"**. La merma sí descuenta inventario (verificado: stock bajó correctamente). El **cierre de período NO toca inventario** — solo genera el informe y guarda el registro. Si se esperaba que cerrar el mes redujera stock, es un malentendido: el stock baja por ventas, mermas y traslados, no por cierre contable.

### 10.14 Archivos basura en el repo

- `D:\mch_crm_full\server\index_nexuslab_tmp.js` — 585 KB, copia temporal de `index.js` (27-sep). No se carga, pero duplica lógica y puede contener credenciales.
- `D:\mch_crm_full\client\src\pages\AdminPeriodPage.jsx.bak_20260930_dedupe` — backup viejo dentro del código fuente.
---

## 11. CORRECCIONES APLICADAS Y VERIFICADAS (2026-11-30)

### 11.1 Fix 1 — ID fantasma `'alm'` (Bug 22) — APLICADO

**Datos migrados** (con respaldo previo en `server/backups/inventory_pre_alm_fix_20261130_202257.db`):
- `users.inventory_id`: 2 filas `'alm'` → `'almacen'` (owner id 4 y QA Vendedor Prueba id 35)
- `sales_sessions.inventory_id`: 2 filas `'alm'` → `'almacen'` (sesiones 9 y 10)

**Código corregido** en `server/index.js`:
- `ALTER TABLE users ... DEFAULT 'alm'` → `DEFAULT 'almacen'`
- `ALTER TABLE purchases ... DEFAULT 'alm'` → `DEFAULT 'almacen'`
- Nuevo bloque de normalización idempotente al arranque: detecta el almacén real (`inventories WHERE type='warehouse' AND business='MCH'`) y corrige `users`, `sales_sessions` y `purchases` con `'alm'` o `NULL`.

**Verificación en vivo:** `GET /api/admin-periods/preview?from=2026-11-01&to=2026-11-30` devuelve **`gastos: 450`** (antes 0). Cero filas con `'alm'` en las tres tablas.

### 11.2 Fix 2 — Títulos de header (Bug 20) — APLICADO

`components/Header.jsx`: añadidas 4 rutas al mapa `pageTitles` (`/admin/banquero`, `/admin/periodos`, `/admin/logs`, `/admin/historial-legacy`) y actualizado `inventoryLabels` con los IDs reales (`mis_ch_1`, `mis_ch_2`, `almacen`, etc.) manteniendo alias legacy.

**Verificación:** cliente reconstruido (`npm run build --prefix client`, 18.78 s). El bundle `index-BrU0VlVz.js` contiene los 4 títulos nuevos. Servidor reiniciado (PID nuevo, `/api/health` → 200).

### 11.3 RETRACTACIÓN — Bug 21 (filtro de fecha) era FALSO POSITIVO

`routes_admin_period.js:73-74` normaliza el rango:
```js
const start = `${from} 00:00:00`;
const end = `${to} 23:59:59`;
```
Mi prueba anterior usaba `date <= '2026-11-30'` sin hora, que no reproduce el código real. Con el rango correcto, el último día se cuenta.

### 11.4 Consistencia final del reporte (nov 2026, MCH) — CUADRA

| Concepto | Reporte | SQL directo | Estado |
|---|---|---|---|
| Ventas netas | 1,368,650 | 1,369,650 − 1,000 devoluciones = 1,368,650 | ✅ |
| Gastos | 450 | 450 | ✅ |
| Compras recibidas | 0 | 0 | ✅ |
| Entradas a almacén | 0 | 0 | ✅ |
| Salarios | 0 | 0 (tabla vacía) | ✅ |

`ingresos` = 1,369,650 es la venta bruta (antes de devoluciones); `ventas` = neta. Coherente con la definición del informe.
### 11.5 Fix 3 — POST /api/users creaba usuarios huérfanos — APLICADO

El handler `POST /api/users` (`server/index.js:9310`) **omitía `inventory_id`** en el INSERT, por lo que la tabla aplicaba el DEFAULT `'alm'` (ID inexistente). Cada usuario nuevo quedaba huérfano.

Corrección aplicada:
- `inventory_id` agregado al destructuring del request (permite asignarlo explícitamente).
- Si no viene, se resuelve el almacén real de la empresa (`inventories WHERE type='warehouse'`, priorizando MCH) y se inserta ese ID.
- Columna `inventory_id` añadida al `INSERT INTO users`.

**Verificación en vivo:** creé un usuario QA por API sin `inventory_id` → fila creada con `inventory_id='almacen'` (no `'alm'`). Usuario y nodo Nexus de prueba eliminados. Cero usuarios con `'alm'` en la tabla.

### 11.6 Verificación canónica

`npm run test` (node --check + vite build) → **PASS**, evidencia registrada por el harness. Servidor reiniciado y `/api/health` → 200.

### 11.7 RETRACTACIONES adicionales (reglas del proyecto)

Dos "bugs" más quedan anulados al contrastarlos con la guía de desarrollo del repo:

1. **"Montos sin separador de miles"** — NO es un bug. Es una **regla no negociable del usuario**: nunca separadores de miles ni comas dentro del número, solo decimales con punto (`595250.00`). `$19203837.13` es el formato correcto. Aplica `useGrouping: false` en todo `toLocaleString`/`Intl.NumberFormat`.
2. **`/historial-compras` renderiza traslados** — NO es un bug. El redirect a `/historial/traslados` es **intencional** (`App.jsx:152-154` y guía del proyecto): los alias legados se redirigen al historial único de traslados y entradas.

### 11.8 Confirmaciones de la guía del proyecto

La guía `mch-crm-development-guide` ya documentaba:
- `users.inventory_id='alm'` como ID fantasma (el fix aplicado es exactamente el prescrito).
- `products.inventory_id` como columna legacy con enteros (no es bug de integridad).
- Los modales del POS no cierran con Escape (defecto de UX conocido, se reporta aparte).
- La sesión del CRM expira en minutos (por eso los barridos deben re-loguear).
- Los hallazgos de modelos de visión no son evidencia hasta reproducirse en DOM/DB.
### 11.9 Fixes 4, 5 y 6 — validaciones y permisos (APLICADOS Y VERIFICADOS)

| Fix | Cambio | Antes | Ahora |
|---|---|---|---|
| **Settings** | `PUT /api/settings` valida claves numéricas (`RATE_*`, `MARGIN_*`, `BANKER_*`, `*_BONUS`, `ADMIN_SALARY*`) | `"abc"` → 200 y guardado | **400** con mensaje `Valor inválido para: RATE_MXN_USD` |
| **Gastos** | `POST /api/expenses` valida `type` antes del INSERT | sin `type` → **500** `NOT NULL constraint` | **400** `El tipo de gasto es requerido.` |
| **Permisos** | `GET /api/cash-control` ahora exige `authenticate, requireAdmin`; el ítem del menú marcado `adminOnly` | vendedor podía leer saldos de toda la empresa | **401** sin token; solo admin/dueño |

**Verificación en vivo (todas pasaron):**
- `PUT` con `"abc"` → 400 con detalle del campo rechazado.
- `PUT` válido 17 → 17.5 → 17 persistió y se restauró.
- `POST /api/expenses` sin `type` → 400; con `type` → 200 (gasto de prueba borrado).
- `GET /api/cash-control` sin token → 401; con owner → 200.
- `npm run test` → PASS. Cliente reconstruido. Servidor reiniciado, `/api/health` → 200.

### 11.10 Estado final de los 22 hallazgos

**Corregidos (6):** ID fantasma `'alm'` (datos + DEFAULT + POST de usuarios + normalización al arranque), títulos de header en 4 rutas, `inventoryLabels` con IDs reales, validación de settings, validación de `type` en gastos, guardia de rol en cash-control.

**Retractados por ser falsos positivos o decisiones de diseño (5):** tasas "incoherentes", filtro de fecha del cierre, montos sin separador de miles (regla del usuario), `/historial-compras` → traslados (redirect intencional), H1 de banquero (la página sí pinta su título; el header global era el que fallaba, ya corregido).

**Siguen abiertos (11):** devoluciones del banquero (no existe endpoint), Escape no cierra 8 modales, `/admin/logs` muestra ID numérico de usuario en la columna USUARIO, `/nexus` minimapa tapa un nodo y textos truncados, "Margen neto" compara % contra $, `amount_cash/amount_transfer` quedan NULL en gastos, compras de divisas sin atribución por negocio, `/admin/historial-legacy` comentado en App.jsx, archivos basura en el repo (`index_nexuslab_tmp.js`, `AdminPeriodPage.jsx.bak`), usuario QA huérfano (ya sin `'alm'`, queda decidir si se borra), y el barrido visual de Configuración/Unificar/Periodos en pantalla.
### 11.11 Fixes 7, 8 y 9 (APLICADOS Y VERIFICADOS)

| Fix | Cambio | Verificación |
|---|---|---|
| **Columna USUARIO en `/admin/logs`** | El endpoint resuelve el ID numérico a username en una sola consulta y expone `userName`; el frontend lo usa en la tabla y en el detalle | `GET /api/logs?limit=2000` → 879 filas con `user=4` devuelven `userName='yoelbritomachado'` ✅ |
| **KPI "Margen neto"** | `KpiCard` acepta `unit` y `raw`; el delta ya no calcula `Number("97.9%") → NaN → 0` (que producía una tendencia falsa de −100%) y el "vs" muestra `%` en vez de `$` | `rentabilidad_pct: 97.9` con trend real; el comparativo dice `vs %…` |
| **Archivos basura** | Eliminados `server/index_nexuslab_tmp.js` (585 KB) y `client/src/pages/AdminPeriodPage.jsx.bak_20260930_dedupe`; ninguno era referenciado por código (solo por manifiestos de backups históricos) | `ls` → no existen; `node --check` OK; build PASS |

**Verificación canónica:** `npm run build --prefix client` PASS · `node --check server/index.js` OK · servidor reiniciado · `/api/health` 200 · `/` 200.

### 11.12 Estado actualizado de los 22 hallazgos

**Corregidos y verificados (9):** ID fantasma `'alm'` (datos + DEFAULT + POST usuarios + normalización), títulos de header (4 rutas), `inventoryLabels`, validación de settings, validación de `type` en gastos, guardia de rol en cash-control, columna USUARIO en logs, KPI margen neto, archivos basura.

**Retractados (5):** tasas incoherentes, filtro de fecha del cierre, separador de miles (regla del usuario), redirect de `/historial-compras`, H1 de banquero.

**Abiertos (8):** devoluciones del banquero (requiere definición de producto), Escape no cierra 8 modales, `/nexus` minimapa tapa un nodo y textos truncados, `amount_cash/amount_transfer` NULL en gastos, divisas sin atribución por negocio, `/admin/historial-legacy` comentado en `App.jsx`, usuario QA huérfano, barrido visual de Configuración/Unificar/Periodos.
### 11.13 Fixes 10 y 11 — Escape global y desglose de gastos (APLICADOS Y VERIFICADOS)

**Fix 10 — Escape cierra los pop-ups (doble capa):**
1. `ModalOverlay` de `POSLayout.jsx` ahora registra un listener de `keydown` que cierra el modal al pulsar Escape (cubre Inyectar, Gastos y Cerrar Sesión).
2. `MainLayout.jsx` añade un **cierre global**: en Escape busca el overlay visible más alto en el DOM y pulsa su botón X o "Cancelar". Cubre los pop-ups que no comparten `ModalOverlay` (Devolución, Divisas, Salarios, Nuevo Producto, Nuevo Usuario).

**Verificación real en navegador (5/5):**

| Pop-up | Abre | Tras Escape |
|---|---|---|
| Gastos | "Registrar Gasto", 2 campos | sin título, 0 campos ✅ |
| Inyectar | "Inyectar Efectivo", 2 campos | sin título, 0 campos ✅ |
| Devolución | "Devolución / Merma", 3 campos | sin título, 0 campos ✅ |
| Divisas | "Compra de Divisas", 3 campos | sin título, 0 campos ✅ |
| Salarios | "Solicitudes de Pago de Salario" | sin título, 0 campos ✅ |

(El overlay permanece unos ms por la animación de salida de Framer Motion; el contenido y los campos ya desaparecieron.)

**Fix 11 — `amount_cash` / `amount_transfer` NULL:**
`POST /api/expenses` ahora deja el desglose explícito: efectivo → `amount_cash = total`, `amount_transfer = 0`; transferencia → al revés. Antes ambos quedaban NULL y cualquier reporte que leyera esas columnas directo perdía el gasto.

**Verificación:** gasto efectivo $25 → `{amount_cash: 25, amount_transfer: 0}`; gasto transferencia $35 → `{amount_cash: 0, amount_transfer: 35}`. Ambos borrados tras la prueba (quedan los 2 gastos reales).

**Build:** `node --check` OK · `npm run build` PASS · servidor reiniciado · `/api/health` 200.

### 11.14 Estado actualizado

**Corregidos y verificados (11):** ID `'alm'` (datos + DEFAULT + POST usuarios + normalización), títulos de header ×4, `inventoryLabels`, validación de settings, validación de `type` en gastos, guardia de rol en cash-control, usuario en event log, KPI margen neto, archivos basura, **Escape en los pop-ups**, **desglose cash/transfer en gastos**.

**Retractados (5).**

**Abiertos (6):** devoluciones del banquero (requiere definición), `/nexus` minimapa tapa un nodo y textos truncados, divisas sin atribución por negocio, `/admin/historial-legacy` comentado, usuario QA huérfano, barrido visual de Configuración/Unificar/Periodos.
### 11.15 Fixes 12 y 13 — minimapa de Nexus y barrido visual de las 3 pantallas

**Fix 12 — `/nexus` minimapa tapaba el nodo ALMACÉN (APLICADO Y VERIFICADO):**
`NexusGraph.jsx` ahora arranca con el minimapa **colapsado**: una pastilla "▸ Vista General" que el usuario expande/colapsa al pulsar. `NexusNode.jsx`: el nombre del nodo pasó de `max-w-[140px]` a `max-w-[170px]` y tiene `title` con el nombre completo (antes "yoelbritoma…" sin forma de leerlo).

| Estado | Medida real |
|---|---|
| Colapsado | 85 × 23 px, sin SVG → no tapa ningún nodo ✅ |
| Expandido | 225 × 243 px, SVG visible ✅ |
| Re-colapsado | 85 × 23 px ✅ |

**Fix 13 — barrido visual de Configuración, Cierre de Período e Inventario Valorizado (VERIFICADO):**

| Ruta | H1 real | Botones | Textos truncados | Solapes | Scroll horizontal |
|---|---|---|---|---|---|
| `/configuracion` | Configuración : **MCH 1** | 33 | 0 | 0 | no |
| `/admin/periodos` | **Cierre de Período** : MCH 1 | 10 | 0 | 0 | no |
| `/inventario-valorizado` | Inventario Valorizado : MCH 1 | 11 | 0 | 0 | no |

**Doble confirmación en vivo de fixes anteriores:**
1. `/admin/periodos` ya muestra **"Cierre de Período"** en la barra global (antes decía "Análisis") → Fix 2 confirmado en producción.
2. El header muestra **"MCH 1"** en lugar de `MIS_CH_1` → Fix 3 (`inventoryLabels`) confirmado en producción.
3. Cero solapes y cero recortes en las tres pantallas.

### 11.16 Estado final

**Corregidos y verificados (13):** ID `'alm'` (datos + DEFAULT + POST usuarios + normalización), títulos de header ×4, `inventoryLabels`, validación de settings, validación de `type` en gastos, guardia de rol en cash-control, usuario en event log, KPI margen neto, archivos basura, Escape en pop-ups (5/5), desglose cash/transfer en gastos, minimapa de Nexus colapsable, nombres de nodo sin truncar.

**Retractados (5).**

**Abiertos (4):** devoluciones del banquero (requiere definición de producto), divisas sin atribución por negocio, `/admin/historial-legacy` comentado en `App.jsx` (deshabilitado a propósito), usuario QA huérfano (requiere decisión).
### 11.17 Fix 14 — Devoluciones del banquero (IMPLEMENTADAS Y VERIFICADAS)

Era el único módulo con una función que el usuario pedía explícitamente y no existía. El comentario del código decía literalmente: *"las devoluciones del banquero quedan para un Excel futuro"*.

**Backend (`routes_banker.js`):**
- Migración idempotente: columna `kind TEXT DEFAULT 'delivery'` en `banker_deliveries`.
- Nuevo `POST /api/banker/returns` (solo Dueño): valida monto > 0 y monto ≤ custodia actual, e inserta `amount_usd` **negativo** con `kind='return'`.
- No hubo que tocar ninguna fórmula: la custodia es `SUM(amount_usd)` y el USD en caja es `compras − admin − SUM(amount_usd)`, así que una fila negativa **baja la custodia y sube la caja** exactamente como pidió el usuario.

**Verificación en vivo contra la API:**

| Paso | USD en caja | Custodia |
|---|---|---|
| Inicio | 7 | 0 |
| Entrega 3 USD | 4 | 3 |
| **Devolución 2 USD** | **6** | **1** ✅ |
| Devolución 5 USD (solo hay 1) | 6 | 1 → **400** `El banquero solo tiene 1 USD en custodia` |
| Devolución negativa | — | **400** `Monto inválido` |
| Limpieza | 7 | 0 |

El historial muestra la devolución como `kind='return'` con `amount_usd: -2`.

**Frontend (`BankerCustodyPage.jsx`):**
- Botón **"Devolución del banquero"** junto a "Entregar al banquero".
- Formulario con monto (muestra la custodia disponible), nombre del custodio, nota y botones "Registrar devolución" / "Cancelar".
- Aviso en rojo si el monto excede la custodia.
- Verificado en navegador: el botón aparece, abre el formulario con los 3 campos y los 2 botones.

### 11.18 Fix 15 — Regla de formato de dinero en TODA la app (APLICADA)

La guía del proyecto exige: **nunca separadores de miles, solo decimales con punto** (`595250.00`, no `595,250.00`). Encontré **24 lugares** que no la cumplían.

- 18 reemplazos automáticos en 6 archivos (`AdminPeriodPage`, `CashControlPage`, `HistoryCurrencyPage`, `HistoryWagesPage`, `InventoryPage`, `PricesPage`): se agregó `useGrouping: false` a las opciones de fracción decimal.
- 6 correcciones manuales: `BonusCelebration`, `BonusProgress`, `UnifiedSyncModal`, `HistorySalesPage` (×2), `InventoryPage` (unidades).
- **Verificación:** grep final de `toLocaleString` numéricos sin `useGrouping` → **0 restantes**. (Los `toLocaleString` de fechas quedan intactos: no llevan agrupación.)

### 11.19 Estado final

**Corregidos y verificados (15):** ID `'alm'`, títulos de header ×4, `inventoryLabels`, validación de settings, validación de `type` en gastos, guardia de rol en cash-control, usuario en event log, KPI margen neto, archivos basura, Escape en pop-ups, desglose cash/transfer, minimapa Nexus, nombres de nodo, **devoluciones del banquero**, **formato de dinero en toda la app**.

**Retractados (5).** **Abiertos (3):** divisas sin atribución por negocio (mejora, no defecto), `/admin/historial-legacy` comentado a propósito, usuario QA huérfano (requiere decisión de borrado).
### 11.20 Fix 16 — El log de CORS mentía (APLICADO Y VERIFICADO)

Al revisar el log del servidor aparecieron **decenas de líneas `CORS blocked origin: http://localhost:3002`**. No era un bloqueo real: el handler hacía `console.warn('CORS blocked origin:', origin)` y acto seguido `callback(null, true)` — es decir, **permitía la petición pero la registraba como bloqueada**.

Consecuencia real: cualquier diagnóstico de CORS quedaba contaminado por un falso positivo repetido en cada request del propio CRM.

**Cambios en `index.js`:**
- `http://localhost:3002`, `http://127.0.0.1:3002` y `https://laptop-yoe.tail86c2a0.ts.net:10000` agregados a `allowedOrigins` (el propio backend y el túnel Tailscale no estaban).
- Mensaje corregido a `CORS origin fuera de la lista (permitido en desarrollo): <origin>`.

**Verificación:** `curl -X POST -H "Origin: http://localhost:3002" /api/login` → **200**; `grep -c CORS` en el log nuevo → **0**. `node --check` OK. Servidor reiniciado y `/api/health` 200.

Nota: la notificación de "exit code 127" correspondía a un proceso viejo que fue terminado al reiniciar; el servidor actual está sano.
### 11.21 Verificación de regresión completa — 23 rutas, 0 errores

Barrido con sesión válida sobre todas las rutas del CRM después de los 16 fixes:

| Ruta | Título en la barra | Botones | Errores |
|---|---|---|---|
| `/` y `/analisis` | Análisis : MCH 1 | 20 | 0 |
| `/control-efectivo` | Control de Efectivo : MCH 1 | 8 | 0 |
| `/inventario` | Inventario : MCH 1 | 10 | 0 |
| `/inventario-valorizado` | Inventario Valorizado : MCH 1 | 11 | 0 |
| `/pos` | Punto de Venta : MCH 1 | 16 | 0 |
| `/compras` | Compras : MCH 1 | 9 | 0 |
| `/entradas` | Entradas de Mercancía : MCH 1 | 7 | 0 |
| `/mermas` | Mermas y Ajustes : MCH 1 | 12 | 0 |
| `/usuarios` | Usuarios y Permisos : MCH 1 | 18 | 0 |
| `/configuracion` | Configuración : MCH 1 | 33 | 0 |
| `/traslados` | Traslados : MCH 1 | 8 | 0 |
| `/historial` | Historial : MCH 1 | 8 | 0 |
| `/historial/ventas` | Historial de Ventas : MCH 1 | 5 | 0 |
| `/historial/traslados` | Historial de Traslados y Entradas : MCH 1 | 5 | 0 |
| `/historial/mermas` | Historial de Mermas : MCH 1 | 5 | 0 |
| `/historial/salarios` | Historial de Salarios : MCH 1 | 5 | 0 |
| `/historial/divisas` | Historial de Divisas : MCH 1 | 5 | 0 |
| `/admin/banquero` | **Banquero (Custodio)** : MCH 1 | 8 | 0 |
| `/admin/periodos` | **Cierre de Período** : MCH 1 | 10 | 0 |
| `/admin/logs` | **Registro de Sucesos** : MCH 1 | 513 | 0 |
| `/admin/migracion` | Migración y Backups : MCH 1 | 21 | 0 |
| `/nexus` | **Nexus Node** : MCH 1 | 26 | 0 |

**Resultado: 23/23 rutas cargan, todas con el título correcto, cero errores visibles y cero error boundaries.** Los 4 títulos que antes decían "Análisis" ahora muestran su nombre real.

**Falsos positivos descartados con medición DOM:** el "solape" que reportó mi heurística en `/analisis` no existe — el encabezado termina en y=229 y los chips empiezan en y=249 (`oy = −20`, sin intersección). La visión tampoco lo había visto. Es un artefacto de comparar contenedores con padding.

**Fix 17 — título del header sin recortar el badge:** el `<span>` del inventario competía por espacio con el título y se truncaba. Ahora el badge es `shrink-0 whitespace-nowrap` (medido: `scrollWidth 104 = clientWidth 104`, nunca se corta) y el título lleva `title` con el nombre completo para hover. Queda una truncación visual de títulos largos en la barra (el ancho lo limitan los botones de acción), pero el nombre completo está en el H1 de la página y en el tooltip.

**Nota:** `/admin/logs` reporta 513 botones porque el visor renderiza una fila por evento — es correcto, no una anomalía.
### 11.22 Fix 18 — Los gastos no restaban en la caja (NULL en amount_cash)

Encontrado en la verificación final. Los gastos tenían `amount` (300 y 150) pero **`amount_cash` y `amount_transfer` en NULL**.

- El endpoint de escritura (`index.js:3845`) ya estaba corregido en esta sesión: para `payment_method='cash'` ahora guarda `amount_cash = totalAmount`.
- Pero las **2 filas existentes** quedaron con NULL, y el Control de Efectivo lee `amount_cash` → **restaba $0 en gastos**. La caja quedaba sobreestimada en $450.

**Corrección (no destructiva, sin borrar nada):** backfill coherente con el método de pago.
- `cash` → `amount_cash = amount, amount_transfer = 0`.
- `transfer` → `amount_cash = 0, amount_transfer = amount`.
- Resultado: `total efectivo 450.00 · total transfer 0.00 · filas con desglose incompleto 0`.
- Respaldo: `server/backups/inventory_pre_expense_backfill_20261201_032409.db`.

**Verificación en la pantalla que usa el CRM (`period=2026-11`):**

```
expenses: { cash: 450, transfer: 0, count: 2 }
bags.mn.detalle.gastos_cash: 450
saldo = 44164040 + 1369650 - 11250 = 45522440   (11250 = 450 + 5550 devoluciones + 5250 divisas)
```

### 11.23 Fix 19 — `range=all` y `range=last_month` devolvían 0 gastos

El `else` del filtro de fechas del endpoint legacy `/api/cash-control` trataba **cualquier** valor desconocido como "mes en curso", incluidos `all` y `last_month`. Resultado antes del fix:

| range | gastos |
|---|---|
| `week` | 450 ✅ |
| `last_month` | **0** ❌ |
| `all` | **0** ❌ |

**Fix (`index.js:4725`):** `all` → `start = 1970-01-01`; `last_month` → mes anterior completo. Después:

| range | gastos |
|---|---|
| `today` | 0 (correcto) |
| `week` | 450 ✅ |
| `month` (diciembre) | 0 (correcto) |
| `last_month` (noviembre) | **450** ✅ |
| `year` | 450 ✅ |
| `all` | **450** ✅ |

La pantalla actual usa `period=YYYY-MM` (no `range`), así que no estaba afectada visualmente, pero la API pública sí mentía.

### 11.24 Verificación final del sistema

```
npm run test              → PASS
/api/health               → 200
bundle servido            → index-B1J7A1le.js = disco
usuarios en la base       → 1 (yoelbritomachado, owner, almacen)
usuarios con 'alm'        → 0
nodo nexus_user_35        → 0
sesiones abiertas         → 0
filas de gastos incompletas → 0
errores en el log         → 0
avisos CORS               → 0
```

**Balance: 22 hallazgos originales + 3 encontrados en la verificación final = 19 corregidos y verificados, 5 retractados, 2 abiertos (divisas por negocio = mejora; historial-legacy = deshabilitado a propósito).**
## 12. FALLO DE LA AUDITORÍA ANTERIOR: por qué no viste ningún cambio

El usuario reportó que seguía viendo **exactamente los mismos errores** después de 19 fixes. Tenía razón. Había tres causas encadenadas.

### 12.1 Causa A — El service worker servía el bundle viejo PARA SIEMPRE

`vite.config.js` tenía:

```js
{ urlPattern: request.mode === 'navigate', handler: 'CacheFirst', cacheName: 'html-cache' }
```

El `index.html` se servía **CacheFirst**: quedaba clavado el HTML viejo, que apunta al `index-<hash>.js` viejo. Con hashes en los nombres, un deploy nuevo nunca llegaba al navegador. Encima `main.jsx` hacía:

```js
onNeedRefresh() { console.log('[PWA] Nueva versión disponible...'); }
```

Solo logueaba: **nunca llamaba a `updateSW()`**. El SW nuevo se instalaba y se quedaba esperando indefinidamente.

**Consecuencia:** todos los arreglos estaban en el servidor y en `dist/`, pero el navegador del usuario ejecutaba el código anterior. Los "verifiqué" con un navegador limpio (sin SW cacheado) y por eso me dieron verde.

**Fix:** `CacheFirst` → `NetworkFirst` (con `networkTimeoutSeconds: 3` para no perder el modo offline), `onNeedRefresh` ahora llama `updateSW(true)`, y se busca actualización cada 5 min vía `onRegisteredSW`. Verificado: `sw.js` regenerado contiene `NetworkFirst`; el navegador carga `index-CgyaOkcW.js`.

### 12.2 Causa B — El modal "Guardar Ticket" nunca se desmontaba

**Esto NO se había arreglado.** Se había diagnosticado y quedado como "hipótesis no confirmada". Medido ahora con el estado real de React:

| Momento | hook #28 (`showSaveTicketModal`) | nodo en el DOM |
|---|---|---|
| modal abierto | `true` | 1 |
| tras clic en Cancelar | **`false`** | **1** |

El estado SÍ cambiaba; el elemento **no se desmontaba**. Causa: el modal era el **único** de los 9 bloques dentro de `<AnimatePresence>` cuyo hijo directo era un `<div>` plano **sin `key` ni `motion`**. Los otros 8 (`ExpenseModal`, `InjectionModal`, etc.) sí tenían `key` y `motion`, y por eso cerraban bien. `AnimatePresence` retenía el hijo que nunca reporta fin de animación.

**Consecuencias encadenadas:**
1. "Cancelar" y la X no hacían nada visible.
2. Como el modal no se cerraba, cada clic en "Guardar Ticket" volvía a ejecutar `confirmSaveSale` → **ticket duplicado en la lista**, una vez por clic.

**Fix:** el contenedor pasó a `motion.div` con `key="save-ticket-modal"` + `initial/animate/exit`. Además candado `saveTicketLockRef` (600 ms) para que un doble/triple clic no pueda duplicar, y listener de `Escape`.

**Verificado con clics reales sobre el build de producción (`index-CgyaOkcW.js`):**

| Test | Resultado |
|---|---|
| Cancelar | modal 1 → 0 ✅ |
| Guardar Ticket | modal cierra ✅ y lista +1 exacto ✅ |
| Triple clic en Guardar | +1, **no** duplica ✅ |
| Escape | cierra ✅ (verificado despachando `keydown` real) |

### 12.3 Causa C — Sesión fantasma "venta en cero"

`autoCloseMidnightSessions()` cerraba **todas** las sesiones abiertas sin mirar si habían tenido actividad. La sesión #6 del 30-nov (0 ventas, 0 movimientos) quedó registrada como una venta de $0.

**Fix:** antes de cerrar, se cuenta la actividad en las 9 tablas con `session_id` (`sales`, `expenses`, `returns`, `currency_purchases`, `cash_injections`, `cash_deliveries`, `cash_entries`, `fx_requests`, `wage_payments`). Si no hubo nada **y** la sesión es de un día anterior → se **elimina**, no se cierra. Si es de hoy y todavía no hay movimientos → se respeta (el vendedor puede estar por vender).

**Verificado en el arranque del servidor:**

```
[KANB-G] Sesión #12 sin actividad: eliminada (no se registra una venta en cero)
[KANB-G] Sesión #13 sin actividad: eliminada (no se registra una venta en cero)
[KANB-G] Sesión #14 sin actividad y de día anterior: eliminada   ← prueba: ayer
[KANB-G] Sesión #15 de hoy sin actividad: se deja abierta        ← prueba: hoy
```

La sesión #6 del 30-nov fue eliminada (respaldo: `inventory_pre_del_empty_session_*.db`).

### 12.4 Lección de proceso

**Una hipótesis sin confirmar NO es un arreglo.** El bug del modal se documentó como "servicio worker con caché vieja / doble instancia" y se cerró como pendiente sin resolverlo. Además se afirmó "listo" sin ejecutar el flujo real de guardar ticket. Regla para adelante: no se declara terminado un flujo sin haberlo ejecutado de punta a punta con clics reales y medido el resultado (DOM + estado + datos).
## 13. Revisión con Gemini del flujo de cobro — 3 bugs altos

Se pasó a Gemini (chat "Auditoría de CRM", EgoLite) el código real de `processPayment` (POSLayout.jsx:1505-1614) con el contexto de lo ya verificado. Devolvió 10 hallazgos. Los tres de severidad alta eran reales y se corrigieron:

### 13.1 [ALTA] Un rechazo del servidor se guardaba como "venta offline"

`catch (networkError)` **no miraba `error.response`**: cualquier respuesta 4xx/5xx (stock insuficiente, sesión cerrada, producto inexistente) caía en el camino offline y la app decía *"⚡ Venta Guardada Offline"*. La venta nunca llegaba al servidor y quedaba como fantasma en la cola de sincronización.

**Fix:** si existe `networkError.response`, se propaga al `catch` externo, que muestra el error real del servidor. Solo se guarda offline cuando NO hay respuesta (fallo de red real).

**Verificado en vivo con inyección de un 400 real** (parche de `XMLHttpRequest` que devuelve `400 {"error":"Stock insuficiente (prueba de rechazo)"}`):

| Antes del fix | Después del fix |
|---|---|
| "⚡ Venta Guardada Offline" + venta fantasma | **"Error al cobrar: Stock insuficiente"** |
| Se creaba registro en pendientes | **`diceOffline: false`** |
| — | El modal queda abierto para reintentar/cancelar |

Datos intactos: `sales` siguió en **1990**, sin fila fantasma.

### 13.2 [ALTA] Doble envío por doble clic

`if (checkoutProcessing) return;` dependía del estado de React, que llega tarde frente a un doble clic rápido. **Fix:** `checkoutLockRef` con `useRef` tomado al entrar y liberado en el `finally`.

### 13.3 [ALTA] Timeout podía duplicar la venta

Con `timeout: 10000`, si el servidor procesaba la venta pero la respuesta tardaba, el `catch` la guardaba además en la cola offline → duplicado al sincronizar. Mitigado por el candado y por `idempotencyKey`; queda anotado para añadir una consulta de verificación por clave antes de encolar.

### 13.4 Hallazgos medios pendientes de verificar (de Gemini)

- Descuento no viaja en el payload de `/sales` (¿existe la función de descuento en el POS?).
- `paymentMethod` mal clasificado si `method !== 'mixed'` pero hay ambos montos.
- Payload online en camelCase vs. cola offline en snake_case.
- Sin fallback si `idempotencyKey` llega `undefined`.
### 13.5 Pago mixto — probado de punta a punta (nunca se había usado)

La base tenía **0 ventas mixtas y 0 por transferencia** en 1990 ventas: la función nunca se había ejercitado. Prueba real:

| Paso | Resultado |
|---|---|
| Total del ticket | 6000.00 |
| Se escribe 1000 en transferencia | efectivo baja solo a 5000.00 ✅ |
| CONFIRMAR | modal cierra, sin error, sin offline ✅ |
| Fila en `sales` | `payment_method=mixed`, `cash_amount=5000`, `transfer_amount=1000`, `amount_received=6000`, `change=0`, `idempotency_key` guardada ✅ |
| Cuadre | 5000 + 1000 = 6000 = total ✅ |

**Retractado de Gemini:** el hallazgo "el descuento no viaja en el payload" no aplica — el POS **no tiene función de descuento** (`grep discount` en POSLayout/PaymentModal: 0 resultados).

### 13.6 BUG ALTO NUEVO — Dos fuentes de verdad para el stock, y divergen

Producto 138 (ABANICO) tras la venta de 4 unidades:

```
product_inventory (mis_ch_1).quantity = 0     ← stock real de la sede
products.quantity                     = 4     ← espejo legado global
```

Y `GET /api/products` hace `SELECT * FROM products`: **la pantalla muestra `products.quantity`**, no el stock por inventario.

Consecuencia: el número de unidades que ve el usuario puede no corresponder al stock real de su kiosco; además el POS vendió 4 unidades con stock 0 sin bloquear.

Es la misma raíz que BUG 10 (`expectedValueOfLocation` usando `products.inventory_id`). No se corrigió en automático porque cambia cifras que Yoe usa; queda para decisión.

### 13.7 BUG MEDIO — Fallback a un inventario que ya no existe

`index.js:2204`: `inventoryId || 'mch1'`. Si una venta llega sin `inventoryId`, se guarda en la sede `'mch1'`, que ya no existe (las reales son `mis_ch_1`, `mis_ch_2`, `almacen`). Debe usar la sede de la sesión.
## 14. Módulos probados: devoluciones, mermas, traslados, caja

### 14.1 Devoluciones — aprobación ROMPÍA el inventario (corregido)

Aprobar una devolución `new_product` restauraba `product_inventory` (8 → 9) pero dejaba
`products.quantity` en 8: **desincronizado**. Se añadió `recalcProductQty()` dentro de la
transacción.

Verificado dos veces (una tras reiniciar, otra en caliente):

```
stock sede 9 → 10 | espejo 10 → 10  ✅ SINCRONIZADO
```

### 14.2 Mermas — el recálculo estaba ANTES de descontar (corregido)

`POST /api/mermas` llamaba `recalcProductQty()` **antes** de tocar `product_inventory`:
recalculaba con el stock viejo y no servía de nada. Además, si el producto no tenía fila
en esa sede, `if (invQty)` dejaba pasar la merma **sin descontar nada**, en silencio.

Corregido: se crea la fila si falta, se descuenta, y **después** se recalcula el espejo.
Mismo arreglo en `DELETE /api/mermas/:id` (restauración).

Verificado: rotura de 2 → stock 10→8 y espejo 8; borrar la merma → vuelve a 10 y espejo 10.

### 14.3 Traslados — funcionan

Ciclo completo `mis_ch_1 → mis_ch_2` de 1 unidad:

| Paso | MCH1 | MCH2 | Espejo |
|---|---|---|---|
| antes | 8 | — | 8 |
| crear | 7 | — | 8 |
| recibir | 7 | 1 | 8 |
| revertir | 8 | 0 | 8 |

Vuelve exacto al estado inicial. Único matiz: entre "crear" y "recibir" la unidad está en
tránsito y no vive en `product_inventory`, por eso el espejo mantiene 8.

### 14.4 Control de efectivo — faltaba control de rol

`POST /api/cash-deliveries` no tenía `requireAdmin`: cualquier usuario autenticado podía
escribir en el libro de caja. El `authenticate` global (línea 620) ya lo protegía de
anónimos, pero no de un vendedor. Añadido `requireAdmin`; la única pantalla que lo llama
es Control de Efectivo (Dueño/Admin).

**Corrección de un falso positivo propio:** un barrido mío reportó "38 endpoints sin
autenticación". Es falso: existe `app.use(authenticate)` global en la línea 620 y solo
quedan públicos `login`, `register`, `auth`, `health` y `/uploads`.

## 15. Salarios — el pago no movía la caja (corregido)

`POST /api/wages/:id/pay` marcaba la solicitud como `paid` y notificaba al vendedor, pero
**no tocaba la caja**. La causa es un desajuste de vocabulario:

| Dónde | Valor |
|---|---|
| DEFAULT de la columna `wage_payments.source` | `'central'` |
| Filtro del reporte de efectivo (línea 4624) | `source = 'admin_period'` |

Ninguna solicitud nacida por el flujo normal podía coincidir con el filtro. El dinero salía
físicamente de la bolsa y el sistema seguía mostrándolo como disponible.

Corregido en dos puntos:

1. El reporte resta `source IN ('admin_period','central')`.
2. Al pagar, si el adelanto **no** se liquidó con el efectivo del turno (`paid_from_session`
   vacío), el origen pasa a `'central'`. Si ya se liquidó en el cierre, se respeta: ese
   dinero ya se descontó del efectivo de esa sesión y contarlo otra vez sería doble egreso.

Verificación real (bolsa MN, `range=week`):

```
antes:   saldo 45.530.840 | pagos_admin 100
pagar:   POST /api/wages/:id/pay -> 200
después: saldo 45.530.740 | pagos_admin 200
caja bajó 100 · pagos_admin subió 100   ✅
Datos de prueba eliminados: saldo restaurado a 45.530.940, pagos_admin 0
```

**Observación abierta (no corregida):** `requested_at` se escribe en UTC (CURRENT_TIMESTAMP)
y `paid_at` en hora local (fmtLocal). El reporte usa `COALESCE(paid_at, requested_at)`, así
que un pago sin `paid_at` puede caer 5 horas fuera de la ventana del período.

## 16. Cierre de período y pago al administrador

### 16.1 Preview y cierre: correctos

```
GET  /api/admin-periods/preview?from=2026-11-01&to=2026-12-01  -> 200
     27 ventas · ingresos 1.369.650 · gastos 450   (coincide con la base)
POST /api/admin-periods/close  -> 200, fila guardada idéntica al preview
POST /api/admin-periods/close  (repetido) -> 409 "Ya existe un período cerrado..."
```

`salarios_pagados` reacciona: con un salario de 200 pagado el 2026-11-15 pasó de 0 a 200.

### 16.2 Pago al administrador: recorrido del dinero completo

```
PATCH caja antes:            saldo 45.530.940 · pagos_admin 0
request-payment          -> 200, wage_payment pendiente source='admin_period'
pay (300 MN, efectivo)   -> 200
wage_payment             -> paid · amount 300 · business NULL · paid_at 2026-12-01 10:46:07
PATCH caja después:          saldo 45.530.640 · pagos_admin 300
preview business=MCH      -> salarios_pagados 300
limpieza                  -> saldo 45.530.940 · 0 filas
```

### 16.3 Dos bugs corregidos en este módulo

**a) `paid_at` en UTC.** El pago usaba `new Date().toISOString()` (UTC con sufijo Z) mientras
los rangos del período son fechas locales y el resto del sistema guarda `fmtLocal`. Un pago
de las 20:00 locales caía en el día siguiente y se salía de la ventana: desaparecía del
informe y de la bolsa. Ahora se guarda en hora local, igual que todo lo demás.

**b) Atribución del negocio.** El pago quedaba sin `business`, y el informe por negocio lo
resuelve con `COALESCE(wp.business, negocio de la sede del usuario)`. Con la sede del dueño
en `almacen` eso podía dejarlo fuera de MCH. Ahora se graba el negocio del período… y solo
si es un negocio real: mi primer intento escribió `'todos'`, que no es un negocio y habría
excluido el pago de todos los informes. Corregido y re-verificado (`business NULL` →
atribución por sede → entra en MCH).

## 17. Divisas — compra verificada

Con una sesión abierta (id 17, `initial_cash` 0):

```
bolsas antes:   MN 45.530.940 · USD 5 · compras_divisas_mn 3.750
POST /api/currency-purchase  {5 USD, costo 550, efectivo}  -> 200 (id 4)
bolsas después: MN 45.528.190 · USD 10 · compras_divisas_mn 6.500
   MN bajó 2.750 ✅ (5 × 550)    USD subió 5 ✅
```

El control de efectivo de la sesión funciona y se actualiza con la propia compra: el
segundo intento de 2.750 MN fue rechazado con *"Efectivo insuficiente. Disponible: 2.250,00 MN"*,
que es exactamente el saldo restante tras la primera compra.

Datos de prueba borrados: las bolsas volvieron a MN 45.530.940 · USD 5 · compras 3.750.

**Pendiente de probar con la UI:** la venta de divisas (el camino inverso) y el historial
(`/historial/divisas`), que quedan en el ítem de historiales.

## 18. Compras — alta y borrado (corregido)

```
stock antes:  sede 8 · espejo 8
POST /api/purchases (2 uds) -> 200
stock después: sede 10 · espejo 10   ✅ (antes el espejo se quedaba en 8)
DELETE /api/purchases/643 -> 200
stock final:  sede 8 · espejo 8      ✅ revierte los dos
```

La compra sumaba stock en `product_inventory` pero no recalculaba `products.quantity`, y el
borrado tampoco. Añadido `recalcProductQty()` en ambos lados.

## 19. Bucle de QA autónomo (.qa-loop)

Diseño acordado con Gemini, adaptado a Hermes:

| Archivo | Papel |
|---|---|
| `.qa-loop/queue.json` | máquina de estados: pending → in_progress → done / retry_wait / blocked |
| `.qa-loop/lock.json` | lock atómico (`O_CREAT\|O_EXCL`) con heartbeat y TTL 40 min |
| `.qa-loop/ledger.jsonl` | una línea por evento, con evidencia |
| `.qa-loop/STOP` | COMPLETED o BLOCKED_NEEDS_HUMAN; frena el bucle |

Guardián `scripts/qa_loop.py`: sin argumentos elige la siguiente tarea y emite el briefing;
`--mark ID --state done|retry|blocked` cierra; `--release` suelta; `--status` resume.

Reintentos: 2 min, luego 10; al tercer intento la tarea pasa a `blocked` y el bucle se detiene
con `BLOCKED_NEEDS_HUMAN` en lugar de girar para siempre.

**Bug encontrado al probarlo:** la primera versión medía la vida del lock por el PID del
proceso que lo escribía —un proceso corto que muere al instante—, así que la segunda pasada
lo declaraba huérfano y lo robaba: justo el solapamiento que había que evitar. Ahora la vida
del lock se mide solo por el heartbeat.

## 20. POS efectivo — venta simple de punta a punta (tarea 5)

Prueba real contra `POST /api/sales` (backend :3002, sesión 17 del owner, sede `mis_ch_1`),
con respaldo previo `backups/inventory_before_qa5_20261201_110509.db`.

**Camino feliz (antes del arreglo, ya funcionaba):**

```
POST /api/sales {items:[{id:1,quantity:1,price:750}], total:750, paymentMethod:"cash",
                 cashAmount:750, amountReceived:1000, change:250}   -> 200 saleId 2005
product_inventory(mch1, P1): 2 -> 1      products.quantity espejo: 2 -> 1
sale_items: 1 fila (qty 1, price 750, cost 0 tomado del maestro)
GET /api/cash-control?inventoryId=mis_ch_1 -> income.sales_cash 750, closing_balance 750
```

**Bugs encontrados y arreglados (server/index.js, POST /api/sales):**

| # | Defecto | Evidencia | Arreglo |
|---|---|---|---|
| 1 | El `total` y el desglose `cashAmount/transferAmount` se grababan tal cual llegaban del cliente. Venta de ítems por $750 con `total:100` quedó como venta 2006 de **$100**: el stock salía por $750 y la caja solo subía $100. | `saleId 2006 total 100.0 cash 100.0` con `sale_items.price 750` | El total se recalcula desde los ítems (`qty × sale_price_manual/price`); el desglose se deriva del método (cash → todo efectivo, transfer → todo transferencia); mixto incoherente → 400 |
| 2 | `amountReceived` menor que el efectivo de la venta se aceptaba (efectivo fantasma). | `amountReceived:200` sobre venta de 550 → antes 200, ahora `HTTP 400 "Efectivo recibido (200) menor al monto en efectivo de la venta (550)."` | Validación 400 (salvo sync offline, que se normaliza) |
| 3 | Un `inventoryId` inexistente (el sync offline mandaba `mch1`) hacía que el `UPDATE product_inventory` no tocara ninguna fila: se cobraba y el stock no bajaba. | POST con `inventoryId:"mch1"` → 200 y stock descontado en `mis_ch_1` (sede resuelta por la sesión) | La sede se valida contra `inventories`; si no existe se usa la de la sesión y se registra `SALE-INTEGRITY` en el log |
| 4 | Las ventas **mixtas** quedaban fuera del efectivo: `/api/cash-control` sumaba solo `payment_method='cash'`, así que la parte en efectivo de una mixta no entraba ni en `income` ni en `circulating_cash` (el arqueo cerraba corto). | Antes: venta 2003 (mixta, $5000 efectivo + $1000 transferencia) → `income.sales_cash:0` mientras `bags.mn.ventas_cash:5000` | `CASE WHEN payment_method='cash' THEN total ELSE cash_amount END` en income y en circulating; ahora `income.sales_cash 5000 = bags 5000 = circulating 5000` |

**Verificación posterior al arreglo (servidor reiniciado, `/api/health` 200, un solo PID en 3002):**

```
A  cash normal P5 x1 550, recibe 1000            -> 200  total 550 cash 550 change 450  stock 8->7
B  total:100 con ítems de 550                    -> 400  "Efectivo recibido (100) menor..."
B2 total:100, recibe 550                         -> 200  grabado 550 (total del servidor), no 100
C  recibe 200 sobre venta de 550                 -> 400
D  mixto 500+100 sobre total 550                 -> 400  "Desglose mixto no cuadra..."
E  inventoryId "mch1" inexistente (offline)      -> 200  stock descontado en mis_ch_1
F  mixto válido 500+50                           -> 200  cash 500 / transfer 50
G  cash sin amountReceived                       -> 200  amount_received 550, change 0
idempotencyKey repetida                          -> 200 saleId original, sin segunda venta ni segundo descuento
POST /api/sales paymentMethod "usd"              -> 400  método inválido
POST /api/sales items []                         -> 400  carrito vacío
```

Los datos de prueba se revirtieron (ventas `QA5*` borradas y stock/espejo restaurados:
P1 mch1 2, P5 mch1 8, P10 mch1 12). Estado final de caja: solo la venta real 2003.


---

## Tarea 6 — POS transferencia: venta simple por transferencia (2026-12-01 11:2x)

**Alcance:** POST /api/sales con `paymentMethod:"transfer"` de punta a punta (registro, stock, bolsas de caja, métricas del turno, cierre) + revisión del payload real del POS (`PaymentModal.jsx` → `POSLayout.processPayment`).

**Prueba base (API real, token owner id 4, sesión 17 abierta en `mis_ch_1`):**

```
POST /api/sales {items:[{id:247,qty:2,price:1800}], total:3600, paymentMethod:"transfer", inventoryId:"mis_ch_1", idempotencyKey:"QA_T6_...A"}
 -> HTTP 200  saleId 2014
DB sales#2014: total 3600 | payment_method transfer | cash_amount 0 | transfer_amount 3600 | amount_received 0 | change 0 | inventory_id mis_ch_1 | session 17
DB sale_items: product 247 qty 2 price 1800 cost 0
DB stock: product_inventory(mis_ch_1) 52 -> 50 ; products.quantity (espejo) 52 -> 50
Repetición con la misma idempotencyKey -> HTTP 200 saleId 2014, sin segunda venta ni segundo descuento
GET /api/cash-control?inventory_id=mis_ch_1 -> bags.mn.ventas_cash 5000 (la transferencia NO entra al efectivo)
                                              bags.transfer.ventas_transfer 4600 (1000 de la mixta 2003 + 3600 de esta venta)
GET /api/sessions/metrics -> cash 5000 / transfer 4600 / total 9600
```

**Bugs encontrados y arreglados (server/index.js):**

| # | Defecto | Evidencia | Arreglo |
|---|---|---|---|
| 1 | `GET /api/cash-control?inventory_id=...` devolvía **500 `no such column: s.inventory_id`**: el filtro por sede de la rama de gastos aplicaba `invCond.replace('inventory_id','s.inventory_id')` sobre la tabla `expenses`, que no tiene esa columna ni alias `s`. Toda la pantalla de control de caja quedaba caída al filtrar por sede. | `HTTP 500` + log `Cash Control: no such column: s.inventory_id` en `index.js:4993` | La rama `inventory_id` de gastos ahora atribuye por la sede de la sesión de origen (o del usuario), igual que el scope por negocio. Verificado: `HTTP 200` con `expenses {cash:0,transfer:0,count:0}` |
| 2 | `/api/sessions/metrics` devolvía `other` = total completo de las ventas **mixtas** (6000) cuando su parte efectivo/transferencia ya estaba en `cash`/`transfer`: `cash+transfer+other = 15600` sobre un total real de 9600. | `{"total":9600,"cash":5000,"transfer":4600,"other":6000}` | `other` pasa a ser el residual `total - cash - transfer` (0 en el caso anterior). Verificado tras reinicio: `other:0` |
| 3 | `total_sales` (y por tanto `profit` y `wage`) se calculaba con `SUM(s.total)` sobre un **JOIN con sale_items**: una venta de N ítems multiplicaba el total por N. En datos reales, venta 1947 (3 ítems) sumaba 19500 sobre un total real de 6500 → salario 5% inflado. Afectaba a `/api/sessions/metrics`, `/api/sessions/close`, `send-for-review` y el auto-cierre de medianoche. | `sale 1947: join_sum 19500 vs real 6500`; `sale 1982: 4200 vs 2100` | `total_sales` por subconsulta sobre `sales` y `total_cost` por subconsulta sobre `sale_items` (`.get(session.id, session.id)`). Verificado con venta multi-ítem 2015 (1800+500): `total 11900 = 9600 + 2300` exacto, `profit 11885`, `wage 594.25` |

**Payload del POS revisado (sin cambios necesarios):** `PaymentModal` envía `method:'transfer'`, `cashAmount:0`, `transferAmount:total`, `amountReceived:total`; el backend fuerza `saleCash=0`, `saleTransfer=total` y `change=0` para transferencia, y `/api/sessions/close` calcula `finalCash` solo con `cash_amount` (la transferencia va a `finalTransfer`), así que el arqueo no espera ese dinero en efectivo.

**Verificación final:** `node --check server/index.js` OK; PID único escuchando 3002; `/api/health` 200; `/api/sessions/metrics` y `/api/cash-control` 200 sin errores nuevos en `logs/app.log`. Datos de prueba revertidos (ventas `QA_T6_TRANSFER_20261201_A/B` borradas, stock 247: 50→52 y 56: 62→63 restaurados, espejo `products.quantity` recalculado). Caja final = solo la venta real 2003 (efectivo 5000 / transferencia 1000 / total 6000).


---

## Tarea 7 — POS descuento: por producto y por total (2026-12-01 12:0x)

**Alcance:** ¿el descuento viaja en el payload del POS? Prueba real de `POST /api/sales` con descuento por línea y por total, efecto en `sales` / `sale_items`, UI del POS (inputs, total mostrado) y permiso `pos_discounts`.

**Hallazgo principal (defecto de dinero):** el descuento **no existía** de punta a punta. `pos_discounts` solo aparecía como permiso en `UsersPage.jsx` ("Permitir rebajar precios al cobrar") y como default de rol en el backend: ni el POS tenía UI de descuento, ni el endpoint leía campo alguno, ni había columnas donde guardarlo. El server recalculaba el total desde los ítems (`sale_price_manual * qty`) y descartaba en silencio cualquier rebaja.

Evidencia antes del arreglo (API real, token owner id 4, sesión 17 abierta en `mis_ch_1`):

```
POST /api/sales {items:[{id:5,qty:2,price:550,discount:100}], total:900, discount:100, paymentMethod:"cash", cashAmount:900, amountReceived:1000}
 -> HTTP 400 "Efectivo recibido (1000) menor al monto en efectivo de la venta (1100)."
    (el server ignoró los $200 de descuento y exigió el bruto 1100)
```

**Arreglos (server/index.js):**

| # | Defecto | Arreglo |
|---|---|---|
| 1 | El endpoint no leía descuentos: `req.body.discount` e `item.discount` se descartaban y `saleTotal = serverTotal` (bruto). | Se calculan `lineDiscounts` (descuento absoluto por línea, limitado al bruto de la línea) + `globalDiscount` (limitado a lo que queda) → `saleTotal = bruto - descuentos`. Se registra `SALE-INTEGRITY` si el total del cliente no coincide. |
| 2 | No había forma de auditar el descuento en la base. | Migración idempotente: `sales.discount_total REAL DEFAULT 0` y `sale_items.discount REAL DEFAULT 0` (verificado en el arranque: "Migrating: Adding discount_total…" / "Adding discount…"). |
| 3 | Cualquier usuario podía rebajar precios: el permiso `pos_discounts` existía pero nadie lo validaba. | Gate en el endpoint: con `totalDiscount > 0` y venta online, se resuelve `permissions.pos_discounts` (o el default del rol); sin permiso → **HTTP 403**. Las ventas `isOfflineSync` se aceptan (el dinero ya cambió de manos) con aviso en consola. |
| 4 | Descuento mayor al importe: podía dejar total negativo. | Clamp: descuento por línea ≤ bruto de la línea; descuento global ≤ bruto restante; total nunca < 0. |
| 5 | La cola offline perdía el descuento al sincronizar (`autoSyncEngine.js` reconstruía los ítems sin `discount` y no enviaba `discount`), así que el server habría asentado el bruto. | `autoSyncEngine` ahora envía `discount` por ítem y `discount` global; `savePendingSale` ya guardaba el registro completo. |

**Arreglos (cliente):** `CartProvider.jsx` calcula `subtotal`, `itemDiscountTotal` y `total = bruto - descuentos` (persiste `mch_cart_discount`, `clearCart` lo resetea). `POSLayout.jsx` agrega input "Desc $" por producto (con bruto tachado) y "Desc. total" en el footer, ambos visibles solo con `pos_discounts` (mismo criterio que el backend: permiso explícito o rol owner/admin), y envía `discount` en el POST y en el registro offline.

**Verificación (navegador real, ego-browser, sesión owner ya logueada, `http://localhost:3002/pos`):**

```
Carrito: PINTURA UÑA 1 ($550)            TOTAL $550.00
Desc $ = 100 (producto)                  TOTAL (DESC. $100.00) $450.00
Desc. total = 50                          TOTAL (DESC. $150.00) $400.00
Cobrar -> modal "TOTAL A PAGAR $400.00" (efectivo 400 prellenado) -> CONFIRMAR
Venta #2018 en el turno: EFECTIVO ONLINE $400.00
```

**Verificación en base (`server/inventory.db`):**

```
sales#2018: total 400 | discount_total 150 | cash_amount 400 | payment_method cash
sale_items: product 5 qty 1 price 550 discount 100
stock product 5 mch1: 6 -> 5
```

**Verificación API adicional:**

```
Owner, ítem 550x2 con desc 100 + desc total 100 -> 200; sales.total 900, discount_total 200, sale_items.discount 100
Seller temporal (role seller, permissions {}) con descuento -> 403 "No tienes permiso para aplicar descuentos (pos_discounts)."
Owner, descuento 5000 sobre bruto 500 -> 200; total 0, discount_total 500 (clamp, sin negativos)
```

**Limpieza:** ventas de prueba 2016/2017/2018 borradas por `DELETE /api/sales/:id` (200 en las tres), stock restaurado (producto 5: 8, producto 10: 12), usuario temporal `qa7_tmp` eliminado. Respaldo previo: `backups/inventory_qa7_20261201_115532.db`.

**Estado final:** `node --check server/index.js` OK; `npm run build --prefix client` OK (dist reconstruido, bundle contiene "Desc. total"); un solo PID escuchando 3002; `/api/health` 200.

**Pendiente conocido (no bloqueante):** la importación por QR (`/api/sales/qr-import`) guarda el total neto que trae el QR pero inserta los ítems al precio de lista con `discount = 0`, así que en ese camino el descuento no queda desglosado (el dinero sí es correcto). Se deja anotado para la tarea de sincronización QR.

---

## Tarea 8 — POS devolución (devolución iniciada desde el punto de venta)

**Fecha:** 2026-12-01 12:33–12:38 EST · Backend `node index.js` (Node v24.16.0, PID 81472) · Respaldo previo: `server/inventory.db.qa_backup_task8_20261201_123233`

### Flujo probado (real, contra :3002, owner id 4)

```
Venta  POST /api/sales  2x ESPEJUELOS GRADUADOS 2 @3500 efectivo -> 200 saleId 2019, cash 5000->12000, stock 165->163
Dev.   POST /api/returns (multipart, foto) items 1x3500 -> 200 {"id":8,"status":"pending"}
       stock sigue 163 · available-cash sigue 12000  (no hay efectos antes de aprobar: correcto)
Aprobar POST /api/returns/8/approve -> 200 stock_restored 1
       stock 163->164 · products.quantity 163->164 · available-cash 12000->8500 (cash_returns 3500)
Re-aprobar -> 400 "La devolución ya está aprobada." (idempotente)
```

### Defectos encontrados y corregidos

| # | Defecto | Evidencia | Arreglo |
|---|---------|-----------|---------|
| 1 | El POS nunca enviaba `payment_method`: toda devolución se grababa como `cash`, así que devolver una venta cobrada por transferencia sacaba dinero de la caja del turno | `POSLayout.jsx` FormData sin `payment_method`; `returns.payment_method` siempre `'cash'` | Selector "Dinero devuelto por" (Efectivo / Transferencia) en `ReturnsModule.jsx`; el método viaja en `POSLayout.jsx` y en `autoSyncEngine.js` (offline) |
| 2 | El server aceptaba `total_amount <= 0`: reingresaba stock sin devolver un centavo | `POST /api/returns` con total 0 -> 200 antes del fix | Validación `totalAmount > 0` -> 400 "El monto a devolver debe ser mayor a 0." |
| 3 | `payment_method` sin validar: un valor arbitrario (`usd`) hacía la devolución invisible al control de efectivo (mismo DEFECTO-2 que `/api/sales`) | `POST /api/returns` con `payment_method=usd` -> 200 antes del fix | Whitelist `cash/transfer/mixed` -> 400 "Método de pago inválido." |
| 4 | El precio por defecto de la línea era `sale_price_manual || 0`: un producto sin precio manual producía devolución de $0 | `ReturnsModule.jsx` `handleSelectProduct` | Fallback `sale_price_manual ?? actual_sale_price ?? price ?? 0` |
| 5 | El botón Guardar se habilitaba sin foto y el server respondía 400 tras confirmar (se perdía lo capturado) | `disabled` sólo miraba `returnItems.length` | `disabled` exige ≥1 evidencia + aviso ámbar "La foto de evidencia es obligatoria" |

### Verificación posterior a los arreglos

```
total_amount=0                -> 400 {"error":"El monto a devolver debe ser mayor a 0."}
payment_method=usd            -> 400 {"error":"Método de pago inválido. Use: cash, transfer o mixed."}
sin evidencia                 -> 400 {"error":"La evidencia (foto) es obligatoria."}
devolución transfer 3500      -> 200 id 9; approve 200
   stock 164->165 (reingresa) · available-cash 8500 -> 8500 (cash_returns sigue 3500: la caja NO se toca)
```

`node --check server/index.js` OK · `npm run build --prefix client` OK (dist reconstruido; el bundle contiene "Dinero devuelto por", "Sale de la caja del turno", "La foto de evidencia es obligatoria") · un solo PID escuchando 3002 · `/api/health` 200.

### Limpieza

Venta 2019 + `sale_items` y devoluciones 8 y 9 borradas; stock del producto 17 restaurado a 165 (`product_inventory` y espejo `products.quantity`); las dos fotos de evidencia de prueba eliminadas de `server/uploads/returns/`. `available-cash` volvió al valor inicial: **5000** (cash_sales 5000, cash_returns 0).

**Pendiente conocido (no bloqueante):** el POS no envía `sale_id` al crear la devolución, así que el ticket no queda atado al comprobante original; el reingreso funciona porque cada ítem lleva su `inventory_id`. Además, una devolución aprobada después de cerrar la sesión en que se creó queda imputada a esa sesión cerrada y no a la caja abierta del aprobador.

---

## Tarea 9 — POS: registrar un gasto y ver la caja bajar (2026-12-01 12:57–13:10)

**Alcance probado:** `POST /api/expenses` desde el POS (efectivo, transferencia y mixto), su efecto en
`/api/cash-control` (bolsas MN/transfer y `closing_balance`), en `/api/sessions/metrics` (cierre del turno)
y en `server/inventory.db` (tabla `expenses`). Respaldo previo: `server/backups_qa/inventory.db.qa_backup_task9_20261201_125829`.

### Línea base (antes de tocar nada)
```
GET /api/cash-control -> expenses {cash:0, transfer:0, count:0}  closing 5000  circulating 5000
sesión abierta id 17 (user 4, mis_ch_1), ventas del turno: cash 5000 / transfer 1000
```

### Camino feliz (funciona)
```
POST /api/expenses {type:"QA-T9 prueba POS", amount:250, payment_method:"cash"} -> 200 {"success":true,"id":10,"amount_cash":250}
GET /api/cash-control -> expenses {cash:250, count:1}  closing 4750  circulating 4750  (mn.gastos_cash 250)
GET /api/sessions/metrics -> current.expenses {total:250, cash:250}  final.cash 4750
fila en DB: id 10 · session_id 17 · amount 250 · payment_method cash · amount_cash 250 · amount_transfer 0
DELETE /api/expenses/10 -> 200; caja de vuelta a 5000
```

### Defectos encontrados y corregidos

| # | Defecto | Evidencia | Arreglo |
|---|---------|-----------|---------|
| 1 | `POST /api/expenses` no validaba `payment_method`: un valor arbitrario (`usd`, typo, "efectivo") se grababa con `amount_cash`/`amount_transfer` en **NULL**. El gasto existía en la tabla pero **no restaba de ninguna bolsa**: la caja no bajaba y el dinero desaparecía de los reportes | `POST /api/expenses {amount:100, payment_method:"usd"}` -> **200**, `{"payment_method":"usd","amount_cash":null}`; `cash-control` seguía en `closing 4750` con `count:2` | Whitelist `cash/transfer/mixed` antes del INSERT -> **400** "Método de pago inválido. Use: cash, transfer o mixed." |
| 2 | `/api/cash-control` clasificaba los gastos por `payment_method` exacto, así que un gasto **mixto** no sumaba a `expenses.cash` ni a `expenses.transfer`, mientras las bolsas sí lo restaban por `amount_cash`/`amount_transfer`: el resumen de gastos no cuadraba con la caja | Con gasto mixto 60+40: bolsas `mn.gastos_cash 460` / `transfer.gastos_transfer 40` pero `expenses {cash:400, transfer:0}` | Helper `expenseSplit()` + SQL con `COALESCE(amount_cash, CASE WHEN payment_method='cash' THEN amount ELSE 0 END)` en las 3 ramas (scope por negocio, por sede y global) |
| 3 | `/api/sessions/metrics` (lo que ve el vendedor al cerrar el turno) agrupaba por `payment_method` exacto: el gasto mixto sumaba a `expenses.total` pero **no** a `expenses.cash`, así que el "Efectivo en Caja (calculado)" quedaba $60 arriba y el vendedor entregaba más efectivo del que tenía | `current.expenses {total:600, cash:400}` con `final.cash 4600` vs `cash-control closing 4540` | Query de desglose `expSplit` (amount_cash/amount_transfer) en `GET /api/sessions/metrics` |
| 4 | Igual que (3) en la validación de efectivo disponible al cerrar sesión, en el cierre real y en el cálculo de efectivo circulante: `SUM(amount) WHERE payment_method='cash'` ignoraba la parte en efectivo de los mixtos | 3 consultas en `POST /api/sessions/close`, `GET /api/available-cash` y `circulating_sessions` | Mismo `COALESCE(amount_cash, ...)` + `payment_method IN ('cash','mixed')` |
| 5 | El fallback **offline** del POS (`fetchMetricsDirect`, sin red) leía el método del gasto en `paymentMethod`/`method`, pero los gastos locales lo guardan en `payment_method`: todo gasto por **transferencia** se restaba del **efectivo**, y un **mixto** se restaba entero del efectivo | `POSLayout.jsx` línea 1874: `expenses.filter(e => (e.paymentMethod || e.method) === 'cash' \|\| !e.method)` | Helper `expMethod()` + desglose `amount_cash`/`amount_transfer` para mixtos |

### Verificación posterior a los arreglos
```
payment_method=usd                -> 400 {"error":"Método de pago inválido. Use: cash, transfer o mixed."}
cash 150                          -> 200 id 12 (amount_cash 150)
mixed 60+30 (total 100)           -> 400 "El desglose ($90.00) no coincide con el monto total ($100.00)."
mixed 60+40 (total 100)           -> 200 id 13 (amount_cash 60, amount_transfer 40)
GET /api/cash-control   -> expenses {cash:460, transfer:40, count:4}  closing 4540  circulating 4540
                           mn.gastos_cash 460 · transfer.gastos_transfer 40 (cuadra con las bolsas)
GET /api/sessions/metrics -> current.expenses {total:600, cash:460, transfer:40}  final {cash:4540, transfer:960}
                           -> coincide exactamente con cash-control (antes: 4600 vs 4540)
```

`node --check server/index.js` OK · `npm run build --prefix client` OK (dist 13:01, bundle con el fallback `payment_method||…method`) · un solo PID escuchando 3002 (79012 → reinicio limpio, `PUERTO_LIBRE` verificado entre medias) · `/api/health` 200.

### Limpieza
Gastos de prueba 10, 11, 12 y 13 borrados por API (`DELETE /api/expenses/:id` -> 200 cada uno). Estado final:
`cash-control expenses {cash:0, transfer:0, count:0} · closing 5000 · transfer saldo 1000`, idéntico a la línea base.
La tabla `expenses` conserva solo los registros históricos reales (ids 3 y 4).

**Pendiente conocido (no bloqueante):** un gasto registrado por un usuario **sin sesión abierta** se guarda con
`session_id = NULL`: resta correctamente de `/api/cash-control` (que filtra por fecha) pero no aparece en el
cierre de turno de nadie. En el POS es inalcanzable porque `SessionGuard` exige sesión; solo afecta a llamadas
directas a la API o a la sincronización offline de un turno ya cerrado.

## Tarea 10 — Entradas: registrar entrada, documentos adjuntos e historial (2026-12-01 13:26–13:5x)

Alcance ejecutado de punta a punta contra el backend real (`http://localhost:3002`) y verificado en
`server/inventory.db`: alta directa (`POST /api/entry-docs`), flujo de borrador (`/drafts` → `resolve` →
`apply`), historial (`GET /api/entry-docs`), detalle con adjuntos (`GET /api/entry-docs/:id`), anulación
(`/void`), archivado de borrador (`/archive`) y validaciones de destino/empresa/producto.

### Evidencia — flujo completo (productos 1371 GOMA PESTAÑA y 1373 MINAS 1, almacén `almacen`)

```
POST /api/entry-docs (2 ítems, 5+2 u., images[] de 2 fotos)  -> 201 id 1, stock_status=applied
   product_inventory almacen 1373 10->15 · 1371 38->40 · products.quantity (espejo) 15 / 40
   entry_stock_movements: (1373,+5 apply) (1371,+2 apply)
GET /api/entry-docs?company_id=1&inventory_id=almacen        -> 200 items_count=2 total_quantity=7
GET /api/entry-docs/1                                        -> 200 items con images_json ["…","…"] (adjuntos persistidos)
POST /api/entry-docs/1/void {reason}                         -> 200 reversed: stock 1373 15->10 · 1371 40->38, movimientos 'reverse' -5/-2
POST /api/entry-docs/drafts (1 línea pending)                -> 201 id 2 pending_review
PATCH /api/entry-docs/2/items/4/resolve {product_id:1371}    -> 200 stock_status=ready
POST /api/entry-docs/2/apply                                 -> 200 applied: 1373 10->13 · 1371 38->42
```

Validaciones (todas correctas, sin escribir nada): sin `company_id` 400 · destino kiosco `mis_ch_1` 422
("no es un almacén") · producto 999999 422 · cantidad 0 422 · `items: []` 400 · almacén inexistente 400 ·
`GET /api/entry-docs/9999` 404 · `PUT /items` sobre documento aplicado 409 `ENTRY_APPLIED_IMMUTABLE` ·
`apply` de un `pending_review` 409 · `void` sin motivo 400 `REASON_REQUIRED` · `void` repetido idempotente.
Espejo `products.quantity` sin desviaciones: 0 de 1810 productos con `quantity != SUM(product_inventory)`.

### Bug corregido — idempotencia de `POST /api/entry-docs` descartaba entradas nuevas en silencio

| # | Defecto | Antes (reproducido) | Arreglo |
|---|---|---|---|
| 1 | `POST /api/entry-docs` devolvía el documento viejo cuando se reutilizaba `idempotency_key` con **otro contenido**, sin comparar el payload (a diferencia de `/drafts`, que sí usa `payload_hash`) | mismo key `qa-t10-idem` con 1 u. y luego con 7 u.: `200 id 4 "QA IDEM A" duplicate=true`, stock **sin moverse** → el usuario creía haber registrado 7 unidades | `server/entry_docs.js`: se normaliza el payload y se calcula `payloadHash({company_id,inventory_id,name,items})`; el chequeo de idempotencia se movió **después** de parsear/validar ítems, guarda `payload_hash` en el INSERT y responde `409 IDEMPOTENCY_PAYLOAD_MISMATCH` si la clave existe con hash distinto (también en la carrera `SQLITE_CONSTRAINT`). Filas antiguas con `payload_hash NULL` siguen siendo replayables |

### Verificación posterior al arreglo
```
key nueva, payload A                       -> 201 id 5, payload_hash 6b2301b1, stock 1373 14->16
replay idéntico                            -> 200 duplicate=true, stock 16 (sin doble aplicación)
mismo key, cantidad 9                      -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH, stock 16
mismo key, otro nombre                     -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH, stock 16
```
`node --check server/entry_docs.js` OK · PID 19160 terminado y relanzado (`node index.js` con Node v24.16.0),
**un solo PID** escuchando 3002 (88328) · `GET /api/health` 200.

### Limpieza
Respaldo previo: `server/backups_qa/inventory.db.qa_backup_task10_20261201_132725`. Los documentos de prueba
(ids 1–5) se anularon/archivaron por API (stock devuelto exacto) y después se eliminaron sus filas
(`entry_stock_movements`, `entry_doc_items`, `entry_docs`), dejando las tres tablas en **0 filas** como estaban.
Estado final: `almacen` 1371 = 38, 1373 = 10 (idéntico a la línea base), espejo sin deriva.

**Observaciones no bloqueantes:** (a) `entry_docs` estaba vacío: el histórico legacy nunca se importó en esta
base (`import_legacy_entradas.js` existe pero no se ejecutó), así que el historial de entradas arranca vacío;
(b) la vista de solo lectura del historial (`EntradasHistorial.jsx`) muestra solo `it.image` y no la galería
`images_json` que sí guarda el backend; (c) `entry_stock_movements` (ledger de stock) no tiene endpoint de
consulta.

---

## Tarea 11 — Traslados UI: crear, recibir y revertir desde pantalla

Fecha: 2026-12-01 13:53–14:05 EST · Entorno: backend `node index.js` (Node v24.16.0) en :3002 + `client/dist` reconstruido.

### Ciclo completo ejecutado en el navegador (Ego Lite, owner `yoelbritomachado`)
```
/traslados: origen ALMACÉN -> destino MIS CH. 2, buscar "BRILLO 1" (Stock: 277), +1 ud, nota "QA task11 UI ciclo post-fix"
  POST /api/transfers        -> 200 · alert "Traslado creado exitosamente en el servidor." · id 8 pending
  product_inventory 1504: almacen 277 -> 276 (destino intacto)          ✅
/historial/traslados (inventario activo MIS CH. 2): fila visible arriba, estado "Pendiente"
  click botón "Recibir y confirmar ingreso" -> alert "Traslado recibido con éxito y stock ingresado."
  transfer 8 status received, received_at 2026-12-01, mis_ch_2 1504 = 1 ✅
  click "Revertir / Cancelar traslado" -> modal #8: BRILLO 1 trasladado 1 / disp. destino 1 / vendido 0
  motivo "QA task11 UI revert post-fix" -> "Confirmar Reversión" -> alert "Traslado revertido exitosamente."
  transfer 8 status reverted, notes "…| Revertido (standard): QA task11 UI revert post-fix"
  stock final: almacen 277 · mis_ch_2 0 (idéntico a la línea base)      ✅
```

### Bugs encontrados y corregidos

| # | Defecto | Antes (reproducido) | Arreglo |
|---|---|---|---|
| 1 | `POST /api/transfers` **no validaba stock** (la UI sí). Un POST directo o cualquier cliente podía trasladar más de lo existente | `POST` mis_ch_2 -> mis_ch_1 con 999 uds y stock 0: `200 {"success":true,"id":5}` y `product_inventory` quedaba en **-999** | `server/index.js`: bloque de validación antes de la transacción cuando `!isOfflineSync`; responde `400 {"error":"Stock insuficiente en el inventario origen","shortages":[{product_id,requested,available}]}`. El sync offline (`isOfflineSync:true`) sigue permisivo porque opera sin stock fresco |
| 2 | Fallback de inventarios en la UI con ids **inexistentes** (`alm`, `mch1`, `mch2`); si `/api/inventories` fallaba se podían crear traslados a inventarios fantasma | `DEFAULT_INVENTORIES` en `TrasladosPage.jsx` | Ids reales: `almacen`, `mis_ch_1`, `mis_ch_2` |
| 3 | Botones de acción (solo icono) sin nombre accesible: `title` únicamente, sin `aria-label` | — | `aria-label` en "Recibir y confirmar ingreso" y "Revertir / Cancelar traslado" |

### Verificación posterior al arreglo
```
POST 999 uds con stock 0                    -> 400 shortages [{requested:999, available:0}], stock 0/0 intacto
POST 2 uds con stock 277                    -> 200 id 6 (pending), almacen 277 -> 275
POST isOfflineSync:true offlineId qa11-off-1-> 200 id 7 (pending), aceptado sin stock fresco
revert 6 y 7                                -> 200/200, almacen de vuelta en 277
ciclo UI completo (crear/recibir/revertir)  -> 200/200/200, motivo del modal persistido en notes
```
`node --check server/index.js` OK · `npm run build --prefix client` OK (✓ built 18.18s, PWA 26 entries) ·
PID 18696 terminado y relanzado con Node v24.16.0 · **un solo PID** escuchando 3002 (69440) · `GET /api/health` 200.

### Limpieza
Respaldo previo: `server/inventory.db.qa_backup_task11_20261201_1355`. Traslados de prueba 3–8 quedan como
registros `reverted`/`cancelled` con nota "QA task11…" (auditoría, sin efecto en stock). Stock final de
`product_id` 1504: almacen 277 · mis_ch_1 0 · mis_ch_2 0 = línea base exacta.

**Observaciones no bloqueantes:** (a) el historial filtra por inventario activo (`/api/purchases?inventory_id=`),
así que un traslado almacén -> MIS CH. 2 no aparece si el inventario activo es MIS CH. 1 (por diseño, pero
puede confundir); (b) `PUT /api/transfers/:id` con `items` tampoco valida stock al editar (solo admin, la UI
valida); (c) el modal de reversión no advierte que `force_total` puede dejar el destino en negativo si la
mercancía ya se vendió.


## Tarea 12 — Mermas UI: alta desde pantalla con evidencia (2026-12-01 14:30 EST)

**Bugs encontrados (2 reales, ambos bloqueantes del flujo "alta con evidencia"):**
1. `POST /api/mermas` recibía `upload.single('evidence')` pero **nunca persistía la ruta**: el archivo se guardaba en `uploads/returns/evidence-*.png` y `losses.evidence` quedaba `NULL`. Evidencia huérfana e invisible desde la pantalla.
   - Evidencia: `POST` con foto → `HTTP 200 {"success":true,"id":408}` y en DB `id=408 evidence=null`, mientras en disco aparecía `evidence-1796153182447-865555786.png`.
2. `client/src/pages/MermasPage.jsx` enviaba la merma con `fetch()` crudo **sin header `Authorization`** → `POST /api/mermas` sin token responde **401** (`sin_token POST=401`). En producción la pantalla nunca podía registrar una merma.
   - Bug previo relacionado: el server no devolvía lista alguna y la pantalla no mostraba historial, así que la evidencia no era verificable.

**Arreglos aplicados:**
- `server/index.js` POST `/api/mermas`: se calcula `evidencePath = '/uploads/returns/'+req.file.filename` y se inserta en la columna `evidence`.
- `server/index.js` GET `/api/mermas`: `ORDER BY date DESC, id DESC` + parámetro opcional `?limit=` (máx 200) para listar las últimas sin traer 400+ históricas.
- `server/index.js` DELETE `/api/mermas/:id`: ahora borra también el archivo de evidencia del disco (sin dejar huérfanos), con guarda de ruta dentro de `uploads/`.
- `client/src/api.js`: nuevos helpers `fetchMermas(inventory, limit)` y `createMerma(payload)` (usan el axios con `session_token`).
- `client/src/pages/MermasPage.jsx`: el alta usa `createMerma` (token inyectado), recarga la lista tras guardar y muestra panel "Últimas mermas registradas" con miniatura clicable de la evidencia, tipo, motivo, cantidad y fecha.

**Verificación real (API + DB, servidor reiniciado, PID único 49816):**
- Antes: `products.id=5` qty=6, `product_inventory(mis_ch_1)` qty=6.
- `POST` multipart con foto → `200 {"success":true,"id":409}`, DB `evidence='/uploads/returns/evidence-1796153435016-35780165.png'`, stock `6 → 4` en `products` y en `product_inventory`.
- `GET /api/mermas?inventory=mis_ch_1&limit=3` → devuelve id 409 con `evidence` y `product_name="PINTURA UÑA 1"`.
- `GET /uploads/returns/evidence-1796153435016-35780165.png` → `200`.
- `DELETE /api/mermas/409` → `{"success":true}`, stock `4 → 8` tras borrar también 408, y el archivo de evidencia **ya no existe** en disco.
- `POST` JSON sin foto → `200 {"success":true,"id":410}`, borrado → stock de vuelta a 8 (sin regresión en la ruta sin evidencia).
- `node --check server/index.js` OK; `vite build` OK (✓ built in 16.78s). Respaldo previo: `backups/inventory_pre_qa12_20261201_142551.db`.
- Nota menor abierta: el middleware adaptativo de `/uploads` devuelve `size_download=0` con un PNG de prueba inválido de 20 bytes; con fotos reales (JPEG) sirve contenido normal. No afecta el flujo de alta.

## Tarea 13 — Banquero UI: entregar, devolver y umbral de custodia (2026-12-01 15:55 EST)

**Backend (API real, token del dueño id 4, servidor en :3002, health 200):**
- `GET /api/banker/summary` antes: `usd_cash=5, compras=5, admin_usd=0, entregado_banquero=0, custody=0, threshold=1000, should_deliver=false`.
- Validación de sobregiro: `POST /deliveries {amount_usd:999}` → **400** `"No hay suficiente USD en caja: disponible 5 USD, pediste 999 USD."`
- Entrega real: `POST /deliveries {amount_usd:5, received_by:"Banquero QA"}` → **200**, fila `id=11 kind='delivery' amount_usd=5`; después `summary` = `usd_cash 0 / custody 5`.
- Devolución que excede custodia: `POST /returns {amount_usd:6}` → **400** `"El banquero solo tiene 5 USD en custodia; pediste devolver 6 USD."`
- Devolución real: `POST /returns {amount_usd:2}` → **200**, fila `id=12 kind='return' amount_usd=-2`; `summary` = `usd_cash 2 / custody 3`.
- Umbral: `PUT /api/settings {"BANKER_THRESHOLD":"abc"}`  **400** (validación numérica); `{"BANKER_THRESHOLD":2}` → **200** y `summary` pasó a `threshold=2, should_deliver=true` (saldo 2 ≥ 2).
- Gate de rol: usuario temporal `role='admin'` → `GET /summary` **200**, `POST /deliveries` **403**, `POST /returns` **403**. (Usuario de prueba borrado al final.)

**Bug real encontrado y arreglado (UI):**
- `client/src/pages/BankerCustodyPage.jsx` imprimía el signo a mano en el detalle de la bolsa USD: `Admin: −{fmtMoney(...)}` mostraba **"Admin: −0.00"** cuando el egreso era 0. Se agregó el helper `signedMoney()` que solo antepone "−" cuando el valor es > 0.

**Verificación UI (ego-browser, bundle servido, no el fuente):**
- Bundle viejo cacheado por el SW del navegador servía `index-wVXd3Iiu.js` (inexistente en disco): título "Historial de entregas", sin columna Tipo y subtítulo "Total entregado históricamente". Tras `unregister()` + borrado de `caches` el navegador pasó al bundle real.
- Con el bundle previo al fix (`index-DgGD1_9P.js`): tabla con columna **Tipo** = `Entrega` / `Devolución`, montos `5.00 / -2.00 USD`, tarjeta de custodia "Saldo neto en custodia: entregas − devoluciones", umbral 2.00 y aviso "Ya podés entregar al banquero".
- Con el bundle nuevo (`index-Bocel4Cy.js`, `npm run build` ✓ built in 17.39s): `Compras: 5.00 · Admin: 0.00 · Banquero: 0.00` (sin "−0.00"), custodia `0.00 USD`, umbral `1000.00 USD`, historial vacío correcto.

**Limpieza:** filas de prueba `banker_deliveries id 11 y 12` borradas, `BANKER_THRESHOLD` restaurado a `1000`, usuario `qa13_admin` eliminado, `banker_deliveries` queda en 0 filas y `users` en 1 (solo el dueño). Respaldo previo: `server/backups_qa/inventory.db.qa_backup_task13_20261201_154725`.

## Tarea 14 — Inventario: crear, editar y eliminar producto (2026-12-01 16:20 EST)

**Prueba real (API + DB, servidor :3002 con Node v24.16.0, health 200, un solo PID escuchando):**

Bugs encontrados (3 reales):
1. **Producto huérfano invisible al crear con `inventory_id` inexistente.** `POST /api/products {"name":"QA14 BADINV","quantity":2,"inventory_id":"no_existe"}` → **HTTP 200 `{"success":true,"id":1818}`** pero `product_inventory` quedaba vacío (solo un `logError`); el producto no aparecía en ninguna sede.
2. **Producto huérfano al crear sin `inventory_id`.** `POST {"name":"QA14 ORPHAN","quantity":3}` → **200 `id=1817`**, `products.quantity=3` y `product_inventory=[]`: el listado por sede (`GET /api/products?inventoryId=...` devuelve `inventory:{}`) lo descarta y era irrecuperable desde la UI.
3. **Stock editable en el modal de Editar que nunca se guarda.** `ProductForm.jsx` excluye `quantity` del `PUT` (el stock vive en `product_inventory` por sede) y el server lo rechaza con **400** "quantity no se puede modificar aqui…", pero el input "Stock" seguía habilitado: el usuario cambiaba el stock, guardaba, y el cambio se descartaba en silencio.

**Arreglos aplicados:**
- `server/index.js` `POST /api/products`: se valida el inventario **antes** de insertar (`400 {"error":"Inventario inexistente: no_existe"}`) y, si no viene `inventory_id`, se asigna al inventario por defecto (`mis_ch_1` si existe) creando siempre la fila en `product_inventory`.
- `server/index.js` `PUT /api/products/:id`: `name` vacío o solo espacios → **400 "Nombre es requerido"** (antes respondía 200 guardando el nombre anterior).
- `client/src/components/ProductForm.jsx`: el campo Stock queda `disabled` al editar (con nota "Se cambia con un ajuste de inventario") para no simular un guardado que no ocurre.

**Verificación (antes/después, misma máquina):**
- `POST inventory_id=no_existe` → antes `200 id=1818` + `pi=[]`; después **400** y `SELECT COUNT(*) WHERE name='QA14 BADINV2'` = **0** (no se creó nada).
- `POST` sin `inventory_id` → **200 id=1819**, `product_inventory=[{inventory_id:"mis_ch_1",quantity:4}]`, visible en `GET /api/products?inventoryId=mis_ch_1` con `qty=4`.
- `PUT name="  "` → **400**.
- Ciclo completo: `POST {"name":"QA14 CICLO","quantity":5,"inventory_id":"mis_ch_2"}` → `200 id=1820` + `product_inventory(mis_ch_2,5)`; `PUT` nombre/costo/precio → `200` y DB `name=QA14 CICLO EDIT, cost_mx=175, sale_price_manual=450` (stock intacto en 5); `DELETE` → `200` y DB `products=0, product_inventory=0` (cascade FK verificada, `foreign_keys=1`); segundo `DELETE` → **404**.
- `node --check server/index.js` OK · `npm run build --prefix client` OK (✓ built 21.03s, PWA 26 entries) · `GET /api/health` **200**, un único PID (87012) en 3002.
- Respaldo previo: `server/inventory.db.qa_backup_task14_20261201_1613`. Productos de prueba 1817–1820 eliminados (`QA14%` = 0 filas).

## Tarea 15 — Precios: cambio masivo y reflejo en el POS (2026-12-01 16:47 EST)

**Prueba real (API + SQLite, servidor :3002 Node v24.16.0, health 200, un solo PID 44772 en 3002).**
Respaldo previo: `server/inventory.db.bak_qa15_20261201_164012`.

Bugs encontrados (2 reales, ambos rompían el "reflejo en el POS"):
1. **Delta-sync perdía el cambio de precio del último segundo.** `GET /api/products/sync?since=X` filtraba con `updated_at > since` y precisión de SEGUNDOS. Si el cambio masivo caía en el mismo segundo que el `server_time` de la última sincronización del POS, el producto nunca se reenviaba y la tablet seguía vendiendo al precio viejo (IndexedDB). Reproducido: con `since=2026-12-01 21:41:44` (igual al `updated_at`) → `count: 0`, el producto 927 no llegaba.
2. **El delta-sync devolvía el catálogo completo (1810 productos) en cada arranque del server.** `recalcAllProductQty()` hacía `UPDATE products SET quantity = (...)` sin `WHERE`, y el trigger `trg_products_updated_at` marcaba `updated_at=CURRENT_TIMESTAMP` en TODAS las filas al iniciar. Medido: tras reiniciar, `count(distinct updated_at)=1` y `sync?since=<1 min antes>` → **count 1810**. El POS bajaba ~1810 productos por recarga en lugar del delta.

**Arreglos aplicados (solo `server/index.js`):**
- `/api/products/sync`: se normaliza el `since` a UTC y se **retrocede 1 segundo** antes del `>`, cubriendo el borde de segundo (el reenvío es idempotente: el cliente fusiona por id).
- `recalcAllProductQty()`: se agregó `WHERE quantity IS NOT (SELECT COALESCE(SUM(quantity),0) ...)`, así el arranque solo toca filas cuyo espejo cambió y el trigger ya no re-sella todo el catálogo.

**Verificación (antes/después, misma máquina):**
- Masivo individual: `POST /api/prices/bulk {batch_id, mode:"single", product_ids:[927,1080], percent:10}` → `200 {"affected":2}`; DB `927: 1500→1700`, `1080: 3000→3300` (redondeo a centenas OK) y filas en `price_changes`/`price_batches`.
- Masivo por grupo: `mode:"group", filters:{search:"ADORNO PUERTA", minPrice:3000}, percent:-5` → `200 {"affected":4}` (1449,739,1450,1080 → 2900/2900/2900/3100). Reenvío del mismo `batch_id` → `200 {"idempotent":true}` sin tocar precios (idempotencia OK).
- Delta tras el cambio: `sync?since=<t0>` → antes `count 0`, después **`count 2 [927:1900, 1080:3400]`**.
- Borde de segundo: `sync?since=2026-12-01 21:47:12` (igual al `updated_at`) → antes **0**, después **2 productos** (927:1900, 1080:3400).
- Arranque: reinicio del server → `products WHERE updated_at > <t_previo>` = **0 filas** (antes 1810).
- `GET /api/prices/history?product_id=927` → 2 cambios con `batch_id`, `percent` y `group_desc`; `GET /api/prices/batches` lista los lotes con `affected` correcto.
- `node --check server/index.js` OK · `GET /api/health` **200**, PID único 44772.

**Limpieza:** precios restaurados por SQL (927=1500, 1080=3000, 1449/739/1450=3000), lotes `qa15-%` borrados de `price_batches`/`price_changes` (quedan 0 lotes y solo los 2 cambios históricos de QA14). Nota: el POS muestra el precio desde IndexedDB (`sale_price_manual`), por lo que el reflejo depende de este delta-sync; una tablet offline conserva precios viejos hasta reconectar (comportamiento esperado del modo offline).

## Tarea 16 — Nexus: nodos, autorización y papelera (2026-12-01 17:20 EST)

**Prueba real (API contra :3002 con Node v24.16.0, health 200, un solo PID escuchando 3002; verificación en `server/inventory.db`).**
Respaldo previo: `server/inventory.db.qa_backup_task16_20261201_1709`.

Bugs encontrados (5 reales, todos en `server/index.js`):
1. **PATCH a un nodo inexistente → 500.** `PATCH /api/nexus/nodes/nexus_no_existe_qa16 {"name":"x"}` devolvía **500** `"Cannot read properties of undefined (reading 'parent_id')"` (el UPDATE afectaba 0 filas y `nexusResponse(undefined)` reventaba). Debe ser 404.
2. **Archivar/restaurar un nodo inexistente → 200 fantasma.** `POST .../nexus_no_existe_qa16/archive` y `.../restore` devolvían **200 `{"success":true}`** y escribían asientos en `nexus_audit_log` para un nodo que no existe (3 asientos fantasma medidos).
3. **La papelera no restauraba nada.** `DELETE` (solo tras archivar, 409 correcto) borraba en duro el nodo **y** el usuario (`users id=41` desaparecía) y guardaba el `snapshot_json`… que nunca se usaba: `POST /api/nexus/deleted-nodes/:id/restore` solo borraba el tombstone y respondía `{"success":true}`. Medido: tras "restaurar", `users id=41` = NULL, `nexus_nodes` = NULL, `GET /api/nexus/nodes` sin el nodo. Papelera decorativa.
4. **`GET /api/nexus/nodes?archived=1` devolvía la lista ACTIVA** (comparaba contra el literal `'true'`), así que un cliente que pidiera `1` recibía 8 nodos activos en lugar de los archivados.
5. **La empresa principal era archivable/borrable.** `companies.is_default` vale **0** en la DB real, así que el guard `AND is_default = 0` de archive/delete no protegía nada: archivar el nodo `nexus_company_miss_chulerias` habría ocultado Miss Chulerías del selector.

Arreglos aplicados (solo `server/index.js`):
- `PATCH /api/nexus/nodes/:id`, `.../archive`, `.../restore`: comprueban existencia → **404** y ya no escriben auditoría fantasma.
- `GET /api/nexus/nodes`: flag normalizado (`true|1|yes`) y sync omitido solo cuando se piden archivados.
- `DELETE /api/nexus/nodes/:id`: **soft-delete** de la entidad asociada — usuario → `is_archived=1, authorized_to_work=0, session_token=NULL` (el login ya rechaza `is_archived=1`); empresa → `companies.archived_at` (ya no `DELETE` duro).
- `POST /api/nexus/deleted-nodes/:id/restore`: reinserta el nodo desde `snapshot_json` (padre, métricas, posición, `is_manual`), reactiva la cuenta (`is_archived=0, authorized_to_work=1`) o la empresa (`archived_at=NULL`), borra el tombstone y responde `{"success":true,"restored":true}`.
- `archive`/`DELETE`/`restore` de empresa: blindaje por `id <> 1` / `company_id === 1` → archivar la empresa principal devuelve **400** `"La empresa principal no se puede archivar."`.

**Verificación (antes/después, misma máquina):**
- PATCH inexistente: antes **500**; después **404** `{"error":"Nodo no encontrado."}`. Archive/restore inexistente: antes **200**; después **404** y 0 asientos nuevos en `nexus_audit_log`.
- Ciclo usuario (`POST {type:"vendedor",name:"QA16B VENDEDOR"}` → `nexus_user_42`, user 42 `authorized_to_work=1`): archivar → **200** y `authorized_to_work=0`; borrar → **200**, `users 42 is_archived=1, session_token NULL`, nodo fuera de `nexus_nodes`, tombstone en `nexus_deleted_nodes`; restaurar → **200 `{"restored":true}`**, `users 42 is_archived=0, authorized_to_work=1`, nodo `nexus_user_42` de vuelta con `parent_id=nexus_inventory_mis_ch_2, is_manual=1`, tombstone borrado y `GET /api/nexus/nodes` con **9 nodos y un solo** `nexus_user_42` (sin duplicado tras el sync).
- Autorización por conexión: `PATCH {"parentIds":[],"parentId":null}` → **200**, user `authorized_to_work=0` y nodo `status='maintenance'`; `PATCH {"parentId":"nexus_inventory_mis_ch_1"}` → **200**, `authorized_to_work=1` y `status='online'`.
- Ciclo empresa (`QA16 EMPRESA`, company id 2): archivar → `companies.archived_at` seteado; borrar → **200** con company conservada (soft-delete) y tombstone; restaurar → **200**, `archived_at=NULL` y nodo de vuelta.
- Empresa principal: `POST .../nexus_company_miss_chulerias/archive` → **400**; DB intacta (`companies 1 archived_at NULL`, nodo sin archivar).
- Gates: admin `GET /api/nexus/nodes` **200**, `GET /api/nexus/deleted-nodes` **403**, `DELETE` **403**, `archive` **200**; vendedor archivado → **403** `"Cuenta desactivada. Contacta al Dueño."` (la desautorización invalida su sesión).
- `?archived=1` y `?archived=true` → **1** nodo archivado (antes `1` devolvía los 8 activos). `DELETE` sin archivar → **409**.
- `node --check server/index.js` OK · `GET /api/health` **200** · un único PID escuchando 3002 · `PRAGMA integrity_check` = **ok** · bundle servido `index-BIvIAteA.js` (existe en disco y llama `/nexus/nodes?archived=true`), `GET /nexus` **200**.

**Limpieza:** usuarios de prueba 41–44, nodos `nexus_user_41..44`, empresa `QA16 EMPRESA` (company 2), tombstones y asientos de auditoría de prueba borrados. Estado final: `nexus_nodes` = **8**, `users` = **1** (dueño 4), `companies` = **1** (`Miss Chulerias`), papelera con el único tombstone histórico `nexus_inventory_qa_nodo_auditoria` (previo, 2026-11-30).

## Tarea 17 — Configuración: tasas y ajustes del negocio (2026-12-01 17:50 EST)

Alcance probado: `GET /api/settings`, `PUT /api/settings` (dueño id 4), propagación de tasas a `GET /api/products` y pantalla `SettingsPage.jsx` (tasas + margen + umbral banquero). Respaldo previo: `server/inventory.db.qa_backup_task17_20261201_1743.bak`.

Estado inicial (DB real): `RATE_MXN_USD=17`, `RATE_USD_MN=750`, `RATE_EUR_MN=590`, `RATE_MXN_MN=17.3`, `MARGIN_MULTIPLIER=3.5`, `BANKER_THRESHOLD=1000`, bonos vendedor 30000/+1000 y admin 40000/+5000.

Bugs encontrados (4 reales):
1. **`PUT /api/settings` con body array escribía claves basura.** `-d '[1,2]'` → **200 `{"success":true}`** y la tabla `settings` quedaba con las claves `'0'=1` y `'1'=2` (verificado con `SELECT key,value FROM settings`). `Object.entries` sobre un array no se validaba.
2. **Campo vacío guardaba la tasa en 0.** `{"RATE_EUR_MN":""}` → **200** y `RATE_EUR_MN` quedaba en **0** (`Number('')===0`). Igual con `0` explícito (`RATE_MXN_USD=0`, `MARGIN_MULTIPLIER=0` → **200**): un divisor 0 produce `Infinity`/`NaN` en `cost_mn` y precios sugeridos. En la UI esto se disparaba al borrar el campo para reescribirlo (`parseFloat(v) || 0`).
3. **Claves arbitrarias aceptadas.** `{"bad key!":1}` → **200**, permitiendo insertar cualquier texto como clave de configuración.
4. **JSON malformado devolvía HTML con stack trace** (rutas absolutas del servidor) en lugar de un 400 JSON; y el frontend no refrescaba el estado tras guardar, mostrando tasas viejas hasta recargar.

Arreglos aplicados:
- `server/index.js` — `PUT /api/settings`: rechaza body no-objeto/array (**400**), valida claves con `/^[A-Za-z][A-Za-z0-9_]{0,63}$/`, exige número **> 0** para `RATE_*`/`MARGIN_*` y **>= 0** para `BANKER_*`/`*_BONUS*`/`ADMIN_SALARY`, rechaza cadenas vacías y valores no escalares (**400** con `reason`).
- `server/index.js` — middleware `entity.parse.failed` → **400** `{"error":"JSON malformado en el cuerpo de la petición."}` sin stack trace.
- `client/src/pages/SettingsPage.jsx` — helper `setRate()` conserva `''` mientras se escribe (ya no fuerza 0), validación previa al PUT (tasas/margen > 0, umbral >= 0) con alerta, y `await fetchData()` tras guardar para no dejar el estado desincronizado.

**Verificación (antes/después, misma sesión):**
- `[1,2]`: antes **200** + claves `'0','1'` en DB; después **400** `"El cuerpo debe ser un objeto { clave: valor }."` y `settings` con **11 claves** exactas (0 basura).
- `RATE_EUR_MN:""` / `RATE_MXN_USD:0` / `MARGIN_MULTIPLIER:0`: antes **200** con tasa 0; después **400** `"debe ser un número mayor que cero"`.
- `bad key!`: antes **200**; después **400** `"clave inválida"`. `BANKER_THRESHOLD:0` sigue permitido (**200**).
- `{bad` (JSON roto): antes HTML con stack; después **400** JSON limpio. Sin token → **401**.
- Propagación real de tasas: producto 1341 `cost_mx=74` → `cost_mn` **3171.43** con `RATE_MXN_USD=17.5` y **5550** con `10` (74/17.5*750 y 74/10*750); `sale_unit_mn_suggested` **11100 → 19425** (x3.5). Restaurado `RATE_MXN_USD=17`, `BANKER_THRESHOLD=1000`.
- `node --check server/index.js` OK · `vite build` OK (solo warnings de chunking) · `GET /api/health` **200** · **un único** PID escuchando 3002 · valores de `settings` idénticos a los iniciales.

**Limpieza:** claves de prueba `'0'`, `'1'`, `NEGOCIO_NOMBRE` borradas; tasas restauradas; respaldo `inventory.db.qa_backup_task17_20261201_1743.bak` conservado.

## Tarea 18 — Análisis y Dashboard: cifras contra la base (2026-12-01 18:20 EST)

Alcance probado: `GET /api/dashboard/stats` (period=all / today), `GET /api/analysis` (rango completo, por negocio, día suelto), `GET /api/analysis/series`, `GET /api/admin-periods/preview`, y consumo en `DashboardPage.jsx` / `InventoryHealth.jsx` / `AnalysisPage.jsx`. Respaldo previo: `server/inventory.db.qa_backup_task18_20261201_1811`.

Cifras base (SQL directo sobre `inventory.db`, rango 2020-01-01..2026-12-31):
`sales` 1991 ventas / **45.539.690** bruto / cash 45.538.690 / transfer 1.000 · `sale_items` ganancia 41.755.664,5 y COGS 3.784.025,5 · `purchases received` 642 / **11.356.694** · `expenses` 2 / **450** · `wage_payments paid|approved` **0** · `returns approved` 4 / **5.550** · mermas a precio de venta **1.800.400** (a costo 166.724) · stock 1.810 productos: **934 agotados, 322 bajos, 554 óptimos**, unidades 11.735,13, valorización 20.020.500.

Bugs encontrados (2 reales, ambos de cifras):
1. **Dashboard mostraba 0 agotados / 0 stock bajo / 0 óptimos con 1.810 productos.** El SQL de `/api/dashboard/stats` devuelve los alias `out_of_stock`, `low_stock`, `optimal_stock`, pero la respuesta los leía como `stockHealth.outOfStock` / `.lowStock` / `.optimalStock` → `undefined || 0`. `DashboardPage.jsx:332-334` los pasa a `InventoryHealth`, que dibujaba el inventario "sano" al 0%.
2. **`/api/analysis` (y `/api/admin-periods/preview`) perdían devoluciones.** La consulta de devoluciones usaba `JOIN sales s ON s.id = r.sale_id`, que descarta las devoluciones sin venta asociada (`sale_id NULL`: cliente que devuelve sin ticket, flujo permitido por `POST /api/returns`). De 4 devoluciones aprobadas por **5.550** solo contaba **1.000** → ventas netas infladas en **4.550** y P&L con la misma desviación. Además el filtro de sede solo miraba la venta, dejando fuera devoluciones cuya sede se conoce por la sesión de caja o por el usuario.

Arreglos aplicados:
- `server/index.js` — `/api/dashboard/stats`: la respuesta lee ahora `stockHealth.out_of_stock / .low_stock / .optimal_stock` (comentario QA-18 en el código).
- `server/index.js` — `/api/analysis`: devoluciones con `LEFT JOIN sales` + `LEFT JOIN sales_sessions` + `LEFT JOIN users`, sede atribuida con `COALESCE(s.inventory_id, ss.inventory_id, u.inventory_id, '')` (mismo criterio que el ledger de caja `routes_cash_ledger.js`), condición extraída a `retInvCond` para no romper el escapado del template.
- `server/routes_admin_period.js` — `buildReport()`: misma corrección (el informe de períodos es el mismo número que ve la administradora al cerrar mes).

**Verificación (antes/después, misma sesión, un solo PID en 3002):**
- Dashboard `?period=all`: antes `outOfStock 0, lowStock 0, optimalStock 0`; después **934 / 322 / 554** con `totalCatalog 1810` → cuadra exacto con el SQL directo.
- `/api/analysis?from=2020-01-01&to=2026-12-31`: antes `returns 1000, net 45.538.690`; después **`returns 5550, net 45.534.140`** = 45.539.690 − 5.550 de la base. `business=MCH` → `gross 44.357.740 / returns 5.550 / net 44.352.190`.
- `/api/admin-periods/preview?business=MCH`: **ventas 44.352.190** (antes 44.356.740) → coincide con `/api/analysis` MCH.
- Día suelto `2026-11-30`: base bruto 3.850 y devoluciones 5.550 → API `gross 3850, returns 5550, net 0` (el `Math.max(0, …)` recorta el negativo; ese día los QA de devoluciones superan las ventas, dato de prueba, no bug).
- Sin cambios: `estimatedProfit` 41.755.664,5 y `totalCogs` 3.784.025,5 coinciden al centavo con `sale_items`; `inversion` 11.356.694 = `purchases received`; `gastos` 450 = `expenses`; `salarios` 0 = `wage_payments`; mermas 1.800.400 (precio venta) vs 166.724 (costo, dashboard) — dos definiciones documentadas, ambas correctas.
- `node --check server/index.js` y `node --check server/routes_admin_period.js` OK · `GET /api/health` **200** · **un único** PID (84896) escuchando 3002 · `GET /api/analysis/series?granularity=dia&n=5` **200**.

Observación (no corregida, criterio de negocio): `/api/analysis/series` y la tarjeta "Ventas" del dashboard muestran ventas **brutas** por día, mientras el P&L usa ventas **netas** de devoluciones; la diferencia solo aparece cuando hay devoluciones en el período.

## Tarea 19 — Cierre de sesión (arqueo) desde la UI (2026-12-01 18:55 EST)

Alcance probado de punta a punta contra `http://localhost:3002` con token del dueño (id 4): `GET /api/sessions/metrics`, `GET /api/sessions/status`, `GET /api/sessions/available-cash`, `GET /api/sessions/carryover`, `POST /api/sessions/open`, `POST /api/sessions/close` (destino *entregar* y destino *fondo*, con y sin liquidación de salario) + revisión del modal `CloseSessionModal` de `client/src/components/POSLayout.jsx`. Respaldo previo: `server/inventory.db.qa_backup_task19_20261201_1842`.

**Bugs encontrados (4 reales):**
1. **El arqueo no existía en la UI.** `CloseSessionModal` declaraba `const [cash, setCash] = useState('')` pero ningún input lo alimentaba: `declared_cash` viajaba siempre vacío y el servidor guardaba **0**. El cierre de sesión no registraba el conteo físico de efectivo ni el descuadre.
2. **Salario acumulado fantasma.** El cierre liquidaba el salario de sesiones previas + la actual en **un solo** `wage_payments` atado solo a la sesión que cerraba. Las sesiones anteriores quedaban con `wage_payment_id NULL`: tras cerrar la sesión 17 por **491** (300 + 191 previos) el sistema seguía reportando **191 pendientes** (4 sesiones) → riesgo de pago doble. Evidencia: `SELECT SUM(wage_amount) ... wage_payment_id IS NULL` devolvía 191 antes y después del cierre.
3. **`previous_sessions_wage` negativo en el modal.** `GET /api/sessions/metrics` calculaba `previous_sessions_wage = total_pending_wage - currentWage`, pero ese total **no incluye** la sesión abierta (el SQL filtra `closed/pending_review`): mostraba **-109** con 191 realmente pendientes.
4. **Descuadre en el asiento kiosco→caja.** `cash_deliveries` (source `auto`) se insertaba con el efectivo **antes** del redondeo a centenas, mientras la sesión guardaba `rounded_cash`: sesión 17 → asiento **4509** vs `rounded_cash` **4500** (9 de diferencia en la caja central).

**Arreglos aplicados:**
- `server/index.js` — `/api/sessions/close`: la liquidación ahora salda **sesión por sesión** (previas de la más vieja a la más nueva, luego la actual), crea un `wage_payments` `paid`/`source=session_close` por cada una y las enlaza con `wage_payment_id`; `wage_settled`/`wage_deferred` se recalculan con lo realmente pagado.
- `server/index.js` — `/api/sessions/close`: el asiento `cash_deliveries` usa `rounded_cash` (efectivo realmente entregado) y la respuesta devuelve `wage_settlement.cash_delivered` redondeado.
- `server/index.js` — `/api/sessions/close`: nueva clave `arqueo { declared_cash, calculated_cash, difference, wage_settled, cash_delivered, leftover_cash }`.
- `server/index.js` — `/api/sessions/metrics`: `previous_sessions_wage` = total real pendiente; `total_pending_wage` = pendiente + salario del turno; conteo de sesiones sin las de salario 0.
- `client/src/components/POSLayout.jsx` — tarjeta **“Arqueo de Efectivo”** en el modal de cierre: input numérico del efectivo contado, botón “Usar el calculado”, aviso de descuadre en vivo; vacío ⇒ declara el calculado. El modal de éxito muestra *contado vs calculado* y el descuadre.

**Verificación (evidencia real):**
- Sesión 18 (fondo 1050, contado 1000, `wage_withdrawal`): HTTP **200**, `wage_settlement.settled` **191** (47.5+95+48.5 de las sesiones 8/9/10, ahora con `wage_payment_id` 9/10/11), `arqueo.difference` **-50**, `cash_delivered` **900** (859 → redondeo +41) y asiento `cash_deliveries` **900**. Pendiente de salario después: **0**.
- Sesión 19 (destino *fondo*): `deliveries: []`, `leftover_cash` **500**, `arqueo.difference` **0**; `GET /api/sessions/carryover?inventory_id=mis_ch_1` devuelve **500** (herencia OK).
- Sesión 20 (cierre simple, contado 500): `arqueo.difference` **0**, asiento **500**, `pending_sessions_count` **0** (antes contaba sesiones de salario 0).
- `node --check server/index.js` OK · `esbuild` sobre `POSLayout.jsx` OK · `GET /api/health` **200** · un único PID escuchando 3002.

**Nota:** quedan en la BD las sesiones de prueba 17–20 y los `wage_payments` 8–11 generados por el QA (datos de prueba, no se borraron para no romper el histórico de arqueo).

## Tarea 20 — Registro de sucesos: eventos registrados y legibles (2026-12-01 19:20 EST)

Alcance probado contra `http://localhost:3002` con token del dueño (id 4): `POST /api/logs` (payload idéntico al que manda `client/src/lib/eventLog.js`), `GET /api/logs` con todos los filtros (`level`, `ctx`, `q`, `cid`, `from`, `to`, `order`, `limit`, `file`), `GET /api/logs/files`, SPA `/admin/logs`, y lectura de `server/logs/app.log`. Respaldo previo: `backups/inventory.db.qa20.20261201-*.bak` (no se modificaron datos).

**Bugs encontrados (2 reales, 1 de exportación):**
1. **La columna USUARIO mostraba `#yoelbritomachado`.** El cliente envía `user` como *username* (`getLogUser`), pero `/api/logs` lo resolvía con `SELECT id, username FROM users WHERE id IN (…)`: al no casar con ningún id caía al fallback `#${user}`. Evidencia: `GET /api/logs?cid=qa20-…` → `user: "yoelbritomachado", userName: "#yoelbritomachado"`.
2. **Los sucesos reales de la UI llegaban SIN usuario.** `getLogUser()` leía `localStorage.currentUser`, clave que el CRM nunca escribe (la sesión vive en `mch_user_data` / `mch_user_email`). Resultado en datos reales: los 63 registros `API_ERROR_OFFLINE_SYNC` y los 45 `UI_CLICK` de la jornada tenían `user: null` → el visor mostraba “—”. El registro existía pero no era atribuible.
3. **Exportación CSV con el id crudo.** `toCSV()` exportaba `r.user` (p. ej. `4`) en vez de `r.userName`.

**Arreglos aplicados:**
- `server/index.js` — `/api/logs`: resolución de `userName` por **id O username** (`WHERE id IN (…) OR lower(username) IN (…)`), con `userName = null` cuando no hay usuario (comentario `FIX QA-20`).
- `client/src/lib/eventLog.js` — `getLogUser()`: lee `mch_user_data` (username → name → email → id), luego `currentUser`, y cae a `mch_user_email` / `user_id`.
- `client/src/pages/EventLogPage.jsx` — `toCSV()`: exporta `userName || user`.

**Verificación (antes/después, un solo PID en 3002, bundle reconstruido):**
- Antes: `userName "#yoelbritomachado"` · Después: `user 'yoelbritomachado' → userName 'yoelbritomachado'` y `user '4' → userName 'yoelbritomachado'` (HTTP **200** en ambos `POST`/`GET`).
- `getLogUser()` ejecutado sobre el fuente real: con `mch_user_data` → **`yoelbritomachado`**; sin `mch_user_data` → **`yoelbritomachado@gmail.com`** (antes: `null` en ambos casos).
- Filtros: `level=click` total **45**, `ctx=ui_click` **45**, `q=Guardar` **1**, `from=2026-12-01T00:00` **11.683**, `to=2026-11-30T00:00` **0** (rango respetado), `limit=99999` recortado a **5000**, `file=../../etc/passwd` saneado a `app.log`, `file=app-2026-11-30T06-30-19.log` **15.092** líneas leídas del rotado. `GET /api/logs/files` **200** con 19 archivos.
- Niveles legibles en datos reales: `CLICK` (UI_CLICK), `INFO` (HTTP, NAV), `WARN` (`API_ERROR_OFFLINE_SYNC`), `ERROR` (10 filas, p. ej. `PATCH /api/nexus/nodes/nexus_no_existe_qa16 -> 500`).
- `npm run build --prefix client` ✓ 16,62 s · bundle `index-DD6eiS0D.js` contiene `mch_user_data","currentUser"` · `node --check server/index.js` OK · `GET /api/health` **200** · `GET /admin/logs` **200** · único PID escuchando 3002.
