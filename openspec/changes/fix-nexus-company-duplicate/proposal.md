# Evitar el nodo Nexus duplicado de una empresa existente

## Problema

`syncNexusFromCRM()` crea/actualiza el ID canónico `nexus_company_miss_chulerias` con `ON CONFLICT`, mientras que el endpoint de creación manual de Nexus asigna un ID aleatorio `node_<timestamp>_<random>` a cada nodo `empresa`. El puente `ensureCompanyForNode()` reutiliza la fila existente de `companies` por nombre, por lo que un intento de volver a representar la empresa existente crea una segunda tarjeta ligada a `company_id=1`.

Además, el sync fija `metrics.sedes` en 3 incluso cuando no hay inventarios.

## Resultado esperado

- Una empresa existente genera/reutiliza un único nodo Nexus activo canónico por `company_id`.
- La fila canónica de Miss Chulerías tiene métricas de sedes calculadas de `inventories`, no constantes.
- La reconciliación archiva reversiblemente nodos `empresa` extras para las mismas compañías.
- El sync periódico no resucita filas archivadas y no crea alias duplicados.

## Alcance

Backend Nexus API/sync y reconciliación de la tabla `nexus_nodes`; evidencia en `FIX_NEXUS_DUP_REAL.md`. No se elimina físicamente ninguna fila.
