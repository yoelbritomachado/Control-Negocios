// QA E2E — escenario 6b: bolsas USD/EUR vía compras de divisas (sesión 3) + smoke UI WiFi/Medianoche/Notificaciones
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

  // === SESIÓN 3 con fondo $1000 + venta efectivo + compras de divisas USD y EUR ===
  await api('/sessions/open', { method: 'POST', body: { initial_cash: 1000, inventory_id: 'mch1' } });
  const st = await api('/sessions/status');
  const sess3 = st.data.session?.id ?? st.data.id;
  console.log('SESION 3:', sess3);

  const prod = await api('/products', { method: 'POST', body: { name: 'tmp_qa_prod_v4', code: 'tmp_qa_004', inventory_id: 'mch1', quantity: 50, cost_mx: 100, sale_price_manual: 400 } });
  const pid4 = prod.data.id;
  const s = await api('/sales', { method: 'POST', body: {
    items: [{ id: pid4, quantity: 2, price: 400, cost: 100, name: 'tmp_qa_prod_v4' }],
    paymentMethod: 'cash', total: 800, cashAmount: 800, transferAmount: 0,
  }});
  console.log('SALE S3:', s.status);

  // Compra divisas USD (1 USD @ 550 MN = 550) + EUR (1 EUR @ 590 = 590)
  const cp1 = await api('/currency-purchase', { method: 'POST', body: { currency: 'USD', amount_divisas: 1, cost_per_divisa: 550, payment_method: 'cash' } });
  log('CURRENCY-USD', 'API', `status=${cp1.status} ${JSON.stringify(cp1.data).slice(0, 200)}`);
  save('qa35_currency_usd.json', JSON.stringify(cp1.data, null, 1));
  const cp2 = await api('/currency-purchase', { method: 'POST', body: { currency: 'EUR', amount_divisas: 1, cost_per_divisa: 590, payment_method: 'cash' } });
  log('CURRENCY-EUR', 'API', `status=${cp2.status} ${JSON.stringify(cp2.data).slice(0, 200)}`);
  save('qa36_currency_eur.json', JSON.stringify(cp2.data, null, 1));

  const cc = await api('/cash-control');
  save('qa37_cashcontrol_full.json', JSON.stringify(cc.data, null, 1));
  console.log('BAGS despues de compras:', JSON.stringify({ mn: cc.data.bags?.mn?.saldo, usd: cc.data.bags?.usd?.saldo, eur: cc.data.bags?.eur?.saldo, transfer: cc.data.bags?.transfer?.saldo }));

  // === UI SMOKE ===
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await loginMch1(page);

  // --- WiFi indicador ---
  await page.goto('http://localhost:5173/pos', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const onlineText = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('*')).find(e => e.offsetParent && /Conectado|Sin conexión/.test(e.textContent) && e.children.length === 0);
    return el ? el.textContent.trim() : 'NOT_FOUND';
  });
  await page.evaluate(() => { navigator.onLine === true && window.dispatchEvent(new Event('offline')); });
  await page.waitForTimeout(800);
  const offlineText = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('*')).find(e => e.offsetParent && /Conectado|Sin conexión/.test(e.textContent) && e.children.length === 0);
    return el ? el.textContent.trim() : 'NOT_FOUND';
  });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(500);
  const backText = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('*')).find(e => e.offsetParent && /Conectado|Sin conexión/.test(e.textContent) && e.children.length === 0);
    return el ? el.textContent.trim() : 'NOT_FOUND';
  });
  log('WIFI', 'UI', `online=${onlineText} offline=${offlineText} back=${backText}`);
  save('qa40_wifi_states.txt', `online=${onlineText}\noffline=${offlineText}\nback=${backText}\nerrors=${JSON.stringify(errors)}`);
  await page.screenshot({ path: 'D:/mch_crm_full/qa/qa40_wifi_online.png' });

  // --- Medianoche (fuera de horario: no debe aparecer banner 00:00) ---
  const midnightText = await page.evaluate(() => document.body.innerText.includes('00:00') ? 'BANNER_Visible' : 'BANNER_NO_Visible');
  save('qa41_midnight.txt', `banner=${midnightText} (hora real del server: fuera de ventana 23:00-00:10, esperado NO visible)\nerrors=${JSON.stringify(errors)}`);
  console.log('MIDNIGHT:', midnightText);

  // --- Notificaciones deep linking ---
  await page.goto('http://localhost:5173/pos', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  // abrir panel de notificaciones (campana)
  const bellClicked = await page.evaluate(() => {
    const bell = document.querySelector('[class*="bell"], button[aria-label*="otif"], button svg[class*="bell"]');
    const candidates = Array.from(document.querySelectorAll('button')).filter(b => b.querySelector('svg'));
    // heuristic: buscar botón con badge numérico o title
    const badge = Array.from(document.querySelectorAll('*')).find(e => e.offsetParent && /^\d+\+?$/.test(e.textContent.trim()) && e.children.length === 0);
    if (badge) { badge.closest('button')?.click(); return 'clicked via badge'; }
    if (candidates.length) { return 'buttons=' + candidates.length; }
    return 'no candidates';
  });
  console.log('BELL:', bellClicked);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'D:/mch_crm_full/qa/qa42_notifications_panel.png' });
  const panelText = await page.evaluate(() => document.body.innerText.slice(0, 1500));
  save('qa42_notifications_panel.txt', panelText);

  // buscar notificación de compra de divisas o liquidación y hacer click (deep link)
  const deepLink = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('button, div[role=button], a')).filter(e => e.offsetParent && /Liquidaci|Divisas|divisas|salario/i.test(e.textContent) && e.textContent.length < 300);
    if (items.length) { items[0].click(); return 'clicked: ' + items[0].textContent.trim().slice(0, 100); }
    return 'no match';
  });
  console.log('DEEPLINK:', deepLink);
  await page.waitForTimeout(1500);
  const urlAfter = page.url();
  const afterText = await page.evaluate(() => document.body.innerText.slice(0, 500));
  await page.screenshot({ path: 'D:/mch_crm_full/qa/qa43_deeplink_after.png' });
  save('qa43_deeplink.txt', `clicked=${deepLink}\nurl_after=${urlAfter}\n---\n${afterText}\nerrors=${JSON.stringify(errors)}`);
  console.log('URL after deeplink:', urlAfter);

  // --- Control de Efectivo UI (ahora con bolsas activas) ---
  await page.goto('http://localhost:5173/cash-control', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  const ccText = await page.evaluate(() => document.body.innerText.slice(0, 2000));
  await page.screenshot({ path: 'D:/mch_crm_full/qa/qa44_cashcontrol_ui.png' });
  save('qa44_cashcontrol_ui.txt', ccText + '\nerrors=' + JSON.stringify(errors));
  console.log('CASHCONTROL UI len:', ccText.length, 'errors:', errors.length);

  await browser.close();
  console.log('SESION 3 ABIERTA id:', sess3, 'PID4:', pid4);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
