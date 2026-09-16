import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
    AreaChart, Area, BarChart, Bar, LineChart, Line, XAxis, YAxis,
    CartesianGrid, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, Legend,
} from 'recharts';
import { TopProductsCard } from '../components/TopProductsCard';
import { FundsDistribution } from '../components/FundsDistribution';
import { InventoryHealth } from '../components/InventoryHealth';
import {
    BarChart3, RefreshCw, Loader2, Calendar, TrendingUp, TrendingDown,
    ShoppingBag, Boxes, Users, AlertTriangle, Scale, ChevronDown, ChevronRight,
    Landmark, Wallet, Lightbulb, ArrowRight,
} from 'lucide-react';

const fmtMoney = (v) => {
    const n = Number(v ?? 0);
    if (Number.isNaN(n)) return '0';
    return n.toLocaleString('es-CU', { maximumFractionDigits: n % 1 === 0 ? 0 : 2, useGrouping: false });
};
const fmtShort = (v) => {
    const n = Number(v ?? 0);
    if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
    return `${n}`;
};
const num = (v) => { const n = Number(v); return Number.isNaN(n) ? 0 : n; };

// ---------- períodos (sin saldos arrastrados: análisis on-the-fly) ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PERIODS = {
    semana:  { label: 'Esta semana' },
    mes:     { label: 'Este mes' },
    mesPrev: { label: 'Mes pasado' },
    anio:    { label: 'Este año' },
    custom:  { label: 'Personalizado' },
};
function rangeFor(key) {
    const now = new Date();
    if (key === 'mes') {
        const f = new Date(now.getFullYear(), now.getMonth(), 1);
        return { from: iso(f), to: iso(now) };
    }
    if (key === 'mesPrev') {
        const f = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const t = new Date(now.getFullYear(), now.getMonth(), 0);
        return { from: iso(f), to: iso(t) };
    }
    if (key === 'semana') {
        const dow = (now.getDay() + 6) % 7;
        const f = new Date(now); f.setDate(now.getDate() - dow);
        return { from: iso(f), to: iso(now) };
    }
    if (key === 'anio') return { from: `${now.getFullYear()}-01-01`, to: iso(now) };
    return null;
}
// Período equivalente anterior (para tendencias de los KPIs)
function previousRange(from, to) {
    const f = new Date(`${from}T00:00:00`), t = new Date(`${to}T00:00:00`);
    const days = Math.max(1, Math.round((t - f) / 86400000) + 1);
    const pf = new Date(f); pf.setDate(f.getDate() - days);
    const pt = new Date(f); pt.setDate(f.getDate() - 1);
    return { from: iso(pf), to: iso(pt) };
}
const monthLabel = (m) => {
    const [y, mo] = m.split('-').map(Number);
    return ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][mo - 1] + (y !== new Date().getFullYear() ? ` ${String(y).slice(2)}` : '');
};

const MESES_NOMBRE = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];

const CARD = "bg-slate-900/60 border border-slate-800 rounded-2xl p-4 md:p-5";
const CHART_COLORS = ['#22d3ee', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb923c', '#94a3b8'];

// Tooltip oscuro compartido
const DarkTooltip = ({ active, payload, label, money = true }) => {
    if (!active || !payload?.length) return null;
    return (
        <div className="bg-slate-900/95 backdrop-blur-xl border border-slate-700 rounded-xl p-3 shadow-2xl text-white max-w-56">
            <p className="text-xs font-semibold text-slate-400 mb-1.5">{label}</p>
            {payload.map((pl, i) => (
                <p key={i} className="text-sm flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full inline-block" style={{ background: pl.color || pl.fill }} />
                    <span className="text-slate-300">{pl.name}:</span>
                    <span className="font-bold">{money ? `$${fmtMoney(pl.value)}` : pl.value}</span>
                </p>
            ))}
        </div>
    );
};

// KPI con tendencia vs período anterior equivalente
function KpiCard({ icon: Icon, label, value, prev, partial = false, invert = false }) {
    let delta = null;
    let trend = 'neutral';
    if (prev !== null && prev !== undefined && Number(prev) > 0 && num(value) >= 0) {
        delta = ((num(value) - num(prev)) / num(prev)) * 100;
        trend = delta > 0.05 ? 'up' : delta < -0.05 ? 'down' : 'neutral';
    }
    const good = invert ? (trend === 'down' || trend === 'neutral') : (trend === 'up' || trend === 'neutral');
    return (
        <div className={`${CARD} min-w-0`}>
            <div className="flex items-center gap-2 text-slate-400 text-xs mb-1.5">
                {Icon && <Icon className="w-4 h-4 shrink-0" />}
                <span className="truncate">{label}</span>
            </div>
            <div className="text-xl md:text-2xl font-bold text-white truncate">{value}</div>
            <div className="text-xs mt-1.5 flex items-center gap-2 flex-wrap">
                {delta !== null ? (
                    <span className={`inline-flex items-center gap-1 font-semibold ${(invert ? trend === 'down' : trend === 'up') ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {trend === 'up' ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                        {Math.abs(delta).toFixed(1)}%
                    </span>
                ) : (
                    <span className="text-slate-500">— sin comparación</span>
                )}
                {prev !== null && prev !== undefined && num(prev) > 0 && <span className="text-slate-500">vs ${fmtShort(prev)}</span>}
                {prev !== null && prev !== undefined && num(prev) === 0 && <span className="text-slate-500">· sin datos del período anterior</span>}
                {partial && <span className="text-amber-400/90">· período en curso</span>}
            </div>
        </div>
    );
}

export default function AnalysisPage() {
    const [periodKey, setPeriodKey] = useState('mes');
    const [customFrom, setCustomFrom] = useState('');
    const [customTo, setCustomTo] = useState('');
    const [business, setBusiness] = useState('');
    const [data, setData] = useState(null);
    const [prevData, setPrevData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [othersOpen, setOthersOpen] = useState(false);

    const range = useMemo(() => {
        if (periodKey === 'custom') return customFrom && customTo ? { from: customFrom, to: customTo } : null;
        return rangeFor(periodKey);
    }, [periodKey, customFrom, customTo]);

    const load = useCallback(async () => {
        if (!range) return;
        setLoading(true); setError(null);
        try {
            const params = new URLSearchParams({ from: range.from, to: range.to });
            if (business) params.append('business', business);
            // Fase Empresas: scope por empresa activa (leída del mismo localStorage key del Sidebar)
            try {
                const saved = JSON.parse(localStorage.getItem('mch_active_company'));
                if (saved?.id) params.append('company_id', String(saved.id));
            } catch (_) { /* sin empresa activa: consolidado */ }
            const res = await fetchWithPrev(params, business, range);
            setData(res.current); setPrevData(res.prev);
        } catch (e) {
            setError(e?.response?.data?.error || e?.message || 'Error de análisis');
        } finally {
            setLoading(false);
        }
    }, [range, business]);

    useEffect(() => { load(); }, [load]);

    // Recargar cuando cambia la empresa activa (selector del Sidebar en la MISMA pestaña,
    // vía evento custom, u otra pestaña vía evento 'storage')
    useEffect(() => {
        const onCompanyChange = () => load();
        const onStorage = (e) => { if (e.key === 'mch_active_company') load(); };
        window.addEventListener('mch_company_changed', onCompanyChange);
        window.addEventListener('storage', onStorage);
        return () => {
            window.removeEventListener('mch_company_changed', onCompanyChange);
            window.removeEventListener('storage', onStorage);
        };
    }, [load]);

    async function fetchWithPrev(params, business, range) {
        const p2 = new URLSearchParams(params);
        const prev = previousRange(range.from, range.to);
        p2.set('from', prev.from); p2.set('to', prev.to);
        const api = (await import('../api')).default;
        const [cur, prv] = await Promise.all([
            api.get(`/analysis?${params.toString()}`, { timeout: 15000 }),
            api.get(`/analysis?${p2.toString()}`, { timeout: 15000 }).catch(() => null),
        ]);
        return { current: cur.data, prev: prv?.data || null };
    }

    const pl = data?.pl || {};
    const monthly = useMemo(() => (data?.monthly || []).map(m => ({ ...m, label: monthLabel(m.month) })), [data]);
    const expensesPie = useMemo(() =>
        (data?.gastos_por_tipo || []).filter(g => num(g.t) > 0).map(g => ({ name: g.tipo || 'Otros', value: num(g.t) })),
    [data]);

    // ¿período parcial? (el 'to' alcanza hoy)
    const isPartial = useMemo(() => {
        if (!range) return false;
        const today = iso(new Date());
        return range.to >= today;
    }, [range]);

    // Cascada ventas -> ganancia neta
    const waterfall = useMemo(() => {
        if (!data) return [];
        const steps = [
            { name: 'Ventas', value: num(pl.ventas), type: 'total' },
            { name: 'Costo vendido', value: -num(pl.costo_mercancia), type: 'neg' },
            { name: 'Gan. parcial', value: num(pl.ganancias_parciales), type: 'total' },
            { name: 'Gastos', value: -num(pl.gastos), type: 'neg' },
            { name: 'Salarios', value: -num(pl.salarios), type: 'neg' },
            { name: 'Gan. neta', value: num(pl.ganancias_netas), type: 'final' },
        ];
        // transformar a formato waterfall: base acumulada + delta
        let acc = 0;
        return steps.map(s => {
            if (s.type === 'total' || s.type === 'final') {
                const bar = { name: s.name, base: 0, delta: s.value, total: s.value, type: s.type };
                acc = s.type === 'total' ? s.value : acc;
                return bar;
            }
            const base = acc + s.value;
            const bar = { name: s.name, base: Math.min(acc, base), delta: Math.abs(s.value), total: s.value, type: s.type };
            acc = base;
            return bar;
        });
    }, [data, pl]);

    // Lectura del período (insights derivados de datos reales; nada inventado)
    const insights = useMemo(() => {
        const out = [];
        if (!data) return out;
        if (num(pl.ventas) > 0 && num(pl.gastos) > 0) {
            const top = (data.gastos_por_tipo || [])[0];
            if (top && num(top.t) > 0) {
                const pct = ((num(top.t) / num(pl.gastos)) * 100).toFixed(1);
                out.push(`${top.tipo || 'Otros'} representa ${pct}% de los gastos del período.`);
            }
        }
        if (prevData?.pl && num(prevData.pl.ventas) > 0 && num(pl.ventas) > 0) {
            const d = ((num(pl.ventas) - num(prevData.pl.ventas)) / num(prevData.pl.ventas)) * 100;
            out.push(`Ventas ${d >= 0 ? 'crecieron' : 'bajaron'} ${Math.abs(d).toFixed(1)}% respecto al período anterior equivalente ($${fmtShort(prevData.pl.ventas)}).`);
        }
        if (num(pl.ventas) > 0 && num(pl.ganancias_netas) !== 0) {
            out.push(`Margen neto del período: ${pl.rentabilidad_pct}% sobre ventas netas.`);
        }
        if (num(data.mermas) > 0 && num(pl.ventas) > 0) {
            out.push(`Mermas por $${fmtMoney(data.mermas)} (${((num(data.mermas) / num(pl.ventas)) * 100).toFixed(1)}% de las ventas netas).`);
        }
        if (out.length === 0) out.push('Sin suficientes datos en el período para generar observaciones.');
        return out;
    }, [data, prevData, pl]);

    // EXCEL-02: desglose de divisas compradas por moneda en el período (registro global)
    const divisasSub = (() => {
        const byCurrency = data?.currency_purchases?.by_currency;
        if (byCurrency && typeof byCurrency === 'object') {
            const parts = Object.entries(byCurrency)
                .filter(([, v]) => num(v?.divisas) > 0)
                .map(([cur, v]) => `${fmtMoney(v.divisas)} ${cur}`);
            if (parts.length > 0) return parts.join(' + ');
        }
        return data?.currency_purchases?.divisas_in ? `${fmtMoney(data.currency_purchases.divisas_in)} en divisas` : null;
    })();

    const others = [
        { icon: AlertTriangle, label: 'Mermas (valor venta)', value: data?.mermas },
        { icon: TrendingDown, label: 'Rebajas de precios', value: data?.rebajas },
        { icon: TrendingUp, label: 'Aumentos de precios', value: data?.aumentos },
        { icon: Wallet, label: 'Divisas compradas (MN usada)', value: data?.currency_purchases?.mn_out, sub: divisasSub },
        { icon: Landmark, label: 'Entregas a caja (MN)', value: data?.entregas?.mn, sub: num(data?.entregas?.usd) > 0 ? `+ ${fmtMoney(data.entregas.usd)} USD` : null },
    ];

    return (
        <div className="p-4 md:p-6 space-y-4 md:space-y-5 pb-24 max-w-[1400px]">
            {/* Header */}
            <div className="flex items-center gap-2 flex-wrap">
                <BarChart3 className="w-6 h-6 text-amber-400 shrink-0" />
                <h1 className="text-xl font-bold">Análisis</h1>
                <span className="text-xs text-slate-500 hidden sm:inline">Resumen y análisis del negocio</span>
                <button onClick={load} className="ml-auto p-2 rounded-lg border border-slate-700 hover:bg-slate-800" title="Recargar">
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                </button>
            </div>

            {/* Filtros de período */}
            <div className="flex flex-wrap items-center gap-2">
                {Object.entries(PERIODS).map(([k, v]) => (
                    <button key={k} onClick={() => setPeriodKey(k)}
                        className={`px-3 py-1.5 rounded-full text-sm border transition ${periodKey === k
                            ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                            : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}>
                        {v.label}
                    </button>
                ))}
                <select value={business} onChange={e => setBusiness(e.target.value)}
                    className="sm:ml-auto bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-sm">
                    <option value="">Todo el negocio</option>
                    <option value="MCH">MCH</option>
                    <option value="M&R">M&R</option>
                </select>
            </div>
            {periodKey === 'custom' && (
                <div className="flex items-center gap-2 flex-wrap">
                    <Calendar className="w-4 h-4 text-slate-400" />
                    <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-sm" />
                    <ArrowRight className="w-4 h-4 text-slate-500" />
                    <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-sm" />
                    <button onClick={load} disabled={!range}
                        className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500 text-amber-300 text-sm disabled:opacity-40">
                        Analizar
                    </button>
                </div>
            )}
            {range && (
                <div className="text-xs text-slate-500">
                    Período: {range.from} → {range.to}{business ? ` · ${business}` : ' · consolidado'}
                    {isPartial && <span className="text-amber-400/90 ml-2">· incluye días sin transcurrir</span>}
                </div>
            )}

            {error && <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/40 text-rose-300 text-sm">{error}</div>}

            {loading && !data && (
                <div className="flex items-center justify-center py-16 text-slate-500">
                    <Loader2 className="w-6 h-6 animate-spin mr-2" /> Analizando período…
                </div>
            )}

            {data && !loading && (
                <>
                    {/* KPIs con tendencia */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                        <KpiCard icon={ShoppingBag} label="Ventas netas" value={`$${fmtShort(pl.ventas)}`}
                            prev={prevData?.pl?.ventas} partial={isPartial} />
                        <KpiCard icon={TrendingUp} label="Ganancia parcial" value={`$${fmtShort(pl.ganancias_parciales)}`}
                            prev={prevData?.pl?.ganancias_parciales} partial={isPartial} />
                        <KpiCard icon={Scale} label="Ganancia neta" value={`$${fmtShort(pl.ganancias_netas)}`}
                            prev={prevData?.pl?.ganancias_netas} partial={isPartial} />
                        <KpiCard icon={Scale} label="Margen neto" value={`${pl.rentabilidad_pct}%`}
                                                    prev={prevData?.pl?.rentabilidad_pct} partial={isPartial} />
                                            </div>

                                            {/* EXCEL-01: Salarios pagados en el período (global y por negocio) */}
                                            <div className={`${CARD}`}>
                                                <div className="flex items-center gap-2 text-slate-300 text-sm font-semibold mb-1">
                                                    <Wallet className="w-4 h-4 text-violet-400" /> Salarios pagados en el período
                                                </div>
                                                <div className="text-xs text-slate-500 mb-3">Pagos de salario y liquidaciones (incluye cierres de sesión)</div>
                                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                                    <div className="p-3 rounded-xl bg-violet-500/10 border border-violet-500/20">
                                                        <div className="text-xs text-slate-400 mb-1">Total global</div>
                                                        <div className="text-xl font-bold text-white font-mono">${fmtMoney(num(data?.salarios))}</div>
                                                    </div>
                                                    <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/20">
                                                        <div className="text-xs text-slate-400 mb-1">Negocio MCH</div>
                                                        <div className="text-xl font-bold text-white font-mono">${fmtMoney(num(data?.salarios_por_negocio?.['MCH']))}</div>
                                                    </div>
                                                    <div className="p-3 rounded-xl bg-fuchsia-500/10 border border-fuchsia-500/20">
                                                        <div className="text-xs text-slate-400 mb-1">Negocio M&R</div>
                                                        <div className="text-xl font-bold text-white font-mono">${fmtMoney(num(data?.salarios_por_negocio?.['M&R']))}</div>
                                                    </div>
                                                </div>
                                            </div>

                    {/* Evolución mensual: ventas vs ganancia neta */}
                    <div className={`${CARD}`}>
                        <div className="text-sm font-semibold text-slate-300 mb-1">Evolución mensual</div>
                        <div className="text-xs text-slate-500 mb-3">Ventas y ganancia neta · últimos 12 meses</div>
                        <div className="h-56 md:h-64 w-full min-w-0 -ml-2">
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart data={monthly} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                                    <defs>
                                        <linearGradient id="gVentas" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="0%" stopColor="#22d3ee" stopOpacity={0.35} />
                                            <stop offset="100%" stopColor="#22d3ee" stopOpacity={0} />
                                        </linearGradient>
                                        <linearGradient id="gGan" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="0%" stopColor="#34d399" stopOpacity={0.35} />
                                            <stop offset="100%" stopColor="#34d399" stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                                    <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={{ stroke: '#334155' }} />
                                    <YAxis tickFormatter={fmtShort} tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={false} width={44} />
                                    <Tooltip content={<DarkTooltip />} />
                                    <Area type="monotone" dataKey="ventas" name="Ventas" stroke="#22d3ee" strokeWidth={2} fill="url(#gVentas)" />
                                    <Area type="monotone" dataKey="ganancia_neta" name="Ganancia neta" stroke="#34d399" strokeWidth={2} fill="url(#gGan)" />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    </div>

                    {/* Cascada + Inversión mercancía */}
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                        <div className={CARD}>
                            <div className="text-sm font-semibold text-slate-300 mb-1">De ventas a ganancia</div>
                            <div className="text-xs text-slate-500 mb-3">Cascada del período seleccionado</div>
                            {num(pl.ventas) === 0 && num(pl.costo_mercancia) === 0 && num(pl.gastos) === 0 && num(pl.salarios) === 0 ? (
                                <div className="h-56 md:h-64 flex items-center justify-center text-slate-500 text-sm">Sin movimientos en el período</div>
                            ) : (
                            <div className="h-56 md:h-64 w-full min-w-0 -ml-2">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={waterfall} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                                        <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 9 }} tickLine={false} axisLine={{ stroke: '#334155' }} interval={0} angle={-22} textAnchor="end" height={44} />
                                        <YAxis tickFormatter={fmtShort} tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={false} width={44} />
                                        <Tooltip content={<DarkTooltip />} cursor={{ fill: '#1e293b55' }} />
                                        <Bar dataKey="base" stackId="w" fill="transparent" />
                                        <Bar dataKey="delta" stackId="w" name="Monto" radius={[4, 4, 0, 0]}>
                                            {waterfall.map((w, i) => (
                                                <Cell key={i} fill={w.type === 'neg' ? '#fb7185' : w.type === 'final' ? '#34d399' : '#22d3ee'} />
                                            ))}
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                            )}
                        </div>

                        <div className={CARD}>
                            <div className="text-sm font-semibold text-slate-300 mb-1">Inversión en mercancía</div>
                            <div className="text-xs text-slate-500 mb-3">Entradas del período a costo vs. costo de lo vendido</div>
                            <div className="flex items-center gap-3 mb-2">
                                <div className="text-2xl font-bold text-white">${fmtShort(data.inversion)}</div>
                                {prevData && num(prevData.inversion) > 0 && (
                                    <span className={`text-xs font-semibold ${num(data.inversion) >= num(prevData.inversion) ? 'text-emerald-400' : 'text-rose-400'}`}>
                                        {num(data.inversion) >= num(prevData.inversion) ? '+' : ''}{(((num(data.inversion) - num(prevData.inversion)) / num(prevData.inversion)) * 100).toFixed(1)}% vs anterior
                                    </span>
                                )}
                            </div>
                            <div className="h-44 md:h-48 w-full min-w-0 -ml-2">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={[
                                        { name: 'Entradas', value: num(data.inversion) },
                                        { name: 'Costo vendido', value: num(pl.costo_mercancia) },
                                    ]} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                                        <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={{ stroke: '#334155' }} />
                                        <YAxis tickFormatter={fmtShort} tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={false} width={44} />
                                        <Tooltip content={<DarkTooltip />} cursor={{ fill: '#1e293b55' }} />
                                        <Bar dataKey="value" name="Monto" radius={[4, 4, 0, 0]}>
                                            <Cell fill="#a78bfa" />
                                            <Cell fill="#fbbf24" />
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>
                    </div>

                    {/* Distribución de gastos + Histórico */}
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                        <div className={CARD}>
                            <div className="text-sm font-semibold text-slate-300 mb-1">Distribución de gastos</div>
                            <div className="text-xs text-slate-500 mb-3">Por tipo de gasto · total ${fmtMoney(pl.gastos)}</div>
                            {expensesPie.length === 0 ? (
                                <div className="h-44 flex items-center justify-center text-slate-500 text-sm">Sin gastos registrados en el período</div>
                            ) : (
                                <div className="h-56 w-full min-w-0 -ml-2">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <PieChart>
                                            <Pie data={expensesPie} dataKey="value" nameKey="name" innerRadius="52%" outerRadius="80%" paddingAngle={3}>
                                                {expensesPie.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                                            </Pie>
                                            <Tooltip content={<DarkTooltip />} />
                                            <Legend formatter={(v) => <span className="text-slate-300 text-xs">{v}</span>} />
                                        </PieChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>

                        <div className={CARD}>
                            <div className="text-sm font-semibold text-slate-300 mb-1">Histórico mensual</div>
                            <div className="text-xs text-slate-500 mb-3">Últimos 12 meses · mismos criterios del período</div>
                            <div className="overflow-x-auto -mx-1 px-1">
                                <table className="w-full min-w-[460px] text-xs">
                                    <thead>
                                        <tr className="text-slate-400 border-b border-slate-800">
                                            <th className="text-left py-1.5 pr-2 font-medium">Mes</th>
                                            <th className="text-right py-1.5 px-1.5 font-medium">Ventas</th>
                                            <th className="text-right py-1.5 px-1.5 font-medium">Entradas</th>
                                            <th className="text-right py-1.5 px-1.5 font-medium">Gastos</th>
                                            <th className="text-right py-1.5 px-1.5 font-medium">Salarios</th>
                                            <th className="text-right py-1.5 px-1.5 font-medium">Ganancia</th>
                                            <th className="text-right py-1.5 pl-1.5 font-medium">Margen</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {monthly.slice().reverse().map(m => (
                                            <tr key={m.month} className="border-b border-slate-800/50 hover:bg-slate-800/40">
                                                <td className="py-1.5 pr-2 text-slate-300 whitespace-nowrap">{m.label}</td>
                                                <td className="py-1.5 px-1.5 text-right text-cyan-300">{fmtShort(m.ventas)}</td>
                                                <td className="py-1.5 px-1.5 text-right text-violet-300">{fmtShort(m.entradas)}</td>
                                                <td className="py-1.5 px-1.5 text-right text-rose-300">{fmtShort(m.gastos)}</td>
                                                <td className="py-1.5 px-1.5 text-right text-rose-300">{fmtShort(m.salarios)}</td>
                                                <td className={`py-1.5 px-1.5 text-right font-semibold ${m.ganancia_neta >= 0 ? 'text-emerald-300' : 'text-rose-400'}`}>{fmtShort(m.ganancia_neta)}</td>
                                                <td className="py-1.5 pl-1.5 text-right text-slate-300">{m.margen_pct === null ? '—' : `${m.margen_pct}%`}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>

                    {/* Top productos + Flujo por método de pago */}
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                        <div className={CARD}>
                            <div className="text-sm font-semibold text-slate-300 mb-1">Productos más vendidos</div>
                            <div className="text-xs text-slate-500 mb-3">Por ingresos · período seleccionado</div>
                            {(data.top_products || []).length === 0 ? (
                                <div className="h-40 flex items-center justify-center text-slate-500 text-sm">Sin ventas en el período</div>
                            ) : (
                                <TopProductsCard products={data.top_products} mode="sales" />
                            )}
                        </div>

                        <div className={CARD}>
                            <div className="text-sm font-semibold text-slate-300 mb-1">Flujo por método de pago</div>
                            <div className="text-xs text-slate-500 mb-3">Efectivo vs transferencias · período seleccionado</div>
                            <FundsDistribution cash={data.ventas?.cash || 0} transfer={data.ventas?.transfer || 0} />
                        </div>
                    </div>

                    {/* Salud del inventario */}
                    {data.stock_health && (
                        <div className={CARD}>
                            <div className="text-sm font-semibold text-slate-300 mb-1">Salud del inventario</div>
                            <div className="text-xs text-slate-500 mb-3">Estado actual del stock del negocio</div>
                            <InventoryHealth health={{
                                totalCatalog: data.stock_health.total_catalog,
                                totalUnits: data.stock_health.total_units,
                                inventoryValuation: data.stock_health.inventory_valuation,
                                outOfStock: data.stock_health.out_of_stock,
                                lowStock: data.stock_health.low_stock,
                                optimalStock: data.stock_health.optimal_stock,
                            }} />
                        </div>
                    )}

                    {/* Lectura del período (insights de datos reales) */}
                    <div className={`${CARD} border-amber-500/20`}>
                        <div className="flex items-center gap-2 text-sm font-semibold text-amber-300 mb-2">
                            <Lightbulb className="w-4 h-4" /> Lectura del período
                        </div>
                        <ul className="space-y-1.5">
                            {insights.map((t, i) => (
                                <li key={i} className="text-sm text-slate-300 flex items-start gap-2">
                                    <span className="text-amber-400/70 mt-0.5">•</span> {t}
                                </li>
                            ))}
                        </ul>
                    </div>

                    {/* EXCEL-05: Cambios de precios del período (solo lectura) */}
                    <PriceChangesReadOnly from={range.from} to={range.to} />

                    {/* Otros movimientos (colapsable) */}
                    <div className={CARD}>
                        <button onClick={() => setOthersOpen(o => !o)} className="w-full flex items-center gap-2 text-sm font-semibold text-slate-300">
                            {othersOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            Otros movimientos del período
                        </button>
                        {othersOpen && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
                                {others.map((o, i) => (
                                    <div key={i} className="bg-slate-800/40 border border-slate-800 rounded-xl p-3 min-w-0">
                                        <div className="flex items-center gap-2 text-slate-400 text-xs mb-1">
                                            <o.icon className="w-3.5 h-3.5 shrink-0" /> <span className="truncate">{o.label}</span>
                                        </div>
                                        <div className="text-lg font-bold text-white">${fmtMoney(o.value ?? 0)}</div>
                                        {o.sub && <div className="text-[11px] text-slate-500 mt-0.5">{o.sub}</div>}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {num(pl.ventas) === 0 && (
                        <div className="p-4 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 text-sm">
                            Sin movimientos en este período para el filtro seleccionado.
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

// EXCEL-05: seccion "Cambios de precios" en Analisis - SOLO LECTURA.
// Lista eventos de cambio (lotes masivos e individuales) del periodo seleccionado.
function PriceChangesReadOnly({ from, to }) {
    const [batches, setBatches] = useState([]);
    const [loading, setLoading] = useState(false);
    const [open, setOpen] = useState(null);
    const [detail, setDetail] = useState(null);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        const params = new URLSearchParams({ from, to });
        (async () => {
            try {
                const api = (await import('../api')).default;
                const res = await api.get(`/prices/batches?${params.toString()}`, { timeout: 15000 });
                if (alive) setBatches(res.data.batches || []);
            } catch {
                if (alive) setBatches([]);
            } finally {
                if (alive) setLoading(false);
            }
        })();
        return () => { alive = false; };
    }, [from, to]);

    const toggle = (batchId) => {
        setOpen(prev => (prev === batchId ? null : batchId));
        if (open !== batchId) {
            setDetail(null);
            (async () => {
                try {
                    const api = (await import('../api')).default;
                    const res = await api.get(`/prices/batches/${encodeURIComponent(batchId)}`);
                    setDetail(res.data);
                } catch { setDetail(null); }
            })();
        }
    };

    return (
        <div className={CARD}>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-1">
                <TrendingUp className="w-4 h-4 text-cyan-400" /> Cambios de precios
            </div>
            <div className="text-xs text-slate-500 mb-3">Aumentos y rebajas del período · solo lectura</div>
            {loading ? (
                <div className="flex items-center gap-2 text-xs text-slate-400 py-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Cargando…</div>
            ) : batches.length === 0 ? (
                <div className="text-xs text-slate-500 py-1">Sin cambios de precios en el período.</div>
            ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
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
                            </button>
                            {open === b.batch_id && (
                                <div onClick={(e) => e.stopPropagation()} className="border-t border-slate-800 p-2 bg-slate-900/60">
                                    {b.group_desc && <div className="text-[11px] text-slate-500 mb-1.5 italic">{b.group_desc}</div>}
                                    {!detail ? (
                                        <div className="flex items-center gap-2 text-xs text-slate-400 py-1"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Cargando detalle…</div>
                                    ) : (
                                        <table className="w-full text-xs">
                                            <thead>
                                                <tr className="text-slate-500">
                                                    <th className="text-left p-1.5">Producto</th>
                                                    <th className="text-right p-1.5">Anterior → Nuevo</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {detail.changes.map(c => (
                                                    <tr key={c.id} className="border-t border-slate-800/60">
                                                        <td className="p-1.5 text-slate-300 truncate max-w-[240px]">{c.name}</td>
                                                        <td className="p-1.5 text-right font-mono whitespace-nowrap">
                                                            <span className="text-slate-400">${fmtMoney(c.old_price)}</span>
                                                            <span className="mx-1 text-slate-500">→</span>
                                                            <span className={c.new_price >= c.old_price ? 'text-emerald-400 font-bold' : 'text-red-400 font-bold'}>${fmtMoney(c.new_price)}</span>
                                                        </td>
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
        </div>
    );
}
