import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, CheckCircle2, ClipboardList, History, PackagePlus, Plus,
  RotateCcw, Save, Search, Trash2, Warehouse
} from 'lucide-react';
import {
  applyEntryDoc, archiveEntryDoc, createEntryDraft, createProduct, fetchEntryDoc,
  fetchEntryDocs, fetchProducts, resolveEntryDocItem, updateProduct
} from '../../api';
import ProductForm from '../ProductForm';
import DraftReviewPanel from './DraftReviewPanel';
import {
  DOC_STATUS_STYLE, entryDocStatus, entryErrorMessage,
  entryStatusLabel, isOpenEntryDoc, newEntryIdempotencyKey, todayIsoDate
} from './entryShared';

let lineSeq = 0;
const newLineKey = () => `ln-${Date.now()}-${++lineSeq}`;

export default function EntryRegistration({
  settings = {},
  companyId = '',
  inventoryId = '',
  warehouses = [],
  onCompanyChange,
  onInventoryChange,
  onLockChange,
  onSaved
}) {
  // Empresa y almacén destino NO se seleccionan acá: son props controladas por la
  // vista Productos, que muestra un único selector arriba como contexto de la entrada.
  const [header, setHeader] = useState({ name: '', doc_date: todayIsoDate(), notes: '' });
  const [products, setProducts] = useState([]);
  const [query, setQuery] = useState('');
  const [lines, setLines] = useState([]);
  // Línea manual (producto desconocido): se guarda como borrador pendiente.
  const [manual, setManual] = useState({ name: '', quantity: 1, cost_mx: '', sale_price_manual: '' });
  const [draftDoc, setDraftDoc] = useState(null);   // borrador persistido + items
  const [openDrafts, setOpenDrafts] = useState([]); // borradores abiertos de la empresa (sin huérfanos)
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [productModal, setProductModal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [resolvingId, setResolvingId] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Con un borrador abierto no se cambia de empresa/almacén: el documento ya está
  // persistido con su destino. Se avisa al contenedor para que bloquee sus selectores.
  const locked = Boolean(draftDoc);
  useEffect(() => {
    onLockChange?.(locked);
    return () => { onLockChange?.(false); };
  }, [locked, onLockChange]);

  useEffect(() => {
    if (!inventoryId) { setProducts([]); return; }
    let alive = true;
    fetchProducts('', inventoryId).then(data => alive && setProducts(Array.isArray(data) ? data : [])).catch(() => alive && setProducts([]));
    return () => { alive = false; };
  }, [inventoryId]);

  // Cola visible de borradores abiertos de la empresa activa: evita borradores huérfanos.
  const loadDrafts = useCallback(async () => {
    if (!companyId) { setOpenDrafts([]); return; }
    setDraftsLoading(true);
    try {
      const data = await fetchEntryDocs({ company_id: companyId });
      const list = Array.isArray(data) ? data : [];
      setOpenDrafts(list.filter(d => d.company_id != null && String(d.company_id) === String(companyId) && isOpenEntryDoc(d)));
    } catch (e) {
      setError(entryErrorMessage(e, 'No se pudieron cargar los borradores abiertos.'));
    } finally { setDraftsLoading(false); }
  }, [companyId]);

  useEffect(() => { loadDrafts(); }, [loadDrafts]);

  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return [];
    return products.filter(p => `${p.name || ''} ${p.code || ''}`.toLowerCase().includes(term)).slice(0, 8);
  }, [products, query]);

  const addLine = product => {
    setLines(prev => {
      const found = prev.find(line => line.product_id != null && String(line.product_id) === String(product.id));
      if (found) return prev.map(line => line._key === found._key ? { ...line, quantity: Number(line.quantity) + 1 } : line);
      return [...prev, {
        _key: newLineKey(),
        product_id: product.id,
        name: product.name,
        code: product.code,
        image: product.image || product.images?.[0]?.url || '',
        cost_mx: Number(product.cost_mx) || 0,
        sale_price_manual: Number(product.sale_price_manual) || 0,
        label_color: product.label_color || 'none',
        quantity: 1
      }];
    });
    setQuery('');
  };

  const addManualLine = () => {
    setError('');
    const name = manual.name.trim();
    if (!name) return setError('Escribí el nombre de la línea desconocida.');
    const qty = Number(manual.quantity);
    if (!Number.isFinite(qty) || qty <= 0) return setError('La cantidad de la línea debe ser mayor que cero.');
    setLines(prev => [...prev, {
      _key: newLineKey(),
      product_id: null,
      name,
      code: '',
      image: '',
      cost_mx: Number(manual.cost_mx) || 0,
      sale_price_manual: Number(manual.sale_price_manual) || 0,
      label_color: 'none',
      quantity: qty
    }]);
    setManual({ name: '', quantity: 1, cost_mx: '', sale_price_manual: '' });
  };

  const setQty = (key, value) => setLines(prev => prev.map(line => line._key === key ? { ...line, quantity: value } : line));
  const removeLine = key => setLines(prev => prev.filter(line => line._key !== key));

  const resetBuilder = () => {
    setLines([]);
    setManual({ name: '', quantity: 1, cost_mx: '', sale_price_manual: '' });
    setHeader({ name: '', doc_date: todayIsoDate(), notes: '' });
  };

  const saveProduct = async formData => {
    const editing = productModal?.product;
    if (editing) await updateProduct(editing.id, formData);
    else {
      if (inventoryId && !formData.has('inventory_id')) formData.append('inventory_id', inventoryId);
      await createProduct(formData);
    }
    const refreshed = await fetchProducts('', inventoryId);
    setProducts(Array.isArray(refreshed) ? refreshed : []);
    setProductModal(null);
  };

  // Paso 1: preparar el documento en borrador (nunca mueve stock). Las líneas sin
  // product_id quedan 'pending' y dejan el documento en pending_review.
  const prepareDraft = async () => {
    setError(''); setSuccess('');
    if (!companyId || !inventoryId) return setError('Elegí una empresa y un almacén destino. Los puntos de venta no son destinos válidos.');
    if (!header.name.trim()) return setError('Escribí el nombre de la entrada.');
    if (!lines.length) return setError('Agregá al menos un producto o una línea desconocida.');
    if (lines.some(line => !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0)) return setError('Todas las cantidades deben ser mayores que cero.');
    setSaving(true);
    try {
      const payload = {
        company_id: Number(companyId),
        inventory_id: inventoryId,
        name: header.name.trim(),
        doc_date: header.doc_date,
        notes: header.notes,
        idempotency_key: newEntryIdempotencyKey(),
        items: lines.map(line => ({
          product_id: line.product_id,
          name: line.name,
          quantity: Number(line.quantity),
          cost_mx: Number(line.cost_mx) || 0,
          sale_price_manual: Number(line.sale_price_manual) || 0,
          label_color: line.label_color || 'none',
          image: line.image || null
        }))
      };
      const doc = await createEntryDraft(payload);
      setDraftDoc(doc);
      setSuccess(`Borrador #${doc?.id} guardado sin mover stock. Resolvé las líneas pendientes para habilitar «Aplicar».`);
      loadDrafts();
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo preparar el borrador.')); }
    finally { setSaving(false); }
  };

  // Reanudar un borrador abierto persistido en el servidor (sin dejar huérfanos en la UI).
  const resumeDraft = async id => {
    setError(''); setSuccess('');
    try {
      const doc = await fetchEntryDoc(id);
      if (doc.company_id != null && String(doc.company_id) !== String(companyId)) {
        setError('Ese borrador pertenece a otra empresa: cambiá la empresa activa para retomarlo.');
        return;
      }
      setDraftDoc(doc);
      // El destino lo controla el contenedor: se le pide reflejar el del borrador.
      if (doc.company_id != null) onCompanyChange?.(String(doc.company_id));
      if (doc.inventory_id) onInventoryChange?.(String(doc.inventory_id));
      setHeader({ name: doc.name || '', doc_date: (doc.doc_date || '').slice(0, 10) || todayIsoDate(), notes: doc.notes || '' });
      setSuccess(`Borrador #${doc.id} reanudado: resolvé las líneas pendientes y aplicalo.`);
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo reanudar el borrador.')); }
  };

  // Descartar conserva la evidencia: el backend lo archiva, nunca hace hard-delete.
  const discardDraft = async doc => {
    const label = doc?.name || `#${doc?.id}`;
    if (!window.confirm(`Eliminar el borrador "${label}"?\n\nNo movió stock: no afecta el inventario. Esta acción no se puede deshacer.`)) return;
    setError(''); setSuccess('');
    try {
      await archiveEntryDoc(doc.id);
      if (draftDoc && draftDoc.id === doc.id) setDraftDoc(null);
      setSuccess(`Borrador "${label}" archivado para auditoría.`);
      loadDrafts();
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo eliminar el borrador.')); }
  };

  // Paso 2: resolver / descartar una línea pendiente (no mueve stock).
  const handleResolve = async (itemId, productId) => {
    if (!draftDoc) return;
    setError(''); setSuccess(''); setResolvingId(itemId);
    try {
      const updated = await resolveEntryDocItem(draftDoc.id, itemId, { product_id: productId });
      setDraftDoc(updated);
      setSuccess(updated?.stock_status === 'ready'
        ? 'Todas las líneas quedaron asociadas: el documento está listo para aplicar.'
        : 'Línea asociada a un producto existente.');
      loadDrafts();
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo asociar la línea.')); }
    finally { setResolvingId(null); }
  };

  const handleDiscard = async itemId => {
    if (!draftDoc) return;
    setError(''); setSuccess(''); setResolvingId(itemId);
    try {
      const updated = await resolveEntryDocItem(draftDoc.id, itemId, { discard: true });
      setDraftDoc(updated);
      setSuccess('Línea descartada del documento.');
      loadDrafts();
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo descartar la línea.')); }
    finally { setResolvingId(null); }
  };

  // Paso 3: aplicar el borrador (documento + líneas + stock, atómico en servidor).
  const applyDraft = async () => {
    if (!draftDoc) return;
    setError(''); setSuccess('');
    setApplying(true);
    try {
      const result = await applyEntryDoc(draftDoc.id);
      setSuccess(`Entrada #${result?.id || draftDoc.id} aplicada al almacén.`);
      setDraftDoc(null);
      resetBuilder();
      loadDrafts();
      onSaved?.(result);
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo aplicar la entrada.')); }
    finally { setApplying(false); }
  };

  const closeDraft = () => {
    // No borra en el servidor: el borrador queda en esta lista y en el historial.
    setDraftDoc(null);
    setSuccess('Borrador cerrado. Seguí desde la lista de borradores abiertos o desde el historial.');
    setError('');
  };

  return <div className="space-y-5" data-testid="entry-registration">

    {(error || success) && <div className={`rounded-xl border p-3 flex gap-2 text-sm ${error ? 'bg-rose-500/10 border-rose-500/30 text-rose-300' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'}`}>{error ? <AlertCircle className="w-4 h-4 mt-0.5" /> : <CheckCircle2 className="w-4 h-4 mt-0.5" />}<span>{error || success}</span></div>}

    <section className="rounded-2xl border border-border/50 bg-card/30 overflow-hidden">
      <div className="px-4 py-3 border-b border-border/50 flex items-center justify-between gap-3 flex-wrap">
        <h3 className="font-bold flex items-center gap-2"><History className="w-4 h-4 text-cyan-400" />Borradores abiertos de esta empresa</h3>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{draftsLoading ? 'Cargando…' : `${openDrafts.length} sin aplicar`}</span>
          <button type="button" onClick={loadDrafts} className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-slate-700/50" title="Refrescar borradores"><RotateCcw className="w-3.5 h-3.5" /></button>
        </div>
      </div>
      {!companyId ? (
        <div className="p-4 text-sm text-muted-foreground">Elegí una empresa para ver sus borradores abiertos.</div>
      ) : openDrafts.length === 0 ? (
        <div className="p-4 text-sm text-muted-foreground">No hay borradores pendientes. Los que prepares quedan listados acá y en el historial hasta que los apliques.</div>
      ) : (
        <ul className="divide-y divide-border/40">
          {openDrafts.map(d => (
            <li key={d.id} className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className="font-semibold truncate">{d.name} <span className="font-normal text-muted-foreground">#{d.id}</span></p>
                <p className="text-xs text-muted-foreground">{(d.doc_date || '').slice(0, 10)} · {d.items_count ?? 0} líneas · {d.pending_items_count ?? 0} pendientes · {d.total_quantity ?? 0} unidades</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${DOC_STATUS_STYLE[entryDocStatus(d)] || DOC_STATUS_STYLE.draft}`}>{entryStatusLabel(d)}</span>
                <button type="button" disabled={draftDoc?.id === d.id} onClick={() => resumeDraft(d.id)} className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1"><RotateCcw className="w-3.5 h-3.5" />Reanudar</button>
                <button type="button" onClick={() => discardDraft(d)} className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10" title="Archivar borrador"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>

    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section className="rounded-2xl border border-border/50 bg-card/30 p-4 space-y-4">
        <h3 className="font-bold flex items-center gap-2"><PackagePlus className="w-4 h-4 text-cyan-400" />Documento de entrada</h3>
        <p className="text-xs text-muted-foreground">El destino (empresa y almacén) se elige arriba, en la vista Productos.</p>
        {companyId && warehouses.length === 0 && <div className="text-xs text-amber-300 flex gap-2"><Warehouse className="w-4 h-4" />Esta empresa no tiene almacenes habilitados. Los inventarios POS/kiosco se excluyen.</div>}
        <div className="grid sm:grid-cols-[1fr_170px] gap-3">
          <label className="text-xs font-bold text-muted-foreground">Nombre<input value={header.name} disabled={locked} onChange={e => setHeader(h => ({ ...h, name: e.target.value }))} placeholder="Ej. Mercancía octubre" className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-900/70 px-3 py-2.5 text-foreground disabled:opacity-50" /></label>
          <label className="text-xs font-bold text-muted-foreground">Fecha<input type="date" value={header.doc_date} disabled={locked} onChange={e => setHeader(h => ({ ...h, doc_date: e.target.value }))} className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-900/70 px-3 py-2.5 text-foreground disabled:opacity-50" /></label>
        </div>
        <label className="text-xs font-bold text-muted-foreground">Notas<textarea value={header.notes} disabled={locked} onChange={e => setHeader(h => ({ ...h, notes: e.target.value }))} rows={3} className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-900/70 px-3 py-2.5 text-foreground disabled:opacity-50" /></label>
      </section>

      <section className="rounded-2xl border border-border/50 bg-card/30 p-4 space-y-3">
        <div className="flex items-center justify-between gap-3"><h3 className="font-bold">Agregar productos</h3><button onClick={() => setProductModal({ product: null })} disabled={locked} className="px-3 py-2 rounded-xl bg-cyan-500 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50"><Plus className="w-4 h-4" />Crear producto</button></div>
        <div className="relative"><Search className="absolute left-3 top-3 w-4 h-4 text-muted-foreground" /><input value={query} disabled={locked} onChange={e => setQuery(e.target.value)} placeholder="Buscar por nombre o código…" className="w-full rounded-xl border border-slate-700 bg-slate-900/70 pl-9 pr-3 py-2.5 text-foreground disabled:opacity-50" />
          {matches.length > 0 && <div className="absolute z-20 mt-1 w-full rounded-xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">{matches.map(p => <button key={p.id} type="button" onClick={() => addLine(p)} className="w-full px-3 py-2 flex items-center justify-between gap-3 hover:bg-slate-800 text-left"><span className="truncate"><strong>{p.name}</strong><small className="block text-muted-foreground">{p.code || 'Sin código'}</small></span><Plus className="w-4 h-4 text-cyan-400" /></button>)}</div>}
        </div>

        <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 space-y-2">
          <p className="text-xs font-bold text-amber-300 flex items-center gap-1"><ClipboardList className="w-3.5 h-3.5" />Línea desconocida (sin producto en catálogo)</p>
          <input value={manual.name} disabled={locked} onChange={e => setManual(m => ({ ...m, name: e.target.value }))} placeholder="Nombre de la mercancía" className="w-full rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-sm text-foreground disabled:opacity-50" />
          <div className="grid grid-cols-3 gap-2">
            <input type="number" min="0" step="any" value={manual.quantity} disabled={locked} onChange={e => setManual(m => ({ ...m, quantity: e.target.value }))} placeholder="Cant." className="rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-2 text-sm text-foreground disabled:opacity-50" />
            <input type="number" min="0" step="any" value={manual.cost_mx} disabled={locked} onChange={e => setManual(m => ({ ...m, cost_mx: e.target.value }))} placeholder="Costo MX" className="rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-2 text-sm text-foreground disabled:opacity-50" />
            <input type="number" min="0" step="any" value={manual.sale_price_manual} disabled={locked} onChange={e => setManual(m => ({ ...m, sale_price_manual: e.target.value }))} placeholder="Precio MN" className="rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-2 text-sm text-foreground disabled:opacity-50" />
          </div>
          <button type="button" onClick={addManualLine} disabled={locked} className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-900 text-xs font-bold flex items-center gap-1 disabled:opacity-50"><Plus className="w-3.5 h-3.5" />Agregar línea desconocida</button>
        </div>
      </section>
    </div>

    <section className="rounded-2xl border border-border/50 bg-card/30 overflow-hidden">
      <div className="px-4 py-3 border-b border-border/50 flex items-center justify-between"><h3 className="font-bold">Líneas del borrador</h3><span className="text-xs text-muted-foreground">{lines.length} líneas · {lines.reduce((s, l) => s + (Number(l.quantity) || 0), 0)} unidades</span></div>
      {!lines.length ? <div className="p-8 text-center text-sm text-muted-foreground">Buscá productos existentes, creá uno con el formulario del CRM o agregá una línea desconocida.</div> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-sm">
          <thead className="bg-slate-900/40 text-xs text-muted-foreground"><tr><th className="text-left px-4 py-2">Producto</th><th className="px-3 py-2 w-32">Cantidad</th><th className="text-right px-3 py-2">Costo</th><th className="text-right px-3 py-2">Precio MN</th><th className="px-4 py-2 w-12"></th></tr></thead>
          <tbody>
            {lines.map(line => (
              <tr key={line._key} className="border-t border-border/40">
                <td className="px-4 py-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold truncate max-w-[280px]">{line.name}</span>
                    {line.product_id == null
                      ? <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-500/15 text-amber-300 border-amber-500/40">Desconocida</span>
                      : <span className="text-[10px] text-muted-foreground">{line.code || ''}</span>}
                  </div>
                </td>
                <td className="px-3 py-2"><input type="number" min="0" step="any" value={line.quantity} disabled={locked} onChange={e => setQty(line._key, e.target.value)} className="w-24 rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-1.5 text-foreground disabled:opacity-50" /></td>
                <td className="px-3 py-2 text-right text-muted-foreground">{Number(line.cost_mx) || 0}</td>
                <td className="px-3 py-2 text-right text-muted-foreground">{Number(line.sale_price_manual) || 0}</td>
                <td className="px-4 py-2 text-right"><button type="button" onClick={() => removeLine(line._key)} disabled={locked} className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10 disabled:opacity-50"><Trash2 className="w-4 h-4" /></button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      <div className="p-4 border-t border-border/50 flex justify-end gap-2">
        {!draftDoc
          ? <button type="button" onClick={prepareDraft} disabled={saving || !inventoryId || !companyId || !lines.length} className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white font-bold flex items-center gap-2"><Save className="w-4 h-4" />{saving ? 'Preparando' : 'Preparar borrador para revisión'}</button>
          : <span className="text-xs text-muted-foreground">El documento está en revisión en el panel de abajo.</span>}
      </div>
    </section>

    {draftDoc && (
      <DraftReviewPanel
        doc={draftDoc}
        products={products}
        busyItemId={resolvingId}
        applying={applying}
        title={`Revisión del borrador #${draftDoc.id}`}
        onResolve={handleResolve}
        onDiscard={handleDiscard}
        onApply={applyDraft}
        onClose={closeDraft}
      />
    )}

    <ProductForm isOpen={Boolean(productModal)} onClose={() => setProductModal(null)} onSubmit={saveProduct} initialData={productModal?.product || null} settings={settings} />
  </div>;
}
