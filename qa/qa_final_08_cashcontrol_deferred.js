// QA E2E — escenario 6: Control de Efectivo (bolsas MN/USD/EUR/Transferencias) + cierre settled/deferred (sesión 2)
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
  const login = await api('/login', { method: 'POST', body: { username: 'yoelbritomachado', pin: '1234', deviceId: 'qa-e2e-device' } });
  TOKEN = login.data.token;

  // === BOLSAS: verificar control de efectivo por divisa ===
  const cc = await api('/cash-control');
  log('CASH-CONTROL', 'API', `status=${cc.status}`);
  save('qa30_cash_control_api.json', JSON.stringify(cc.data, null, 1));
  console.log('CASH-CONTROL keys:', cc.status, Object.keys(cc.data));
  const bags = cc.data.bags || cc.data;
  console.log('bags:', JSON.stringify(bags).slice(0, 700));

  // Conteo físico de prueba
  const pc = await api('/cash-control/physical-count', { method: 'POST', body: {
    period_month: '2026-09', inventory_id: 'mch1', counted_mn: 210, counted_usd: 0, counted_eur: 0, counted_transfer: 1290, notes: 'tmp_qa conteo fisico',
  }});
  log('PHYSICAL-COUNT', 'API', `status=${pc.status} ${JSON.stringify(pc.data).slice(0, 300)}`);
  save('qa31_physical_count.json', JSON.stringify(pc.data, null, 1));

  // === SESIÓN 2: cierre settled+deferred ===
  // Abrir sesión con fondo 0 y vender en efectivo muy poco para que el salario no alcance (deferred)
  const open2 = await api('/sessions/open', { method: 'POST', body: { initial_cash: 0, inventory_id: 'mch1' } });
  console.log('OPEN2:', open2.status, JSON.stringify(open2.data));
  const prod = await api('/products', { method: 'POST', body: { name: 'tmp_qa_prod_v3', code: 'tmp_qa_003', inventory_id: 'mch1', quantity: 50, cost_mx: 1000, sale_price_manual: 1100 } });
  const pid3 = prod.data.id;
  // venta en efectivo 1100 (ganancia 100 → salario 5). Efectivo disponible 1100 pero wage solo 100? No: profit = 1100-1000=100 → wage=5
  // para forzar deferred: fondo 0, efectivo = 1100; settled=min(wage, 1100). Wage chico siempre cabe. Para forzar deferred necesitamos profit alto y cash bajo:
  // vender por transferencia (efectivo = 0) → wage = 50 del profit, availableForWage=0 → deferred 50
  const s = await api('/sales', { method: 'POST', body: {
    items: [{ id: pid3, quantity: 1, price: 1100, cost: 1000, name: 'tmp_qa_prod_v3' }],
    paymentMethod: 'transfer', total: 1100, cashAmount: 0, transferAmount: 1100,
  }});
  console.log('SALE S2:', s.status, JSON.stringify(s.data).slice(0, 200));

  const m2 = await api('/sessions/metrics');
  console.log('S2 metrics.final:', JSON.stringify(m2.data.final), 'accum:', JSON.stringify(m2.data.accumulated));
  save('qa32_s2_metrics.json', JSON.stringify(m2.data, null, 1));

  const c2 = await api('/sessions/close', { method: 'POST', body: {
    declared_cash: 0, cash_delivered: 0, leftover_cash: 0, wage_withdrawal: true, notes: 'QA cierre sesion2 (deferred)',
  }});
  log('SESSION2-CLOSE', 'API', `status=${c2.status} ${JSON.stringify(c2.data).slice(0, 500)}`);
  save('qa33_s2_close.json', JSON.stringify(c2.data, null, 1));
  console.log('S2 wage_settlement:', JSON.stringify(c2.data.wage_settlement));

  // === UI SMOKE: Control de Efectivo carga sin crash ===
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await loginMch1(page);
  await page.goto('http://localhost:5173/cash-control', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const rootHtml = await page.evaluate(() => document.getElementById('root').innerHTML.length);
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 800));
  await page.screenshot({ path: 'D:/mch_crm_full/qa/qa34_cash_control_ui.png', fullPage: false });
  save('qa34_cash_control_ui.txt', 'root innerHTML len=' + rootHtml + '\npageerrors=' + JSON.stringify(errors) + '\n---\n' + bodyText);
  console.log('CASH-CONTROL UI rootLen:', rootHtml, 'errors:', errors.length);
  await browser.close();

  console.log('PID3 to cleanup:', pid3);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
