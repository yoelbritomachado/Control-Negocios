// Test E2E de /api/entry-docs (servidor de prueba en :3999)
// El producto de prueba y el inventario se detectan dinámicamente.
const BASE = 'http://localhost:3999';
const j = async (method, url, body) => {
  const r = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) };
};

(async () => {
  // Detectar producto e inventario de prueba creados por setup_test_entradas2.js
  const prods = await j('GET', '/api/products?search=Prod%20Test%20Entradas');
  const prod = (Array.isArray(prods.data) ? prods.data : []).find(p => p.name === 'Prod Test Entradas');
  if (!prod) { console.error('FALTA setup: correr node setup_test_entradas2.js primero'); process.exit(1); }
  const PID = prod.id;
  const invs = await j('GET', '/api/inventories');
  const INV = (invs.data.find(i => i.type === 'warehouse') || invs.data[0]).id;
  console.log(`0. setup: producto=${PID} inventario=${INV}`);

  let r = await j('GET', '/api/entry-docs');
  console.log('1. GET lista:', r.status, 'cant:', r.data.length);

  r = await j('POST', '/api/entry-docs', {
    name: 'Entrada Test CRM', doc_date: '2026-09-13', notes: 'test',
    inventory_id: INV,
    items: [{ product_id: PID, name: 'Prod Test Entradas', quantity: 15, cost_mx: 10, sale_price_manual: 30 }]
  });
  const docId = r.data && r.data.id;
  if (r.status !== 201) { console.error('2. POST falló:', r.status, JSON.stringify(r.data)); process.exit(1); }
  console.log('2. POST entrada:', r.status, 'id:', docId);

  const invKey = INV;
  const stockOf = async () => {
    const ps = await j('GET', '/api/products');
    const p = (Array.isArray(ps.data) ? ps.data : []).find(x => x.id === PID);
    return p && p.inventory ? (p.inventory[invKey] ?? Object.values(p.inventory)[0]) : null;
  };

  console.log('3. stock tras entrada (esperado 30):', await stockOf());

  const items = (await j('GET', `/api/entry-docs/${docId}`)).data.items;
  r = await j('PUT', `/api/entry-docs/${docId}/items`, {
    items: [{ ...items[0], quantity: 5 }]
  });
  console.log('4. reducir a 5 (vendido 10) → esperado 400:', r.status, (r.data.error || '').slice(0, 120));

  r = await j('PUT', `/api/entry-docs/${docId}/items`, {
    items: [{ ...items[0], quantity: 12 }]
  });
  console.log('5. reducir a 12 → esperado 200:', r.status);
  console.log('6. stock tras reducir (esperado 27):', await stockOf());

  r = await j('PUT', `/api/entry-docs/${docId}/items`, {
    items: [ { ...items[0], quantity: 12 }, { product_id: PID, name: 'Prod Test Entradas', quantity: 8 } ]
  });
  console.log('7. agregar ítem +8 → esperado 200:', r.status);
  console.log('8. stock (esperado 35):', await stockOf());

  const items2 = (await j('GET', `/api/entry-docs/${docId}`)).data.items;
  r = await j('PUT', `/api/entry-docs/${docId}/items`, { items: [ items2[0] ] });
  console.log('9. quitar ítem → stock (esperado 27):', await stockOf());

  r = await j('PATCH', `/api/entry-docs/${docId}`, { name: 'Entrada Test Renombrada', notes: 'editada' });
  console.log('10. PATCH header:', r.status, r.data && r.data.name);

  r = await j('DELETE', `/api/entry-docs/${docId}`);
  console.log('11. DELETE:', r.status);

  r = await j('GET', `/api/entry-docs/${docId}`);
  console.log('12. GET borrado → esperado 404:', r.status);

  console.log('DONE');
})().catch(e => { console.error('TEST ERROR:', e); process.exit(1); });
