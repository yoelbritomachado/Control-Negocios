# Diseño: Unicidad de nodos Nexus empresa

## Hallazgos verificados

- `server/index.js`, `syncNexusFromCRM()` usa el ID fijo `nexus_company_miss_chulerias`, pero escribe `metrics.sedes=3` constante.
- `POST /api/nexus/nodes` genera IDs aleatorios para tipos genéricos. Para `empresa`, `ensureCompanyForNode()` reusa la compañía real por nombre y asigna su `company_id`; inserta después la fila Nexus aleatoria.
- La tabla `nexus_nodes` guarda `archived_at`, `company_id`, `is_manual`; el GET filtra nodos archivados.
- `GET /api/nexus/nodes` ejecuta sync; por tanto la normalización debe ser idempotente.
- Producción en `server/inventory.db`: empresa 1 Miss Chulerías, cero inventarios, dos nodos empresa activos: ID canónico `nexus_company_miss_chulerias` y alias `node_1791307843064_pd93oo`.
- Se creó respaldo byte a byte antes de la normalización: `server/backups/pre-fix-nexus-dup-20261014-170553.db`.

## Enfoque

1. Crear un helper de ID canónico basado en ID de compañía/slug, reutilizable en sync y creación manual. Para compañía 1 mantener el ID ya usado por la aplicación.
2. Dentro de `syncNexusFromCRM`, obtener compañías no archivadas, reconciliar cada grupo de nodos empresa por `company_id`, escoger el canónico y archivar extras mediante `archived_at` (con auditoría). No archivar otros tipos. Respetar las empresas archivadas fuera del sync.
3. En el upsert de empresa preservado para `is_manual` el parent/posición existentes, pero métricas sedes calculadas con `COUNT(*) FROM inventories WHERE company_id=?`.
4. En POST, resolver primero la empresa real y luego reusar/upsert el nodo activo canónico; mantener la respuesta 201/API actual y evitar que un segundo `INSERT` choque o cree una fila alias.
5. En un clon de producción, ejecutar las mismas consultas/lógica de sync y POST repetido; verificar que solo queda un activo, las sedes son 0 y se mantiene el audit trail. Luego aplicar producción con transacción/backup existente.

## Riesgos y límites

- `companies` permite múltiples filas con nombres parecidos; la clave para Nexus es `company_id`, no comparación de nombres a posteriori.
- `is_manual` representa selección de parent/posición; no debe impedir actualizar el dato calculado de sedes.
- Evitar asumir que el `id` de la fila compaña puede transformarse directamente sin colisión; mantener ID canónico de Miss Chulerías como compatibilidad.
- Sin alterar logos, datos de compañías, nodos de otros tipos o relaciones no relevantes.
