# spec: doc-hub-visuals

## Requisitos

### Req: Gráficos con datos verificables
Los gráficos DEBEN generarse desde datos verificables y DEBEN citar su fuente; NO DEPENDEN de conexión (render offline).

#### Escenario: Gráfico offline con fuente
- **GIVEN** un gráfico del hub mostrado sin conexión
- **WHEN** se revisa
- **THEN** renderiza correctamente y muestra la cita de su fuente de datos

### Req: Screenshots y Antes/Ahora
El hub DEBE usar los assets existentes (screenshots) y DEBE incluir secciones comparativas Antes/Ahora para cambios relevantes.

#### Escenario: Comparativa Antes/Ahora
- **GIVEN** una página con sección Antes/Ahora
- **WHEN** el usuario la consulta
- **THEN** ve ambas versiones con assets existentes y contexto explicado

### Req: Arquitectura, QA y problemas resueltos
El hub DEBE documentar la arquitectura técnica, la sección QA y los problemas resueltos con su evidencia (`qa/`, docs).

#### Escenario: QA alcanzable
- **GIVEN** la sección QA/arquitectura
- **WHEN** el usuario consulta un problema resuelto
- **THEN** ve descripción, solución y referencia a su evidencia en `qa/` o `docs/`
