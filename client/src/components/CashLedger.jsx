import React, { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../api';
import {
    History, Loader2, TrendingUp, TrendingDown, Scale, CalendarDays,
    ShoppingBag, Receipt, Undo2, Coins, Banknote, Plus, SlidersHorizontal, Info
} from 'lucide-react';

/**
 * EXCEL-11 — Historial de Control de Efectivo (SOLO LECTURA).
 * Lista cronológica unificada de todas las variaciones de una bolsa en el mes:
 * ajuste de apertura, ventas por día, inyecciones, gastos, devoluciones,
 * compras de divisas y pagos de salario. Fuente: GET /api/cash-control/ledger.
 */
const TYPE_META = {
    ajuste_apertura: { label: 'Ajuste de apertura', icon: SlidersHorizontal, cls: 'text-amber-400 bg-amber-500/10 border-amber-500/30' },
    venta: { label: 'Ventas del día', icon: ShoppingBag, cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30' },
    inyeccion: { label: 'Inyección de fondo', icon: Plus, cls: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30' },
    gasto: { label: 'Gasto', icon: Receipt, cls: 'text-rose-400 bg-rose-500/10 border-rose-500/30' },
    devolucion: { label: 'Devolución', icon: Undo2, cls: 'text-orange-400 bg-orange-500/10 border-orange-500/30' },
    compra_divisas: { label: 'Compra de divisas', icon: Coins, cls: 'text-violet-400 bg-violet-500/10 border-violet-500/30' },
    pago_salario: { label: 'Pago de salario', icon: Banknote, cls: 'text-blue-400 bg-blue-500/10 border-blue-500/30' },
};

const BAG_LABELS = { mn: 'Bolsa MN', transfer: 'Transferencias', usd: 'Bolsa USD', eur: 'Bolsa EUR' };
const SYM = { mn: '$', transfer: '$', usd: 'USD', eur: 'EUR' };

const fmtMoney = (v) => {
    const n = Number(v ?? 0);
    if (Number.isNaN(n)) return '0.00';
    return n.toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
};

const fmtDate = (iso) => {
    try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return String(iso || '—');
        return d.toLocaleDateString('es-CU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch (_) { return String(iso || '—'); }
};
const fmtTime = (iso) => {
    try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleTimeString('es-CU', { hour: '2-digit', minute: '2-digit' });
    } catch (_) { return ''; }
};

export default function CashLedger({ scope, period, companyTick }) {
    const [bag, setBag] = useState('mn');
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [open, setOpen] = useState(true);

    const load = useCallback(async (silent = false) => {
        if (!silent) setLoading(true);
        setError(null);
        try {
            const params = new URLSearchParams({ bag, period });
            if (scope) params.set('business', scope);
            // Fase Empresas: scope por empresa activa (mismo patrón que AnalysisPage)
            try {
                const saved = JSON.parse(localStorage.getItem('mch_active_company'));
                if (saved?.id != null) params.set('company_id', String(saved.id));
            } catch (_) { /* sin empresa activa: consolidado */ }
            const res = await api.get(`/cash-control/ledger?${params.toString()}`, { timeout: 10000 });
            setData(res.data);
        } catch (e) {
            setError(e.response?.data?.error || e.message);
        } finally {
            setLoading(false);
        }
    }, [bag, scope, period]);

    // companyTick: lo incrementa CashControlPage en cada cambio de empresa
    // (mismo mecanismo que DefinitiveControl) para recargar el libro mayor.
    useEffect(() => { load(); }, [load, companyTick]);

    const lines = useMemo(() => data?.lines || [], [data]);
    const running = useMemo(() => {
        let bal = Number(data?.opening_balance ?? 0) + Number(data?.opening_adjustment ?? 0);
        return lines.map(l => { bal = Math.round((bal + Number(l.amount || 0)) * 100) / 100; return bal; });
    }, [lines, data]);

    return (
        <div className="glass-card p-4 sm:p-5 space-y-4">
            {/* Header + selector de bolsa */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-center gap-2">
                    <History className="w-5 h-5 text-cyan-400" />
                    <h2 className="text-lg font-semibold">Historial del período</h2>
                    <span className="text-xs text-slate-400 hidden sm:inline">· solo lectura</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    {Object.entries(BAG_LABELS).map(([k, lbl]) => (
                        <button
                            key={k}
                            onClick={() => setBag(k)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${bag === k
                                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                                : 'bg-secondary/40 text-slate-400 border border-transparent hover:bg-secondary/70'
                            }`}
                        >
                            {lbl}
                        </button>
                    ))}
                    <button onClick={() => load()} className="ml-1 p-1.5 rounded-lg hover:bg-secondary/70 text-slate-400" title="Actualizar">
                        <Loader2 className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                    </button>
                </div>
            </div>

            {loading && !data ? (
                <div className="flex items-center justify-center py-10">
                    <Loader2 className="w-6 h-6 animate-spin text-cyan-400" />
                </div>
            ) : error ? (
                <div className="flex items-center gap-2 text-rose-400 text-sm p-3 rounded-lg bg-rose-500/10 border border-rose-500/30">
                    <Info className="w-4 h-4" /> {error}
                </div>
            ) : data && (
                <>
                    {/* Resumen: saldo inicial heredado → saldo final */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="p-3 rounded-xl bg-slate-500/10 border border-slate-500/20">
                            <p className="text-xs text-slate-400 mb-1">Saldo inicial (heredado)</p>
                            <p className="text-lg font-bold text-slate-200">{SYM[bag]} {fmtMoney(data.opening_balance)}</p>
                        </div>
                        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                            <p className="text-xs text-slate-400 mb-1">+ Entradas del mes</p>
                            <p className="text-lg font-bold text-emerald-400">{SYM[bag]} {fmtMoney(data.total_income)}</p>
                        </div>
                        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20">
                            <p className="text-xs text-slate-400 mb-1">− Salidas del mes</p>
                            <p className="text-lg font-bold text-rose-400">{SYM[bag]} {fmtMoney(Math.abs(data.total_expense))}</p>
                        </div>
                        <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/20">
                            <p className="text-xs text-slate-400 mb-1">Saldo final</p>
                            <p className="text-lg font-bold text-cyan-300 flex items-center gap-1">
                                <Scale className="w-4 h-4" /> {SYM[bag]} {fmtMoney(data.closing_balance)}
                            </p>
                        </div>
                    </div>

                    {/* Lista cronológica */}
                    <div>
                        <button
                            onClick={() => setOpen(o => !o)}
                            className="flex items-center gap-2 text-xs uppercase tracking-wider text-slate-400 font-semibold mb-2 hover:text-slate-200"
                        >
                            <CalendarDays className="w-4 h-4" />
                            Movimientos ({data.count}) · {period}
                            <span className="text-[10px] normal-case">{open ? '▼' : '▶'}</span>
                        </button>
                        {open && (
                            <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                                {data.opening_adjustment !== 0 && lines.length === 0 && (
                                    <p className="text-xs text-slate-400 p-3">Solo ajuste de apertura en el período.</p>
                                )}
                                {lines.map((l, i) => {
                                    const meta = TYPE_META[l.type] || { label: l.type, icon: Receipt, cls: 'text-slate-400 bg-secondary/40 border-transparent' };
                                    const Icon = meta.icon;
                                    const pos = Number(l.amount) > 0;
                                    return (
                                        <div key={i} className="flex items-start gap-3 p-2.5 rounded-lg bg-secondary/30 border border-border/60">
                                            <div className={`mt-0.5 p-1.5 rounded-lg border ${meta.cls}`}>
                                                <Icon className="w-3.5 h-3.5" />
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-baseline justify-between gap-2">
                                                    <span className="text-sm font-medium">{meta.label}</span>
                                                    <span className={`text-sm font-bold tabular-nums ${pos ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                        {pos ? '+' : '−'}{SYM[bag]} {fmtMoney(Math.abs(l.amount))}
                                                    </span>
                                                </div>
                                                <div className="flex items-center justify-between gap-2 mt-0.5">
                                                    <p className="text-xs text-slate-400 truncate">{l.reference || '—'}</p>
                                                    <p className="text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                                                        {fmtDate(l.date)} {fmtTime(l.date)}
                                                    </p>
                                                </div>
                                            </div>
                                            <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap mt-1 hidden sm:inline" title="Saldo acumulado">
                                                = {SYM[bag]} {fmtMoney(running[i])}
                                            </span>
                                        </div>
                                    );
                                })}
                                {lines.length === 0 && data.opening_adjustment === 0 && (
                                    <p className="text-xs text-slate-400 p-3">Sin movimientos en {period}.</p>
                                )}
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
