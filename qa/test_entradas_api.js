// Test E2E de /api/entry-docs (servidor de prueba en :3999)
const BASE = 'http://localhost:3999';
const j = async (method, url, body) => {
  const r = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) };
};

const PID = 1, INV = 'alm_mr';

(async () => {
  let r = await j('GET', '/api/entry-docs');
  console.log('1. GET lista:', r.status, 'cant:', r.data.length);

  // Crear entrada CRM que suma stock (para probar validación usamos una con product_id)
  r = await j('POST', '/api/entry-docs', {
    name: 'Entrada Test CRM', doc_date: '2026-09-13', notes: 'test',
    inventory_id: INV,
    items: [{ product_id: PID, name: 'Prod Test Entradas', quantity: 15, cost_mx: 10, sale_price_manual: 30 }]
  });
  const docId = r.data.id;
  console.log('2. POST entrada:', r.status, 'id:', docId);

  // Stock inicial: 15 (setup) + 15 (entrada) = 30
  const stockBefore = (await j('GET', '/api/products')).data.find(x => x.id === PID);
  console.log('3. stock tras entrada (esperado 30):', JSON.stringify(stockBefore.inventory));

  // Intentar reducir a 5 con vendido=10 → 400
  const items = (await j('GET', `/api/entry-docs/${docId}`)).data.items;
  r = await j('PUT', `/api/entry-docs/${docId}/items`, {
    items: [{ ...items[0], quantity: 5 }]
  });
  console.log('4. reducir a 5 (vendido 10) → esperado 400:', r.status, (r.data.error || '').slice(0, 120));

  // Reducir a 12 → OK, stock baja de 30 a 27
  r = await j('PUT', `/api/entry-docs/${docId}/items`, {
    items: [{ ...items[0], quantity: 12 }]
  });
  console.log('5. reducir a 12 → esperado 200:', r.status);
  const stockAfter = (await j('GET', '/api/products')).data.find(x => x.id === PID);
  console.log('6. stock tras reducir (esperado 27):', JSON.stringify(stockAfter.inventory));

  // Agregar ítem nuevo vía PUT (suma stock)
  r = await j('PUT', `/api/entry-docs/${docId}/items`, {
    items: [ { ...items[0], quantity: 12 }, { product_id: PID, name: 'Prod Test Entradas', quantity: 8 } ]
  });
  console.log('7. agregar ítem +8 → esperado 200:', r.status);
  const stock3 = (await j('GET', '/api/products')).data.find(x => x.id === PID);
  console.log('8. stock (esperado 35):', JSON.stringify(stock3.inventory));

  // Borrar el ítem nuevo → stock vuelve a 27
  const items2 = (await j('GET', `/api/entry-docs/${docId}`)).data.items;
  r = await j('PUT', `/api/entry-docs/${docId}/items`, { items: [ items2[0] ] });
  const stock4 = (await j('GET', '/api/products')).data.find(x => x.id === PID);
  console.log('9. quitar ítem → stock (esperado 27):', JSON.stringify(stock4.inventory));

  // PATCH encabezado
  r = await j('PATCH', `/api/entry-docs/${docId}`, { name: 'Entrada Test Renombrada', notes: 'editada' });
  console.log('10. PATCH header:', r.status, r.data.name);

  // DELETE
  r = await j('DELETE', `/api/entry-docs/${docId}`);
  console.log('11. DELETE:', r.status);

  // Detalle 404 tras borrar
  r = await j('GET', `/api/entry-docs/${docId}`);
  console.log('12. GET borrado → esperado 404:', r.status);

  console.log('DONE');
})().catch(e => { console.error('TEST ERROR:', e); process.exit(1); });
