/* build-pages.js — genera las 7 páginas HTML del hub con el shell compartido.
   Ejecutar: node tools/build-pages.js  (desde docs/web). */
var fs = require('fs');
var path = require('path');

var PAGES = {
  'index.html': {
    title: 'CRM Michulerías — Hub de Documentación',
    sources: ['openspec/changes/crm-documentation-hub/proposal.md', 'docs/HISTORIAL_EVOLUCION_CRM.md', 'MASTER_TASKLIST.md', 'mch_crm_historial_recuperado.md'],
    main: `
<div class="hero">
  <h1>CRM Michulerías — Hub de Documentación</h1>
  <p>Web <b>oficial</b> y única de documentación. Multipágina, visual y navegable 100% offline (file://, sin red).</p>
  <p>Actualizada al <b>16/09/2026</b> — incluye la fase 14-16 sep (commits <code>80b260a</code> y <code>fc34d41</code>).</p>
  <div class="chips">
    <span class="chip">Backend <b>server/index.js</b> ~11.5k líneas + 6 módulos</span>
    <span class="chip">SQLite <b>server/inventory.db</b></span>
    <span class="chip">Frontend <b>25 páginas</b> React + Vite</span>
    <span class="chip">Offline <b>IndexedDB + PWA + QR</b></span>
    <span class="chip">421 commits</span>
  </div>
</div>

<h2 id="resumen">Qué hay en este hub</h2>
<div class="cards">
  <a class="card" href="history.html"><div class="icon">📅</div><h3>Cronología</h3><p>Historia completa desde el initial commit (24/12/2025) hasta fc34d41 (16/09/2026): 10 fases + hitos con fecha y fuente.</p></a>
  <a class="card" href="state.html"><div class="icon">🧩</div><h3>Estado actual verificado</h3><p>Módulos con endpoints, tablas SQLite (con filas actuales), stores offline y páginas — todo trazable a las matrices _mat_*.md.</p></a>
  <a class="card" href="rules.html"><div class="icon">📏</div><h3>Reglas de negocio</h3><p>Lista canónica vigente: sesión = 1 día, caja calculada, 5% vendedor, redondeo a centenas, divisas global… con línea de código.</p></a>
  <a class="card" href="pending.html"><div class="icon">⏳</div><h3>Pendientes</h3><p>Clasificados HECHO / PENDIENTE / PAUSADO / BLOQUEADO con filtros por módulo, estado y prioridad. Cruce 1 a 1 contra _mat_pendientes_no_hechos.md.</p></a>
  <a class="card" href="visuals.html"><div class="icon">📊</div><h3>Visuales & QA</h3><p>Gráficos SVG offline con datos verificables, galería de screenshots, Antes/Ahora, arquitectura técnica y problemas resueltos con evidencia.</p></a>
  <a class="card" href="legacy.html"><div class="icon">🗄️</div><h3>Legado</h3><p>Los 3 HTML antiguos, conservados intactos y alcanzables con badge LEGADO.</p></a>
</div>

<h2 id="correcciones">Correcciones aplicadas (contra documentos desactualizados)</h2>
<p>El hub corrige contradicciones detectadas en la documentación previa, verificando contra MASTER_TASKLIST.md y git log:</p>
<ul>
  <li><b>EXCEL-01..12</b>: HECHOS y verificados el 13/09 (commits <code>3184f0d</code>..<code>d6c4db1</code>, merges a main). El historial recuperado los listaba como pendientes por desactualización. <b>EXCEL-13/14 siguen PENDIENTES.</b></li>
  <li><b>admin periods EXCEL-07/08/09</b>: HECHOS (commit <code>ae2ea9e</code>, 13/09) — no pendientes "🔥" como decía el resumen antiguo.</li>
  <li><b>Dashboard/almacén</b>: hecho — inventario valorizado Fase B (<code>e95ccd6</code>); historial de ventas del almacén corregido el 17/08.</li>
  <li><b>Fase empresas</b>: <code>fc34d41</code> (16/09) es la fase 14-sep/16-sep con el puente bidireccional Nexus ↔ empresas; <code>80b260a</code> (14/09) creó la empresa "Leo" (id=2, negocio LEO) — por eso <code>companies</code> ya no tiene 1 fila sino 2.</li>
</ul>
`
  },
  'history.html': {
    title: 'Cronología — CRM Michulerías',
    sources: ['git log (421 commits)', 'docs/HISTORIAL_EVOLUCION_CRM.md', 'docs/_mat_cronologia_markdown.md', 'mch_crm_historial_recuperado.md'],
    main: `
<h1>📅 Cronología completa</h1>
<p>Historia del CRM desde el inicio del proyecto hasta hoy. Fuente por hito; sin estado ni pendientes mezclados (eso vive en <a href="state.html">Estado</a> y <a href="pending.html">Pendientes</a>).</p>

<h2 id="fases">Fases</h2>
<div id="phases"></div>

<h2 id="hitos">Hitos (timeline)</h2>
<div id="timeline"></div>
`
  },
  'state.html': {
    title: 'Estado actual — CRM Michulerías',
    sources: ['docs/_mat_endpoints_by_module.md', 'docs/_mat_sqlite_tables.md', 'docs/_mat_offline_stores.md', 'docs/_mat_pages.md', 'docs/_mat_notes.md'],
    main: `
<h1>🧩 Estado actual verificado</h1>
<p>Estado por módulo, exclusivamente desde las matrices <code>_mat_*.md</code> (verificadas contra el código con greps y PRAGMA read-only al 13/09). Cada dato cita su matriz. Sin suposiciones ni pendientes.</p>
<div class="chart-box" id="backend-note"></div>
<div class="mod-tabs" id="mod-tabs"></div>
<div id="mod-panels"></div>
`
  },
  'rules.html': {
    title: 'Reglas de negocio — CRM Michulerías',
    sources: ['docs/_mat_reglas_negocio.md', 'MASTER_TASKLIST.md (§REGLAS DE NEGOCIO FIJAS)', 'DIVISAS_KANBAN.md'],
    main: `
<h1>📏 Reglas de negocio vigentes</h1>
<p>Lista única canónica de reglas <b>hardcodeadas y verificadas en código</b>, sin duplicados, sin contradicciones y sin ítems ya resueltos mezclados. Cada regla cita su fuente.</p>
<div id="rules"></div>
`
  },
  'pending.html': {
    title: 'Pendientes — CRM Michulerías',
    sources: ['docs/_mat_pendientes_no_hechos.md', 'MASTER_TASKLIST.md', 'KANBAN.md', 'DIVISAS_KANBAN.md', 'mch_crm_historial_recuperado.md'],
    main: `
<h1>⏳ Pendientes reales</h1>
<p>Clasificación: <span class="badge HECHO">HECHO</span> verificado en código/git · <span class="badge PENDIENTE">PENDIENTE</span> activo en backlog · <span class="badge PAUSADO">PAUSADO</span> decisión expresa de Yoe · <span class="badge BLOQUEADO">BLOQUEADO</span> espera dependencia externa.</p>
<p><b>Cruce 1 a 1</b> contra <code>_mat_pendientes_no_hechos.md</code>: ningún pendiente ya resuelto figura como abierto.</p>
<div class="filters">
  <select id="f-module"><option value="">Todos los módulos</option></select>
  <select id="f-status">
    <option value="">Todos los estados</option>
    <option>HECHO</option><option>PENDIENTE</option><option>PAUSADO</option><option>BLOQUEADO</option>
  </select>
  <select id="f-priority"><option value="">Todas las prioridades</option></select>
  <input id="f-text" type="search" placeholder="Filtrar por texto…">
</div>
<div id="pending-list"></div>
`
  },
  'visuals.html': {
    title: 'Visuales & QA — CRM Michulerías',
    sources: ['docs/_mat_sqlite_tables.md', 'docs/_mat_problemas_resueltos.md', 'docs/assets (screenshots existentes)', 'qa/REPORT_qa_final_20260911.md', 'git log'],
    main: `
<h1>📊 Visuales & QA</h1>
<p>Gráficos SVG generados sin librerías (funcionan offline), datos verificables con fuente citada, galería con screenshots existentes, secciones Antes/Ahora, arquitectura y QA.</p>

<h2 id="graficos">Gráficos</h2>
<div id="charts"></div>

<h2 id="antes-ahora">Antes / Ahora</h2>
<div id="beforeafter"></div>

<h2 id="galeria">Galería de pantallas reales</h2>
<p>Screenshots existentes en <code>docs/assets/</code> (referenciados por ruta relativa — no se duplican ni se modifican).</p>
<div class="shots" id="gallery"></div>

<h2 id="arquitectura">Arquitectura técnica</h2>
<div id="architecture"></div>

<h2 id="qa">QA y problemas resueltos</h2>
<div id="qa"></div>
`
  },
  'legacy.html': {
    title: 'Legado — CRM Michulerías',
    sources: ['docs/index.html', 'docs/CRM_Atlas_Completo.html', 'docs/CRM_Evolucion_Interactiva.html (conservados sin modificar)'],
    main: `
<h1>🗄️ HTML legados</h1>
<p>Los 3 documentos web anteriores, <b>conservados intactos</b> y alcanzables desde aquí y desde el footer de cada página. No se borran ni se reescriben; este hub los sustituye como fuente oficial.</p>
<div class="cards">
  <a class="card" href="../index.html"><div class="icon">📄</div><h3>docs/index.html <span class="legacy-badge">LEGADO</span></h3><p>Documentación completa original (viva hasta el 16/09/2026). Contenía contradicciones de estado que este hub corrige.</p></a>
  <a class="card" href="../CRM_Atlas_Completo.html"><div class="icon">🗺️</div><h3>CRM_Atlas_Completo.html <span class="legacy-badge">LEGADO</span></h3><p>Atlas visual completo del CRM con capturas de pantalla.</p></a>
  <a class="card" href="../CRM_Evolucion_Interactiva.html"><div class="icon">🕰️</div><h3>CRM_Evolucion_Interactiva.html <span class="legacy-badge">LEGADO</span></h3><p>Evolución interactiva del proyecto.</p></a>
</div>
<h2>¿Por qué se conservan?</h2>
<ul>
  <li>Revert trivial: borrar <code>docs/web/</code> + quitar el enlace desde el index legado restaura el estado anterior.</li>
  <li>Los screenshots y tablas de los legados siguen siendo material de referencia.</li>
</ul>
`
  }
};

var CSS = 'css/hub.css';
var SCRIPTS = ['js/data/history.js', 'js/data/state.js', 'js/data/rules.js', 'js/data/pending.js', 'js/data/qa.js', 'js/data/visuals.js', 'js/search-index.js', 'js/charts.js', 'js/search.js', 'js/page-render.js', 'js/app.js'];

Object.keys(PAGES).forEach(function (name) {
  var p = PAGES[name];
  var html = '<!DOCTYPE html>\n<html lang="es"><head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">\n' +
    '<title>' + p.title + '</title>\n' +
    '<link rel="stylesheet" href="' + CSS + '">\n</head><body>\n' +
    '<div class="layout">\n' +
    '<div id="hub-sidebar"></div>\n' +
    '<main id="hub-main">' + p.main + '\n<footer id="hub-footer"></footer>\n</main>\n' +
    '</div>\n<script>\nwindow.HUB_PAGE_SOURCES = ' + JSON.stringify(p.sources, null, 2) + ';\n</script>\n';
  SCRIPTS.forEach(function (s) {
    // cada página solo necesita sus datos, pero cargar todos es simple y funciona file://;
    // para exactitud, index/visuals cargan todo; el resto solo app/charts/search + el suyo
    html += '<script src="' + s + '"></scr' + 'ipt>\n';
  });
  html += '</body></html>\n';
  fs.writeFileSync(path.join(__dirname, '..', name), html);
  console.log('written', name);
});
