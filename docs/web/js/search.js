/* search.js — buscador cliente sobre js/search-index.js (pre-generado por tools/build-search-index.js).
   Filtra por título+texto; cada resultado abre pagina.html#ancla. Sin red. */
(function () {
  'use strict';

  var PAGE_LABELS = {
    'index.html': 'Inicio',
    'history.html': 'Cronología',
    'state.html': 'Estado actual',
    'rules.html': 'Reglas',
    'pending.html': 'Pendientes',
    'visuals.html': 'Visuales & QA',
    'legacy.html': 'Legado'
  };

  function norm(s) {
    return (s || '').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function search(term) {
    var idx = (window.HUB_SEARCH_INDEX) || [];
    var q = norm(term).trim();
    if (!q) return [];
    var words = q.split(/\s+/);
    var out = [];
    idx.forEach(function (e) {
      var hay = norm(e.title + ' ' + e.text);
      var score = 0;
      var all = true;
      words.forEach(function (w) {
        if (hay.indexOf(w) === -1) { all = false; return; }
        if (norm(e.title).indexOf(w) !== -1) score += 3;
        score += 1;
      });
      if (all && score > 0) out.push({ e: e, score: score });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return out.slice(0, 12).map(function (o) { return o.e; });
  }

  function init(wrap) {
    var input = wrap.querySelector('#hub-search');
    var box = wrap.querySelector('#hub-search-results');
    if (!input || !box) return;

    function render() {
      var term = input.value;
      if (!term || term.trim().length < 2) { box.classList.remove('open'); box.innerHTML = ''; return; }
      var res = search(term);
      var html = '';
      if (!res.length) {
        html = '<div class="sr-empty">Sin resultados para “' + term.replace(/</g, '&lt;') + '”</div>';
      } else {
        res.forEach(function (e) {
          var snippet = e.text.length > 110 ? e.text.slice(0, 110) + '…' : e.text;
          html += '<a class="sr-item" href="' + e.page + (e.anchor ? '#' + e.anchor : '') + '">' +
            '<span class="sr-page">' + (PAGE_LABELS[e.page] || e.page) + '</span> — ' +
            e.title.replace(/</g, '&lt;') +
            '<div class="sr-txt">' + snippet.replace(/</g, '&lt;') + '</div></a>';
        });
      }
      box.innerHTML = html;
      box.classList.add('open');
    }

    input.addEventListener('input', render);
    input.addEventListener('focus', render);
    document.addEventListener('click', function (ev) {
      if (!wrap.contains(ev.target)) box.classList.remove('open');
    });
  }

  window.HubSearch = { init: init, search: search };
})();
