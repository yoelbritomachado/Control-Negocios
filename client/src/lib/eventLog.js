/**
 * EVENT LOG v2 — Registro de sucesos del cliente (2026-09-22)
 *
 * Captura automática:
 *  - Cada clic: qué elemento (etiqueta, texto, id, modal contenedor) y en qué pantalla.
 *  - Cada navegación: cambios de ruta del SPA.
 *  - Cada error de API: método, URL, estado HTTP, mensaje del servidor, último clic previo.
 *  - Errores no capturados de JS (via main.jsx).
 *
 * Correlación: cada clic genera un cid que queda pendiente 3 s. La siguiente
 * petición axios lo consume como `x-correlation-id` (si el clic no provoca
 * petición, el cid expira y la petición genera uno propio). El backend registra
 * ese mismo id en su línea HTTP, así un clic -> petición -> error de servidor
 * quedan encadenados por el mismo `cid` y se pueden ver juntos en el visor
 * (página /admin/logs, botón "Ver cadena").
 *
 * Activación: mientras estemos en desarrollo debe estar ACTIVO.
 * Se puede pausar con localStorage mch_eventlog_enabled='0' o window.__mchLog.disable().
 */

import { recordLog } from './telemetryLogger';

const LS_KEY_ENABLED = 'mch_eventlog_enabled';
const SS_KEY_SESSION = 'mch_log_session';

export function isEventLogEnabled() {
  try { return localStorage.getItem(LS_KEY_ENABLED) !== '0'; } catch (_) { return true; }
}

export function getLogSession() {
  try {
    let s = sessionStorage.getItem(SS_KEY_SESSION);
    if (!s) {
      s = 's_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      sessionStorage.setItem(SS_KEY_SESSION, s);
    }
    return s;
  } catch (_) { return 's_unknown'; }
}

export function getLogUser() {
  // FIX QA-20 (2026-12-01): el CRM guarda la sesión en 'mch_user_data'
  // (username/email/id), NO en 'currentUser'. Por eso todos los sucesos
  // reales (clics, NAV, API_ERROR) llegaban con usuario vacío al visor.
  try {
    for (const key of ['mch_user_data', 'currentUser']) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      let u = null;
      try { u = JSON.parse(raw); } catch (_) { u = null; }
      if (u && typeof u === 'object') {
        const name = u.username || u.name || u.email || (u.id != null ? String(u.id) : '');
        if (name) return name;
      }
    }
    return localStorage.getItem('mch_user_email')
      || localStorage.getItem('user_id')
      || null;
  } catch (_) { return null; }
}

export function newCorrelationId() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (_) {}
  return 'cid_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** Entrada única al log. details.cid también se acepta como correlación. */
export function logEvent(level, context, message, details = {}, cid = null) {
  if (!isEventLogEnabled()) return;
  try {
    recordLog(level, context, message, details, {
      session: getLogSession(),
      user: getLogUser(),
      cid: cid || details?.cid || null
    }).catch(() => {});
  } catch (_) {}
}

function textOf(el) {
  try {
    return (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  } catch (_) { return ''; }
}

/** Describe un elemento clicado en lenguaje legible. */
export function describeElement(el) {
  if (!el || el.nodeType !== 1) return null;
  const tag = el.tagName.toLowerCase();
  const label = el.getAttribute('aria-label') || el.getAttribute('title')
    || el.getAttribute('placeholder') || el.getAttribute('name')
    || el.getAttribute('data-testid') || el.getAttribute('data-log-label') || '';
  const id = el.id ? '#' + el.id : '';
  let cls = '';
  try {
    if (el.className && typeof el.className === 'string') {
      cls = '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.');
    }
  } catch (_) {}
  const txt = ['button', 'a'].includes(tag) ? textOf(el) : '';
  let modalTitle = '';
  try {
    const ctxEl = el.closest('[role="dialog"], .modal, [data-modal]');
    if (ctxEl) {
      const h = ctxEl.querySelector('h1, h2, h3, [class*="title"], [class*="Title"]');
      modalTitle = textOf(h || {}).slice(0, 60);
    }
  } catch (_) {}
  const desc = (tag + id + cls
    + (label ? ' [' + label + ']' : '')
    + (txt ? ' "' + txt + '"' : '')
    + (modalTitle ? ' (en: ' + modalTitle + ')' : '')).trim();
  return {
    desc: desc || tag,
    tag, id: el.id || null, label: label || null,
    text: txt || null, modal: modalTitle || null,
    path: typeof window !== 'undefined' ? window.location.pathname : null
  };
}

let lastClick = null;
export function getLastClick() { return lastClick; }

/**
 * Correlación clic -> petición (EVENT LOG v2.1, 2026-09-22).
 * Cada clic genera un cid que queda PENDIENTE. La siguiente petición axios
 * (si ocurre dentro de CLICK_CID_TTL_MS) consume ese cid en vez de generar
 * uno nuevo: así la fila UI_CLICK, la línea HTTP del backend y un eventual
 * API_ERROR comparten el mismo cid y "Ver cadena" los muestra juntos.
 * El beacon del propio clic usa fetch (telemetryLogger), no axios, así que
 * nunca consume el cid pendiente.
 */
const CLICK_CID_TTL_MS = 3000;
let pendingClickCid = null;

export function consumeClickCorrelationId() {
  try {
    const p = pendingClickCid;
    pendingClickCid = null;
    if (p && (Date.now() - p.ts) <= CLICK_CID_TTL_MS) return p.cid;
  } catch (_) {}
  return newCorrelationId();
}

const CLICKABLE_SEL = 'button, a, [role="button"], input, select, textarea, [data-log-click]';

export function initClickCapture() {
  if (typeof window === 'undefined' || window.__mchClickCapture) return;
  window.__mchClickCapture = true;
  document.addEventListener('click', (ev) => {
    try {
      const t = ev.target && ev.target.closest
        ? (ev.target.closest(CLICKABLE_SEL) || ev.target)
        : ev.target;
      const info = describeElement(t);
      if (!info) return;
      lastClick = { ...info, ts: new Date().toISOString() };
      // El cid del clic queda pendiente: la próxima petición axios lo consume
      // y la cadena clic -> HTTP -> error comparte el mismo cid.
      const clickCid = newCorrelationId();
      pendingClickCid = { cid: clickCid, ts: Date.now() };
      logEvent('click', 'UI_CLICK', info.desc, { element: info }, clickCid);
    } catch (_) {}
  }, true);
}

export function initNavCapture() {
  if (typeof window === 'undefined' || window.__mchNavCapture) return;
  window.__mchNavCapture = true;
  const log = () => {
    try {
      logEvent('info', 'NAV', 'Navegación: ' + window.location.pathname + window.location.search, {});
    } catch (_) {}
  };
  ['pushState', 'replaceState'].forEach((fn) => {
    try {
      const orig = history[fn];
      history[fn] = function (...args) {
        const r = orig.apply(this, args);
        setTimeout(log, 0);
        return r;
      };
    } catch (_) {}
  });
  window.addEventListener('popstate', log);
}

/** Inicializa todo el sistema de captura. Llamar una vez en main.jsx. */
export function initEventLog() {
  initClickCapture();
  initNavCapture();
  if (typeof window !== 'undefined') {
    window.__mchLog = {
      enable: () => { try { localStorage.setItem(LS_KEY_ENABLED, '1'); } catch (_) {} return 'LOG activado'; },
      disable: () => { try { localStorage.setItem(LS_KEY_ENABLED, '0'); } catch (_) {} return 'LOG pausado'; },
      status: () => ({ enabled: isEventLogEnabled(), session: getLogSession(), user: getLogUser() }),
      click: (level, msg, details) => logEvent(level || 'info', 'MANUAL', msg || '', details || {}),
    };
  }
}
