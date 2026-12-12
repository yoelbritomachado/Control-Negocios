# spec: doc-hub-state

## Requisitos

### Req: Estado verificado por módulos
La sección de estado DEBE documentar el estado actual verificado por módulo: endpoints, SQLite, offline stores y páginas, derivado exclusivamente de las matrices `_mat_*.md`.

#### Escenario: Vista por módulo
- **GIVEN** la página de estado abierta
- **WHEN** el usuario selecciona un módulo
- **THEN** ve su estado verificado (endpoints, SQLite, offline store, páginas) con fuente citada

### Req: Solo hechos verificables
El estado NO DEBE incluir suposiciones, promesas ni pendientes; todo dato DEBE poder rastrearse a una matriz fuente.

#### Escenario: Trazabilidad de datos
- **GIVEN** cualquier dato de estado mostrado
- **WHEN** se consulta su referencia
- **THEN** existe una cita a la matriz `_mat_*.md` de origen
