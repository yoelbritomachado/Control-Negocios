/* build-search-index.js — genera js/search-index.js como [{page, title, text, anchor}]
   a partir de los data-*.js (parse simple de window.HUB_DATA).
   Ejecutar: node tools/build-search-index.js (desde docs/web). */
var fs = require('fs');
var path = require('path');

var DATA_FILES = {
  'history.html': ['js/data/history.js'],
  'state.html': ['js/data/state.js'],
  'rules.html': ['js/data/rules.js'],
  'pending.html': ['js/data/pending.js'],
  'visuals.html': ['js/data/qa.js', 'js/data/visuals.js']
};

var TITLES = {
  'history.html': 'Cronología',
  'state.html': 'Estado actual',
  'rules.html': 'Reglas de negocio',
  'pending.html': 'Pendientes',
  'visuals.html': 'Visuales & QA'
};

function load(file) {
  var sandbox = { window: {} };
  var code = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  new Function('window', code)(sandbox.window);
  return sandbox.window.HUB_DATA || {};
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

var entries = [];
function add(page, anchor, title, text) {
  text = String(text || '').replace(/\s+/g, ' ').trim();
  if (!text) return;
  entries.push({ page: page, title: title, text: text.slice(0, 300), anchor: anchor || '' });
}

// history
var H = load('js/data/history.js').history || {};
(H.phases || []).forEach(function (p) {
  add('history.html', p.id, 'Fase: ' + p.name, p.range + '. ' + p.desc + ' [Fuente: ' + p.source + ']');
});
(H.milestones || []).forEach(function (m) {
  add('history.html', 'hitos', 'Hito ' + m.date + ': ' + m.title, (m.desc || '') + ' [Fuente: ' + m.source + ']');
});

// state
var S = load('js/data/state.js').state || {};
(S.modules || []).forEach(function (m) {
  var txt = 'Endpoints: ' + (m.endpoints || []).join('; ') +
    '. Tablas SQLite: ' + (m.sqlite || []).map(function (t) { return t.t + (t.rows ? ' (' + t.rows + ' filas)' : '') + ' — ' + (t.note || ''); }).join('; ') +
    '. Offline: ' + (m.offline || []).map(function (o) { return o.s + ' — ' + o.note; }).join('; ') +
    '. Páginas: ' + (m.pages || []).join('; ') +
    (m.note ? '. Nota: ' + m.note : '') + '. [Fuente: ' + m.source + ']';
  add('state.html', 'mod-' + m.id, 'Módulo: ' + m.name, txt);
});
add('state.html', '', 'Backend — composición', S.backendNote || '');
add('state.html', '', 'Conteos del sistema', JSON.stringify(S.counts || {}));

// rules
var R = load('js/data/rules.js').rules || [];
R.forEach(function (g) {
  (g.items || []).forEach(function (it, i) {
    add('rules.html', 'regla-' + slug(g.group) + '-' + i, 'Regla (' + g.group + ')', it.rule + ' [Fuente: ' + it.source + ']');
  });
});

// pending
var P = load('js/data/pending.js').pending || [];
P.forEach(function (it) {
  add('pending.html', 'pend-' + (it.id || slug(it.title)), '[' + it.status + '] ' + it.id + ': ' + it.title,
    it.desc + ' (módulo: ' + it.module + ', prioridad: ' + it.priority + ') [Fuente: ' + it.source + ']');
});

// qa
var Q = load('js/data/qa.js').qa || [];
Q.forEach(function (it, i) {
  add('visuals.html', 'qa-' + i, 'QA ' + it.date + ': ' + it.problem.slice(0, 80), it.problem + ' Solución: ' + it.solution + ' [Fuente: ' + it.source + ']');
});

// visuals
var V = load('js/data/visuals.js').visuals || {};
(V.beforeAfter || []).forEach(function (ba, i) {
  add('visuals.html', 'ba-' + i, 'Antes/Ahora: ' + ba.topic,
    'Antes: ' + ba.before.join('; ') + '. Ahora: ' + ba.ahora.join('; ') + '. [Fuente: ' + ba.source + ']');
});
(V.architecture || []).forEach(function (a) {
  add('visuals.html', 'arquitectura', 'Arquitectura — ' + a.layer, a.desc + ' [Fuente: ' + a.source + ']');
});
(V.gallery || []).forEach(function (g) {
  add('visuals.html', 'galeria', 'Pantalla: ' + g.title, g.cap + ' (docs/assets: ' + g.img + ')');
});
['commitsByPhase', 'dbTables', 'pendingByStatus'].forEach(function (k) {
  var c = V[k];
  if (!c) return;
  add('visuals.html', c.anchor || k, 'Gráfico: ' + c.title, c.series.map(function (s) { return s.label + ' = ' + s.value; }).join('; ') + ' [Fuente: ' + c.source + ']');
});

var out = '/* AUTO-GENERADO por tools/build-search-index.js — no editar a mano */\n' +
  'window.HUB_SEARCH_INDEX = ' + JSON.stringify(entries, null, 1) + ';\n';
fs.writeFileSync(path.join(__dirname, '..', 'js', 'search-index.js'), out);
console.log('search-index.js generado con', entries.length, 'entradas');
