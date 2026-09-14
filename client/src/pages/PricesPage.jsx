import React, { useState, useMemo } from 'react';
import { fetchProductTags } from '../api';
import api from '../api';
import {
  DollarSign, TrendingUp, TrendingDown, Eye, CheckCircle2, Loader2, AlertTriangle
} from 'lucide-react';

// EXCEL-03: mismo redondeo que el server (server/routes_prices_bulk.js).
// Regla de Yoe: nunca precios tipo 3.250 — siempre a 100 en 100, mínimo 100.
export function roundToHundreds(x) {
  const n = Number(x) || 0;
  if (n <= 0) return 0;
  return Math.max(100, Math.round(n / 100) * 100);
}

const fmt = (n) => Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 0 });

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
    </div>
  );
}
