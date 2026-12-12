// QA-CAJA-02 — el ledger de Control de Efectivo debe sumar el mes calendario completo.
// Bug corregido: startIso/endIso se construian con toISOString() (UTC) contra fechas locales
// en texto, y eso dejaba fuera el dia 1 y colaba filas del mes siguiente.
// Requiere sandbox (PORT=3103, DB copiada) + usuario qa_caja. Nunca produccion.
import assert from 'node:assert/strict';

assert.equal(process.env.MCH_QA_SANDBOX, '1', 'Solo con base sandbox aislada');
const BASE = process.env.MCH_QA_BASE || 'http://127.0.0.1:3103';
let token = null;

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const login = await call('POST', '/api/login', { username: 'qa_caja', pin: '4321', deviceId: 'qa-dev' });
assert.equal(login.status, 200, JSON.stringify(login.data));
token = login.data?.token;
assert.ok(token, 'sin token');

// Noviembre 2026: verdad en la base = 27 ventas / 1.369.650 en efectivo+mixto efectivo.
const nov = await call('GET', '/api/cash-control/ledger?period=2026-11&bag=mn');
assert.equal(nov.status, 200, JSON.stringify(nov.data));

const lineas = nov.data?.lines || [];
const ventas = lineas.filter((l) => l.type === 'venta');
const totalVentasMn = Math.round(ventas.reduce((a, l) => a + Number(l.amount || 0), 0) * 100) / 100;
const diasVenta = ventas.map((l) => String(l.date).slice(0, 10));

const esperadoMn = 1369650;
const resultados = {
  lineas: lineas.length,
  dias_con_venta: ventas.length,
  total_ventas_mn: totalVentasMn,
  esperado_mn: esperadoMn,
  incluye_dia_1: diasVenta.includes('2026-11-01'),
  cuela_diciembre: diasVenta.some((d) => d >= '2026-12-01'),
  primer_dia: diasVenta[0],
  ultimo_dia: diasVenta[diasVenta.length - 1],
};

assert.ok(resultados.incluye_dia_1, 'falta el dia 1 de noviembre: ' + JSON.stringify(resultados));
assert.equal(resultados.cuela_diciembre, false, 'se colo una venta de diciembre: ' + JSON.stringify(resultados));
assert.equal(totalVentasMn, esperadoMn, 'total MN no coincide: ' + JSON.stringify(resultados));

// Mes sin movimientos (comprobado previamente en SQLite): debe responder 200 y cero.
const empty = await call('GET', '/api/cash-control/ledger?period=2027-02&bag=mn');
assert.equal(empty.status, 200, JSON.stringify(empty.data));
const emptyVentas = (empty.data?.lines || []).filter((l) => l.type === 'venta');
assert.equal(emptyVentas.length, 0, '2027-02 no debe tener ventas: ' + JSON.stringify(emptyVentas));

// Formato invalido se rechaza (la regex exige YYYY-MM).
const bad = await call('GET', '/api/cash-control/ledger?period=noviembre&bag=mn');
assert.equal(bad.status, 400, JSON.stringify(bad.data));

console.log(JSON.stringify({ ok: true, resultados }, null, 2));
