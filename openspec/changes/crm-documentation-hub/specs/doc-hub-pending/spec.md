# spec: doc-hub-pending

## Requisitos

### Req: Pendientes reales sincronizados
La sección de pendientes DEBE listar exactamente los pendientes de `_mat_pendientes_no_hechos.md`, más MASTER_TASKLIST, KANBAN y DIVISAS_KANBAN, sin ítems ya resueltos.

#### Escenario: Coincidencia con fuente
- **GIVEN** la página de pendientes abierta
- **WHEN** se compara con `_mat_pendientes_no_hechos.md`
- **THEN** cada ítem real está presente y ningún pendiente resuelto figura como abierto

### Req: Estado y prioridad por ítem
Cada pendiente DEBE indicar su estado, prioridad y fuente, y ser filtrable por módulo.

#### Escenario: Filtrado por módulo
- **GIVEN** la lista de pendientes
- **WHEN** el usuario filtra por módulo
- **THEN** solo se muestran los pendientes de ese módulo
