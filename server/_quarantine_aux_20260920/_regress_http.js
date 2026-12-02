// Regresion HTTP post-correcciones: E1, E2, E4 + smoke.
const Database = require('better-sqlite3');
const db = new Database('C:/Users/Yoe_Laptop/AppData/Local/Temp/crm_qa/inventory_qa.db');
const T = u => db.prepare("SELECT session_token FROM users WHERE username=?").get(u).session_token;
const BASE = 'http://127.0.0.1:3102';
async function req(method, path, body, token, form) {
  const h = {};
  if (token) h['Authorization'] = 'Bearer ' + token;
  let b;
  if (form) { b = form; } // FormData nativo
  else if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(BASE + path, { method, headers: h, body: b });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch (_) { j = t.slice(0, 120); }
  return { status: r.status, j };
}
(async () => {
  const tA = T('qa_admin'), tS = T('qa_seller'), tO = T('qa_owner');
  const out = [];
  const chk = (name, cond) => { out.push((cond ? 'OK  ' : 'FAIL') + ' ' + name); };
  let r;
  // E1
  r = await req('PUT', '/api/settings', { E1B: 1 }); chk('E1 anon PUT /api/settings -> 401', r.status === 401);
  r = await req('GET', '/api/health'); chk('E1 anon /api/health -> 200', r.status === 200);
  // E2
  r = await req('GET', '/api/users'); chk('E2 anon GET /api/users -> 401', r.status === 401);
  r = await req('GET', '/api/users', null, tS); chk('E2 seller GET /api/users -> 403', r.status === 403);
  r = await req('GET', '/api/users', null, tA);
  chk('E2 admin GET /api/users -> 200 sin pin', r.status === 200 && Array.isArray(r.j) && !r.j.some(u => 'pin' in u));
  // E4: PUT con quantity -> 400
  const prod = db.prepare("SELECT id FROM products LIMIT 1").get().id;
  const fd = new FormData(); fd.append('name', 'QA-NOMBRE');
  r = await req('PUT', '/api/products/' + prod, null, tA, fd);
  chk('E4 PUT sin quantity -> 200', r.status === 200);
  const fd2 = new FormData(); fd2.append('quantity', '5');
  r = await req('PUT', '/api/products/' + prod, null, tA, fd2);
  chk('E4 PUT con quantity -> 400', r.status === 400);
  // error-2: BANKER_THRESHOLD persistido en QA (seed corre al arrancar)
  const th = db.prepare("SELECT value FROM settings WHERE key='BANKER_THRESHOLD'").get();
  chk('error-2 BANKER_THRESHOLD en settings QA', !!th);
  r = await req('GET', '/api/banker/summary', null, tA);
  chk('banker summary 200 con threshold', r.status === 200 && r.j.threshold !== undefined);
  // smoke
  r = await req('GET', '/api/products?limit=1', null, tS); chk('smoke seller GET /api/products -> 200', r.status === 200);
  console.log(out.join('\n'));
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
