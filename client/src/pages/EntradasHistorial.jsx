import React, { useState, useEffect, useCallback } from 'react';
import {
  fetchEntryDocs,
  fetchEntryDoc,
  updateEntryDocItems,
  deleteEntryDoc
} from '../api';
import {
  History, X, Pencil, Trash2, Package, Calendar, AlertCircle, Save, Ban, Image as ImageIcon
} from 'lucide-react';

const LABEL_STYLES = {
  red: 'bg-red-500/20 text-red-300 border-red-500/40',
  blue: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
  green: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  yellow: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40',
  purple: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
  none: 'bg-slate-500/10 text-slate-300 border-slate-500/30'
};
const LABEL_NAMES = { red: 'Roja', blue: 'Azul', green: 'Verde', yellow: 'Amarilla', purple: 'Morada', none: 'Sin etiqueta' };

// Selector / Historial de entradas como documento histórico (ENTR-03 / ENTR-04)
export default function EntradasHistorial({ onRefreshNothing }) {
  const [docs, setDocs] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null); // { name, doc_date, notes, items: [...] }
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchEntryDocs();
      setDocs(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error('Error al cargar historial de entradas:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadDocs(); }, [loadDocs]);

  const openDetail = async (id) => {
    setSelectedId(id);
    setEditing(false);
    setError('');
    try {
      const d = await fetchEntryDoc(id);
      setDetail(d);
    } catch (e) {
      alert(e.response?.data?.error || 'No se pudo cargar la entrada.');
    }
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
      setDetail(prev => ({ ...updated, sold_map: detail.sold_map }));
      setEditing(false);
      loadDocs();
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo guardar la entrada.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id, name) => {
    if (!window.confirm(`¿Seguro que querés eliminar la entrada "${name}"? Esta acción no se puede deshacer.`)) return;
    try {
      await deleteEntryDoc(id);
      setSelectedId(null);
      setDetail(null);
      loadDocs();
    } catch (e) {
      alert(e.response?.data?.error || 'No se pudo eliminar la entrada.');
    }
  };

  const fmtMoney = (n) => (Number(n) || 0).toLocaleString('es-CU', { maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      {/* Selector de historial */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center bg-card/30 p-3 rounded-2xl border border-border/50">
        <div className="flex items-center gap-2 text-sm font-bold text-muted-foreground">
          <History className="w-4 h-4 text-cyan-400" />
          <span>Historial de entradas</span>
        </div>
        <select
          value={selectedId || ''}
          onChange={(e) => e.target.value ? openDetail(Number(e.target.value)) : (setSelectedId(null), setDetail(null))}
          className="flex-1 px-3 py-2 rounded-xl border border-slate-700 bg-slate-800 text-foreground text-sm font-semibold outline-none focus:border-cyan-500"
        >
          <option value="">— Elegí una entrada —</option>
          {docs.map(d => (
            <option key={d.id} value={d.id}>
              {d.name} · {d.items_count} ítems · {d.source === 'legacy' ? 'importada (histórico)' : 'CRM'}
            </option>
          ))}
        </select>
        {loading && <span className="text-xs text-muted-foreground">Cargando…</span>}
      </div>

      {docs.length === 0 && !loading && (
        <div className="p-6 rounded-2xl border border-border/50 bg-card/30 text-center text-muted-foreground text-sm">
          Todavía no hay entradas guardadas en el historial.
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
              </div>
              <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{(detail.doc_date || '').slice(0, 10)}</span>
                <span className="flex items-center gap-1"><Package className="w-3 h-3" />{detail.items.length} ítems</span>
                <span>Total unidades: <strong className="text-foreground">{fmtMoney(detail.items.reduce((s, i) => s + (Number(i.quantity) || 0), 0))}</strong></span>
              </div>
              {detail.notes && <p className="text-xs text-muted-foreground mt-1 italic">{detail.notes}</p>}
            </div>
            <div className="flex gap-2 flex-shrink-0">
              {!editing ? (
                <>
                  <button
                    onClick={startEdit}
                    className="flex items-center gap-1.5 px-3 py-2 bg-cyan-500 hover:bg-cyan-600 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Editar entrada
                  </button>
                  <button
                    onClick={() => handleDelete(detail.id, detail.name)}
                    className="flex items-center gap-1.5 px-3 py-2 bg-rose-600/80 hover:bg-rose-600 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Eliminar
                  </button>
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
          ) : (
            /* Vista de solo lectura */
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {detail.items.map(it => (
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
    </div>
  );
}
