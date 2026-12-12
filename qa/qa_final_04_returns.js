// QA E2E — escenarios 4 (devoluciones pending_review: aprobar y rechazar)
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

async function apiUpload(path, fields, fileField, filename) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fd.append(fileField, new Blob([png], { type: 'image/png' }), filename);
  const res = await fetch(API + path, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: fd });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

(async () => {
  const login = await api('/login', { method: 'POST', body: { username: 'yoelbritomachado', pin: '1234', deviceId: 'qa-e2e-device' } });
  TOKEN = login.data.token;
  const st = await api('/sessions/status');
  const sessId = st.data.session?.id ?? st.data.id;

  // STOCK antes
  const inv = await api('/inventories');
  console.log('INV list status:', inv.status);

  // Resolver producto de prueba por código (robusto a re-runs)
  const plist = await api('/products?search=tmp_qa_prod_v2');
  const prod2 = Array.isArray(plist.data) ? plist.data[0] : null;
  if (!prod2) throw new Error('producto tmp_qa_prod_v2 no encontrado');
  const pid2 = prod2.id;
  console.log('PROD2 id:', pid2);

  // === DEV #1: producto nuevo pid x2, $700, cash → APROBAR ===
  const d1 = await apiUpload('/returns', {
    type: 'devolucion_con_producto', amount: '700',
    items: JSON.stringify([{ product_id: pid2, quantity: 2, price: 350, inventory_id: 'mch1' }]),
    total_amount: '700', notes: 'QA-DEV-1 aprobar', payment_method: 'cash', inventory_id: 'mch1',
  }, 'evidence_0', 'qa_dev1.png');
  log('RETURN-1-CREATE', 'API', `status=${d1.status} ${JSON.stringify(d1.data).slice(0, 200)}`);
  save('qa11_return1_create.json', JSON.stringify(d1.data));

  // === DEV #2: x1 $350 → RECHAZAR ===
  const d2 = await apiUpload('/returns', {
    type: 'devolucion_con_producto', amount: '350',
    items: JSON.stringify([{ product_id: pid2, quantity: 1, price: 350, inventory_id: 'mch1' }]),
    total_amount: '350', notes: 'QA-DEV-2 rechazar', payment_method: 'cash', inventory_id: 'mch1',
  }, 'evidence_0', 'qa_dev2.png');
  log('RETURN-2-CREATE', 'API', `status=${d2.status} ${JSON.stringify(d2.data).slice(0, 200)}`);
  save('qa12_return2_create.json', JSON.stringify(d2.data));

  // Pendientes
  const p = await api('/returns/pending');
  console.log('PENDING:', JSON.stringify(p.data).slice(0, 600));
  save('qa13_returns_pending.json', JSON.stringify(p.data, null, 1));

  console.log('DEV1 id:', d1.data.id, 'DEV2 id:', d2.data.id);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
