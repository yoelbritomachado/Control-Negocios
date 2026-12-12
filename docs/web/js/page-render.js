/* HubPageRender — render de contenido dinámico por página, consumiendo HUB_DATA. */
(function () {
  'use strict';
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  var D = window.HUB_DATA || {};

  function renderHistory() {
    var H = D.history; if (!H) return;
    var ph = document.getElementById('phases');
    if (ph) {
      ph.innerHTML = H.phases.map(function (p) {
        return '<div class="pend-item PENDIENTE" style="border-left-color:var(--acc2)" id="' + esc(p.id) + '">' +
          '<span class="tl-date">' + esc(p.range) + '</span><div class="tl-title">' + esc(p.name) + '</div>' +
          '<div class="tl-desc">' + esc(p.desc) + '</div>' +
          '<span class="source">' + esc(p.source) + '</span></div>';
      }).join('');
    }
    var tl = document.getElementById('timeline');
    if (tl) {
      tl.innerHTML = '<div class="timeline">' + H.milestones.map(function (m) {
        return '<div class="tl-item' + (m.minor ? ' minor' : '') + '">' +
          '<div class="tl-date">' + esc(m.date) + '</div>' +
          '<div class="tl-title">' + esc(m.title) + '</div>' +
          '<div class="tl-desc">' + esc(m.desc || '') + '</div>' +
          '<span class="source">' + esc(m.source) + '</span></div>';
      }).join('') + '</div>';
    }
  }

  function renderState() {
    var S = D.state; if (!S) return;
    var note = document.getElementById('backend-note');
    if (note) note.innerHTML = '<b>Composición del backend:</b> ' + esc(S.backendNote) +
      ' <span class="source">' + esc(S.source) + '</span>';
    var tabs = document.getElementById('mod-tabs');
    var panels = document.getElementById('mod-panels');
    if (!tabs || !panels) return;
    var htmlT = '', htmlP = '';
    S.modules.forEach(function (m, i) {
      htmlT += '<button class="mod-tab' + (i === 0 ? ' on' : '') + '" data-mod="' + esc(m.id) + '">' + esc(m.name) + '</button>';
      var h = '<div class="mod-panel' + (i === 0 ? ' on' : '') + '" id="mod-' + esc(m.id) + '">';
      if (m.endpoints && m.endpoints.length) {
        h += '<h3>Endpoints</h3><div class="tblwrap"><table><tr><th>Endpoint</th></tr>' +
          m.endpoints.map(function (e) { return '<tr><td><code>' + esc(e) + '</code></td></tr>'; }).join('') + '</table></div>';
      }
      if (m.sqlite && m.sqlite.length) {
        h += '<h3>SQLite (server/inventory.db)</h3><div class="tblwrap"><table><tr><th>Tabla</th><th>Filas</th><th>Nota</th></tr>' +
          m.sqlite.map(function (t) { return '<tr><td><code>' + esc(t.t) + '</code></td><td>' + (t.rows != null ? t.rows : '—') + '</td><td>' + esc(t.note || '') + '</td></tr>'; }).join('') + '</table></div>';
      }
      if (m.offline && m.offline.length) {
        h += '<h3>Offline (IndexedDB mch_local_db / otros)</h3><ul>' +
          m.offline.map(function (o) { return '<li><code>' + esc(o.s) + '</code> — ' + esc(o.note) + '</li>'; }).join('') + '</ul>';
      }
      if (m.pages && m.pages.length) {
        h += '<h3>Páginas / rutas</h3><ul>' + m.pages.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>';
      }
      if (m.note) h += '<p><b>Nota:</b> ' + esc(m.note) + '</p>';
      h += '<p><span class="source">' + esc(m.source) + '</span></p></div>';
      htmlP += h;
    });
    tabs.innerHTML = htmlT;
    panels.innerHTML = htmlP;
    tabs.addEventListener('click', function (ev) {
      var b = ev.target.closest('.mod-tab'); if (!b) return;
      tabs.querySelectorAll('.mod-tab').forEach(function (t) { t.classList.remove('on'); });
      panels.querySelectorAll('.mod-panel').forEach(function (p) { p.classList.remove('on'); });
      b.classList.add('on');
      document.getElementById('mod-' + b.getAttribute('data-mod')).classList.add('on');
    });
  }

  function renderRules() {
    var R = D.rules; if (!R) return;
    var host = document.getElementById('rules'); if (!host) return;
    host.innerHTML = R.map(function (g, gi) {
      return '<h2 id="grupo-' + gi + '">' + esc(g.group) + '</h2><ul>' +
        g.items.map(function (it, i) {
          return '<li id="regla-' + gi + '-' + i + '" style="margin:8px 0">' + esc(it.rule) +
            ' <span class="source">' + esc(it.source) + '</span></li>';
        }).join('') + '</ul>';
    }).join('');
  }

  function renderPending() {
    var P = D.pending; if (!P) return;
    var list = document.getElementById('pending-list'); if (!list) return;

    function options(vals, sel) {
      return vals.map(function (v) { return '<option' + (v === sel ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
    }
    var mods = [], prios = [];
    P.forEach(function (it) {
      if (mods.indexOf(it.module) === -1) mods.push(it.module);
      if (prios.indexOf(it.priority) === -1 && it.priority) prios.push(it.priority);
    });
    var fm = document.getElementById('f-module');
    var fp = document.getElementById('f-priority');
    if (fm) { fm.innerHTML = '<option value="">Todos los módulos</option>' + options(mods.sort()); }
    if (fp) { fp.innerHTML = '<option value="">Todas las prioridades</option>' + options(prios.sort()); }

    function draw() {
      var m = fm.value, s = document.getElementById('f-status').value,
        pr = fp.value, tx = (document.getElementById('f-text').value || '').toLowerCase();
      var rows = P.filter(function (it) {
        if (m && it.module !== m) return false;
        if (s && it.status !== s) return false;
        if (pr && it.priority !== pr) return false;
        if (tx && (it.title + ' ' + it.desc + ' ' + it.id).toLowerCase().indexOf(tx) === -1) return false;
        return true;
      });
      list.innerHTML = rows.length ? rows.map(function (it) {
        return '<div class="pend-item ' + esc(it.status) + '" id="pend-' + esc(it.id) + '">' +
          '<span class="badge ' + esc(it.status) + '">' + esc(it.status) + '</span>' +
          '<b>' + esc(it.id) + '</b> — ' + esc(it.title) +
          '<div>' + esc(it.desc) + '</div>' +
          '<div class="meta">Módulo: ' + esc(it.module) + ' · Prioridad: ' + esc(it.priority) +
          ' <span class="source">' + esc(it.source) + '</span></div></div>';
      }).join('') : '<p>Sin resultados con esos filtros.</p>';
    }
    ['f-module', 'f-status', 'f-priority', 'f-text'].forEach(function (id) {
      var el = document.getElementById(id);
      el.addEventListener('change', draw);
      el.addEventListener('input', draw);
    });
    draw();
  }

  function renderVisuals() {
    var V = D.visuals; if (!V) return;
    var C = window.HubCharts;
    var charts = document.getElementById('charts');
    if (charts && C) {
      C.bars(charts, V.commitsByPhase);
      C.bars(charts, V.dbTables);
      C.donut(charts, V.pendingByStatus);
    }
    var ba = document.getElementById('beforeafter');
    if (ba) {
      ba.innerHTML = V.beforeAfter.map(function (b, i) {
        return '<div class="ba" id="ba-' + i + '">' +
          '<div class="col antes"><h3>⏪ Antes — ' + esc(b.topic) + '</h3><ul>' + b.before.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
          '<div class="col ahora"><h3>⏩ Ahora — ' + esc(b.topic) + '</h3><ul>' + b.ahora.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
          '<div style="grid-column:1/-1"><span class="source">' + esc(b.source) + '</span></div></div>';
      }).join('');
    }
    var g = document.getElementById('gallery');
    if (g) {
      g.innerHTML = V.gallery.map(function (s) {
        return '<figure class="shot"><img src="' + esc(s.img) + '" alt="' + esc(s.title) + '" loading="lazy">' +
          '<figcaption><strong>' + esc(s.title) + '</strong> — ' + esc(s.cap) + ' <span class="source">' + esc(s.img) + '</span></figcaption></figure>';
      }).join('');
    }
    var ar = document.getElementById('architecture');
    if (ar) {
      ar.innerHTML = V.architecture.map(function (a) {
        return '<div class="pend-item" style="border-left-color:var(--acc2)"><b>' + esc(a.layer) + '</b><div class="tl-desc">' + esc(a.desc) + '</div><span class="source">' + esc(a.source) + '</span></div>';
      }).join('');
    }
    var qa = document.getElementById('qa');
    var Q = D.qa || [];
    if (qa) {
      qa.innerHTML = Q.map(function (it, i) {
        return '<div class="pend-item" id="qa-' + i + '" style="border-left-color:var(--ok)">' +
          '<span class="badge HECHO">RESUELTO</span> <b>' + esc(it.date) + '</b> — ' + esc(it.problem) +
          '<div>' + esc(it.solution) + '</div>' +
          '<div class="meta"><span class="source">' + esc(it.source) + '</span></div></div>';
      }).join('');
    }
  }

  window.HubPageRender = function () {
    try { renderHistory(); } catch (e) { console.error('history', e); }
    try { renderState(); } catch (e) { console.error('state', e); }
    try { renderRules(); } catch (e) { console.error('rules', e); }
    try { renderPending(); } catch (e) { console.error('pending', e); }
    try { renderVisuals(); } catch (e) { console.error('visuals', e); }
  };
})();
