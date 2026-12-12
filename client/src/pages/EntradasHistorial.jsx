import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  fetchEntryDocs,
  fetchEntryDoc,
  fetchProducts,
  updateEntryDocItems,
  archiveEntryDoc,
  voidEntryDoc,
  resolveEntryDocItem,
  applyEntryDoc
} from '../api';
import {
  History, X, Pencil, Archive, Package, Calendar, AlertCircle, CheckCircle2, Save, Ban, Image as ImageIcon, Building2, RotateCcw, ShieldAlert
} from 'lucide-react';
import { apiGetInventories } from '../lib/inventories';
import DraftReviewPanel from '../components/entradas/DraftReviewPanel';
import {
  entryDocStatus, entryErrorMessage, entryStatusLabel,
  isLockedEntryDoc, isOpenEntryDoc
} from '../components/entradas/entryShared';

const LABEL_STYLES = {
  red: 'bg-red-500/20 text-red-300 border-red-500/40',
  blue: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
  green: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  yellow: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40',
  purple: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
  none: 'bg-slate-500/10 text-slate-300 border-slate-500/30'
};
const LABEL_NAMES = { red: 'Roja', blue: 'Azul', green: 'Verde', yellow: 'Amarilla', purple: 'Morada', none: 'Sin etiqueta' };

// Historial de entradas como documento histórico (ENTR-03 / ENTR-04).
// Siempre acotado a la empresa activa: nunca se listan ni se abren documentos de otra empresa.
export default function EntradasHistorial({ companyId = '', warehouseId = '', refreshKey = 0, onChanged }) {
  const [docs, setDocs] = useState([]);
  const [inventories, setInventories] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailProducts, setDetailProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null); // { name, doc_date, notes, items: [...] }
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyItemId, setBusyItemId] = useState(null);
  const [applying, setApplying] = useState(false);
  const [voidDialog, setVoidDialog] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [localRefresh, setLocalRefresh] = useState(0);
  const lastRefreshKey = useRef(refreshKey);

  useEffect(() => {
    if (lastRefreshKey.current !== refreshKey) {
      lastRefreshKey.current = refreshKey;
      setLocalRefresh(value => value + 1);
    }
  }, [refreshKey]);

  useEffect(() => {
    setSelectedId(null);
    setDetail(null);
    setEditing(false);
    setDetailProducts([]);
    setError('');
    setNotice('');
    setVoidDialog(null);
    setVoidReason('');
  }, [companyId, warehouseId]);

  useEffect(() => {
    if (!companyId) { setInventories([]); return; }
    let alive = true;
    apiGetInventories(companyId)
      .then(data => {
        if (!alive) return;
        const rows = Array.isArray(data) ? data : data?.inventories || [];
        setInventories(rows.filter(inv => String(inv.company_id) === String(companyId) && String(inv.id) === String(warehouseId) && String(inv.type || '').toLowerCase() === 'warehouse'));
      })
      .catch(() => alive && setInventories([]));
    return () => { alive = false; };
  }, [companyId, warehouseId]);

  const loadDocs = useCallback(async () => {
    if (!companyId || !warehouseId) { setDocs([]); setLoading(false); return; }
    setLoading(true);
    try {
      const data = await fetchEntryDocs({ company_id: companyId, inventory_id: warehouseId });
      const rows = Array.isArray(data) ? data : [];
      // Defensa UI adicional al filtro del backend: un historial de almacén nunca
      // puede mostrar un documento de otra empresa, otro almacén o legacy sin destino.
      setDocs(rows.filter(d => String(d.company_id) === String(companyId) && String(d.inventory_id) === String(warehouseId)));
    } catch (e) {
      console.error('Error al cargar historial de entradas:', e);
      setError(entryErrorMessage(e, 'No se pudo cargar el historial de entradas.'));
      setDocs([]);
    } finally {
      setLoading(false);
    }
  }, [companyId, warehouseId]);

  useEffect(() => { loadDocs(); }, [loadDocs, localRefresh]);

  const openDetail = async (id) => {
    setSelectedId(id);
    setEditing(false);
    setError('');
    setNotice('');
    setDetailProducts([]);
    try {
      const d = await fetchEntryDoc(id);
      if (d.company_id != null && String(d.company_id) !== String(companyId)) {
        setDetail(null);
        setSelectedId(null);
        setError('Esa entrada pertenece a otra empresa: cambiá la empresa activa para consultarla.');
        return;
      }
      if (String(d.inventory_id || '') !== String(warehouseId)) {
        setDetail(null);
        setSelectedId(null);
        setError('Esa entrada pertenece a otro almacén o no tiene almacén asignado.');
        return;
      }
      setDetail(d);
      if (d.inventory_id && isOpenEntryDoc(d)) {
        fetchProducts('', d.inventory_id)
          .then(rows => setDetailProducts(Array.isArray(rows) ? rows : []))
          .catch(() => setDetailProducts([]));
      }
    } catch (e) {
      setError(entryErrorMessage(e, 'No se pudo cargar la entrada.'));
    }
  };

  // Resolver / descartar una línea pendiente del borrador (no mueve stock).
  const handleResolveItem = async (itemId, productId) => {
    if (!detail) return;
    setError(''); setNotice(''); setBusyItemId(itemId);
    try {
      const updated = await resolveEntryDocItem(detail.id, itemId, { product_id: productId });
      setDetail(prev => ({ ...updated, sold_map: prev?.sold_map }));
      setNotice(updated?.stock_status === 'ready'
        ? 'Todas las líneas quedaron asociadas: el documento está listo para aplicar.'
        : 'Línea asociada a un producto existente.');
      loadDocs();
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo asociar la línea.')); }
    finally { setBusyItemId(null); }
  };

  const handleDiscardItem = async itemId => {
    if (!detail) return;
    setError(''); setNotice(''); setBusyItemId(itemId);
    try {
      const updated = await resolveEntryDocItem(detail.id, itemId, { discard: true });
      setDetail(prev => ({ ...updated, sold_map: prev?.sold_map }));
      setNotice('Línea descartada del documento.');
      loadDocs();
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo descartar la línea.')); }
    finally { setBusyItemId(null); }
  };

  // Aplicar: recién acá el documento mueve stock (el server valida empresa y almacén).
  const handleApplyDetail = async () => {
    if (!detail) return;
    setError(''); setNotice(''); setApplying(true);
    try {
      const result = await applyEntryDoc(detail.id);
      // /apply puede responder sin `items` en el replay idempotente: se conservan los del detalle.
      setDetail(prev => ({ ...prev, ...result, items: result?.items || prev?.items || [], sold_map: prev?.sold_map }));
      setNotice(result?.already_applied
        ? `La entrada #${detail.id} ya estaba aplicada: no se volvió a mover stock.`
        : `Entrada #${detail.id} aplicada: el stock del almacén quedó actualizado.`);
      loadDocs();
      onChanged?.(result);
    } catch (e) { setError(entryErrorMessage(e, 'No se pudo aplicar la entrada.')); }
    finally { setApplying(false); }
  };

  const startEdit = () => {
    setDraft({
      name: detail.name,
      doc_date: (detail.doc_date || '').slice(0, 10),
      notes: detail.notes || '',
      items: detail.items.map(i => ({ ...i, quantity: Number(i.quantity) }))
    });
    setEditing(true);
    setError('');
  };

  const setItemQty = (idx, value) => {
    setDraft(prev => {
      const items = [...prev.items];
      items[idx] = { ...items[idx], quantity: value };
      return { ...prev, items };
    });
  };

  const removeItem = (idx) => {
    setDraft(prev => ({ ...prev, items: prev.items.filter((_, i) => i !== idx) }));
  };

  const saveEdit = async () => {
    setError('');
    // Validación previa en UI usando sold_map del detalle
    const soldMap = detail.sold_map || {};
    for (const it of draft.items) {
      const qty = Number(it.quantity);
      if (Number.isNaN(qty) || qty < 0) {
        setError(`Cantidad inválida para "${it.name}".`);
        return;
      }
      const sold = it.product_id ? (soldMap[it.product_id] || 0) : 0;
      if (qty < sold) {
        setError(`No se puede reducir "${it.name}" a ${qty}: ya se vendieron ${sold} unidades de ese producto. El mínimo permitido es ${sold}.`);
        return;
      }
    }
    setSaving(true);
    try {
      const payload = {
        name: draft.name,
        doc_date: draft.doc_date,
        notes: draft.notes,
        items: draft.items.map(it => ({
          id: it.id,
          product_id: it.product_id,
          name: it.name,
          quantity: Number(it.quantity),
          cost_mx: it.cost_mx,
          sale_price_manual: it.sale_price_manual,
          label_color: it.label_color,
          image: it.image,
          images: it.images_json ? JSON.parse(it.images_json) : undefined
        }))
      };
      const updated = await updateEntryDocItems(detail.id, payload);
      setDetail({ ...updated, sold_map: detail.sold_map });
      setEditing(false);
      loadDocs();
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo guardar la entrada.');
    } finally {
      setSaving(false);
    }
  };

  const archiveDraft = async doc => {
    const label = doc.name || `#${doc.id}`;
    if (!window.confirm(`Archivar el borrador "${label}"?

Nunca movió stock. Quedará conservado para auditoría y no se podrá aplicar.`)) return;
    setError(''); setNotice('');
    try {
      const result = await archiveEntryDoc(doc.id);
      setSelectedId(null);
      setDetail(null);
      setEditing(false);
      setNotice(`Borrador "${label}" archivado para auditoría.`);
      loadDocs();
      onChanged?.(result);
    } catch (e) {
      setError(entryErrorMessage(e, 'No se pudo archivar el borrador.'));
    }
  };

  const openVoidDialog = doc => {
    setError('');
    setVoidReason('');
    setVoidDialog(doc);
  };

  const confirmVoid = async () => {
    const reason = voidReason.trim();
    if (!reason) {
      setError('Indicá el motivo de la anulación para conservar la auditoría.');
      return;
    }
    if (!voidDialog) return;
    setError(''); setNotice(''); setVoiding(true);
    try {
      const result = await voidEntryDoc(voidDialog.id, reason);
      setDetail(prev => prev ? { ...prev, ...result, items: result?.items || prev.items } : prev);
      setVoidDialog(null);
      setVoidReason('');
      setEditing(false);
      setNotice(`Entrada "${voidDialog.name || `#${voidDialog.id}`}" anulada: la compensación y el motivo quedaron registrados.`);
      loadDocs();
      onChanged?.(result);
    } catch (e) {
      setError(entryErrorMessage(e, 'No se pudo anular la entrada.'));
    } finally {
      setVoiding(false);
    }
  };

  const auditReason = doc => doc?.void_reason || doc?.voided_reason || doc?.reversal_reason || doc?.reason || doc?.archive_reason || null;

  const fmtMoney = (n) => (Number(n) || 0).toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
  const companyName = id => (id == null ? 'Empresa histórica (sin empresa)' : `Empresa #${id}`);
  const inventoryName = id => (id == null ? 'Sin almacén asociado' : (inventories.find(i => String(i.id) === String(id))?.name || `Almacén #${id}`));

  return (
    <div className="space-y-4">
      {/* Selector de historial — siempre acotado a la empresa activa */}
      <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center bg-card/30 p-3 rounded-2xl border border-border/50">
        <div className="flex items-center gap-2 text-sm font-bold text-muted-foreground">
          <History className="w-4 h-4 text-cyan-400" />
          <span>Historial de entradas</span>
        </div>
        <div className="flex flex-wrap gap-2 text-xs font-semibold text-muted-foreground">
          <span>Empresa: {companyId ? companyName(companyId) : 'Sin empresa seleccionada'}</span>
          <span>·</span>
          <span>{warehouseId ? inventoryName(warehouseId) : 'Sin almacén seleccionado'}</span>
        </div>
        <select
          value={selectedId || ''}
          onChange={(e) => e.target.value ? openDetail(Number(e.target.value)) : (setSelectedId(null), setDetail(null))}
          className="flex-1 px-3 py-2 rounded-xl border border-slate-700 bg-slate-800 text-foreground text-sm font-semibold outline-none focus:border-cyan-500"
          disabled={!companyId || docs.length === 0}
        >
          <option value="">— Elegí una entrada —</option>
          {docs.map(d => (
            <option key={d.id} value={d.id}>
              {(d.doc_date || '').slice(0, 10)} · {d.name} · {d.items_count} ítems · {entryStatusLabel(d)} · {d.source === 'legacy' ? 'importada (histórico)' : 'CRM'}
            </option>
          ))}
        </select>
        {loading && <span className="text-xs text-muted-foreground">Cargando…</span>}
      </div>

      {(notice || (error && !detail)) && (
        <div className={`rounded-xl border p-3 flex items-start gap-2 text-sm ${error ? 'bg-rose-500/10 border-rose-500/30 text-rose-300' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'}`}>
          {error
            ? <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            : <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />}
          <span>{error || notice}</span>
        </div>
      )}

      {!companyId && (
        <div className="p-6 rounded-2xl border border-border/50 bg-card/30 text-center text-muted-foreground text-sm">
          Elegí la empresa para ver su historial de entradas. Los documentos de una empresa nunca se muestran en el historial de otra.
        </div>
      )}

      {companyId && docs.length === 0 && !loading && (
        <div className="p-6 rounded-2xl border border-border/50 bg-card/30 text-center text-muted-foreground text-sm">
          Esta empresa todavía no tiene entradas guardadas en el historial.
        </div>
      )}

      {/* Detalle de la entrada */}
      {detail && (
        <div className="rounded-2xl border border-border/60 bg-card/40 overflow-hidden">
          {/* Encabezado */}
          <div className="p-4 border-b border-border/50 flex flex-col sm:flex-row gap-3 justify-between items-start sm:items-center">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-black text-foreground truncate">{detail.name}</h3>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  detail.source === 'legacy'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                    : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                }`}>
                  {detail.source === 'legacy' ? 'IMPORTADA — SOLO HISTÓRICO' : 'CRM — SUMA STOCK'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-slate-500/10 text-slate-300 border-slate-500/30">{entryStatusLabel(detail)}</span>
              </div>
              <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground flex-wrap">
                <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{(detail.doc_date || '').slice(0, 10)}</span>
                <span className="flex items-center gap-1"><Package className="w-3 h-3" />{(detail.items || []).length} ítems</span>
                <span className="flex items-center gap-1"><Building2 className="w-3 h-3" />{detail.company_name || companyName(detail.company_id)}</span>
                <span>{detail.inventory_name || inventoryName(detail.inventory_id)}</span>
                <span>Total unidades: <strong className="text-foreground">{fmtMoney((detail.items || []).reduce((s, i) => s + (Number(i.quantity) || 0), 0))}</strong></span>
              </div>
              {detail.notes && <p className="text-xs text-muted-foreground mt-1 italic">{detail.notes}</p>}
              {auditReason(detail) && <p className="mt-2 text-xs text-amber-200 flex items-start gap-1.5"><ShieldAlert className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" /><span><strong>Motivo auditado:</strong> {auditReason(detail)}</span></p>}
            </div>
            <div className="flex gap-2 flex-shrink-0">
              {!editing ? (
                <>
                  {/* Un documento aplicado/revertido es auditoría inmutable: no se ofrece editar. */}
                  {!isLockedEntryDoc(detail) && (
                    <button
                      onClick={startEdit}
                      className="flex items-center gap-1.5 px-3 py-2 bg-cyan-500 hover:bg-cyan-600 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                    >
                      <Pencil className="w-3.5 h-3.5" /> Editar entrada
                    </button>
                  )}
                  {entryDocStatus(detail) === 'applied' && (
                    <button
                      onClick={() => openVoidDialog(detail)}
                      className="flex items-center gap-1.5 px-3 py-2 bg-rose-600/80 hover:bg-rose-600 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Anular con motivo
                    </button>
                  )}
                  {isOpenEntryDoc(detail) && (
                    <button
                      onClick={() => archiveDraft(detail)}
                      className="flex items-center gap-1.5 px-3 py-2 bg-amber-600/80 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                    >
                      <Archive className="w-3.5 h-3.5" /> Archivar borrador
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    onClick={saveEdit}
                    disabled={saving}
                    className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                  >
                    <Save className="w-3.5 h-3.5" /> {saving ? 'Guardando…' : 'Guardar'}
                  </button>
                  <button
                    onClick={() => { setEditing(false); setError(''); }}
                    className="flex items-center gap-1.5 px-3 py-2 bg-slate-600 hover:bg-slate-500 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                  >
                    <Ban className="w-3.5 h-3.5" /> Cancelar
                  </button>
                </>
              )}
              <button
                onClick={() => { setDetail(null); setSelectedId(null); }}
                className="p-2 text-muted-foreground hover:text-foreground rounded-xl hover:bg-slate-700/50"
                title="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Error de validación */}
          {error && (
            <div className="mx-4 mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
              <span className="text-rose-300 text-sm">{error}</span>
            </div>
          )}

          {/* Edición */}
          {editing ? (
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-bold text-muted-foreground uppercase">Nombre de la entrada</span>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft(prev => ({ ...prev, name: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 bg-slate-800/60 border border-slate-700 rounded-xl text-sm outline-none focus:border-cyan-500"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-muted-foreground uppercase">Fecha</span>
                  <input
                    type="date"
                    value={draft.doc_date}
                    onChange={(e) => setDraft(prev => ({ ...prev, doc_date: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 bg-slate-800/60 border border-slate-700 rounded-xl text-sm outline-none focus:border-cyan-500"
                  />
                </label>
              </div>
              <label className="block">
                <span className="text-xs font-bold text-muted-foreground uppercase">Notas</span>
                <textarea
                  value={draft.notes}
                  onChange={(e) => setDraft(prev => ({ ...prev, notes: e.target.value }))}
                  rows={2}
                  className="mt-1 w-full px-3 py-2 bg-slate-800/60 border border-slate-700 rounded-xl text-sm outline-none focus:border-cyan-500"
                />
              </label>

              <div className="rounded-xl border border-border/50 overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-800/60">
                    <tr className="text-left text-xs text-muted-foreground uppercase">
                      <th className="px-3 py-2">Producto</th>
                      <th className="px-3 py-2 w-28">Cantidad</th>
                      <th className="px-3 py-2 w-28">Vendido</th>
                      <th className="px-3 py-2 w-24 text-right">Costo MX</th>
                      <th className="px-3 py-2 w-32">Etiqueta</th>
                      <th className="px-3 py-2 w-12"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.items.map((it, idx) => {
                      const sold = it.product_id ? ((detail.sold_map || {})[it.product_id] || 0) : 0;
                      const belowSold = Number(it.quantity) < sold;
                      return (
                        <tr key={it.id || `new-${idx}`} className={`border-t border-border/40 ${belowSold ? 'bg-rose-500/10' : ''}`}>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              {it.image
                                ? <img src={it.image} alt="" className="w-8 h-8 rounded object-cover flex-shrink-0" />
                                : <div className="w-8 h-8 rounded bg-slate-700/50 flex items-center justify-center flex-shrink-0"><ImageIcon className="w-3.5 h-3.5 text-muted-foreground" /></div>}
                              <span className="font-semibold truncate max-w-[240px]">{it.name}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={it.quantity}
                              onChange={(e) => setItemQty(idx, e.target.value)}
                              className={`w-20 px-2 py-1 bg-slate-800/60 border rounded-lg text-sm outline-none focus:border-cyan-500 ${belowSold ? 'border-rose-500' : 'border-slate-700'}`}
                            />
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">{sold > 0 ? `${sold} u.` : '—'}</td>
                          <td className="px-3 py-2 text-right text-muted-foreground">{fmtMoney(it.cost_mx)}</td>
                          <td className="px-3 py-2">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${LABEL_STYLES[it.label_color] || LABEL_STYLES.none}`}>
                              {LABEL_NAMES[it.label_color] || 'Sin etiqueta'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              onClick={() => removeItem(idx)}
                              className="p-1.5 text-rose-400 hover:text-rose-300 rounded-lg hover:bg-rose-500/10"
                              title="Quitar ítem de la entrada"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                No podés reducir la cantidad de un producto por debajo de lo ya vendido. En las entradas hechas desde el CRM, la diferencia se ajusta en el stock del almacén automáticamente.
              </p>
            </div>
          ) : isOpenEntryDoc(detail) ? (
            <DraftReviewPanel
              doc={detail}
              products={detailProducts}
              busyItemId={busyItemId}
              applying={applying}
              title={`Revisión de la entrada #${detail.id}`}
              onResolve={handleResolveItem}
              onDiscard={handleDiscardItem}
              onApply={handleApplyDetail}
            />
          ) : (
            /* Vista de solo lectura */
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {(detail.items || []).map(it => (
                <div key={it.id} className="flex items-center gap-3 p-3 rounded-xl bg-slate-800/40 border border-border/40">
                  {it.image
                    ? <img src={it.image} alt={it.name} className="w-12 h-12 rounded-lg object-cover flex-shrink-0" />
                    : <div className="w-12 h-12 rounded-lg bg-slate-700/50 flex items-center justify-center flex-shrink-0"><ImageIcon className="w-4 h-4 text-muted-foreground" /></div>}
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-sm truncate">{it.name}</p>
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <span className="text-xs text-muted-foreground">{fmtMoney(it.quantity)} u.</span>
                      <span className="text-xs text-muted-foreground">·</span>
                      <span className="text-xs text-muted-foreground">Costo: {fmtMoney(it.cost_mx)} MX</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${LABEL_STYLES[it.label_color] || LABEL_STYLES.none}`}>
                        {LABEL_NAMES[it.label_color] || 'Sin etiqueta'}
                      </span>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-black text-cyan-400">{fmtMoney(it.sale_price_manual)}</p>
                    <p className="text-[10px] text-muted-foreground">MN c/u</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {voidDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4" role="presentation">
          <div role="dialog" aria-modal="true" aria-labelledby="void-entry-title" className="w-full max-w-lg rounded-2xl border border-rose-500/40 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-6 h-6 text-rose-300 mt-0.5" />
              <div><h3 id="void-entry-title" className="font-black text-lg">Anular entrada aplicada</h3><p className="mt-1 text-sm text-muted-foreground">El servidor compensará el stock y conservará el documento. Esta acción exige un motivo auditable.</p></div>
            </div>
            <label className="mt-4 block text-sm font-bold" htmlFor="entry-void-reason">Motivo de la anulación</label>
            <textarea id="entry-void-reason" autoFocus required value={voidReason} onChange={e => setVoidReason(e.target.value)} rows={4} className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm outline-none focus:border-rose-400" placeholder="Ej. Documento duplicado; se repuso con la entrada #123" />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" disabled={voiding} onClick={() => { setVoidDialog(null); setVoidReason(''); setError(''); }} className="rounded-xl bg-slate-700 px-4 py-2 text-sm font-bold hover:bg-slate-600 disabled:opacity-50">Cancelar</button>
              <button type="button" disabled={voiding || !voidReason.trim()} onClick={confirmVoid} className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-500 disabled:opacity-50">{voiding ? 'Anulando…' : 'Confirmar anulación'}</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
