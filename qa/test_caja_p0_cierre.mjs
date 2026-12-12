// QA-CAJA-03 — P0 de la revisión del auditor sobre el cierre de caja:
//  1. un gasto mixto con porciones negativas no puede aumentar el efectivo;
//  2. cash_delivered no puede superar el efectivo real de la sesión;
//  3. el remanente declarado no puede romper el cuadre cuando el redondeo ajusta la entrega;
//  4. la respuesta, el asiento y la base de datos dicen lo mismo.
// Requiere sandbox (DB copiada) + usuario qa_caja. Nunca producción.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

assert.equal(process.env.MCH_QA_SANDBOX, '1', 'Solo con base sandbox aislada');
const BASE = process.env.MCH_QA_BASE || 'http://127.0.0.1:3102';
const DB_PATH = process.env.MCH_QA_DB;
assert.ok(DB_PATH, 'Falta MCH_QA_DB (ruta de la base sandbox) para verificar la persistencia');

const require = createRequire(import.meta.url);
// Ruta relativa al repo: la prueba debe poder correr en cualquier clon.
const Database = require(new URL('../server/node_modules/better-sqlite3', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const readDb = new Database(DB_PATH, { readonly: true });
const sesion = (id) => readDb.prepare('SELECT cash_delivered, rounded_cash, leftover_cash, wage_settled, wage_amount, wage_payment_id, notes FROM sales_sessions WHERE id = ?').get(id);
const sesionNotas = (id) => readDb.prepare('SELECT notes FROM sales_sessions WHERE id = ?').get(id);
const pagosDeSesion = (id) => readDb.prepare('SELECT id, amount, status, source, session_id FROM wage_payments WHERE session_id = ? ORDER BY id').all(id);
const asientosDb = (id) => readDb.prepare("SELECT currency, amount, source FROM cash_deliveries WHERE session_id = ?").all(String(id));
const PRODUCT_ID = Number(process.env.MCH_QA_PRODUCT);
assert.ok(PRODUCT_ID > 0, 'Falta MCH_QA_PRODUCT (id del producto de pruebas que imprime sandbox_bootstrap.mjs)');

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

const out = { casos: {} };
const cuadre = (r) => {
  const a = r.arqueo || {};
  return Math.round(((a.cash_delivered || 0) + (a.wage_settled || 0) + (a.leftover_cash || 0)) * 100) / 100;
};

async function abrirYCerrar(nombre, initial, body) {
  const open = await call('POST', '/api/sessions/open', { initial_cash: initial });
  assert.equal(open.status, 200, `${nombre}: apertura ${JSON.stringify(open.data)}`);
  const id = open.data?.sessionId;
  const close = await call('POST', '/api/sessions/close', body);
  assert.equal(close.status, 200, `${nombre}: ${JSON.stringify(close.data)}`);
  const fila = sesion(id);
  const asientosFilas = asientosDb(id);
  const caso = {
    pedido: body,
    efectivo: close.data?.arqueo?.calculated_cash,
    entregado: close.data?.arqueo?.cash_delivered,
    salario: close.data?.arqueo?.wage_settled,
    remanente: close.data?.arqueo?.leftover_cash,
    asientos: close.data?.business_settlement?.deliveries || [],
    db: fila,
  };
  out.casos[nombre] = caso;
  assert.equal(cuadre(close.data), caso.efectivo, `${nombre}: no cuadra (${cuadre(close.data)} != ${caso.efectivo})`);
  assert.equal(fila.cash_delivered, fila.rounded_cash, `${nombre}: en la DB cash_delivered != rounded_cash`);
  assert.equal(fila.cash_delivered, caso.entregado, `${nombre}: DB != respuesta en entregado`);
  assert.equal(fila.leftover_cash, caso.remanente, `${nombre}: DB != respuesta en remanente`);
  if (fila.cash_delivered > 0) {
    assert.equal(caso.asientos[0]?.amount, fila.cash_delivered, `${nombre}: asiento != entregado`);
    // Verificación directa en base: el asiento persistido no puede superar el efectivo real.
    assert.equal(asientosFilas.length, 1, `${nombre}: debe haber un asiento en cash_deliveries`);
    assert.equal(asientosFilas[0].amount, fila.cash_delivered, `${nombre}: cash_deliveries != sesión`);
    assert.ok(asientosFilas[0].amount <= caso.efectivo, `${nombre}: el asiento supera el efectivo real`);
  } else {
    assert.deepEqual(caso.asientos, [], `${nombre}: no debe haber asiento con entrega 0`);
    assert.equal(asientosFilas.length, 0, `${nombre}: no debe haber fila en cash_deliveries`);
  }
  return caso;
}

// --- Caso 1: gasto mixto con efectivo negativo (se rechaza y no mueve el efectivo) ---
const open1 = await call('POST', '/api/sessions/open', { initial_cash: 2000 });
assert.equal(open1.status, 200, JSON.stringify(open1.data));
const badExp = await call('POST', '/api/expenses', {
  type: 'other', amount: 300, description: 'QA mixto negativo',
  payment_method: 'mixed', amount_cash: -100, amount_transfer: 400,
});
out.gasto_mixto_negativo = { status: badExp.status, error: badExp.data?.error };
assert.equal(badExp.status, 400, 'debió rechazar porciones negativas: ' + JSON.stringify(badExp.data));
const avail1 = await call('GET', '/api/sessions/available-cash');
out.efectivo_tras_intento = avail1.data?.available;
assert.equal(avail1.data?.available, 2000, 'el efectivo no debe subir con el intento fallido');
// libero el turno cerrando sin entregar nada
const close1 = await call('POST', '/api/sessions/close', { cash_delivered: 0 });
assert.equal(close1.status, 200, JSON.stringify(close1.data));

// --- Caso 2: pide entregar más que el efectivo real ---
const c2 = await abrirYCerrar('exceso_10000_sobre_2000', 2000, { cash_delivered: 10000, declared_cash: 2000 });
assert.equal(c2.entregado, 2000);
assert.equal(c2.remanente, 0);
assert.equal(c2.asientos.length, 1);

// --- Caso 3: remanente declarado + redondeo (contraejemplo del auditor: 240 con remanente 100) ---
const c3 = await abrirYCerrar('remanente_100_sobre_240', 240, { leftover_cash: 100 });
assert.equal(c3.entregado, 100, 'la entrega redondea a 100');
assert.equal(c3.remanente, 140, 'los 40 del redondeo quedan en el cajón, no desaparecen');

// --- Caso 4: remanente que consume casi todo el efectivo ---
const c4 = await abrirYCerrar('remanente_1900_sobre_2000', 2000, { leftover_cash: 1900 });
assert.equal(c4.entregado, 100);
assert.ok(c4.remanente <= 2000);

// --- Caso 5: entrega pequeña que el redondeo deja en cero ---
const c5 = await abrirYCerrar('entrega_40_redondea_0', 40, { cash_delivered: 40 });
assert.equal(c5.entregado, 0);
assert.equal(c5.remanente, 40);
assert.deepEqual(c5.asientos, []);

// --- Caso 6: redondeo que excedería el efectivo real (contraejemplo del auditor: 60) ---
const c6 = await abrirYCerrar('redondeo_60_no_asienta_100', 60, { cash_delivered: 60 });
assert.equal(c6.entregado, 60, `el auditor exige el importe exacto (entregó ${c6.entregado})`);
assert.equal(c6.remanente, 0, 'sin remanente cuando se entrega todo');
assert.equal(Math.round((c6.entregado + c6.remanente) * 100) / 100, 60, 'la suma debe ser 60');

// --- Caso 7: validación monetaria (no finitos, negativos, malformados) ---
const open7 = await call('POST', '/api/sessions/open', { initial_cash: 500 });
assert.equal(open7.status, 200, JSON.stringify(open7.data));
for (const [campo, valor] of [['declared_cash', 'abc'], ['cash_delivered', -10], ['leftover_cash', 'Infinity'], ['declared_cash', {}]]) {
  const bad = await call('POST', '/api/sessions/close', { [campo]: valor });
  out.validacion = out.validacion || [];
  out.validacion.push({ campo, valor: String(valor), status: bad.status, error: bad.data?.error });
  assert.equal(bad.status, 400, `${campo}=${String(valor)} debió rechazarse: ${JSON.stringify(bad.data)}`);
}
// La sesión sigue abierta (no hubo escritura) y su efectivo no cambió.
const avail7 = await call('GET', '/api/sessions/available-cash');
assert.equal(avail7.data?.available, 500, 'un cierre rechazado no puede mover la caja');
const close7 = await call('POST', '/api/sessions/close', { cash_delivered: 0 });
assert.equal(close7.status, 200, JSON.stringify(close7.data));

// --- Caso 8: efectivo negativo se bloquea y, si se registra, queda explícito ---
const open8 = await call('POST', '/api/sessions/open', { initial_cash: 100 });
assert.equal(open8.status, 200, JSON.stringify(open8.data));
const exp8 = await call('POST', '/api/expenses', { type: 'other', amount: 160, description: 'QA déficit', payment_method: 'cash' });
assert.equal(exp8.status, 200, JSON.stringify(exp8.data));
const neg = await call('POST', '/api/sessions/close', { cash_delivered: 0 });
out.deficit_bloqueado = { status: neg.status, data: neg.data };
assert.equal(neg.status, 409, `el cierre con efectivo negativo debe bloquearse: ${JSON.stringify(neg.data)}`);
assert.equal(neg.data?.deficit, 60, 'el déficit reportado debe ser 60');
const negOk = await call('POST', '/api/sessions/close', { cash_delivered: 0, register_deficit: true });
assert.equal(negOk.status, 200, JSON.stringify(negOk.data));
assert.equal(negOk.data?.arqueo?.deficit, 60);
assert.match(String(sesionNotas(open8.data?.sessionId)?.notes || ''), /Déficit de caja registrado: \$60\.00/, 'el déficit debe quedar en las notas');

// --- Caso 9: liquidación salarial REAL (venta por API + wage_withdrawal) ---
const open9 = await call('POST', '/api/sessions/open', { initial_cash: 0 });
assert.equal(open9.status, 200, JSON.stringify(open9.data));
const sale9 = await call('POST', '/api/sales', {
  items: [{ product_id: PRODUCT_ID, quantity: 2, price: 2500 }],
  total: 5000, paymentMethod: 'cash', cashAmount: 5000, amountReceived: 5000, change: 0,
});
assert.equal(sale9.status, 200, JSON.stringify(sale9.data));
const close9 = await call('POST', '/api/sessions/close', { wage_withdrawal: true });
assert.equal(close9.status, 200, JSON.stringify(close9.data));
const session9 = sesion(open9.data?.sessionId);
const pagos9 = pagosDeSesion(open9.data?.sessionId);
out.salario_real = { arqueo: close9.data?.arqueo, db: session9, wage_payments: pagos9 };
assert.equal(session9.wage_amount, 100, 'salario = 5% de 2.000 de ganancia');
assert.equal(session9.wage_settled, 100, 'se liquida el salario completo desde el efectivo');
assert.equal(close9.data?.arqueo?.wage_settled, 100);
assert.equal(pagos9.length, 1, 'debe existir un pago de salario');
assert.equal(pagos9[0].amount, 100);
assert.equal(pagos9[0].status, 'paid');
assert.equal(pagos9[0].source, 'session_close');
assert.equal(session9.wage_payment_id, pagos9[0].id);
assert.equal(cuadre(close9.data), close9.data?.arqueo?.calculated_cash, 'salario + entrega + remanente = efectivo');
assert.equal(close9.data?.arqueo?.cash_delivered, 4900, 'entrega = 5.000 − 100 de salario');

// --- Caso 10: /api/wages/request no acepta montos arbitrarios ---
const open10 = await call('POST', '/api/sessions/open', { initial_cash: 0 });
assert.equal(open10.status, 200, JSON.stringify(open10.data));
const sale10 = await call('POST', '/api/sales', {
  items: [{ product_id: PRODUCT_ID, quantity: 2, price: 2500 }],
  total: 5000, paymentMethod: 'cash', cashAmount: 5000, amountReceived: 5000, change: 0,
});
assert.equal(sale10.status, 200, JSON.stringify(sale10.data));
const close10 = await call('POST', '/api/sessions/close', { cash_delivered: 0 });
assert.equal(close10.status, 200, JSON.stringify(close10.data));
const arbitrary = await call('POST', '/api/wages/request', { session_id: open10.data?.sessionId, amount: 999999 });
out.salario_arbitrario = { status: arbitrary.status, data: arbitrary.data };
assert.equal(arbitrary.status, 400, 'un monto mayor al salario debe rechazarse');
const legit = await call('POST', '/api/wages/request', { session_id: open10.data?.sessionId });
assert.equal(legit.status, 200, JSON.stringify(legit.data));
assert.equal(legit.data?.amount, 100, 'el monto lo calcula el servidor (salario pendiente exacto)');
const pagos10 = pagosDeSesion(open10.data?.sessionId);
assert.equal(pagos10[0]?.amount, 100);
assert.equal(pagos10[0]?.status, 'pending');

// --- Caso 11: atomicidad REAL — si la transacción falla, no queda ningún pago suelto ---
// El auditor pidió probar el rollback, no solo afirmarlo. Se fuerza el fallo con un trigger
// sobre cash_deliveries (que se inserta DESPUÉS de los pagos de salario dentro de la misma
// transacción): si el cierre no fuera atómico, el salario quedaría pagado sin cierre.
const rwDb = new Database(DB_PATH);
const open11 = await call('POST', '/api/sessions/open', { initial_cash: 0 });
assert.equal(open11.status, 200, JSON.stringify(open11.data));
const sale11 = await call('POST', '/api/sales', {
  items: [{ product_id: PRODUCT_ID, quantity: 2, price: 2500 }],
  total: 5000, paymentMethod: 'cash', cashAmount: 5000, amountReceived: 5000, change: 0,
});
assert.equal(sale11.status, 200, JSON.stringify(sale11.data));
rwDb.exec("CREATE TRIGGER qa_forced_rollback BEFORE INSERT ON cash_deliveries BEGIN SELECT RAISE(ABORT, 'QA forced rollback'); END");
let rollbackStatus = 0;
let rollbackError = null;
try {
  const failed = await call('POST', '/api/sessions/close', { wage_withdrawal: true, cash_delivered: 5000 });
  rollbackStatus = failed.status;
  rollbackError = failed.data?.error || null;
} finally {
  rwDb.exec('DROP TRIGGER IF EXISTS qa_forced_rollback');
}
const estadoTrasFallo = readDb.prepare("SELECT status, wage_settled, cash_delivered, wage_payment_id FROM sales_sessions WHERE id = ?").get(open11.data?.sessionId);
const pagosTrasFallo = pagosDeSesion(open11.data?.sessionId);
const asientosTrasFallo = asientosDb(open11.data?.sessionId);
out.rollback = { status: rollbackStatus, error: rollbackError, sesion: estadoTrasFallo, pagos: pagosTrasFallo, asientos: asientosTrasFallo };
assert.ok(rollbackStatus >= 400, `el cierre debía fallar con el trigger activo (status ${rollbackStatus})`);
assert.equal(estadoTrasFallo.status, 'open', 'la sesión debe seguir abierta tras el fallo');
assert.equal(estadoTrasFallo.wage_settled || 0, 0, 'no puede quedar salario liquidado tras el rollback');
assert.equal(pagosTrasFallo.length, 0, 'no puede quedar ningún wage_payment tras el rollback');
assert.equal(asientosTrasFallo.length, 0, 'no puede quedar asiento de entrega tras el rollback');
// Retirado el trigger, el mismo cierre funciona y liquida el salario una sola vez.
const close11 = await call('POST', '/api/sessions/close', { wage_withdrawal: true, cash_delivered: 5000 });
assert.equal(close11.status, 200, JSON.stringify(close11.data));
const sesion11 = sesion(open11.data?.sessionId);
assert.equal(sesion11.wage_settled, 100);
assert.equal(pagosDeSesion(open11.data?.sessionId).length, 1);

// --- Caso 12: la deuda salarial diferida NO se puede reclamar dos veces ---
// Escenario del auditor: una sesión previa queda impaga y una sesión nueva no alcanza a
// cubrirla. Antes el diferido se creaba como un pago atado a la sesión nueva mientras la
// vieja seguía sin vínculo: la misma deuda aparecía dos veces.
const openA = await call('POST', '/api/sessions/open', { initial_cash: 0 });
assert.equal(openA.status, 200, JSON.stringify(openA.data));
const saleA = await call('POST', '/api/sales', {
  items: [{ product_id: PRODUCT_ID, quantity: 2, price: 2500 }],
  total: 5000, paymentMethod: 'cash', cashAmount: 5000, amountReceived: 5000, change: 0,
});
assert.equal(saleA.status, 200, JSON.stringify(saleA.data));
const closeA = await call('POST', '/api/sessions/close', { cash_delivered: 5000 });
assert.equal(closeA.status, 200, JSON.stringify(closeA.data));
assert.equal(sesion(openA.data?.sessionId).wage_payment_id, null, 'sesión A queda impaga');

const openB = await call('POST', '/api/sessions/open', { initial_cash: 0 });
assert.equal(openB.status, 200, JSON.stringify(openB.data));
const saleB = await call('POST', '/api/sales', {
  items: [{ product_id: PRODUCT_ID, quantity: 1, price: 2500 }],
  total: 2500, paymentMethod: 'cash', cashAmount: 2500, amountReceived: 2500, change: 0,
});
assert.equal(saleB.status, 200, JSON.stringify(saleB.data));
// Se vacía la caja con un gasto: no alcanza para liquidar ni la deuda previa ni la propia.
const expB = await call('POST', '/api/expenses', { type: 'other', amount: 2500, description: 'QA diferido', payment_method: 'cash' });
assert.equal(expB.status, 200, JSON.stringify(expB.data));
const closeB = await call('POST', '/api/sessions/close', { wage_withdrawal: true, cash_delivered: 0 });
assert.equal(closeB.status, 200, JSON.stringify(closeB.data));
const pagosA = pagosDeSesion(openA.data?.sessionId);
const pagosB = pagosDeSesion(openB.data?.sessionId);
const pendientes = readDb.prepare("SELECT id, session_id, amount, status FROM wage_payments WHERE session_id IN (?, ?) ORDER BY id")
  .all(openA.data?.sessionId, openB.data?.sessionId);
out.diferido = { arqueo: closeB.data?.arqueo, pagosA, pagosB, pendientes };
assert.equal(pagosA.length, 1, 'la sesión A debe tener UN pago (diferido), no cero');
assert.equal(pagosA[0].amount, 100, 'el diferido conserva el salario de su sesión de origen');
assert.equal(pagosA[0].status, 'pending');
assert.equal(sesion(openA.data?.sessionId).wage_payment_id, pagosA[0].id, 'la sesión A queda ligada a su deuda');
assert.equal(pagosB.length, 1, 'la sesión B tiene su propio diferido');
assert.equal(pagosB[0].amount, 50, 'salario de B = 5% de 1.000');
assert.equal(closeB.data?.arqueo?.wage_deferred, 150, 'diferido total = 100 + 50');
const totalPendiente = pendientes.reduce((a, p) => a + p.amount, 0);
assert.equal(totalPendiente, 150, `la deuda no puede duplicarse (suma ${totalPendiente})`);
// Y la sesión A ya no se puede volver a solicitar.
const doble = await call('POST', '/api/wages/request', { session_id: openA.data?.sessionId });
out.doble_reclamo = { status: doble.status, data: doble.data };
assert.equal(doble.status, 400, 'la deuda diferida no se puede reclamar dos veces');

rwDb.close();
readDb.close();
console.log(JSON.stringify({ ok: true, resultados: out }, null, 2));
