// QA-CAJA-01 — verifica el arqueo de send-for-review, metrics y available-cash.
// Requiere DB sandbox con usuario qa_caja; nunca apuntar a producción.
import assert from 'node:assert/strict';
assert.equal(process.env.MCH_QA_SANDBOX, '1', 'Solo ejecutar con una base sandbox aislada');
const BASE = 'http://127.0.0.1:3102';
let token = null;

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = { pasos: [], ok: false };

try {
  const login = await call('POST', '/api/login', { username: 'qa_caja', pin: '4321', deviceId: 'qa-dev' });
  token = login.data?.token || login.data?.accessToken;
  out.pasos.push({ paso: 'login', status: login.status, token: token ? 'ok' : 'FALTA' });
  if (!token) throw new Error('sin token: ' + JSON.stringify(login.data));

  const open = await call('POST', '/api/sessions/open', { initial_cash: 2000 });
  assert.equal(open.status, 200, JSON.stringify(open.data));
  out.pasos.push({ paso: 'apertura 2000', status: open.status, data: open.data });
  const sessionId = open.data?.session?.id || open.data?.sessionId || open.data?.id || null;
  out.session = sessionId;

  const inj = await call('POST', '/api/sessions/inject-cash', { amount: 500, concept: 'QA inyeccion' });
  out.pasos.push({ paso: 'inyeccion 500', status: inj.status, data: inj.data });
  assert.equal(inj.status, 200, JSON.stringify(inj.data));

  const exp = await call('POST', '/api/expenses', {
    type: 'other', amount: 300, description: 'QA gasto mixto',
    payment_method: 'mixed', amount_cash: 100, amount_transfer: 200,
  });
  out.pasos.push({ paso: 'gasto mixto 300 (cash 100 / transf 200)', status: exp.status, data: exp.data });
  assert.equal(exp.status, 200, JSON.stringify(exp.data));

  const fx = await call('POST', '/api/currency-purchase', {
    amount_divisas: 1, cost_per_divisa: 750, currency: 'USD',
    payment_method: 'cash', reason: 'QA divisa',
  });
  out.pasos.push({ paso: 'compra divisa 1 USD @750', status: fx.status, data: fx.data });
  assert.equal(fx.status, 200, JSON.stringify(fx.data));

  const avail = await call('GET', '/api/sessions/available-cash');
  const metrics = await call('GET', '/api/sessions/metrics');
  out.available = avail.data;
  out.metrics_final = metrics.data?.final;

  const review = await call('POST', '/api/sessions/send-for-review', { declared_cash: avail.data?.available });
  assert.equal(review.status, 200, JSON.stringify(review.data));
  out.review = review.data;
  out.review_status = review.status;

  const finalReview = review.data?.summary?.final?.cash;
  const finalMetrics = metrics.data?.final?.cash;
  const esperado = 2000 + 500 - 100 - 750; // 1650

  out.comparacion = {
    esperado,
    metrics: finalMetrics,
    send_for_review: finalReview,
    available: avail.data?.available,
    iguales_metrics_review: Math.abs((finalReview ?? -1) - (finalMetrics ?? -2)) < 0.01,
    coincide_esperado: Math.abs((finalReview ?? -1) - esperado) < 0.01,
  };
  out.ok = out.comparacion.iguales_metrics_review && out.comparacion.coincide_esperado;
  assert.equal(avail.status, 200, JSON.stringify(avail.data));
  assert.equal(metrics.status, 200, JSON.stringify(metrics.data));
  assert.equal(out.comparacion.available, esperado);
  assert.equal(out.comparacion.metrics, esperado);
  assert.equal(out.comparacion.send_for_review, esperado);
  assert.equal(review.data?.summary?.expenses?.cash, 100);
  assert.equal(review.data?.summary?.expenses?.transfer, 200);
  assert.equal(out.ok, true);
} catch (e) {
  out.error = String(e && e.message ? e.message : e);
  process.exitCode = 1;
}

console.log(JSON.stringify(out, null, 2));
