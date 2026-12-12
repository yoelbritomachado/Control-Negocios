# Integrar Entradas avanzadas dentro del CRM

## Problema

`/entradas` hoy mezcla catálogo/stock con un historial documental básico. El backend (`server/entry_docs.js`) acepta `business` e `inventory_id` del cliente, permite cualquier inventario existente, aplica stock aun con líneas parcialmente desconocidas, redistribuye correcciones entre ubicaciones y elimina documentos físicamente. Esto no respeta el modelo multiempresa ni deja una operación idempotente y auditable.

El sistema externo `D:\J work\Inventarios\Entradas` aporta una UX madura: búsqueda y filtros (incluido precio), vistas lista/cuadrícula, dashboard financiero, alta/edición con imágenes, unificación y exportación Excel/PDF. Sin embargo, es una aplicación autónoma con su propia autenticación, SQLite, inventarios y servidor; no debe incrustarse ni migrarse como runtime.

## Resultado esperado

- Incorporar en `/entradas` las capacidades útiles de exploración, captura, revisión y exportación, adaptadas a React/Vite y APIs del CRM.
- El CRM conserva autoridad exclusiva sobre autenticación, usuarios, compañías, catálogo, imágenes, documentos y `product_inventory`.
- Toda entrada opera para la empresa activa y un almacén (`inventories.type='warehouse'`) perteneciente a ella; POS/kioscos se rechazan en servidor.
- El destino queda persistido en el documento y `business` se deriva en servidor.
- Documento, líneas y movimientos de stock se confirman en una sola transacción idempotente.
- Productos no reconocidos quedan pendientes, visibles y sin aplicar hasta revisión.
- Documentos aplicados no se borran físicamente; se anulan/revierten mediante operaciones auditables.
- Entradas `legacy` siguen siendo históricas y nunca modifican stock.

## Alcance

Modificar el módulo existente de Entradas: esquema/migración aditiva, API, cliente, controles de permisos, exportaciones y pruebas QA. Reutilizar patrones visuales/funcionales del sistema externo, no su arquitectura.

## Fuera de alcance

- Migrar ahora historial faltante desde la base externa.
- Copiar `inventory.db`, `server/`, autenticación, `node_modules` o respaldos externos.
- Embeber la app externa por iframe o ejecutarla como segundo servicio.
- Cambiar POS, ventas o el modelo general de compañías.

## Éxito y rollback

Éxito: aislamiento multiempresa probado, rechazo de POS, reintentos sin duplicación, pendientes sin stock, aplicación atómica, legacy sin stock y anulación auditable. Rollback: feature flag para volver a la UI previa; conservar columnas/tablas aditivas y datos; detener nuevas aplicaciones avanzadas sin borrar documentos ni revertir automáticamente stock ya aplicado.