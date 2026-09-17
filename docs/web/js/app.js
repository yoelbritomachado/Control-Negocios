/* app.js — shell del hub: inyecta sidebar + buscador + footer en cada página.
   Sin dependencias, sin red. Funciona file://. */
(function () {
  'use strict';

  var PAGES = [
    { href: 'index.html',    label: '🏠 Inicio',              sec: 'resumen' },
    { href: 'history.html',  label: '📅 Cronología',          sec: 'historia' },
    { href: 'state.html',    label: '🧩 Estado actual',       sec: 'estado' },
    { href: 'rules.html',    label: '📏 Reglas de negocio',   sec: 'reglas' },
    { href: 'pending.html',  label: '⏳ Pendientes',          sec: 'pendientes' },
    { href: 'visuals.html',  label: '📊 Visuales & QA',       sec: 'visuales' },
    { href: 'legacy.html',   label: '🗄️ Legado',              sec: 'legado' }
  ];

  var LEGACY_LINKS = [
    { href: '../index.html', label: 'docs/index.html (documentación completa)' },
    { href: '../CRM_Atlas_Completo.html', label: 'CRM_Atlas_Completo.html (atlas visual)' },
    { href: '../CRM_Evolucion_Interactiva.html', label: 'CRM_Evolucion_Interactiva.html (evolución interactiva)' }
  ];

  function currentPage() {
    var p = location.pathname.split('/').pop() || 'index.html';
    return p;
  }

  function renderSidebar() {
    var host = document.getElementById('hub-sidebar');
    if (!host) return;
    var cur = currentPage();
    var html = '';
    html += '<input type="checkbox" id="nav-toggle" class="nav-toggle" aria-hidden="true">';
    html += '<label for="nav-toggle" class="nav-toggle-label">☰ &nbsp;CRM Michulerías · Docs</label>';
    html += '<div class="brand">CRM Michulerías</div>';
    html += '<div class="sub">Web oficial de documentación · 16/09/2026</div>';
    html += '<nav>';
    PAGES.forEach(function (p) {
      var act = (p.href === cur) ? ' class="act"' : '';
      html += '<a href="' + p.href + '"' + act + '>' + p.label + '</a>';
    });
    html += '<div class="grp">HTML legados</div>';
    LEGACY_LINKS.forEach(function (l) {
      html += '<a href="' + l.href + '">' + l.label.split(' (')[0] +
        ' <span class="legacy-badge">LEGADO</span></a>';
    });
    html += '</nav>';
    host.innerHTML = html;
  }

  function renderSearch() {
    // buscador dentro del sidebar
    var host = document.getElementById('hub-sidebar');
    if (!host) return;
    var nav = host.querySelector('nav');
    if (!nav) return;
    var wrap = document.createElement('div');
    wrap.className = 'search-wrap';
    wrap.innerHTML =
      '<input type="search" id="hub-search" placeholder="Buscar en la documentación…" autocomplete="off">' +
      '<div id="hub-search-results" class="search-results" role="listbox"></div>';
    nav.parentNode.insertBefore(wrap, nav);
    if (window.HubSearch) window.HubSearch.init(wrap);
  }

  function renderFooter() {
    var foot = document.getElementById('hub-footer');
    if (!foot) return;
    var srcs = window.HUB_PAGE_SOURCES || [];
    var html = '<h4>Fuentes de esta página</h4>';
    if (srcs.length) {
      html += '<ul>';
      srcs.forEach(function (s) { html += '<li><code>' + s + '</code></li>'; });
      html += '</ul>';
    }
    html += '<p style="margin-top:12px">HTML legados (conservados, no modificados): ' +
      LEGACY_LINKS.map(function (l) {
        return '<a href="' + l.href + '">' + l.label + '</a> <span class="legacy-badge">LEGADO</span>';
      }).join(' · ') + '</p>';
    html += '<p>Hub de documentación oficial — CRM Michulerías · generado 16/09/2026 · funciona 100% offline (file://).</p>';
    foot.innerHTML = html;
  }

  function jumpToAnchor() {
    // si la URL trae #ancla, scroll después de que el contenido dinámico exista
    if (location.hash) {
      var el = document.querySelector(location.hash);
      if (el) setTimeout(function () { el.scrollIntoView(); }, 60);
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    renderSidebar();
    renderSearch();
    renderFooter();
    if (window.HubPageRender) { try { window.HubPageRender(); } catch (e) { console.error('HubPageRender', e); } }
    jumpToAnchor();
  });
})();
