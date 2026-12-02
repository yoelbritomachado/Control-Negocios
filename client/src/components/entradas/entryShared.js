// Helpers compartidos del flujo avanzado de entradas (borrador → revisión → aplicar).
// Módulo plano, sin componentes: así no rompe la regla react-refresh/only-export-components.
//
// Contrato del backend (server/entry_docs.js):
//   entry_docs.stock_status ∈ legacy | draft | pending_review | ready | applied | reversed
//   entry_doc_items.status  ∈ matched | pending | discarded | applied
// Las transiciones auditables usan POST /archive y POST /void; el documento persiste
// con su estado y motivo en vez de desaparecer por DELETE.

export const ITEM_STATUS_LABEL = {
  matched: 'Asociada',
  pending: 'Pendiente',
  discarded: 'Descartada',
  applied: 'Aplicada'
};

export const ITEM_STATUS_STYLE = {
  matched: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  applied: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  pending: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  discarded: 'bg-slate-500/10 text-slate-300 border-slate-500/30'
};

// Estados en los que el documento sigue abierto: admite revisión, resolución y aplicación.
export const OPEN_ENTRY_STATUSES = ['draft', 'pending_review', 'ready'];

// El server solo aplica documentos en estado draft o ready (pending_review está bloqueado).
export const APPLIABLE_ENTRY_STATUSES = ['draft', 'ready'];

export const DOC_STATUS_LABEL = {
  legacy: 'Legado (histórico)',
  draft: 'Borrador',
  pending_review: 'Pendiente de revisión',
  ready: 'Lista para aplicar',
  applied: 'Aplicada',
  reversed: 'Anulada / revertida',
  voided: 'Anulada / revertida',
  archived: 'Archivada'
};

export const DOC_STATUS_STYLE = {
  legacy: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  draft: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
  pending_review: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  ready: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  applied: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  reversed: 'bg-slate-500/10 text-slate-300 border-slate-500/30',
  voided: 'bg-slate-500/10 text-slate-300 border-slate-500/30',
  archived: 'bg-slate-500/10 text-slate-300 border-slate-500/30'
};

/** Estado efectivo del documento. El server lo persiste en `stock_status`. */
export const entryDocStatus = doc => doc?.stock_status || doc?.status || (doc?.source === 'legacy' ? 'legacy' : 'draft');

export const entryStatusLabel = doc => DOC_STATUS_LABEL[entryDocStatus(doc)] || entryDocStatus(doc);

/** Un documento es revisable/aplicable mientras siga abierto (no applied/reversed/legacy). */
export const isOpenEntryDoc = doc => OPEN_ENTRY_STATUSES.includes(entryDocStatus(doc));

/** Solo los estados draft/ready pueden aplicarse: pending_review y applied no. */
export const isAppliableEntryDoc = doc => APPLIABLE_ENTRY_STATUSES.includes(entryDocStatus(doc));

/** Un documento aplicado/revertido es auditoría inmutable: no se edita ni se borra en duro. */
export const isLockedEntryDoc = doc => ['applied', 'reversed', 'voided', 'archived'].includes(entryDocStatus(doc));

export const activeCompanyFromStorage = () => {
  try { return JSON.parse(localStorage.getItem('mch_active_company')) || null; } catch (_) { return null; }
};

export const entryErrorMessage = (error, fallback) =>
  (error && error.response && error.response.data && error.response.data.error) ||
  (error && error.message) ||
  fallback;

export const todayIsoDate = () => new Date().toISOString().slice(0, 10);

export const newEntryIdempotencyKey = () =>
  (globalThis.crypto && globalThis.crypto.randomUUID
    ? globalThis.crypto.randomUUID()
    : `entry-${Date.now()}-${Math.random().toString(16).slice(2)}`);

export const fmtQty = n => (Number(n) || 0).toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
