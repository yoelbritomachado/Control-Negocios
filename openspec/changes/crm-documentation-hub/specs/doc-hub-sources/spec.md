# spec: doc-hub-sources

## Requisitos

### Req: Toda sección cita sus fuentes
Cada sección del hub DEBE referenciar sus fuentes: `docs/`, `qa/`, `git log` y `mch_crm_historial_recuperado.md`.

#### Escenario: Fuente visible por sección
- **GIVEN** cualquier sección del hub
- **WHEN** se revisa su contenido
- **THEN** existe una lista de fuentes citadas que abre el recurso correspondiente cuando es alcanzable

### Req: Legado preservado y alcanzable
Los 3 HTML antiguos DEBEN seguir existiendo sin modificar y DEBEN ser alcanzables desde el hub mediante enlaces marcados como legado.

#### Escenario: Acceso al legado
- **GIVEN** el hub abierto
- **WHEN** el usuario entra por el enlace de legado
- **THEN** los HTML antiguos abren sin cambios y son identificables como legado

### Req: Ningún cambio en código funcional
El hub DEBE vivir en un directorio propio (`docs/web/` o `docs/hub/`) y NO DEBE modificar docs funcionales ni código del CRM.

#### Escenario: Aislamiento verificable
- **GIVEN** el trabajo del hub completado
- **WHEN** se ejecuta `git status`
- **THEN** solo aparecen archivos nuevos bajo el directorio del hub, sin código funcional modificado
