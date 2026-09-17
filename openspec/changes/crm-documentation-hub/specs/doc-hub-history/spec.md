# spec: doc-hub-history

## Requisitos

### Req: Cronología completa del CRM
La sección de historia DEBE cubrir todo el historial desde el inicio del proyecto, consolidando `git log`, `HISTORIAL_EVOLUCION_CRM.md` y `mch_crm_historial_recuperado.md`.

#### Escenario: Historia desde el inicio
- **GIVEN** la página de cronología abierta
- **WHEN** el usuario recorre la línea de tiempo
- **THEN** aparecen hitos desde el inicio del CRM hasta la fecha, cada uno con fecha y fuente citada

### Req: Fase 14-sep fc34d41 documentada
La cronología DEBE incluir la fase del 14 de septiembre (commit fc34d41).

#### Escenario: Hito fc34d41 presente
- **GIVEN** la cronología cargada
- **WHEN** se busca la fase 14-sep
- **THEN** el hito fc34d41 aparece con su descripción y referencia a `git log`

### Req: Separación historia vs estado
La historia NO DEBE mezclar hechos históricos con estado actual ni pendientes; esos viven en sus secciones propias.

#### Escenario: Sin contaminación de estado
- **GIVEN** la página de historia
- **WHEN** se revisa su contenido
- **THEN** no aparecen pendientes ni matrices de estado, solo hitos fechados
