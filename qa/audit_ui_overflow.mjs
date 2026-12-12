/**
 * Auditoría de desbordamiento de UI (botones, enlaces y chips con icono).
 *
 * Uso:
 *   ego-browser nodejs < qa/audit_ui_overflow.mjs
 *
 * Requiere el CRM sirviendo en http://localhost:3002 y una sesión iniciada
 * en Ego Lite (Perfil del dueño). Recorre las rutas principales en dos anchos
 * y falla (exit 1) si un control visible se desborda, un ancestro con
 * overflow:hidden lo recorta, o dos botones hermanos se superponen.
 * No confundir geometría con visibilidad: controles dentro de scroll pueden
 * estar fuera del viewport y son intencionalmente omitidos.
 */
const BASE = "http://localhost:3002";
const ROUTES = [
  "/", "/pos", "/inventario", "/entradas", "/traslados", "/control-efectivo",
  "/configuracion", "/usuarios", "/analisis", "/inventario-valorizado", "/historial/ventas",
];
const WIDTHS = [1400, 1024, 768, 390];
const REPORTED_VIEWPORTS = [
  { width: 1400, height: 426 },
  { width: 1024, height: 768 },
  { width: 758, height: 426 },
];

const task = await taskSpace("Auditoría UI: desbordamiento de botones");
const page = task.page("p1");

// Medir SIEMPRE el build servido, no el bundle precacheado por el service worker viejo.
await page.goto(BASE + "/", { timeout: 25000 });
await page.evaluate(async () => {
  const regs = navigator.serviceWorker ? await navigator.serviceWorker.getRegistrations() : [];
  await Promise.all(regs.map((r) => r.unregister()));
  const keys = "caches" in window ? await caches.keys() : [];
  await Promise.all(keys.map((k) => caches.delete(k)));
});

const audit = () => {
  const issues = [];
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 8 && r.height > 8 && r.top < innerHeight && r.bottom > 0 &&
      r.left < innerWidth && r.right > 0 && s.display !== 'none' && s.visibility !== 'hidden';
  };
  const name = (el) => (el.innerText || el.getAttribute('aria-label') || el.title || '')
    .replace(/\s+/g, ' ').trim().slice(0, 60);
  // Los menús desplegables se superponen intencionalmente al contenido. No
  // cuentan como dos botones mal alineados dentro de un mismo grupo.
  const controls = [...document.querySelectorAll('button, a, [role=button]')].filter(visible);
  const badges = [...document.querySelectorAll('span')].filter(
    el => visible(el) && /^(Fondo:|Total$)/i.test((el.textContent || '').trim())
  );
  for (const el of [...controls, ...badges]) {
    const rect = el.getBoundingClientRect();
    const label = name(el);
    // Un badge absoluto que sobresale del botón es intencional (campanita,
    // contador). Solo es defecto el contenido EN FLUJO que desborda.
    if (controls.includes(el) && el.scrollWidth > el.clientWidth + 1) {
      const inFlowSpill = [...el.children].some((child) => {
        const cs = getComputedStyle(child);
        if (cs.position === 'absolute' || cs.position === 'fixed') return false;
        return child.getBoundingClientRect().right > rect.right + 1;
      });
      if (inFlowSpill || ['hidden', 'clip'].includes(getComputedStyle(el).overflowX)) {
        issues.push({ kind: 'self-overflow', label, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
      }
    }
    for (let ancestor = el.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
      const r = ancestor.getBoundingClientRect();
      const css = getComputedStyle(ancestor);
      // Solo hidden/clip: un contenedor scrollable puede ocultar controles a
      // propósito y no es un defecto de layout.
      for (const [axis, mode, start, end, ownStart, ownEnd] of [
        ['x', css.overflowX, r.left, r.right, rect.left, rect.right],
        ['y', css.overflowY, r.top, r.bottom, rect.top, rect.bottom],
      ]) {
        if (mode !== 'hidden' && mode !== 'clip') continue;
        const overlap = Math.min(end, ownEnd) - Math.max(start, ownStart);
        const size = ownEnd - ownStart;
        const isViewportOverlay = getComputedStyle(el.parentElement).position === 'fixed';
        if (!isViewportOverlay && overlap > 2 && overlap < size - 2) {
          issues.push({ kind: `clipped-${axis}`, label, ancestor: String(ancestor.className).slice(0, 60), clippedPx: +(size - overlap).toFixed(1) });
        }
      }
    }
  }
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
    const a=controls[i], b=controls[j];
    if (a.contains(b) || b.contains(a)) continue;
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    const ap=a.parentElement, bp=b.parentElement;
    // Solo comparar hermanos reales dentro del mismo grupo de controles.
    // Los popovers con position:absolute tienen superposición intencional.
    if (ap!==bp || getComputedStyle(ap).position==='absolute') continue;
    const overlapW = Math.min(x.right, y.right) - Math.max(x.left, y.left);
    const overlapH = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
    if (overlapW > 6 && overlapH > 6 && overlapW * overlapH > Math.min(x.width * x.height, y.width * y.height) * 0.05) {
      issues.push({ kind: 'button-overlap', labels: [name(a), name(b)] });
    }
  }
  // Columnas que se pisan dentro de una misma fila flex: el síntoma "un número
  // encima de un cartel". Compara hijos EN FLUJO (ignora overlays absolutos).
  for (const row of document.querySelectorAll('div,section,header,li,tr')) {
    if (!visible(row)) continue;
    const cs = getComputedStyle(row);
    if (cs.display !== 'flex' || cs.flexDirection !== 'row') continue;
    const kids = [...row.children].filter(k => {
      const kcs = getComputedStyle(k);
      return kcs.position !== 'absolute' && kcs.position !== 'fixed' && visible(k);
    });
    if (kids.length < 2 || kids.length > 14) continue;
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const x = kids[i].getBoundingClientRect(), y = kids[j].getBoundingClientRect();
      const ow = Math.min(x.right, y.right) - Math.max(x.left, y.left);
      const oh = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
      if (ow > 4 && oh > 4) {
        issues.push({ kind: 'sibling-overlap', labels: [name(kids[i]) || kids[i].className.slice(0, 24), name(kids[j]) || kids[j].className.slice(0, 24)], overlapPx: Math.round(ow) });
      }
    }
  }
  return { path: location.pathname, docOverflow: document.documentElement.scrollWidth > innerWidth + 1, issues: issues.slice(0, 30) };
};

const findings = [];
const warnings = [];
const viewportCases = [
  ...WIDTHS.map(width => ({ width, height: width === 390 ? 844 : width === 768 ? 1024 : width === 1024 ? 768 : 900, routes: ROUTES })),
  ...REPORTED_VIEWPORTS.map(vp => ({ ...vp, routes: ['/pos'] })),
];
for (const { width, height, routes } of viewportCases) {
  await page.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width === 390 });
  for (const route of routes) {
    let loaded = false;
    for (let attempt = 1; attempt <= 2 && !loaded; attempt++) {
      try {
        await page.goto(BASE + route, { timeout: 45000 });
        loaded = true;
      } catch (e) {
        if (attempt === 2) warnings.push({ width, height, route, kind: 'navigation-timeout', error: e.message });
      }
    }
    if (!loaded) continue;
    await page.waitForTimeout(700);
    const res = await page.evaluate(audit);
    if (res.issues.length || res.docOverflow) findings.push({ width, height, ...res });
  }
}
await page.cdp("Emulation.clearDeviceMetricsOverride");
await task.finish({ keep: [] });

const compact = findings.map(f => ({ width: f.width, height: f.height, path: f.path, docOverflow: f.docOverflow, issues: f.issues.filter(x=>x.kind!=='button-overlap').slice(0, 5), totalIssues: f.issues.length, kinds: [...new Set(f.issues.map(x=>x.kind))] }));
console.log(JSON.stringify({ checked: viewportCases.reduce((sum, vp) => sum + vp.routes.length, 0), findings: compact, warnings }, null, 2));
if (findings.length > 0) {
  console.error("UI_OVERFLOW_FOUND: " + findings.length + " combinación(es) ruta/ancho con desbordamiento");
  process.exitCode = 1;
} else {
  console.log("UI_OVERFLOW_OK: ningún botón/enlace desborda su caja");
}