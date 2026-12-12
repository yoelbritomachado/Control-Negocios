// Verificacion funcional E1+E2 contra QA (puerto 3102). No imprime tokens.
const Database = require('better-sqlite3');
const db = new Database('C:/Users/Yoe_Laptop/AppData/Local/Temp/crm_qa/inventory_qa.db', { readonly: true });
const tok = (u) => db.prepare("SELECT session_token FROM users WHERE username=?").get(u).session_token;
const T = { owner: tok('qa_owner'), admin: tok('qa_admin'), seller: tok('qa_seller') };
const BASE = 'http://127.0.0.1:3102';
async function req(method, path, token, body) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h['Authorization'] = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text();
  return { status: r.status, body: txt };
}
(async () => {
  const out = [];
  // E1
  let r = await req('PUT', '/api/settings', null, { E1_PROBE2: 'x' });
  out.push(['E1 anon PUT /api/settings', r.status, r.status === 401 ? 'OK' : 'FAIL']);
  r = await req('GET', '/api/health');
  out.push(['E1 anon GET /api/health', r.status, r.status === 200 ? 'OK' : 'FAIL']);
  r = await req('PUT', '/api/settings', T.owner, { E1_PROBE2: 'x' });
  out.push(['E1 owner PUT /api/settings', r.status, r.status === 200 ? 'OK' : 'FAIL']);
  // E2
  r = await req('GET', '/api/users', null);
  out.push(['E2 anon GET /api/users', r.status, r.status === 401 ? 'OK' : 'FAIL']);
  r = await req('GET', '/api/users', T.seller);
  out.push(['E2 seller GET /api/users', r.status, r.status === 403 ? 'OK' : 'FAIL']);
  r = await req('GET', '/api/users', T.owner);
  const hasPin = /"pin"\s*:/.test(r.body);
  out.push(['E2 owner GET /api/users', r.status, r.status === 200 && !hasPin ? 'OK(sin pin)' : 'FAIL pin=' + hasPin]);
  r = await req('GET', '/api/users', T.admin);
  out.push(['E2 admin GET /api/users', r.status, r.status === 200 ? 'OK' : 'FAIL']);
  r = await req('GET', '/api/users/1', T.seller);
  out.push(['E2 seller GET /api/users/:id', r.status, r.status === 403 ? 'OK' : 'FAIL']);
  // Observacion: checkAdmin vs owner en POST /api/users
  r = await req('POST', '/api/users', T.owner, { username: 'qa_tmp_probe', pin: '0000', role: 'seller' });
  out.push(['OBS owner POST /api/users', r.status, 'informativo']);
  for (const [n, s, v] of out) console.log(n + ' -> ' + s + ' ' + v);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
