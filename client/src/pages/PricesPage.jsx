import React, { useState, useMemo } from 'react';
import { fetchProductTags } from '../api';
import api from '../api';
import {
  DollarSign, TrendingUp, TrendingDown, Eye, CheckCircle2, Loader2, AlertTriangle,
  History, ChevronDown, ChevronRight
} from 'lucide-react';

// EXCEL-03: mismo redondeo que el server (server/routes_prices_bulk.js).
// Regla de Yoe: nunca precios tipo 3.250 — siempre a 100 en 100, mínimo 100.
export function roundToHundreds(x) {
  const n = Number(x) || 0;
  if (n <= 0) return 0;
  return Math.max(100, Math.round(n / 100) * 100);
}

const fmt = (n) => Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 0, useGrouping: false });

export default function PricesPage({ products: productsProp, onApplied }) {
  const [tags, setTags] = useState([]);
  const [products, setProducts] = useState(productsProp || []);

  // Filtros combinables
  const [tagId, setTagId] = useState('all');
  const [categoryId, setCategoryId] = useState('all');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [onlyZeroStock, setOnlyZeroStock] = useState(false);

  // Acción
  const [percent, setPercent] = useState('');
  const [mode, setMode] = useState('group'); // 'group' | 'single'
  const [singleId, setSingleId] = useState('');
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [showPreview, setShowPreview] = useState(true);

  React.useEffect(() => {
    setProducts(productsProp || []);
    fetchProductTags().then(setTags).catch(() => setTags([]));
  }, [productsProp]);

  // Categorías = inventarios presentes en los productos cargados.
  const categories = useMemo(() => {
    const map = new Map();
    (products || []).forEach(p => {
      if (p.inventory_id) map.set(String(p.inventory_id), p.inventory_name || p.inventoryName || `Inventario ${p.inventory_id}`);
    });
    return [...map.entries()];
  }, [products]);

  // Selección por filtros combinables (cliente = espejo del server, para la vista previa en vivo)
  const selection = useMemo(() => {
    return (products || []).filter(p => {
      const price = Number(p.sale_price_manual) || 0;
      if (tagId !== 'all') {
        if (tagId === 'none') {
          if (p.tag_id) return false;
        } else if (Number(p.tag_id) !== Number(tagId)) return false;
      }
      if (categoryId !== 'all' && String(p.inventory_id) !== String(categoryId)) return false;
      if (minPrice !== '' && price < Number(minPrice)) return false;
      if (maxPrice !== '' && price > Number(maxPrice)) return false;
      if (onlyZeroStock && Number(p.quantity) !== 0) return false;
      return true;
    });
  }, [products, tagId, categoryId, minPrice, maxPrice, onlyZeroStock]);

  const pct = Number(percent);
  const pctValid = isFinite(pct) && pct !== 0 && pct > -100;

  // Vista previa de cálculo: precio actual → nuevo con % y redondeo a 100
  const previewRows = useMemo(() => {
    if (!pctValid) return [];
    const target = mode === 'single'
      ? (products || []).filter(p => String(p.id) === String(singleId))
      : selection;
    return target.map(p => {
      const oldP = Number(p.sale_price_manual) || 0;
      const newP = roundToHundreds(oldP * (1 + pct / 100));
      return { ...p, old_price: oldP, new_price: newP, changed: newP !== oldP };
    });
  }, [pctValid, pct, mode, singleId, selection, products]);

  const changedCount = previewRows.filter(r => r.changed).length;
  const canApply = pctValid && previewRows.length > 0 && !applying;

  const apply = async () => {
    if (!canApply) return;
    if (!window.confirm(`¿Aplicar ${pct > 0 ? '+' : ''}${pct}% a ${previewRows.length} producto(s) con redondeo a 100?`)) return;
    setApplying(true); setError(null); setResult(null);
    try {
      const payload = {
        batch_id: `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        mode: mode === 'single' ? 'single' : 'group',
        percent: pct
      };
      if (mode === 'single') {
        payload.product_ids = previewRows.map(r => r.id);
      } else {
        payload.filters = {
          tagId: tagId === 'all' ? '' : tagId,
          categoryId: categoryId === 'all' ? '' : categoryId,
          minPrice, maxPrice,
          onlyZeroStock: onlyZeroStock ? '1' : ''
        };
      }
      const res = await api.post('/prices/bulk', payload);
      setResult(res.data);
      if (onApplied) onApplied();
    } catch (e) {
      setError(e.response?.data?.error || e.message);
    } finally {
      setApplying(false);
    }
  };

  const inputCls = "px-2.5 py-1.5 h-9 rounded-xl border border-slate-700 bg-slate-800 text-foreground text-xs font-bold shadow-sm outline-none focus:border-cyan-500";

  // EXCEL-05: historial de precios del producto individual seleccionado.
  const [hist, setHist] = useState(null);
  const [histLoading, setHistLoading] = useState(false);
  React.useEffect(() => {
    if (mode !== 'single' || !singleId) { setHist(null); return; }
    let alive = true;
    setHistLoading(true);
    api.get('/prices/history', { params: { product_id: singleId, limit: 20 } })
      .then(res => { if (alive) setHist(res.data); })
      .catch(() => { if (alive) setHist(null); })
      .finally(() => { if (alive) setHistLoading(false); });
    return () => { alive = false; };
  }, [mode, singleId]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 p-3 rounded-2xl bg-card/30 border border-border/50">
        <DollarSign className="w-5 h-5 text-cyan-400" />
        <div>
          <div className="font-bold text-sm text-white">Aumentos y Rebajas Masivas</div>
          <div className="text-[11px] text-slate-400">
            El redondeo a 100 en 100 es obligatorio (nunca 3.250 ni 3.258 → 3.300). Solo Dueño/Admin.
          </div>
        </div>
      </div>

      {/* 1. Filtros combinables */}
      <div className="p-3 rounded-2xl bg-card/30 border border-border/50 space-y-3">
        <div className="text-xs font-bold text-slate-300 uppercase tracking-wide">1. Seleccionar productos (filtros combinables)</div>
        <div className="flex flex-wrap gap-2 items-center">
          <select value={tagId} onChange={e => setTagId(e.target.value)} className={inputCls} title="Etiqueta">
            <option value="all">🏷️ Todas las etiquetas</option>
            <option value="none">Sin etiqueta</option>
            {tags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select value={categoryId} onChange={e => setCategoryId(e.target.value)} className={inputCls} title="Categoría (inventario)">
            <option value="all">📂 Todas las categorías</option>
            {categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <input type="number" min="0" value={minPrice} onChange={e => setMinPrice(e.target.value)} placeholder="Precio mín" className={`${inputCls} w-28`} />
          <input type="number" min="0" value={maxPrice} onChange={e => setMaxPrice(e.target.value)} placeholder="Precio máx" className={`${inputCls} w-28`} />
          <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
            <input type="checkbox" checked={onlyZeroStock} onChange={e => setOnlyZeroStock(e.target.checked)} className="accent-cyan-500 w-4 h-4" />
            🚫 Solo productos en cero
          </label>
        </div>
        <div className="text-xs text-slate-400">
          Selección actual: <span className="font-bold text-cyan-400">{selection.length}</span> producto(s)
        </div>
      </div>

      {/* 2. Porcentaje */}
      <div className="p-3 rounded-2xl bg-card/30 border border-border/50 space-y-3">
        <div className="text-xs font-bold text-slate-300 uppercase tracking-wide">2. Porcentaje a aplicar</div>
        <div className="flex flex-wrap gap-2 items-center">
          <select value={mode} onChange={e => { setMode(e.target.value); setSingleId(''); }} className={inputCls}>
            <option value="group">Grupo (según filtros)</option>
            <option value="single">Producto individual</option>
          </select>
          {mode === 'single' && (
            <select value={singleId} onChange={e => setSingleId(e.target.value)} className={inputCls}>
              <option value="">— Elegir producto —</option>
              {(products || []).map(p => (
                <option key={p.id} value={p.id}>{p.name} ({fmt(p.sale_price_manual)})</option>
              ))}
            </select>
          )}
          <input
            type="number" step="1" value={percent} onChange={e => setPercent(e.target.value)}
            placeholder="Ej. 10 o -50" className={`${inputCls} w-32`}
          />
          <span className="text-[11px] text-slate-400">% sobre precio de venta (negativo = rebaja)</span>
        </div>
      </div>

      {/* 3. Vista previa */}
      <div className="p-3 rounded-2xl bg-card/30 border border-border/50 space-y-3">
        <button onClick={() => setShowPreview(v => !v)} className="flex items-center gap-2 text-xs font-bold text-slate-300 uppercase tracking-wide w-full">
          <Eye className="w-4 h-4" /> 3. Vista previa {showPreview ? '▲' : '▼'}
        </button>
        {showPreview && (
          <>
            <div className="text-xs text-slate-300">
              {pctValid
                ? <>Afectados: <span className="font-bold text-cyan-400">{previewRows.length}</span> · Cambio efectivo: <span className="font-bold text-emerald-400">{changedCount}</span></>
                : <span className="text-amber-400">Escribí un % válido (ej. 10, -50) para ver el cálculo.</span>}
            </div>
            {pctValid && previewRows.length > 0 && (
              <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-800">
                <table className="w-full text-xs">
                  <thead className="bg-slate-800/70 sticky top-0">
                    <tr className="text-slate-400">
                      <th className="text-left p-2">Producto</th>
                      <th className="text-right p-2">Precio actual</th>
                      <th className="text-right p-2">Precio nuevo</th>
                      <th className="text-right p-2">Dif.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map(r => (
                      <tr key={r.id} className={`border-t border-slate-800/60 ${r.changed ? '' : 'opacity-40'}`}>
                        <td className="p-2 text-slate-200 truncate max-w-[220px]">{r.name}</td>
                        <td className="p-2 text-right font-mono text-slate-300">{fmt(r.old_price)}</td>
                        <td className={`p-2 text-right font-mono font-bold ${r.changed ? 'text-emerald-400' : 'text-slate-500'}`}>{fmt(r.new_price)}</td>
                        <td className={`p-2 text-right font-mono ${r.new_price >= r.old_price ? 'text-emerald-500' : 'text-red-400'}`}>
                          {r.changed ? `${r.new_price > r.old_price ? '+' : ''}${fmt(r.new_price - r.old_price)}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <button
              onClick={apply} disabled={!canApply}
              className={`w-full py-2.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition ${canApply
                ? (pct > 0 ? 'bg-emerald-600 hover:bg-emerald-500 text-white' : 'bg-red-600 hover:bg-red-500 text-white')
                : 'bg-slate-800 text-slate-500 cursor-not-allowed'}`}
            >
              {applying ? <Loader2 className="w-4 h-4 animate-spin" /> : pct > 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              {applying ? 'Aplicando…' : `Aplicar ${pct > 0 ? '+' : ''}${pct || 0}% (${changedCount} cambio(s) efectivo(s))`}
            </button>
            {!pctValid && percent !== '' && (
              <div className="flex items-center gap-2 text-xs text-amber-400"><AlertTriangle className="w-4 h-4" /> El % no puede ser 0 ni -100 o menor.</div>
            )}
          </>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-red-900/40 border border-red-700/50 text-red-200 text-xs">
          <AlertTriangle className="w-4 h-4" /> {error}
        </div>
      )}

      {result && (
        <div className="p-3 rounded-xl bg-emerald-900/30 border border-emerald-700/50 text-emerald-200 text-xs space-y-1">
          <div className="flex items-center gap-2 font-bold"><CheckCircle2 className="w-4 h-4" />
            {result.idempotent ? 'Lote ya aplicado (idempotente, sin cambios nuevos).' : `Aplicado: ${result.affected ?? result.changes?.length ?? 0} producto(s).`}
          </div>
          <div className="text-emerald-300/70">Lote <span className="font-mono">{result.batch_id}</span> registrado en el historial de cambios de precios.</div>
        </div>
      )}

      {/* EXCEL-05: historial del producto individual seleccionado */}
      {mode === 'single' && singleId && (
        <div className="p-3 rounded-2xl bg-card/30 border border-border/50 space-y-2">
          <div className="text-xs font-bold text-slate-300 uppercase tracking-wide flex items-center gap-2">
            <History className="w-4 h-4 text-cyan-400" /> Historial de precios del producto
          </div>
          {histLoading ? (
            <div className="flex items-center gap-2 text-xs text-slate-400 py-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Cargando…</div>
          ) : !hist || hist.total === 0 ? (
            <div className="text-xs text-slate-500 py-2">Sin cambios de precio registrados para este producto.</div>
          ) : (
            <>
              <div className="text-[11px] text-slate-400">
                {hist.product?.name && <span className="font-bold text-slate-300">{hist.product.name} · </span>}
                Precio actual: <span className="font-bold text-cyan-400">{fmt(hist.product?.sale_price_manual)}</span> · {hist.total} cambio(s)
              </div>
              <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-800">
                <table className="w-full text-xs">
                  <thead className="bg-slate-800/70 sticky top-0">
                    <tr className="text-slate-400">
                      <th className="text-left p-2">Fecha</th>
                      <th className="text-left p-2">Quién</th>
                      <th className="text-right p-2">Anterior → Nuevo</th>
                      <th className="text-left p-2">% / Lote</th>
                    </tr>
                  </thead>
                  <tbody>
                    {hist.changes.map(c => (
                      <tr key={c.id} className="border-t border-slate-800/60">
                        <td className="p-2 text-slate-300 whitespace-nowrap">{String(c.date || '').slice(0, 10)}</td>
                        <td className="p-2 text-slate-300">{c.user || '—'}</td>
                        <td className="p-2 text-right font-mono whitespace-nowrap">
                          <span className="text-slate-400">{fmt(c.old_price)}</span>
                          <span className="mx-1 text-slate-500">→</span>
                          <span className={c.new_price >= c.old_price ? 'text-emerald-400 font-bold' : 'text-red-400 font-bold'}>{fmt(c.new_price)}</span>
                        </td>
                        <td className="p-2 text-slate-400">
                          {c.percent != null ? `${c.percent > 0 ? '+' : ''}${c.percent}%` : ''}
                          {c.batch_id && <span className="block font-mono text-[10px] text-slate-500 truncate max-w-[140px]" title={c.batch_id}>{c.mode === 'single' ? 'individual' : 'masivo'}: {c.batch_id}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* EXCEL-06: historial de aumentos y rebajas (eventos por lote) */}
      <PriceBatchesHistory />

    </div>
  );
}

// EXCEL-06: sub-sección 'Historial' de la pestaña Precios — eventos de cambio
// (masivo e individual), acordeón estilo /historial/traslados con stopPropagation.
function PriceBatchesHistory() {
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState(null);
  const [show, setShow] = useState(false);

  const load = React.useCallback(() => {
    setLoading(true);
    const params = {};
    if (from) params.from = from;
    if (to) params.to = to;
    api.get('/prices/batches', { params })
      .then(res => setBatches(res.data.batches || []))
      .catch(() => setBatches([]))
      .finally(() => setLoading(false));
  }, [from, to]);

  React.useEffect(() => { if (show) load(); }, [show, load]);

  const toggle = (batchId) => {
    setOpen(prev => (prev === batchId ? null : batchId));
    if (open !== batchId) {
      setDetail(null);
      api.get(`/prices/batches/${encodeURIComponent(batchId)}`)
        .then(res => setDetail(res.data))
        .catch(() => setDetail(null));
    }
  };

  const cls = "px-2.5 py-1.5 h-9 rounded-xl border border-slate-700 bg-slate-800 text-foreground text-xs font-bold shadow-sm outline-none focus:border-cyan-500";
  const fFmt = (n) => Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 0, useGrouping: false });

  return (
    <div className="p-3 rounded-2xl bg-card/30 border border-border/50 space-y-3">
      <button onClick={(e) => { e.stopPropagation(); setShow(v => !v); }} className="flex items-center gap-2 text-xs font-bold text-slate-300 uppercase tracking-wide w-full">
        <History className="w-4 h-4 text-cyan-400" /> Historial de aumentos y rebajas {show ? '▲' : '▼'}
      </button>
      {show && (
        <>
          <div className="flex flex-wrap gap-2 items-center">
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={cls} />
            <span className="text-slate-500 text-xs">→</span>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className={cls} />
            <button onClick={(e) => { e.stopPropagation(); load(); }} className="px-3 py-1.5 h-9 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5">
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />} Ver
            </button>
          </div>
          {batches.length === 0 ? (
            <div className="text-xs text-slate-500 py-2">Sin eventos en el rango seleccionado.</div>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {batches.map(b => (
                <div key={b.batch_id} className="rounded-xl border border-slate-800 bg-slate-800/40 overflow-hidden">
                  <button onClick={() => toggle(b.batch_id)} className="w-full text-left p-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs hover:bg-slate-800/70">
                    {open === b.batch_id ? <ChevronDown className="w-4 h-4 text-cyan-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />}
                    <span className="text-slate-300 whitespace-nowrap">{String(b.date || '').slice(0, 10)}</span>
                    <span className="font-bold text-slate-200">{b.user || '—'}</span>
                    <span className={`font-bold ${Number(b.percent) > 0 ? 'text-emerald-400' : 'text-red-400'}`}>{Number(b.percent) > 0 ? '+' : ''}{b.percent}%</span>
                    <span className="px-1.5 py-0.5 rounded-full bg-slate-700/60 text-[10px] text-slate-300 uppercase">{b.mode === 'single' ? 'Individual' : 'Masivo'}</span>
                    <span className="text-slate-400">{b.products_affected ?? b.affected ?? 0} producto(s)</span>
                    {(b.businesses || []).length > 0 && <span className="text-slate-500 truncate max-w-[120px]">{b.businesses.join(', ')}</span>}
                    {b.group_desc && <span className="text-slate-500 truncate max-w-[220px] italic" title={b.group_desc}>{b.group_desc}</span>}
                  </button>
                  {open === b.batch_id && (
                    <div onClick={(e) => e.stopPropagation()} className="border-t border-slate-800 p-2 bg-slate-900/60">
                      {b.note && <div className="text-[11px] text-slate-400 mb-1.5 italic">Nota: {b.note}</div>}
                      {!detail ? (
                        <div className="flex items-center gap-2 text-xs text-slate-400 py-1"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Cargando detalle…</div>
                      ) : (
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-slate-500">
                              <th className="text-left p-1.5">Producto</th>
                              <th className="text-right p-1.5">Anterior → Nuevo</th>
                              <th className="text-right p-1.5">Dif.</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.changes.map(c => (
                              <tr key={c.id} className="border-t border-slate-800/60">
                                <td className="p-1.5 text-slate-300 truncate max-w-[240px]">{c.name}</td>
                                <td className="p-1.5 text-right font-mono whitespace-nowrap">
                                  <span className="text-slate-400">{fFmt(c.old_price)}</span>
                                  <span className="mx-1 text-slate-500">→</span>
                                  <span className={c.new_price >= c.old_price ? 'text-emerald-400 font-bold' : 'text-red-400 font-bold'}>{fFmt(c.new_price)}</span>
                                </td>
                                <td className={`p-1.5 text-right font-mono ${c.diff >= 0 ? 'text-emerald-500' : 'text-red-400'}`}>{c.diff >= 0 ? '+' : ''}{fFmt(c.diff)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
