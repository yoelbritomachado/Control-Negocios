# Informe — ENTRADAS como documento histórico (ENTR-01..05)

**Branch:** `entradas-historico` (commits: `63d5e60` backend, `d712c3d` test E2E, `1fa386d` UI, `deb59fb` importación)
**Base:** main @ `a85a9ed` (más adelante rebasado sobre el merge `91c89bd` de EXCEL-04, sin tocar otros branches)

## Qué se implementó

### 1. Tablas nuevas (server/inventory.db)
- **`entry_docs`**: id, name, doc_date, source (`'legacy'` = importada, no suma stock | `'crm'` = suma stock), business, notes, created_at, updated_at, legacy_ref (único — idempotencia de importación).
- **`entry_doc_items`**: entry_doc_id, product_id (NULL = ítem suelto del histórico), name, quantity, cost_mx, sale_price_manual, label_color, image, images_json (galería histórica). CASCADE al borrar el doc.

### 2. Endpoints (server/entry_docs.js, montado desde index.js)
| Método | Ruta | Función |
|---|---|---|
| GET | `/api/entry-docs` | Lista con items_count y total_quantity |
| POST | `/api/entry-docs` | Crear entrada CRM (source='crm'). Suma stock en `inventory_id` indicado (upsert en product_inventory). Matchea product_id por nombre si no viene |
| GET | `/api/entry-docs/:id` | Detalle con items + `sold_map` (unidades vendidas por product_id, para el editor) |
| PATCH | `/api/entry-docs/:id` | Editar encabezado (nombre, fecha, notas) |
| PUT | `/api/entry-docs/:id/items` | **Edición con validación**: rechaza (400) reducir cantidad por debajo de lo vendido (SUM de sale_items por product_id). Mensaje de error en español rioplatense: *"No se puede reducir X a N: ya se vendieron M unidades…"*. En entradas `crm` ajusta la diferencia en stock: suma al almacén principal (`almacen_2`) o primero disponible; resta repartiendo entre inventarios con stock, **nunca deja stock negativo**. Para entradas `legacy` no toca stock |
| DELETE | `/api/entry-docs/:id` | Eliminar entrada histórica |

Reglas cumplidas: las entradas importadas **no crean ubicaciones** ni tocan `inventories`/`product_inventory` (ENTR-05). Las nuevas sí suman stock y quedan como documento.

### 3. UI (client/)
- **`EntradasHistorial.jsx`** (nuevo): selector dropdown "Historial de entradas", vista detalle con badge "IMPORTADA — SOLO HISTÓRICO" / "CRM — SUMA STOCK", edición inline (nombre, fecha, notas, cantidades, borrado de ítems) con aviso en rojo si la cantidad queda por debajo de lo vendido, y validación espejo del server.
- **`EntradasPage.jsx`**: pestañas "Productos" | "Historial de entradas" (persistida en localStorage). Todo lo existente (etiquetas, unificar, Excel/PDF) queda intacto.
- **`api.js`**: `fetchEntryDocs`, `fetchEntryDoc`, `createEntryDoc`, `updateEntryDocHeader`, `updateEntryDocItems`, `deleteEntryDoc`.

### 4. Importación one-shot (server/import_legacy_entradas.js)
Lee `D:\J work\Inventarios\Entradas\server\inventory.db` (SOLO lectura — el sistema viejo no fue modificado) y copia las 4 entradas con productos:

| Entrada | Fecha | Productos | Unidades | Linkeados a producto CRM | Con imágenes |
|---|---|---|---|---|---|
| Entrada de Febrero MEX | 2026-02-06 | 67 | 2.199 | 34 | 67 |
| Entrada USA marzo 2026 | 2026-03-08 | 52 | 1.679 | 16 | 51 |
| Entrada USA MAYO 2026 | 2026-05-17 | 66 | 2.943 | 17 | 66 |
| Inventario Mex Julio | 2026-07-26 | 61 | 2.062 | 23 | 61 |
| **Total** | | **246** | **8.883** | **90** | **245** |

- 410 imágenes físicas copiadas a `server/uploads/` (referidas como `/uploads/<archivo>`, compatibles con el middleware adaptativo del CRM).
- Idempotente: re-ejecutar reporta "ya importada" (índice único sobre `legacy_ref`).
- `inventories` quedó en 6 ubicaciones (intacto); product_inventory sin cambios.

## Cómo probarlo
1. Arrancar server (`node server/index.js`) y abrir el CRM → pestaña **Entradas**.
2. Cambiar a la pestaña **Historial de entradas** → elegir p. ej. "Entrada de Febrero MEX" → ver los 67 ítems con imágenes, etiquetas y precios.
3. **Editar entrada** → bajar la cantidad de un producto que tenga ventas por debajo de lo vendido → error explicativo (UI y server). Reducir por encima → guarda y (solo entradas CRM) ajusta el stock del almacén.
4. Test automatizado: `node server` arriba en DB de prueba → `node qa/test_entradas_api.js` (verificado: 12/12 pasos OK, incluida la validación de vendidos y el ajuste de stock 30→27→35→27).

## Verificación
- E2E de API ejecutado contra servidor real en DB temporal: OK (validación 400, ajustes de stock sin negativos, CRUD completo).
- `npm run build --prefix client`: OK (12.68s, sin errores).
- Importación ejecutada en DB real (`server/inventory.db`): 4 docs / 246 ítems, idempotencia comprobada.

## Notas
- Un agente paralelo reescribió los branches durante el trabajo; mi branch fue restaurado desde reflog (`deb59fb`) y verificado: los 4 commits y todos los archivos están.
- MASTER_TASKLIST.md no fue modificado (queda para el orquestador).
