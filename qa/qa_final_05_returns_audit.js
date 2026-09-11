// QA E2E — devoluciones: aprobar y rechazar las pending de la sesión activa, verificar stock y efectivo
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
  const st = await api('/sessions/status');
  const sessId = st.data.session?.id ?? st.data.id;

  const m0 = await api('/sessions/metrics');
  const cashBefore = m0.data.final?.cash;
  save('qa14_cash_before_returns.json', JSON.stringify(m0.data.final, null, 1));
  console.log('CASH antes:', cashBefore);

  const p = await api('/returns/pending?session_id=' + sessId);
  const pendings = p.data.returns || [];
  if (pendings.length < 2) throw new Error('se esperaban >=2 devoluciones pending, hay ' + pendings.length);
  const [devA, devB] = pendings; // orden DESC por fecha → devB es la más nueva

  // Stock del producto antes
  const itemsA = JSON.parse(devA.items_json || '[]');
  const prodId = itemsA[0]?.product_id;
  const plist = await api('/products?search=tmp_qa_prod_v2');
  const prodRow = (Array.isArray(plist.data) ? plist.data : []).find(x => x.id === prodId);
  const stockBefore = prodRow?.quantity ?? 0;
  console.log('Stock antes:', stockBefore, '(prod', prodId + ')');
  save('qa14_stock_before.json', JSON.stringify({ stock: stockBefore, product_id: prodId }));

  // APROBAR la primera (más vieja)
  const a1 = await api(`/returns/${devA.id}/approve`, { method: 'POST' });
  log('RETURN-APPROVE', 'API', `id=${devA.id} status=${a1.status} stock_restored=${a1.data?.stock_restored}`);
  save('qa15_return_approved.json', JSON.stringify(a1.data, null, 1));

  // RECHAZAR la segunda
  const r2 = await api(`/returns/${devB.id}/reject`, { method: 'POST' });
  log('RETURN-REJECT', 'API', `id=${devB.id} status=${r2.status} ${JSON.stringify(r2.data)}`);
  save('qa16_return_rejected.json', JSON.stringify(r2.data, null, 1));

  // Stock después
  const plist2 = await api('/products?search=tmp_qa_prod_v2');
  const prodRow2 = (Array.isArray(plist2.data) ? plist2.data : []).find(x => x.id === prodId);
  const qtyA = Number(itemsA[0]?.quantity) || 1;
  const expectedStock = stockBefore + (a1.data?.stock_restored ? qtyA : 0);
  console.log('Stock despues:', prodRow2?.quantity, 'esperado:', expectedStock);
  save('qa17_stock_after.json', JSON.stringify({ stock: prodRow2?.quantity, expected: expectedStock, restock_ok: prodRow2?.quantity === expectedStock }));

  // Pendientes → 0
  const p2 = await api('/returns/pending?session_id=' + sessId);
  console.log('PENDING final:', p2.data.total, 'items:', p2.data.returns.length);
  save('qa18_returns_pending_after.json', JSON.stringify({ total: p2.data.total, count: p2.data.returns.length }));

  // Efectivo: la aprobada descontó su monto
  const m1 = await api('/sessions/metrics');
  const expectedCash = cashBefore - (r2.status === 200 ? devA.amount_returned : 0);
  console.log('CASH despues:', m1.data.final.cash, 'esperado:', expectedCash);
  save('qa19_metrics_after_returns.json', JSON.stringify(m1.data.final, null, 1));
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
