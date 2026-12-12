// QA E2E — escenario 5: cierre de turno (settled y deferred + SES-04 redondeo)
// Close A: con liquidación de salario y redondeo; Close B (sesión 2) solo smoke de cierre sin liquidación
const { save, log } = require('./helpers.js');
const fs = require('fs');
const API = 'http://localhost:3002/api';
let TOKEN = null;

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}), ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

(async () => {
  const login = await api('/login', { method: 'POST', body: { username: 'yoelbritomachado', pin: '1234', deviceId: 'qa-e2e-device' } });
  TOKEN = login.data.token;
  const st = await api('/sessions/status');
  const sessId = st.data.session?.id ?? st.data.id;
  const m = await api('/sessions/metrics');
  console.log('ANTES DEL CIERRE metrics.final:', JSON.stringify(m.data.final), 'accum:', JSON.stringify(m.data.accumulated));
  save('qa22_metrics_pre_close.json', JSON.stringify(m.data, null, 1));

  // Cierre con: entrega TODO el efectivo (cash_delivered = finalCash), liquidación de salario
  const closeBody = {
    declared_cash: m.data.final.cash,       // conteo declarado = efectivo en caja
    cash_delivered: m.data.final.cash,      // entregar todo
    leftover_cash: 0,                        // nada queda de fondo
    wage_withdrawal: true,                   // liquidar salario
    notes: 'QA cierre con salario + redondeo',
  };
  const c1 = await api('/sessions/close', { method: 'POST', body: closeBody });
  log('SESSION-CLOSE', 'API', `status=${c1.status} ${JSON.stringify(c1.data).slice(0, 600)}`);
  save('qa23_session_close_response.json', JSON.stringify(c1.data, null, 1));

  // Verificar en DB (directo)
  const dbDump = await fetch('http://localhost:3002/api/sessions/status', { headers: { Authorization: `Bearer ${TOKEN}` } }).then(r => r.json());
  save('qa24_session_status_after_close.json', JSON.stringify(dbDump, null, 1));
  console.log('SESSION status:', JSON.stringify(dbDump));

  // Verificar wage_payments recién creados
  const wp = await fetch('http://localhost:3002/api/wage-requests', { headers: { Authorization: `Bearer ${TOKEN}` } }).catch(() => null);
  console.log('wage-requests:', wp ? wp.status : 'endpoint no probado');
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
