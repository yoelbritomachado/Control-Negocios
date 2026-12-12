# Requisito: Unicidad de nodos empresa en Nexus

## SHALL unificar el nodo empresa por company_id
El sync de CRM SHALL elegir un único nodo Nexus activo por compañía y conservar una identidad determinista `nexus_company_<slug>`. Nodos `empresa` adicionales para esa compañía SHALL archivarse con su `archived_at` poblado. El sync SHALL ignorar nodos empresa archivados y no restaurarlos.

### Scenario: la BD ya tiene IDs canónicos y aleatorios para una empresa
- GIVEN múltiples nodos activos `empresa` comparten el mismo `company_id`
- WHEN se sincroniza Nexus
- THEN solo queda activo el ID canónico y los otros se archivan sin borrarse.

## SHALL crear o actualizar un nodo empresa canónico desde Nexus
El endpoint de creación de nodos SHALL enlazar el nodo `empresa` al registro real en `companies`. Si ya hay nodo activo ligado a ese `company_id`, SHALL actualizar/reutilizarlo en lugar de insertar un segundo nodo aleatorio. Crear una compañía realmente nueva SHALL preservar el flujo de creación de compañías.

### Scenario: UI intenta crear otra tarjeta para Miss Chulerías
- GIVEN una fila activa de empresa Miss Chulerías
- WHEN se solicita crear un nodo empresa con ese nombre
- THEN el mismo nodo empresa canónico se devuelve y no se crea una fila activa duplicada.

## SHALL calcular métricas de sedes desde inventarios
El nodo empresa SHALL reportar como `metrics.sedes` el conteo de registros de `inventories` vinculados a su `company_id`.

### Scenario: compañía sin inventarios
- GIVEN ninguna fila de inventario enlazada a la compañía
- WHEN corre el sync
- THEN `metrics.sedes` es 0.
