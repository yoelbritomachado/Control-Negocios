import React, { useMemo, useState } from 'react';
import { Ban, CheckCircle2, ClipboardList, Plus, Search, Send, X } from 'lucide-react';
import {
  ITEM_STATUS_LABEL,
  ITEM_STATUS_STYLE,
  entryDocStatus,
  entryStatusLabel,
  isAppliableEntryDoc
} from './entryShared';

/**
 * Buscador de producto para asociar una línea pendiente (product_id null) del borrador.
 * Resuelve vía PATCH /api/entry-docs/:id/items/:itemId/resolve.
 */
function PendingItemResolver({ item, products, busy, onResolve, onDiscard }) {
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return [];
    return products.filter(p => `${p.name || ''} ${p.code || ''}`.toLowerCase().includes(term)).slice(0, 8);
  }, [products, query]);

  return (
    <div className="relative">
      <Search className="absolute left-3 top-2.5 w-4 h-4 text-muted-foreground" />
      <input
        value={query}
        disabled={busy}
        onChange={e => setQuery(e.target.value)}
        placeholder="Buscar producto existente para asociar…"
        className="w-full rounded-xl border border-amber-500/40 bg-slate-900/70 pl-9 pr-3 py-2 text-sm text-foreground disabled:opacity-50"
      />
      {matches.length > 0 && (
        <div className="absolute z-20 mt-1 w-full rounded-xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
          {matches.map(p => (
            <button
              key={p.id}
              type="button"
              disabled={busy}
              onClick={() => { setQuery(''); onResolve(item.id, p.id); }}
              className="w-full px-3 py-2 flex items-center justify-between gap-3 hover:bg-slate-800 text-left disabled:opacity-50"
            >
              <span className="truncate">
                <strong>{p.name}</strong>
                <small className="block text-muted-foreground">{p.code || 'Sin código'}</small>
              </span>
              <Plus className="w-4 h-4 text-cyan-400" />
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => onDiscard(item.id)}
        className="mt-2 px-3 py-1.5 rounded-lg bg-rose-600/70 hover:bg-rose-600 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50"
      >
        <Ban className="w-3.5 h-3.5" />Descartar línea
      </button>
    </div>
  );
}

/**
 * Panel de revisión de un documento de entrada. Se usa tanto en el registro
 * (borrador recién preparado) como en el historial (borradores abiertos que se reanudan),
 * para no dejar borradores huérfanos y evitar duplicar lógica.
 */
export default function DraftReviewPanel({
  doc,
  products = [],
  busyItemId = null,
  applying = false,
  title,
  onResolve,
  onDiscard,
  onApply,
  onClose
}) {
  if (!doc) return null;

  const items = doc.items || [];
  const pendingItems = items.filter(i => i.status === 'pending');
  const activeItems = items.filter(i => i.status !== 'discarded');
  const status = entryDocStatus(doc);
  const canApply = isAppliableEntryDoc(doc) && pendingItems.length === 0 && activeItems.length > 0;

  return (
    <section className="rounded-2xl border border-amber-500/30 bg-card/40 overflow-hidden" data-testid="entry-draft-review">
      <div className="px-4 py-3 border-b border-border/50 flex items-center justify-between flex-wrap gap-2">
        <h3 className="font-bold flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-amber-400" />
          {title || `Revisión del documento #${doc.id}`}
        </h3>
        <div className="flex items-center gap-2 text-xs">
          <span className="px-2 py-0.5 rounded-full border bg-amber-500/15 text-amber-300 border-amber-500/40">{pendingItems.length} pendientes</span>
          <span className="px-2 py-0.5 rounded-full border bg-emerald-500/15 text-emerald-300 border-emerald-500/40">{activeItems.length} activas</span>
          <span className="px-2 py-0.5 rounded-full border bg-slate-500/10 text-slate-300 border-slate-500/30">estado: {entryStatusLabel(doc)}</span>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {items.length === 0 && <p className="text-sm text-muted-foreground">Este documento no tiene líneas.</p>}
        {items.map(item => (
          <div key={item.id} className="rounded-xl border border-border/50 bg-slate-900/40 p-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className={`font-semibold truncate ${item.status === 'discarded' ? 'line-through text-muted-foreground' : ''}`}>{item.name}</p>
                <p className="text-xs text-muted-foreground">
                  Cantidad: {item.quantity} · Costo MX: {item.cost_mx} · Precio MN: {item.sale_price_manual}
                  {item.product_id ? ` · producto #${item.product_id}` : ' · sin producto asociado'}
                </p>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${ITEM_STATUS_STYLE[item.status] || ITEM_STATUS_STYLE.discarded}`}>
                {ITEM_STATUS_LABEL[item.status] || item.status}
              </span>
            </div>
            {item.status === 'pending' && (onResolve || onDiscard) && (
              <div className="mt-3">
                <PendingItemResolver
                  item={item}
                  products={products}
                  busy={busyItemId === item.id}
                  onResolve={onResolve}
                  onDiscard={onDiscard}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="p-4 border-t border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {pendingItems.length > 0
            ? 'Asociá o descartá todas las líneas pendientes para habilitar la aplicación.'
            : activeItems.length === 0
              ? 'No quedan líneas activas: descartá o corregí el documento.'
              : status === 'pending_review'
                ? 'Sin líneas pendientes pero el documento sigue en revisión: recargá el historial.'
                : 'Documento listo: al aplicar se sumará el stock al almacén seleccionado.'}
        </p>
        <div className="flex items-center gap-2">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-slate-600 hover:bg-slate-500 text-white font-bold flex items-center gap-2"
            >
              <X className="w-4 h-4" />Cerrar
            </button>
          )}
          {onApply && (
            <button
              type="button"
              onClick={onApply}
              disabled={!canApply || applying}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold flex items-center gap-2"
            >
              {applying ? <><CheckCircle2 className="w-4 h-4" />Aplicando…</> : <><Send className="w-4 h-4" />Aplicar al almacén</>}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
