/* charts.js — gráficos SVG inline sin librerías, sin red.
   Uso: HubCharts.bars(container, {title, series:[{label, value, color}], unit, source})
        HubCharts.timeline(container, {title, events:[{date,label,detail}], source})
   Todos con viewBox + width:100% (escalan responsive). */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var PALETTE = ['#e91e63', '#00c2a8', '#f0b429', '#a371f7', '#4dabf7', '#3fb950'];

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

  function fmt(n) {
    return Number(n).toLocaleString('es-ES');
  }

  function box(title, source, svgInner, extra) {
    var div = document.createElement('div');
    div.className = 'chart-box';
    var h = '<h3 style="margin-top:0">' + esc(title) + '</h3>' + (extra || '') +
      '<svg viewBox="0 0 800 ' + arguments.length + '" style="display:none"></svg>' +
      '<div class="svg-slot"></div>' +
      '<div class="caption">Fuente: <code>' + esc(source) + '</code></div>';
    div.innerHTML = h;
    var slot = div.querySelector('.svg-slot');
    if (typeof svgInner === 'string') slot.innerHTML = svgInner;
    else if (svgInner) slot.appendChild(svgInner);
    return div;
  }

  /* ---- Barras horizontales (escalan bien con etiquetas largas) ---- */
  function bars(container, cfg) {
    var series = cfg.series || [];
    var max = Math.max.apply(null, series.map(function (s) { return s.value; }).concat([1]));
    var rowH = 34, padL = 190, padR = 80, w = 800;
    var h = series.length * rowH + 30;
    var parts = [];
    series.forEach(function (s, i) {
      var y = 15 + i * rowH;
      var bw = Math.max(2, (s.value / max) * (w - padL - padR));
      var color = s.color || PALETTE[i % PALETTE.length];
      parts.push('<text x="' + (padL - 10) + '" y="' + (y + 17) + '" text-anchor="end" font-size="13" fill="#e6edf3">' + esc(s.label) + '</text>');
      parts.push('<rect x="' + padL + '" y="' + (y + 4) + '" width="' + bw + '" height="20" rx="4" fill="' + color + '"></rect>');
      parts.push('<text x="' + (padL + bw + 8) + '" y="' + (y + 19) + '" font-size="13" fill="#8b949e">' + (cfg.unit === 'raw' ? fmt(s.value) : esc(s.value)) + '</text>');
    });
    var svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(cfg.title) + '">' + parts.join('') + '</svg>';
    var legend = '';
    if (cfg.legend) {
      legend = '<div class="legend">' + cfg.legend.map(function (l, i) {
        return '<span><span class="sw" style="background:' + (l.color || PALETTE[i % PALETTE.length]) + '"></span>' + esc(l.label) + '</span>';
      }).join('') + '</div>';
    }
    container.appendChild(box(cfg.title, cfg.source, svg, legend));
  }

  /* ---- Timeline vertical ---- */
  function timeline(container, cfg) {
    var ev = cfg.events || [];
    var rowH = 56, w = 800, padL = 120;
    var h = ev.length * rowH + 40;
    var parts = [];
    parts.push('<line x1="' + padL + '" y1="20" x2="' + padL + '" y2="' + (h - 15) + '" stroke="#2d3748" stroke-width="3"/>');
    ev.forEach(function (e, i) {
      var y = 30 + i * rowH;
      var major = !e.minor;
      parts.push('<circle cx="' + padL + '" cy="' + y + '" r="' + (major ? 7 : 4) + '" fill="' + (major ? '#e91e63' : '#2d3748') + '"/>');
      parts.push('<text x="' + (padL - 14) + '" y="' + (y + 4) + '" text-anchor="end" font-size="12" fill="#00c2a8" font-weight="bold">' + esc(e.date) + '</text>');
      parts.push('<text x="' + (padL + 18) + '" y="' + y + '" font-size="13" fill="#e6edf3" font-weight="' + (major ? 'bold' : 'normal') + '">' + esc(e.label) + '</text>');
      if (e.detail) {
        parts.push('<text x="' + (padL + 18) + '" y="' + (y + 17) + '" font-size="11.5" fill="#8b949e">' + esc(e.detail) + '</text>');
      }
    });
    var svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(cfg.title) + '">' + parts.join('') + '</svg>';
    container.appendChild(box(cfg.title, cfg.source, svg));
  }

  /* ---- Donut simple (opcional, estado de pendientes) ---- */
  function donut(container, cfg) {
    var total = cfg.series.reduce(function (a, s) { return a + s.value; }, 0) || 1;
    var cx = 130, cy = 130, r = 90, inner = 55;
    var angle = -Math.PI / 2, parts = [];
    cfg.series.forEach(function (s, i) {
      var frac = s.value / total;
      var a2 = angle + frac * Math.PI * 2;
      if (frac <= 0) return;
      var large = frac > 0.5 ? 1 : 0;
      var x1 = cx + r * Math.cos(angle), y1 = cy + r * Math.sin(angle);
      var x2 = cx + r * Math.cos(a2 - 0.001), y2 = cy + r * Math.sin(a2 - 0.001);
      var xi1 = cx + inner * Math.cos(a2 - 0.001), yi1 = cy + inner * Math.sin(a2 - 0.001);
      var xi2 = cx + inner * Math.cos(angle), yi2 = cy + inner * Math.sin(angle);
      var color = s.color || PALETTE[i % PALETTE.length];
      parts.push('<path d="M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' A' + r + ' ' + r + ' 0 ' + large + ' 1 ' +
        x2.toFixed(1) + ' ' + y2.toFixed(1) + ' L' + xi1.toFixed(1) + ' ' + yi1.toFixed(1) + ' A' + inner + ' ' + inner +
        ' 0 ' + large + ' 0 ' + xi2.toFixed(1) + ' ' + yi2.toFixed(1) + ' Z" fill="' + color + '"/>');
      angle = a2;
    });
    parts.push('<text x="' + cx + '" y="' + (cy + 6) + '" text-anchor="middle" font-size="26" font-weight="bold" fill="#e6edf3">' + fmt(total) + '</text>');
    var legend = '<div class="legend">' + cfg.series.map(function (s, i) {
      var color = s.color || PALETTE[i % PALETTE.length];
      return '<span><span class="sw" style="background:' + color + '"></span>' + esc(s.label) + ' (' + s.value + ')</span>';
    }).join('') + '</div>';
    var svg = '<svg viewBox="0 0 420 260" role="img" aria-label="' + esc(cfg.title) + '">' + parts.join('') + '</svg>';
    container.appendChild(box(cfg.title, cfg.source, svg, legend));
  }

  window.HubCharts = { bars: bars, timeline: timeline, donut: donut, PALETTE: PALETTE };
})();
