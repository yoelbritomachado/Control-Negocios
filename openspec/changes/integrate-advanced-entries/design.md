# Diseño: Entradas avanzadas integradas

## Hallazgos verificados

- `client/src/pages/EntradasPage.jsx` ya concentra catálogo, filtros, lista/cuadrícula, dashboard, alta/edición, unificación, Excel/PDF y una pestaña de historial; `EntradasHistorial.jsx` edita/elimina documentos.
- `server/entry_docs.js` crea `entry_docs`/`entry_doc_items`; el POST usa una transacción, pero confía en `business`/`inventory_id`, solo comprueba que el inventario exista y aplica líneas conocidas aunque otras queden sin mapear.
- La edición CRM ajusta stock usando `MAIN_WAREHOUSE='almacen_2'` o cualquier stock existente, porque el destino no está persistido. DELETE hace hard delete.
- `App.jsx` protege `/entradas` con `WarehouseGate`; esa defensa de UI no reemplaza autorización de servidor.
- `company_bridge.js` ya deriva `business` desde inventario/empresa.
- La app externa es un monolito React/Express/SQLite autónomo. Sus funciones transferibles son filtros de precio, dashboard, imágenes, unificación y exportaciones; su auth, DB, inventarios y backups no son reutilizables.

## Modelo de dominio

Evolucionar aditivamente `entry_docs` con `company_id`, `destination_inventory_id`, `status` (`draft|pending_review|ready|applied|voided|archived`), `idempotency_key`, `payload_hash`, `applied_at/by`, `voided_at/by`, `void_reason` y timestamps. Índice único `(company_id,idempotency_key)` cuando exista.

Evolucionar `entry_doc_items` con `status` (`matched|pending|discarded|applied`), `original_payload`, `match_candidates_json`, `resolution_note` y mantener `product_id` nullable. Agregar `entry_stock_movements` inmutable (`doc/item/product/destination`, delta, kind, reversal_of, actor, timestamp) para auditoría y reversión.

## API y autorización

Extraer en `server/entry_docs.js` helpers para resolver empresa activa del usuario, validar warehouse y derivar business con `businessOfInventoryDynamic`. Los GET filtran por `company_id`; detalle valida pertenencia. Crear borrador no toca stock. Endpoints explícitos de resolución y `POST /api/entry-docs/:id/apply` confirman todo; `POST /:id/void` revierte de forma compensatoria. Mantener compatibilidad del POST actual como fachada idempotente create+apply solo cuando todas las líneas estén resueltas.

El servidor ignora `business` cliente. Toda mutación exige `authenticate` + `requireEditor`; aplica además pertenencia a empresa. `type !== 'warehouse'`, destino archivado/inactivo o compañía ajena se rechazan antes de abrir la transacción.

## Atomicidad e idempotencia

Normalizar payload y calcular hash. En transacción `better-sqlite3`: reservar clave, validar estado/destino/líneas/cantidades, insertar/actualizar documento y líneas, registrar movimientos, upsert de `product_inventory` solo para `matched`, y marcar `applied`. Un error hace rollback. Misma clave+hash retorna el documento; misma clave+hash distinto responde 409. Pendientes bloquean `apply` y jamás crean productos implícitamente.

`legacy` usa una rama guard: nunca genera movimientos. Un aplicado no se edita ni borra; void crea deltas opuestos, valida stock disponible y conserva ambos eventos.

## Frontend

Separar el flujo avanzado en componentes bajo `client/src/components/entradas/`: selector de warehouse empresarial, editor de documento/líneas, cola de pendientes, dashboard/filtros y acciones de exportación. `EntradasPage.jsx` orquesta contexto y refresco; `EntradasHistorial.jsx` muestra estados y reemplaza eliminar aplicado por anular. `client/src/api.js` encapsula borrador, resolución, apply y void.

## Migración, rollout y rollback

Migración aditiva al iniciar servidor: backfill conservador de documentos CRM solo cuando el destino pueda inferirse sin ambigüedad; si no, dejarlos no aplicables para revisión. No importar la DB externa ni historial faltante. Activar tras feature flag `advanced_entries`; rollback desactiva UI/endpoints nuevos y conserva esquema/datos. Nunca borrar movimientos ni deshacer stock automáticamente.

## Pruebas

Extender `qa/test_entradas_api.js` sobre BD aislada: empresas A/B, warehouse/POS, permisos, spoofing, pendientes, rollback por fallo inducido, idempotencia y void. Agregar pruebas UI/E2E para selector, revisión, estados, exportación y bloqueo de eliminación. No ejecutar build en esta fase.