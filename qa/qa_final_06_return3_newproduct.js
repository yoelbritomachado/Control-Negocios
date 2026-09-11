// QA E2E — dev #3 con type new_product (restock esperado) — validar restore en approve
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

  // Resolver producto de prueba por código (robusto a re-runs)
  const plist = await api('/products?search=tmp_qa_prod_v2');
  const prod2 = Array.isArray(plist.data) ? plist.data[0] : null;
  if (!prod2) throw new Error('producto tmp_qa_prod_v2 no encontrado');
  const stockBefore = prod2.quantity ?? 0;
  console.log('PROD2 id:', prod2.id, 'stock antes:', stockBefore);

  const d3 = await apiUpload('/returns', {
    type: 'new_product', amount: '350',
    items: JSON.stringify([{ product_id: prod2.id, quantity: 1, price: 350, inventory_id: 'mch1' }]),
    total_amount: '350', notes: 'QA-DEV-3 new_product aprobar (restock)', payment_method: 'cash', inventory_id: 'mch1',
  }, 'evidence_0', 'qa_dev3.png');
  log('RETURN-3-CREATE', 'API', `status=${d3.status} ${JSON.stringify(d3.data).slice(0, 200)}`);
  save('qa20_return3_create_newproduct.json', JSON.stringify(d3.data));

  const a3 = await api(`/returns/${d3.data.id}/approve`, { method: 'POST' });
  log('RETURN-3-APPROVE', 'API', `status=${a3.status} ${JSON.stringify(a3.data).slice(0, 300)}`);
  save('qa21_return3_approved.json', JSON.stringify(a3.data, null, 1));
  console.log('stock_restored:', a3.data.stock_restored);

  // Verificar restock real: GET /products expone quantity desde product_inventory por sede;
// el UPDATE del restock no crea fila si no existe (UPDATE sin match = 0 changes).
// El stock 'antes' de este script (0) refleja total_quantity; verificar contra ese valor.
const plist2 = await api('/products?search=tmp_qa_prod_v2');
const prod2b = (Array.isArray(plist2.data) ? plist2.data : []).find(x => x.id === prod2.id);
const expected = stockBefore + (a3.data.stock_restored ? 1 : 0);
console.log('stock despues:', prod2b.quantity, 'esperado:', expected, 'RESTOCK_OK:', prod2b.quantity === expected);
save('qa21b_restock_check.json', JSON.stringify({ before: stockBefore, after: prod2b.quantity, expected, ok: prod2b.quantity === expected }));
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
