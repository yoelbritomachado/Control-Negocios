// QA E2E final 2026-09-11 — escenarios 1-3: ventas (efectivo, transferencia, mixta) + gastos (efectivo/transfer/mixto)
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
  const results = [];
  // LOGIN API
  const login = await api('/login', { method: 'POST', body: { username: 'yoelbritomachado', pin: '1234', deviceId: 'qa-e2e-device' } });
  console.log('LOGIN status:', login.status);
  TOKEN = login.data.token;
  save('qa100_login_api.txt', `status=${login.status}\n${JSON.stringify(login.data).slice(0, 500)}`);
  if (!TOKEN) throw new Error('no token');

  // PRODUCTO tmp_qa
  const prod = await api('/products', { method: 'POST', body: { name: 'tmp_qa_prod_venta', code: 'tmp_qa_001', inventory_id: 'mch1', quantity: 100, cost_mx: 100, sale_price_manual: 350 } });
  console.log('PRODUCT status:', prod.status, JSON.stringify(prod.data).slice(0, 300));
  const pid = prod.data.id || prod.data.product?.id;
  if (!pid) throw new Error('no product id: ' + JSON.stringify(prod.data).slice(0, 300));

  // SESIÓN
  const st0 = await api('/sessions/status');
  console.log('SESSION status antes:', JSON.stringify(st0.data));
  if (!st0.data.isOpen) {
    const open = await api('/sessions/open', { method: 'POST', body: { initial_cash: 1000, inventory_id: 'mch1' } });
    console.log('OPEN session:', open.status, JSON.stringify(open.data).slice(0, 400));
    save('qa100_session_open.json', JSON.stringify(open.data));
  }
  const st1 = await api('/sessions/status');
  const sessId = st1.data.session?.id ?? st1.data.id;
  console.log('SESION ACTIVA id:', sessId);
  save('qa100_session_status.json', JSON.stringify(st1.data));

  // === VENTA EFECTIVO $350 ===
  const s1 = await api('/sales', { method: 'POST', body: {
    items: [{ product_id: pid, quantity: 1, price: 350, name: 'tmp_qa_prod_venta' }],
    payment_method: 'cash', total: 350, cash_amount: 350, transfer_amount: 0, received_cash: 400, change: 50,
  }});
  log('SALE-CASH', 'API', `status=${s1.status} ${JSON.stringify(s1.data).slice(0, 250)}`);
  results.push({ scenario: 'venta efectivo API', status: s1.status, sale: s1.data });
  save('qa01_sale_cash_api.json', JSON.stringify(s1.data));

  // === VENTA TRANSFERENCIA $700 ===
  const s2 = await api('/sales', { method: 'POST', body: {
    items: [{ product_id: pid, quantity: 2, price: 350, name: 'tmp_qa_prod_venta' }],
    payment_method: 'transfer', total: 700, cash_amount: 0, transfer_amount: 700,
  }});
  log('SALE-TRANSFER', 'API', `status=${s2.status} ${JSON.stringify(s2.data).slice(0, 250)}`);
  results.push({ scenario: 'venta transferencia API', status: s2.status, sale: s2.data });
  save('qa02_sale_transfer_api.json', JSON.stringify(s2.data));

  // === VENTA MIXTA $1050 (cash 300 / transfer 750) ===
  const s3 = await api('/sales', { method: 'POST', body: {
    items: [{ product_id: pid, quantity: 3, price: 350, name: 'tmp_qa_prod_venta' }],
    payment_method: 'mixed', total: 1050, cash_amount: 300, transfer_amount: 750,
  }});
  log('SALE-MIXED', 'API', `status=${s3.status} ${JSON.stringify(s3.data).slice(0, 250)}`);
  results.push({ scenario: 'venta mixta API', status: s3.status, sale: s3.data });
  save('qa03_sale_mixed_api.json', JSON.stringify(s3.data));

  // === GASTO EFECTIVO $120 ===
  const e1 = await api('/expenses', { method: 'POST', body: { type: 'Otros', description: 'tmp_qa gasto efectivo', amount: 120, payment_method: 'cash', amount_cash: 120, amount_transfer: 0, session_id: sessId } });
  log('EXPENSE-CASH', 'API', `status=${e1.status} ${JSON.stringify(e1.data).slice(0, 250)}`);
  save('qa04_expense_cash_api.json', JSON.stringify(e1.data));

  // === GASTO TRANSFERENCIA $80 ===
  const e2 = await api('/expenses', { method: 'POST', body: { type: 'Otros', description: 'tmp_qa gasto transferencia', amount: 80, payment_method: 'transfer', amount_cash: 0, amount_transfer: 80, session_id: sessId } });
  log('EXPENSE-TRANSFER', 'API', `status=${e2.status} ${JSON.stringify(e2.data).slice(0, 250)}`);
  save('qa05_expense_transfer_api.json', JSON.stringify(e2.data));

  // === GASTO MIXTO $250 (100 cash / 150 transfer) ===
  const e3 = await api('/expenses', { method: 'POST', body: { type: 'Otros', description: 'tmp_qa gasto mixto', amount: 250, payment_method: 'mixed', amount_cash: 100, amount_transfer: 150, session_id: sessId } });
  log('EXPENSE-MIXED', 'API', `status=${e3.status} ${JSON.stringify(e3.data).slice(0, 250)}`);
  save('qa06_expense_mixed_api.json', JSON.stringify(e3.data));

  // === VERIFICACIÓN EN BD ===
  const sid = sessId;
  const dbOut = await fetch(API + '/sessions/metrics', { headers: { Authorization: `Bearer ${TOKEN}` } }).then(r => r.text());
  save('qa07_metrics.json', dbOut);
  console.log('METRICS:', dbOut.slice(0, 600));

  // UI SMOKE de la venta en POS (opcional, sólo evidencia de render)
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await loginMch1(page);
  await page.screenshot({ path: 'D:/mch_crm_full/qa/qa10_pos_ui.png', fullPage: false });
  save('qa10_pos_ui.txt', 'pageerrors=' + JSON.stringify(page.errors) + '\nurl=' + page.url());
  console.log('POS UI pageerrors:', page.errors.length);
  await browser.close();

  console.log('PID to cleanup:', pid);
  console.log('SESSION ID:', sid);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
