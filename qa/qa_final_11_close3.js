// QA E2E — cierre SESIÓN 3 con redondeo positivo (+$60) y verificación final de bolsas + salarios
const { save, log } = require('./helpers.js');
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
  const m = await api('/sessions/metrics');
  console.log('S3 metrics.final:', JSON.stringify(m.data.final), 'accum:', JSON.stringify(m.data.accumulated));

  // Cierre: sin liquidación de salario, entregar todo el efectivo (base 660 → rounded 700, adjustment +40)
  const c3 = await api('/sessions/close', { method: 'POST', body: {
    declared_cash: m.data.final.cash, cash_delivered: m.data.final.cash, leftover_cash: 0, wage_withdrawal: false, notes: 'QA cierre sesion3 con redondeo +',
  }});
  log('SESSION3-CLOSE', 'API', `status=${c3.status} ${JSON.stringify(c3.data).slice(0, 500)}`);
  save('qa50_s3_close_rounding_up.json', JSON.stringify(c3.data, null, 1));
  console.log('S3 rounding:', JSON.stringify(c3.data.rounding), 'wage_settlement:', JSON.stringify(c3.data.wage_settlement));

  // Cash control final (bolsas con salarios settled/deferred)
  const cc = await api('/cash-control');
  save('qa51_cashcontrol_final.json', JSON.stringify(cc.data, null, 1));
  console.log('BAGS final:', JSON.stringify({ mn: cc.data.bags?.mn?.saldo, usd: cc.data.bags?.usd?.saldo, eur: cc.data.bags?.eur?.saldo, transfer: cc.data.bags?.transfer?.saldo }));
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
