# spec: doc-hub-rules

## Requisitos

### Req: Reglas de negocio consolidadas
La sección de reglas DEBE consolidar las reglas de negocio vigentes del CRM en una sola lista organizada, sin duplicados ni contradicciones.

#### Escenario: Lista única de reglas
- **GIVEN** la página de reglas abierta
- **WHEN** el usuario consulta una regla de negocio
- **THEN** existe una única entrada canónica con su fuente citada

### Req: Sin pendientes resueltos mezclados
Las reglas NO DEBEN incluir pendientes ya implementados ni notas de trabajo en curso.

#### Escenario: Reglas limpias
- **GIVEN** la página de reglas
- **WHEN** se revisa el contenido
- **THEN** no aparece ningún ítem ya resuelto ni marcado como "pendiente"
