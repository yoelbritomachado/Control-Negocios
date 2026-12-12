// QA E2E — Control de Efectivo en su ruta real /control-efectivo + verificación bolsas en pantalla
const { launch, loginMch1, save, log } = require('./helpers.js');
const EXE = 'C:/Users/Yoe_Laptop/AppData/Local/ms-playwright/chromium-1228/chrome-win64/chrome.exe';
const { chromium } = require('C:/Users/Yoe_Laptop/AppData/Local/nvm/v24.16.0/node_modules/@playwright/mcp/node_modules/playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await loginMch1(page);
  await page.goto('http://localhost:5173/control-efectivo', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  const text = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: 'D:/mch_crm_full/qa/qa45_cashcontrol_ui.png', fullPage: true });
  const checks = {
    tiene_titulo: /Control de Efectivo/i.test(text),
    bolsa_MN: /MN/i.test(text) && /Bolsa|bolsa/i.test(text),
    bolsa_USD: /USD/i.test(text),
    bolsa_EUR: /EUR/i.test(text),
    bolsa_Transfer: /Transfer/i.test(text),
    conteo_fisico: /conteo|Conteo|físic|fisic/i.test(text),
  };
  save('qa45_cashcontrol_ui.txt', 'url=' + page.url() + '\nchecks=' + JSON.stringify(checks, null, 1) + '\nerrors=' + JSON.stringify(errors) + '\n---\n' + text.slice(0, 4000));
  console.log('CHECKS:', JSON.stringify(checks), 'errors:', errors.length, 'url:', page.url());
  console.log('BODY HEAD:', text.slice(0, 600));
  await browser.close();
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
