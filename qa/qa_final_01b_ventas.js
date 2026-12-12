// QA E2E final 2026-09-11 — escenarios 1-3 (re-run): ventas camelCase + gastos
const { launch, loginMch1, save, log } = require('./helpers.js');
const EXE = 'C:/Users/Yoe_Laptop/AppData/Local/ms-playwright/chromium-1228/chrome-win64/chrome.exe';
const { chromium } = require('C:/Users/Yoe_Laptop/AppData/Local/nvm/v24.16.0/node_modules/@playwright/mcp/node_modules/playwright');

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
  // LOGIN API
  const login = await api('/login', { method: 'POST', body: { username: 'yoelbritomachado', pin: '1234', deviceId: 'qa-e2e-device' } });
  TOKEN = login.data.token;
  if (!TOKEN) throw new Error('no token');

  // PRODUCTO tmp_qa #2
  const prod = await api('/products', { method: 'POST', body: { name: 'tmp_qa_prod_v2', code: 'tmp_qa_002', inventory_id: 'mch1', quantity: 100, cost_mx: 200, sale_price_manual: 350 } });
  console.log('PRODUCT2:', prod.status, JSON.stringify(prod.data).slice(0, 200));
  const pid = prod.data.id;

  // SESIÓN activa
  const st1 = await api('/sessions/status');
  const sessId = st1.data.session?.id ?? st1.data.id;
  console.log('SESION:', sessId);

  // === VENTA EFECTIVO $350 (cost 200, ganancia 150) ===
  const s1 = await api('/sales', { method: 'POST', body: {
    items: [{ id: pid, quantity: 1, price: 350, cost: 200, name: 'tmp_qa_prod_v2' }],
    paymentMethod: 'cash', total: 350, cashAmount: 350, transferAmount: 0, amountReceived: 400, change: 50,
  }});
  log('SALE-CASH', 'API', `status=${s1.status} ${JSON.stringify(s1.data).slice(0, 200)}`);
  save('qa01b_sale_cash.json', JSON.stringify(s1.data));

  // === VENTA TRANSFERENCIA $700 ===
  const s2 = await api('/sales', { method: 'POST', body: {
    items: [{ id: pid, quantity: 2, price: 350, cost: 200, name: 'tmp_qa_prod_v2' }],
    paymentMethod: 'transfer', total: 700, cashAmount: 0, transferAmount: 700,
  }});
  log('SALE-TRANSFER', 'API', `status=${s2.status} ${JSON.stringify(s2.data).slice(0, 200)}`);
  save('qa02b_sale_transfer.json', JSON.stringify(s2.data));

  // === VENTA MIXTA $1050 (cash 300 / transfer 750) ===
  const s3 = await api('/sales', { method: 'POST', body: {
    items: [{ id: pid, quantity: 3, price: 350, cost: 200, name: 'tmp_qa_prod_v2' }],
    paymentMethod: 'mixed', total: 1050, cashAmount: 300, transferAmount: 750,
  }});
  log('SALE-MIXED', 'API', `status=${s3.status} ${JSON.stringify(s3.data).slice(0, 200)}`);
  save('qa03b_sale_mixed.json', JSON.stringify(s3.data));

  // === GASTO EFECTIVO $120 ===
  const e1 = await api('/expenses', { method: 'POST', body: { type: 'Otros', description: 'tmp_qa gasto efectivo v2', amount: 120, payment_method: 'cash', amount_cash: 120, amount_transfer: 0, session_id: sessId } });
  log('EXPENSE-CASH', 'API', `status=${e1.status} ${JSON.stringify(e1.data).slice(0, 200)}`);
  save('qa04b_expense_cash.json', JSON.stringify(e1.data));

  // === GASTO TRANSFERENCIA $80 ===
  const e2 = await api('/expenses', { method: 'POST', body: { type: 'Otros', description: 'tmp_qa gasto transferencia v2', amount: 80, payment_method: 'transfer', amount_cash: 0, amount_transfer: 80, session_id: sessId } });
  log('EXPENSE-TRANSFER', 'API', `status=${e2.status} ${JSON.stringify(e2.data).slice(0, 200)}`);
  save('qa05b_expense_transfer.json', JSON.stringify(e2.data));

  // === GASTO MIXTO $250 (100 cash / 150 transfer) ===
  const e3 = await api('/expenses', { method: 'POST', body: { type: 'Otros', description: 'tmp_qa gasto mixto v2', amount: 250, payment_method: 'mixed', amount_cash: 100, amount_transfer: 150, session_id: sessId } });
  log('EXPENSE-MIXED', 'API', `status=${e3.status} ${JSON.stringify(e3.data).slice(0, 200)}`);
  save('qa06b_expense_mixed.json', JSON.stringify(e3.data));

  // === VERIFICAR DB REAL ===
  const m = await api('/sessions/metrics');
  save('qa07b_metrics.json', JSON.stringify(m.data, null, 1));
  console.log('METRICS:', JSON.stringify(m.data).slice(0, 700));

  console.log('PID v2 to cleanup:', pid, 'SESSION:', sessId);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
