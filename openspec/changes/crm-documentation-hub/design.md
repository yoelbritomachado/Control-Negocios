# Design: crm-documentation-hub

## Decisiones de arquitectura

1. **Ubicación**: todo el hub vive en `docs/web/` (nuevo). `docs/index.html` actual NO se toca; el hub se enlaza desde él en fase apply con un solo enlace (revert = quitar enlace + borrar `docs/web/`).
2. **Stack**: HTML5 + CSS + JS vanilla, cero dependencias externas, cero CDN, cero fetch de red. Todo funciona abriendo `docs/web/index.html` con `file://`.
3. **Datos**: cada sección tiene su contenido como JSON estático embebido en un módulo `data/*.js` (no JSON fetch, porque `file://` bloquea fetch en algunos navegadores). Esos `data-*.js` se generan en fase apply a partir de las matrices `_mat_*.md`, HISTORIAL_EVOLUCION_CRM.md, `_mat_pendientes_no_hechos.md`, KANBAN.md, DIVISAS_KANBAN.md, MASTER_TASKLIST.md, `qa/` y `git log`. Cada registro lleva campo `source`.
4. **Gráficos**: SVG inline generado por JS propio (`charts.js`, ~150 líneas: barras y timeline). Canvas no aporta aquí y SVG es accesible/inspeccionable. Sin librerías.
5. **Legado**: los 3 HTML antiguos (`index.html`, `CRM_Atlas_Completo.html`, `CRM_Evolucion_Interactiva.html`) quedan intactos y enlazados desde el footer del hub con badge "LEGADO".

## Estructura de archivos

```
docs/web/
  index.html            # landing resumen + tarjetas por sección
  history.html          # cronología (doc-hub-history)
  state.html            # estado por módulo (doc-hub-state)
  rules.html            # reglas de negocio (doc-hub-rules)
  pending.html          # pendientes filtrables (doc-hub-pending)
  visuals.html          # gráficos + Antes/Ahora + arquitectura + QA (doc-hub-visuals)
  legacy.html           # índice de HTML antiguos con badges legado
  css/hub.css           # hoja única compartida (variables, layout, responsive)
  js/app.js             # shell: inyecta sidebar + buscador + footer en cada página
  js/search.js          # buscador cliente sobre search-index.js
  js/search-index.js    # índice pre-generado: [{page, title, text, anchor}]
  js/charts.js          # SVG bars + timeline, sin dependencias
  js/data/              # un JS por dominio, todos con window.HUB_DATA
    history.js  state.js  rules.js  pending.js  qa.js  visuals.js
  assets/               # COPIA de los PNG usados desde docs/assets (no se mueven)
```

## Shell compartido y flujo de datos

- Cada página HTML incluye `<div id="hub-sidebar"></div>`, `<main id="hub-main">` (contenido estático semilla) y carga `app.js`.
- `app.js` renderiza sidebar (mismo nav en todas las páginas, marca activa por pathname), footer con fuentes de la página (desde `window.HUB_PAGE_SOURCES`) y enlaces legado.
- El contenido dinámico se renderiza desde `HUB_DATA`: `history.js` alimenta timeline en `history.html`; `state.js` alimenta módulos + filtros en `state.html`; `pending.js` alimenta lista con filtros por módulo/estado/prioridad en `pending.html`; `charts.js` consume `HUB_DATA.visuals` para los gráficos de `visuals.html`.
- `search-index.js` lo genera un script Node (`docs/web/tools/build-search-index.js`, corriendo en fase apply sobre los data-*.js); `search.js` filtra por término sobre título+texto y muestra resultados con anchor que abre `pagina.html#ancla`.
- Fuente por dato: cada item tiene `source` (ej. `"_mat_endpoints_by_module.md"`, `"git log fc34d41"`, `"qa/11_after_cash_sale.txt"`), renderizada como cita visible.

## Verificación responsive

- CSS mobile-first con media queries en 768px: sidebar colapsa a menú superior hamburguesa (checkbox hack, sin JS extra).
- Grid de tarjetas con `repeat(auto-fit, minmax(260px, 1fr))`.
- Verificación manual en fase verify: Chrome DevTools a 375px / 768px / 1440px, nav usable, sin scroll horizontal, gráficos SVG escalan con `viewBox` + `width:100%`.
- Verificación offline: abrir con `file://` sin red, navegar las 7 páginas, buscar un término, ver un gráfico.

## Restricciones (invariantes)

- NO modificar: `client/`, `server/`, `docs/index.html`, HTML legados, `qa/`, matrices `_mat_*.md`.
- Solo archivos NUEVOS bajo `docs/web/` (más un enlace en `docs/index.html` si se aprueba, documentado en el commit).
- `git status` al final debe mostrar solo archivos nuevos en `docs/web/`.
- Datos trazables: todo dato visible tiene `source`; ningún pendiente resuelto figura como abierto (cruce contra `_mat_pendientes_no_hechos.md`).

## Riesgos

- Duplicación de assets PNG (copia): aceptado para aislamiento; alternativa (rutas relativas `../assets/`) también válida y elegible en apply si se prefiere cero duplicación.
- `file://` y fetch: mitigado usando `data-*.js` en vez de JSON fetch.
