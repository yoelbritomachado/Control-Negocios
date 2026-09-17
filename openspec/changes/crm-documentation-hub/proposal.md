# Proposal: crm-documentation-hub

## Problema
La documentación web del CRM está fragmentada en 3 HTML contradictorios, los docs viejos mezclan pendientes ya resueltos, y la fase 14-sep (fc34d41) no está documentada. No existe una única fuente oficial que separe historia, estado verificado, reglas y pendientes.

## Solución
Reconstruir la documentación como **una única web oficial**: multipágina, visual, interactiva, navegable offline (HTML/CSS/JS estático, sin dependencia crítica de internet), con todo el historial del CRM desde el inicio. Los HTML antiguos se conservan como legado, sin borrarlos. **No se modifica código funcional del CRM.**

## Capabilities
- **doc-hub-shell**: layout multipágina con navegación interna, buscador y menú lateral; funciona offline.
- **doc-hub-history**: cronología completa (git log + HISTORIAL_EVOLUCION_CRM.md + historial recuperado), con la fase 14-sep fc34d41 incluida.
- **doc-hub-state**: estado actual verificado por módulos (matrices `_mat_*.md`: endpoints, SQLite, offline stores, páginas).
- **doc-hub-rules**: reglas de negocio consolidadas, sin pendientes ya hechos mezclados.
- **doc-hub-pending**: pendientes reales (`_mat_pendientes_no_hechos.md`, MASTER_TASKLIST, KANBAN, DIVISAS_KANBAN).
- **doc-hub-visuals**: gráficos con datos verificables, screenshots (assets ya existen), secciones Antes/Ahora, arquitectura técnica, QA y problemas resueltos.
- **doc-hub-sources**: cada sección referencia sus fuentes (`docs/`, `qa/`, `git log`, `mch_crm_historial_recuperado.md`).

## Alcance
- Crear web en `docs/web/` (o `docs/hub/`): index + páginas por sección, CSS/JS propios, assets existentes.
- Consolidar/limpiar contenido de las fuentes listadas; separar historia vs estado vs reglas vs pendientes.
- Marcar los 3 HTML antiguos como legado (enlace, no eliminación).

## Fuera de alcance
- Cualquier cambio en código funcional, servidor, build o rutas del CRM.
- Borrar o reescribir los HTML legados.

## Rollback
- Todo el hub vive en un directorio nuevo + links a legado: revert = borrar el directorio y eliminar el enlace desde el index legado. Cero impacto en código funcional, por diseño. Un commit único en rama propia permite `git revert` limpio.

## Criterios de éxito
1. Una sola web oficial navegable desde index, con búsqueda funcional y navegación interna.
2. Abre y navega completamente offline (sin red).
3. Cronología incluye fase 14-sep fc34d41.
4. Historia / estado actual / reglas / pendientes en secciones claramente separadas.
5. Pendientes listados coinciden con `_mat_pendientes_no_hechos.md` sin pendientes ya resueltos.
6. Gráficos y screenshots usan datos/assets verificables con fuente citada.
7. Los 3 HTML antiguos siguen existiendo y son alcanzables como legado.
8. `git status` confirma que no se modificó ningún archivo de código funcional.
