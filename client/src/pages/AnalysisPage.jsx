import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { flushSync } from 'react-dom';
import {
    BarChart, Bar, LineChart, Line, XAxis, YAxis,
    CartesianGrid, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, Legend,
} from 'recharts';
import { TopProductsCard } from '../components/TopProductsCard';
import { FundsDistribution } from '../components/FundsDistribution';
import { InventoryHealth } from '../components/InventoryHealth';
import {
    BarChart3, RefreshCw, Loader2, Calendar, TrendingUp, TrendingDown,
    ShoppingBag, Boxes, Users, AlertTriangle, Scale, ChevronDown, ChevronRight,
    Landmark, Wallet, Lightbulb, ArrowRight, Sparkles,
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
// Granularidad de la gráfica "Evolución" (ventanas fijas; independiente del período de arriba)
const GRANS = {
    dia:    { label: 'Días',    sub: 'últimos 30 días' },
    semana: { label: 'Semanas', sub: 'últimas 12 semanas' },
    mes:    { label: 'Meses',   sub: 'últimos 12 meses' },
    anio:   { label: 'Años',    sub: 'todos los años con datos' },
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

const CARD = "relative overflow-hidden rounded-3xl border border-slate-800/90 bg-slate-950/65 p-4 shadow-[0_18px_45px_-32px_rgba(0,0,0,0.95)] backdrop-blur-sm md:p-5";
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

// FIX 2026-09-27: tooltip de Evolucion. En dias con cero ventas lo dice explicito
// ("Sin ventas") en vez de parecer que el dia falta de la serie.
const EvoTooltip = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null;
    const row = payload[0]?.payload || {};
    const v = Number(row.ventas) || 0, g = Number(row.ganancia_neta) || 0;
    if (v === 0 && g === 0)
        return (
            <div className="bg-slate-900/95 backdrop-blur-xl border border-slate-700 rounded-xl p-3 shadow-2xl text-white max-w-56">
                <p className="text-xs font-semibold text-slate-400 mb-1.5">{label}</p>
                <p className="text-sm text-slate-300">Sin ventas</p>
            </div>
        );
    return <DarkTooltip active={active} payload={payload} label={label} />;
};

// Tooltip de la cascada (2026-09-27): oculta la serie interna "base" y muestra el monto con signo
const WaterfallTooltip = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null;
    const row = payload[0]?.payload || {};
    const v = row.total ?? 0;
    return (
        <div className="bg-slate-900/95 backdrop-blur-xl border border-slate-700 rounded-xl p-3 shadow-2xl text-white max-w-56">
            <p className="text-xs font-semibold text-slate-400 mb-1.5">{label}</p>
            <p className="text-sm flex items-center gap-2">
                <span className="text-slate-300">Monto:</span>
                <span className="font-bold">${fmtMoney(v)}</span>
            </p>
        </div>
    );
};
// KPI con tendencia vs período anterior equivalente
function KpiCard({ icon: Icon, label, value, prev, partial = false, invert = false, unit = '$', raw = null }) {
    let delta = null;
    let trend = 'neutral';
    // FIX 2026-11-30: `value` puede venir formateado ("97.9%", "$1.4M") y
    // num() lo convertía en NaN→0, dejando el KPI de margen con tendencia
    // falsa de -100%. `raw` permite pasar el número crudo para el delta.
    const base = raw !== null && raw !== undefined ? num(raw) : num(value);
    if (prev !== null && prev !== undefined && Number(prev) > 0 && base >= 0) {
        delta = ((base - num(prev)) / num(prev)) * 100;
        trend = delta > 0.05 ? 'up' : delta < -0.05 ? 'down' : 'neutral';
    }
    const good = invert ? (trend === 'down' || trend === 'neutral') : (trend === 'up' || trend === 'neutral');
    return (
        <div className="group relative min-w-0 overflow-hidden rounded-3xl border border-slate-800/90 bg-slate-950/70 p-4 shadow-[0_18px_45px_-32px_rgba(0,0,0,0.95)] transition-colors hover:border-slate-700 md:p-5">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/55 to-transparent" />
            <div className="relative flex items-center gap-2 text-slate-400 text-xs mb-2">
                {Icon && <span className="grid h-8 w-8 place-items-center rounded-xl border border-cyan-400/15 bg-cyan-400/10 text-cyan-300"><Icon className="w-4 h-4 shrink-0" /></span>}
                <span className="truncate font-medium tracking-wide">{label}</span>
            </div>
            <div className="relative text-2xl md:text-3xl font-bold tracking-tight text-white truncate">{value}</div>
            <div className="relative text-xs mt-2 flex items-center gap-2 flex-wrap">
                {delta !== null ? (
                    <span className={`inline-flex items-center gap-1 font-semibold ${(invert ? trend === 'down' : trend === 'up') ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {trend === 'up' ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                        {Math.abs(delta).toFixed(1)}%
                    </span>
                ) : (
                    <span className="text-slate-500">— sin comparación</span>
                )}
                {prev !== null && prev !== undefined && num(prev) > 0 && <span className="text-slate-500">vs {unit}{fmtShort(prev)}{unit === '%' ? '%' : ''}</span>}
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
    // Serie de la gráfica "Evolución" (barras; granularidad elegible, ventana propia)
    const [gran, setGran] = useState('mes');
    // --- Pan/zoom de la grafica "Evolucion" (pedido de Yoe 2026-09-27) ---
    // winIdx: indice en WIN_STEPS[gran] = tamano de pagina; evoBack: cubetas hacia atras desde hoy (multiplo del tamano de pagina).
    const WIN_STEPS = {
        dia: [7, 14, 30, 60, 90, 180, 366],
        semana: [4, 8, 12, 24, 52, 106],
        mes: [3, 6, 12, 24, 36, 60],
        anio: [3, 5, 10, 20, 0], // 0 = todos los anios con datos
    };
    const DEF_WIN_IDX = { dia: 2, semana: 2, mes: 2, anio: 4 };
    const MAX_PAN = { dia: 1825, semana: 260, mes: 72, anio: 10 };
    const [winIdx, setWinIdx] = useState({ ...DEF_WIN_IDX });
    // back: cubetas hacia atras desde hoy para la pagina actual (multiplo del tamano de pagina)
    const evoSavedBackRef = useRef({ dia: 0, semana: 0, mes: 0, anio: 0 }); // posicion a restaurar por pestana
    const [evoViewTxt, setEvoViewTxt] = useState(''); // subtitulo de rango visible
    const [evoAtHome, setEvoAtHome] = useState(true); // true = viendo el segmento de hoy
    const granRef = useRef(gran);
    granRef.current = gran;
    const evoRef = useRef(null);
    const evoInnerRef = useRef(null);
    const evoWin = () => WIN_STEPS[gran][winIdx[gran] ?? DEF_WIN_IDX[gran]];
    const panEvo = (dir) => evoGo(dir); // dir +1: pagina mas vieja, -1: pagina mas nueva (nunca mas alla de hoy)
    // --- Zoom suave (punto 9, 2026-09-27): in/out con aceleración y desaceleración ---
    // La escala visual se aplica por DOM (sin re-render), como el carrusel.
    const evoZoomS = useRef(1);       // escala visual actual del zoom
    const evoTxRef = useRef(0);       // translateX actual (se combina con la escala)
    const evoZoomRaf = useRef(0);     // animación de zoom en curso
    const evoZoomWait = useRef(null); // espera de la serie nueva tras el swap
    const seriesRef = useRef([]);     // última serie renderizada (detectar el swap de datos)
    const seriesKeyRef = useRef('');
    const evoApplyTransform = () => {
        const inner = evoInnerRef.current;
        if (!inner) return;
        const tx = evoTxRef.current, s = evoZoomS.current;
        inner.style.transform = (tx || s !== 1) ? `translateX(${tx}px) scaleX(${s})` : '';
    };
    const evoStopZoom = () => {
        if (evoZoomRaf.current) { cancelAnimationFrame(evoZoomRaf.current); evoZoomRaf.current = 0; }
        evoZoomWait.current = null;
    };
    const easeInOut = (p) => p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; // aceleración + desaceleración
    const zoomEvo = (dir, fromScale) => { // dir +1: zoom out (mas cubetas), -1: zoom in (menos cubetas)
        const steps = WIN_STEPS[gran];
        const cur = winIdx[gran] ?? DEF_WIN_IDX[gran];
        const next = Math.max(0, Math.min(steps.length - 1, cur + dir));
        if (next === cur || evoZoomRaf.current || evoZoomWait.current) return;
        evoStopAnim();
        const startS = fromScale || 1;
        const peak = dir === -1 ? Math.max(1.32, startS) : Math.min(1 / 1.32, startS);
        const t0 = performance.now(), D1 = 200, D2 = 260;
        evoZoomS.current = startS; evoApplyTransform();
        const phase2 = (t1) => { // asentar: pico -> 1 con desaceleración
            const step = (t) => {
                const p = Math.min(1, (t - t1) / D2);
                evoZoomS.current = peak + (1 - peak) * easeInOut(p);
                evoApplyTransform();
                if (p < 1) { evoZoomRaf.current = requestAnimationFrame(step); }
                else { evoZoomS.current = 1; evoApplyTransform(); evoZoomRaf.current = 0; }
            };
            evoZoomRaf.current = requestAnimationFrame(step);
        };
        const waitData = () => { // esperar la serie nueva antes de asentar
            const w = evoZoomWait.current;
            if (!w) return;
            const changed = seriesRef.current.length !== w.prevLen || seriesKeyRef.current !== w.prevKey;
            if (changed || performance.now() - w.t > 1500) { evoZoomWait.current = null; phase2(performance.now()); }
            else { evoZoomRaf.current = requestAnimationFrame(waitData); }
        };
        const phase1 = (t) => { // 1 -> pico con aceleración
            const p = Math.min(1, (t - t0) / D1);
            evoZoomS.current = startS + (peak - startS) * easeInOut(p);
            evoApplyTransform();
            if (p < 1) { evoZoomRaf.current = requestAnimationFrame(phase1); }
            else {
                evoZoomRaf.current = 0;
                evoStopAnim();
                evoSavedBackRef.current[granRef.current] = 0; // el zoom vuelve a hoy con el tamano nuevo
                evoSetTx(-(evoWRef.current || 0));
                setWinIdx((prev) => ({ ...prev, [gran]: next }));
                evoZoomWait.current = { prevLen: seriesRef.current.length, prevKey: seriesKeyRef.current, t: performance.now() };
                evoZoomRaf.current = requestAnimationFrame(waitData);
            }
        };
        evoZoomRaf.current = requestAnimationFrame(phase1);
    };
    const resetEvoView = () => {
        evoStopAnim();
        const g = granRef.current;
        evoSavedBackRef.current[g] = 0;
        evoSetTx(-(evoWRef.current || 0));
        if ((winIdx[g] ?? DEF_WIN_IDX[g]) !== DEF_WIN_IDX[g]) setWinIdx((prev) => ({ ...prev, [g]: DEF_WIN_IDX[g] }));
        else evoRebuild(0); // ya estaba en el tamano default: recargar en hoy
    };
    // Scroll continuo: tira de segmentos contiguos [{ back, buckets }], ordenados de
    // mas viejo (izquierda) a mas nuevo (derecha, hoy). back = cubetas hacia atras
    // desde hoy (multiplo del tamano de ventana w). Sin paginas, sin snap, sin commit.
    const [evoSegs, setEvoSegs] = useState([]);
    const evoSegsRef = useRef([]);
    const [evoLoading, setEvoLoading] = useState(false);
    const [evoError, setEvoError] = useState(null); // error visible del carrusel (red/sesion): reintentable, NUNCA bloquea el gesto
    const [evoW, setEvoW] = useState(0); // ancho del viewport en px (el strip usa pixeles exactos)
    const evoWRef = useRef(0);
    const evoNoMoreRef = useRef(new Set()); // backs sin historia mas vieja (no reintentar)
    // FIX 2026-09-27: dominio Y compartido entre los segmentos cargados.
    // Antes cada pagina auto-escalaba por separado y las barras "brincaban" al cambiar de pagina.
    const evoYDomain = useMemo(() => {
        let mx = 0;
        for (const s of evoSegs) {
            for (const b of s.buckets) {
                const v1 = Number(b?.ventas) || 0, v2 = Number(b?.ganancia_neta) || 0;
                if (v1 > mx) mx = v1;
                if (v2 > mx) mx = v2;
            }
        }
        if (mx <= 0) return [0, 'auto'];
        const pw = Math.pow(10, Math.floor(Math.log10(mx)));
        const m = mx / pw;
        return [0, (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * pw];
    }, [evoSegs]);
    // FIX 2026-09-27 (eje Y fijo): el carrusel movia el eje Y junto con las barras al
    // scrollear. Ahora el eje Y vive en una columna FIJA fuera del contenedor con
    // transform; las paginas ya no renderizan <YAxis/>. Constantes compartidas para
    // que los ticks queden a la misma altura que las barras:
    //   paginas: margin.bottom=0 + XAxis height=EVO_XAXIS_H  -> area util = H - top - EVO_XAXIS_H
    //   eje Y:   margin.bottom=EVO_XAXIS_H (sin XAxis)        -> area util identica
    const EVO_MARGIN_TOP = 5;
    const EVO_XAXIS_H = 60; // alto del XAxis de las paginas (etiquetas rotadas)
    const EVO_PAGE_MARGIN = { top: EVO_MARGIN_TOP, right: 0, left: 0, bottom: 0 }; // right=0: continuidad visual entre segmentos
    const EVO_YAXIS_MARGIN = { top: EVO_MARGIN_TOP, right: 0, left: 0, bottom: EVO_XAXIS_H };
    const EVO_YAXIS_W = 44; // ancho reservado del eje Y (igual que antes)
    const EVO_YCOL_W = 64;  // ancho de la columna fija del eje Y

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
            // FIX 2026-09-27: mensaje veraz segun el status. Un 401 es sesion
            // muerta/expirada (el 401 tambien dispara el cierre de sesion en api.js);
            // un 403 es falta de permiso. Verificado en lab: /api/analysis responde
            // 200 al vendedor simulado, no es un tema de permisos.
            const _st = e?.response?.status;
            const _srv = e?.response?.data?.error || e?.message;
            setError(
                _st === 401 ? 'Tu sesión expiró o ya no es válida. Volvé a iniciar sesión.'
                : _st === 403 ? 'No tenés permiso para ver el Análisis.'
                : (_srv || 'Error de análisis')
            );
        } finally {
            setLoading(false);
        }
    }, [range, business]);

    useEffect(() => { load(); }, [load]);

    // Serie de la gráfica "Evolución": depende de granularidad + negocio (+ empresa activa).
    // Carrusel de 3 páginas (fix fluidez 2026-09-27): cada página trae n cubetas vía end/n
    // del endpoint; el strip se traslada por píxeles y las páginas vecinas ya vienen
    // cargadas, así el desliz es continuo, sin saltos ni recargas visibles.
    const evoEndIso = (back) => { // end ISO para una pagina corrida `back` cubetas hacia atras
        const g = granRef.current;
        const now = new Date();
        let d;
        if (g === 'dia') d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
        else if (g === 'semana') d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back * 7);
        else if (g === 'mes') d = new Date(now.getFullYear(), now.getMonth() - back, now.getDate());
        else d = new Date(now.getFullYear() - back, 11, 31);
        return iso(d);
    };
    // FIX 2026-09-27: distinguir ERROR de "sin datos". Un error de red/auth NO es "fin de la historia":
    // se muestra en la UI y se puede reintentar; solo un 200 con buckets vacios marca evoNoMoreRef.
    const evoErrMsg = (e) => {
        const st = e?.response?.status;
        if (st === 401) return 'Tu sesión expirada: volvé a iniciar sesión para seguir viendo el historial.';
        if (st === 403) return 'No tenés permiso para ver el Análisis.';
        if (!e?.response) return 'Sin conexión con el servidor. Revisá la red y tocá para reintentar.';
        return `Error cargando la serie (${st}). Tocá para reintentar.`;
    };
    const fetchEvoPage = async (back, n) => {
        const g = granRef.current;
        const params = new URLSearchParams({ granularity: g, n: String(n) });
        if (back > 0) params.append('end', evoEndIso(back));
        if (business) params.append('business', business);
        // Fase Empresas: scope por empresa activa (misma key del Sidebar)
        try {
            const saved = JSON.parse(localStorage.getItem('mch_active_company'));
            if (saved?.id) params.append('company_id', String(saved.id));
        } catch (_) { /* sin empresa activa: consolidado */ }
        const api = (await import('../api')).default;
        const res = await api.get('/analysis/series?' + params.toString(), { timeout: 20000 });
        return Array.isArray(res.data?.buckets) ? res.data.buckets : [];
    };
    const evoPageKey = (b) => (b && b.length ? b.length + '|' + (b[0]?.key || '') + '|' + (b[b.length - 1]?.key || '') : 'empty');
    // --- Scroll CONTINUO en "Evolucion" (rediseno 2026-09-27): sin paginas, sin snap ---
    // La tira es UNA secuencia larga de segmentos contiguos [{ back, buckets }],
    // ordenados de mas viejo (izquierda) a mas nuevo (derecha, hoy). back = cubetas
    // hacia atras desde hoy (multiplo del tamano de ventana w). El viewport se mueve
    // por pixeles con fisica pura: al soltar, el momentum con friccion lineal sigue
    // hasta que la velocidad muere y el strip SE QUEDA EXACTAMENTE DONDE LA FISICA
    // LO DEJO (puede quedar a mitad de una cubeta: no hay recentrado ni commit).
    // Los bordes de la data cargada se extienden en segundo plano: prepend con
    // flushSync + compensacion exacta de tx (el contenido no se mueve ni un pixel).
    // Solo los limites REALES frenan en seco: hoy (back=0) y el fin del historial
    // (el endpoint responde 200 con buckets vacios o se alcanza MAX_PAN).
    // Pellizco = zoom (sin cambios, botones -/+); eje Y fijo (sin cambios).
    const evoDrag = useRef(null); // gesto en curso (null = sin arrastre)
    const evoRaf = useRef(0);     // rAF en curso (momentum o tween)
    const evoMom = useRef(null);  // momentum activo { v } px/ms con signo, null = inactivo
    const evoAnim = useRef(null); // tween absoluto en curso { from, target, t0, D, onDone }
    const evoLastV0 = useRef(0);  // ultima velocidad de salida (instrumentacion lab)
    const evoOldEndRef = useRef(false); // fin REAL del historial alcanzado (lado viejo)
    const evoFetchOldRef = useRef(false); // fetch de segmento viejo en vuelo
    const evoFetchNewRef = useRef(false); // fetch de segmento nuevo en vuelo
    const evoRestoreIdxRef = useRef(0); // indice del segmento a anclar tras rebuild/medida
    const evoGenRef = useRef(0); // generacion del rebuild (descarta respuestas viejas)
    // --- Fisica del momentum: la desaceleracion con rozamiento le gusto a Yoe, se conserva ---
    // CALIBRACION (perilla: EVO_MOM_A): distancia = v0^2/(2*A), duracion = v0/A.
    const EVO_MOM_A = 0.0050;   // desaceleracion lineal px/ms^2
    const EVO_MOM_VMIN = 0.22;  // |v| minima para entrar en momentum (px/ms)
    const EVO_MOM_VSTOP = 0.07; // bajo esto se considera detenido: se queda ahi mismo
    const EVO_MOM_VMAX = 9;     // tope de velocidad de salida (px/ms)
    const EVO_EDGE_SEGS = 3;    // pre-traer cuando el viewport esta a <=3 segmentos del borde
    const EVO_MAX_SEGS = 12;    // tope de segmentos renderizados (se descargan los lejanos)
    const evoSetTx = (px) => { evoTxRef.current = px; evoApplyTransform(); };
    // Bordes del strip en px: tx siempre en [lo, hi]; hi=0 (segmento mas viejo), lo=-(k-1)*W (hoy).
    const evoBounds = () => {
        const W = evoWRef.current;
        const k = evoSegsRef.current.length;
        return { lo: -(Math.max(1, k) - 1) * W, hi: 0 };
    };
    const evoOldestBack = () => { const s = evoSegsRef.current; return s.length ? s[0].back : 0; };
    const evoNewestBack = () => { const s = evoSegsRef.current; return s.length ? s[s.length - 1].back : 0; };
    const evoAtTodaySeg = () => { const s = evoSegsRef.current; return s.length > 0 && s[s.length - 1].back === 0; };
    const evoStopInertia = () => {
        if (evoRaf.current) { cancelAnimationFrame(evoRaf.current); evoRaf.current = 0; }
        evoMom.current = null;
    };
    const evoStopAnim = () => { evoStopInertia(); evoAnim.current = null; };
    // Clave de la serie (detectar cambios para el zoom) a partir de los segmentos.
    const evoSegKey = (segs) => {
        if (!segs.length) return 'vacio';
        const first = segs[0].buckets[0]?.key || '';
        const lastS = segs[segs.length - 1].buckets;
        const last = lastS.length ? lastS[lastS.length - 1].key : '';
        let n = 0;
        for (const s of segs) n += s.buckets.length;
        return n + '|' + first + '|' + last;
    };
    // Subtitulo de rango visible (usa las keys reales de los buckets en pantalla).
    const evoFmtRange = (f, l) => {
        const curY = new Date().getFullYear();
        const gg = granRef.current;
        if (gg === 'anio') return f + ' - ' + l;
        if (gg === 'mes') return monthLabel(f) + ' - ' + monthLabel(l);
        const fd = (kk) => {
            const p = String(kk).split('-');
            if (p.length < 3 || isNaN(Number(p[2]))) return String(kk);
            return Number(p[2]) + '/' + Number(p[1]) + (Number(p[0]) !== curY ? '/' + String(p[0]).slice(2) : '');
        };
        return fd(f) + ' - ' + fd(l);
    };
    // Sincroniza subtitulo de rango, boton "Hoy" y posicion a restaurar por pestana.
    const evoViewSync = () => {
        const segs = evoSegsRef.current;
        const W = evoWRef.current;
        if (!segs.length || !W) return;
        const k = segs.length;
        const tx = evoTxRef.current;
        const iL = Math.max(0, Math.min(k - 1, Math.floor(-tx / W)));
        const iR = Math.max(0, Math.min(k - 1, Math.floor((-tx + W - 1) / W)));
        const bL = segs[iL].buckets, bR = segs[iR].buckets;
        const f = bL.length ? bL[0].key : '', l = bR.length ? bR[bR.length - 1].key : '';
        const txt = f && l ? evoFmtRange(f, l) : '';
        setEvoViewTxt(txt);
        setEvoAtHome(segs[k - 1].back === 0 && Math.abs(tx + (k - 1) * W) < 2);
        evoSavedBackRef.current[granRef.current] = segs[iL].back;
    };
    // Rebasar un tween en curso cuando el strip se extiende/recorta (continuidad visual).
    const evoRebaseAnim = (dTx) => {
        const a = evoAnim.current;
        if (a) { a.from += dTx; a.target += dTx; }
    };
    // Tween absoluto (botones, settle). Si un prepend/unload mueve el strip a mitad
    // del tween, from/target se rebasan: no pisa el ajuste, sin saltos.
    const evoAnimateTo = (target, D, onDone) => {
        const W = evoWRef.current;
        if (!W) { if (onDone) onDone(); return; }
        evoStopAnim();
        const a = { from: evoTxRef.current, target, t0: performance.now(), D, onDone };
        evoAnim.current = a;
        const step = (t) => {
            if (evoAnim.current !== a) return;
            const p = Math.min(1, (t - a.t0) / a.D);
            evoSetTx(a.from + (a.target - a.from) * easeInOut(p));
            if (p < 1) { evoRaf.current = requestAnimationFrame(step); }
            else { evoRaf.current = 0; evoAnim.current = null; if (a.onDone) a.onDone(); }
        };
        evoRaf.current = requestAnimationFrame(step);
    };
    // Lleva tx dentro de los bordes [lo, hi] con un tween corto (solo si quedo fuera).
    // Si esta dentro, NO hace nada: el strip se queda donde la fisica lo dejo (sin snap).
    const evoSettleBounds = () => {
        const { lo, hi } = evoBounds();
        const tx = evoTxRef.current;
        const target = tx < lo ? lo : tx > hi ? hi : null;
        if (target === null) return;
        evoAnimateTo(target, 180, () => { evoEdgeCheck(); evoViewSync(); });
    };
    // Trae el segmento mas viejo en segundo plano y lo PREPENDE (izquierda).
    // flushSync + tx -= W => el contenido visible no se mueve ni un pixel.
    const evoFetchOlder = () => {
        if (evoOldEndRef.current || evoFetchOldRef.current) return;
        const g = granRef.current;
        const w = evoWin();
        if (!w) return; // anio "todos": una sola tira, no hay mas viejo
        const nb = evoOldestBack() + w;
        if (nb > MAX_PAN[g] || evoNoMoreRef.current.has(nb)) { evoOldEndRef.current = true; return; }
        evoFetchOldRef.current = true;
        fetchEvoPage(nb, w).then((b) => {
            evoFetchOldRef.current = false;
            if (!b.length) { // 200 vacio = fin REAL del historial: ahi si se frena en seco
                evoNoMoreRef.current.add(nb);
                evoOldEndRef.current = true;
                return;
            }
            const W = evoWRef.current;
            const segs = [{ back: nb, buckets: b }, ...evoSegsRef.current];
            flushSync(() => { evoSegsRef.current = segs; setEvoSegs(segs); });
            evoSetTx(evoTxRef.current - W);
            evoRebaseAnim(-W);
            evoTrimSegs();
        }).catch((e) => { evoFetchOldRef.current = false; setEvoError(evoErrMsg(e)); });
    };
    // Trae el segmento mas nuevo en segundo plano y lo ANEXA (derecha). No mueve el strip.
    const evoFetchNewer = () => {
        if (evoFetchNewRef.current) return;
        const w = evoWin();
        if (!w) return;
        const nb = evoNewestBack() - w;
        if (nb < 0) return; // ya llegamos a hoy: el borde lo frena el gesto
        evoFetchNewRef.current = true;
        fetchEvoPage(nb, w).then((b) => {
            evoFetchNewRef.current = false;
            if (!b.length) return; // hacia lo nuevo siempre hay data hasta hoy
            const segs = [...evoSegsRef.current, { back: nb, buckets: b }];
            flushSync(() => { evoSegsRef.current = segs; setEvoSegs(segs); });
            evoTrimSegs();
        }).catch((e) => { evoFetchNewRef.current = false; setEvoError(evoErrMsg(e)); });
    };
    // Descarga los segmentos mas lejanos al viewport (tope EVO_MAX_SEGS) y ajusta tx.
    const evoTrimSegs = () => {
        const segs = evoSegsRef.current;
        if (segs.length <= EVO_MAX_SEGS) return;
        const W = evoWRef.current;
        if (!W) return;
        const c = Math.round(-evoTxRef.current / W); // segmento bajo el centro del viewport
        let lo = c - 6, hi = c + 6;
        if (lo < 0) { hi += -lo; lo = 0; }
        if (hi > segs.length - 1) { lo -= hi - (segs.length - 1); hi = segs.length - 1; }
        lo = Math.max(0, lo);
        const dropL = lo;
        if (dropL <= 0 && hi >= segs.length - 1) return;
        const nsegs = segs.slice(dropL, hi + 1);
        flushSync(() => { evoSegsRef.current = nsegs; setEvoSegs(nsegs); });
        if (dropL > 0) { evoSetTx(evoTxRef.current + dropL * W); evoRebaseAnim(dropL * W); }
    };
    // Pide data cuando el viewport se acerca a un borde cargado (en drag y momentum).
    const evoEdgeCheck = () => {
        const segs = evoSegsRef.current;
        const W = evoWRef.current;
        if (!segs.length || !W) return;
        const tx = evoTxRef.current;
        if (-tx < EVO_EDGE_SEGS * W) evoFetchOlder(); // cerca del borde viejo
        if (tx < -(segs.length - 1) * W + EVO_EDGE_SEGS * W) evoFetchNewer(); // cerca del borde nuevo
    };
    // Botones ‹ ›: desplazan UNA ventana con animacion (sin convertirla en "pagina").
    const evoGo = (dir) => { // dir +1: mas viejo, -1: mas nuevo (nunca mas alla de hoy)
        const W = evoWRef.current;
        if (!W || evoRaf.current || evoDrag.current || !evoSegsRef.current.length) return;
        evoStopAnim();
        const { lo, hi } = evoBounds();
        const target = Math.max(lo, Math.min(hi, evoTxRef.current + (dir === 1 ? W : -W)));
        evoEdgeCheck(); // si quedo en un borde blando, pedir data
        evoAnimateTo(target, 260, () => { evoEdgeCheck(); evoViewSync(); });
    };
    // --- Gesto tactil: arrastre incremental con rubber-band en bordes blandos ---
    const onEvoTouchStart = (e) => {
        evoStopAnim();
        evoStopZoom(); evoZoomS.current = 1; evoApplyTransform();
        if (e.touches.length === 1) {
            const t = e.touches[0];
            const now = performance.now();
            evoDrag.current = { x0: t.clientX, lastX: t.clientX, lastT: now, vel: 0, moved: false, samples: [{ t: now, x: t.clientX }] };
        } else {
            evoDrag.current = null; // segundo dedo: el pellizco lo maneja el zoom (sin cambios)
        }
    };
    const onEvoTouchMove = (e) => {
        const d = evoDrag.current;
        if (!d || e.touches.length !== 1) return;
        const W = evoWRef.current;
        if (!W || !evoSegsRef.current.length) return;
        const t = e.touches[0];
        const now = performance.now();
        const dt = Math.max(1, now - d.lastT);
        const stepX = t.clientX - d.lastX;
        d.vel = d.vel * 0.7 + (stepX / dt) * 0.3; // px/ms suavizada
        d.lastX = t.clientX; d.lastT = now;
        d.samples.push({ t: now, x: t.clientX });
        while (d.samples.length > 2 && now - d.samples[0].t > 160) d.samples.shift();
        if (Math.abs(t.clientX - d.x0) > 5) d.moved = true;
        if (!d.moved) return;
        const { lo, hi } = evoBounds();
        let tx = evoTxRef.current + stepX;
        if (tx < lo) tx = lo + (tx - lo) * 0.25;        // rubber-band en borde blando
        else if (tx > hi) tx = hi + (tx - hi) * 0.25;
        evoSetTx(tx);
        evoEdgeCheck();
    };
    // Velocidad de salida del gesto (ventana de ~130 ms, igual que el momentum anterior).
    const evoReleaseVel = (d) => {
        const sm = d.samples;
        if (!sm || sm.length < 2) return 0;
        const last = sm[sm.length - 1];
        const ref = sm[0];
        const dt = Math.max(1, last.t - ref.t);
        return (last.x - ref.x) / dt; // px/ms con signo
    };
    const onEvoTouchEnd = (e) => {
        if (e.touches.length > 0) return; // aun hay dedos (era pellizco)
        const d = evoDrag.current;
        evoDrag.current = null;
        if (!d || !d.moved) return;
        const W = evoWRef.current;
        if (!W || !evoSegsRef.current.length) return;
        const v0 = evoReleaseVel(d);
        evoLastV0.current = Math.round(v0 * 1000) / 1000;
        if (Math.abs(v0) >= EVO_MOM_VMIN) { // momentum con friccion: frena donde diga la fisica
            evoStartMomentum(Math.max(-EVO_MOM_VMAX, Math.min(EVO_MOM_VMAX, v0)));
            return;
        }
        // Gesto lento: el strip SE QUEDA donde se solto. Sin snap, sin commit.
        // Solo se corrige si quedo fuera de los bordes duros (hoy / fin del historial).
        evoSettleBounds();
        evoViewSync();
    };
    // Momentum con friccion lineal (A se conserva: a Yoe le gusto la desaceleracion).
    // El strip sigue con la velocidad de salida y desacelera hasta detenerse DONDE SEA.
    // En bordes de data aun no cargada hay rubber-band y se conserva v (la data llega
    // en segundo plano y el strip la alcanza); solo los limites REALES (hoy con back=0
    // cargado, fin del historial confirmado) sangran velocidad.
    const evoStartMomentum = (v0) => {
        const W = evoWRef.current;
        if (!W || !evoSegsRef.current.length) return;
        evoStopAnim();
        evoLastV0.current = v0;
        evoEdgeCheck(); // pre-traer en la direccion del flick
        let v = v0;
        let lastT = performance.now();
        evoMom.current = { v };
        const step = (t) => {
            if (!evoMom.current) return;
            const dt = Math.min(50, Math.max(1, t - lastT));
            lastT = t;
            const dv = EVO_MOM_A * dt; // friccion lineal: rozamiento constante
            if (Math.abs(v) <= dv + EVO_MOM_VSTOP) v = 0;
            else v -= Math.sign(v) * dv;
            evoMom.current.v = v;
            let tx = evoTxRef.current + v * dt;
            const { lo, hi } = evoBounds();
            if (tx < lo) { // borde nuevo (hacia hoy)
                tx = lo + (tx - lo) * 0.25; // rubber-band
                if (evoAtTodaySeg()) v *= 0.5; // limite REAL: sangra velocidad
            } else if (tx > hi) { // borde viejo
                tx = hi + (tx - hi) * 0.25; // rubber-band
                if (evoOldEndRef.current) v *= 0.5; // limite REAL: sangra velocidad
            }
            evoSetTx(tx);
            evoEdgeCheck();
            if (v === 0 || Math.abs(v) < EVO_MOM_VSTOP) {
                evoMom.current = null;
                evoRaf.current = 0;
                evoSettleBounds(); // solo corrige si quedo fuera de bordes (no hay snap)
                evoViewSync();
                return;
            }
            evoRaf.current = requestAnimationFrame(step);
        };
        evoRaf.current = requestAnimationFrame(step);
    };
    // Reconstruye la tira alrededor de back0 (cambio de pestana, zoom, empresa, reintento).
    // Trae la ventana base + una vecina a cada lado en paralelo; el resto llega por bordes.
    const evoRebuild = useCallback(async (back0) => {
        evoStopAnim();
        const g = granRef.current;
        const w = WIN_STEPS[g][winIdx[g] ?? DEF_WIN_IDX[g]];
        const gen = ++evoGenRef.current;
        evoOldEndRef.current = false;
        evoNoMoreRef.current = new Set();
        evoFetchOldRef.current = false; evoFetchNewRef.current = false;
        setEvoLoading(true); setEvoError(null);
        evoSegsRef.current = []; setEvoSegs([]);
        try {
            if (!w) { // anio "todos los anios": una sola tira con todo el historial
                let buckets = [];
                try { buckets = await fetchEvoPage(0, 0); }
                catch (e) { if (gen === evoGenRef.current) setEvoError(evoErrMsg(e)); return; }
                if (gen !== evoGenRef.current) return;
                const segs = [{ back: 0, buckets }];
                evoSegsRef.current = segs; setEvoSegs(segs);
                evoRestoreIdxRef.current = 0;
                evoSetTx(0);
                seriesRef.current = buckets.slice(); seriesKeyRef.current = evoSegKey(segs);
                evoViewSync();
                return;
            }
            let base; // la ventana base es critica: si falla, se muestra el error (nunca vacio silencioso)
            try { base = await fetchEvoPage(back0, w); }
            catch (e) { if (gen === evoGenRef.current) setEvoError(evoErrMsg(e)); return; }
            if (gen !== evoGenRef.current) return;
            const nbOld = back0 + w, nbNew = back0 - w;
            const [rOld, rNew] = await Promise.all([
                nbOld <= MAX_PAN[g] ? fetchEvoPage(nbOld, w).then((b) => ({ ok: true, b })).catch((e) => ({ ok: false, e })) : Promise.resolve(null),
                nbNew >= 0 ? fetchEvoPage(nbNew, w).then((b) => ({ ok: true, b })).catch((e) => ({ ok: false, e })) : Promise.resolve(null),
            ]);
            if (gen !== evoGenRef.current) return;
            const segs = [];
            if (rOld && rOld.ok && rOld.b.length) segs.push({ back: nbOld, buckets: rOld.b });
            else if (rOld && rOld.ok) evoNoMoreRef.current.add(nbOld); // 200 vacio: no hay mas viejo
            else if (rOld && !rOld.ok) setEvoError(evoErrMsg(rOld.e));
            segs.push({ back: back0, buckets: base });
            if (rNew && rNew.ok && rNew.b.length) segs.push({ back: nbNew, buckets: rNew.b });
            else if (rNew && !rNew.ok) setEvoError(evoErrMsg(rNew.e));
            evoSegsRef.current = segs; setEvoSegs(segs);
            const idx = segs.findIndex((s) => s.back === back0);
            evoRestoreIdxRef.current = Math.max(0, idx);
            const W = evoWRef.current;
            evoSetTx(W ? -evoRestoreIdxRef.current * W : 0);
            const all = [];
            for (const s of segs) all.push(...s.buckets);
            seriesRef.current = all; seriesKeyRef.current = evoSegKey(segs);
            evoViewSync();
        } finally {
            if (gen === evoGenRef.current) setEvoLoading(false);
        }
    }, [business, winIdx]);
    // Al cambiar de pestana/empresa/zoom se reconstruye la tira (restaura su posicion).
    useEffect(() => {
        evoRebuild(evoSavedBackRef.current[gran] || 0);
    }, [gran, business, winIdx, evoRebuild]);
    // Medir el viewport: la primera vez ancla al segmento restaurado; en resize
    // reescala tx (misma posicion visual), sin recentrar.
    useEffect(() => {
        const el = evoRef.current;
        if (!el) return;
        const measure = () => {
            const wpx = el.clientWidth || 0;
            const old = evoWRef.current;
            if (wpx && wpx !== old) {
                evoWRef.current = wpx; setEvoW(wpx);
                if (old) evoSetTx(evoTxRef.current * (wpx / old));
                else evoSetTx(-evoRestoreIdxRef.current * wpx);
            }
        };
        measure();
        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(measure);
            ro.observe(el);
        }
        return () => { if (ro) ro.disconnect(); };
    }, [evoSegs.length]);




    // Recargar cuando cambia la empresa activa (selector del Sidebar en la MISMA pestaña,
    // vía evento custom, u otra pestaña vía evento 'storage')
    useEffect(() => {
        const go = () => { load(); evoRebuild(evoSavedBackRef.current[granRef.current] || 0); };
        const onCompanyChange = () => go();
        const onStorage = (e) => { if (e.key === 'mch_active_company') go(); };
        window.addEventListener('mch_company_changed', onCompanyChange);
        window.addEventListener('storage', onStorage);
        return () => {
            window.removeEventListener('mch_company_changed', onCompanyChange);
            window.removeEventListener('storage', onStorage);
        };
    }, [load, evoRebuild]);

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
        <div className="relative w-full max-w-[1440px] space-y-5 overflow-hidden p-4 pb-24 md:p-6 [@media(min-width:1920px)]:max-w-[1800px] [@media(min-width:2560px)]:max-w-[2200px] [@media(min-width:3200px)]:max-w-[3400px]">
            <div className="pointer-events-none absolute -left-40 top-0 h-80 w-80 rounded-full bg-cyan-500/10 blur-3xl" />
            <div className="pointer-events-none absolute right-0 top-24 h-72 w-72 rounded-full bg-violet-500/10 blur-3xl" />

            {/* Header y filtros */}
            <section className="relative overflow-hidden rounded-3xl border border-slate-800/90 bg-gradient-to-br from-slate-950 via-slate-950 to-cyan-950/35 p-5 shadow-[0_20px_55px_-35px_rgba(34,211,238,0.55)] md:p-6">
                <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/70 to-transparent" />
                <div className="flex items-start gap-3">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-cyan-400/25 bg-cyan-400/10 text-cyan-300 shadow-lg shadow-cyan-500/10">
                        <BarChart3 className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <h1 className="text-2xl font-bold tracking-tight text-white md:text-3xl">Análisis</h1>
                            <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-2 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-cyan-200"><Sparkles className="h-3 w-3" /> En vivo</span>
                        </div>
                        <p className="mt-1 text-sm text-slate-400">Resumen y análisis visual del negocio</p>
                    </div>
                    <button onClick={load} className="ml-auto grid h-10 w-10 place-items-center rounded-xl border border-slate-700 bg-slate-900/80 text-slate-300 transition hover:border-cyan-400/40 hover:bg-cyan-400/10 hover:text-cyan-200" title="Recargar">
                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                    </button>
                </div>

                <div className="mt-5 flex min-w-0 flex-wrap items-center gap-2 border-t border-slate-800/80 pt-4">
                    <div className="grid min-w-0 w-full grid-cols-2 gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/65 p-1.5 sm:flex sm:w-auto sm:flex-wrap">
                        {Object.entries(PERIODS).map(([k, v]) => (
                            <button key={k} onClick={() => {
                                if (k !== periodKey) {
                                    setPeriodKey(k);
                                    setData(null);
                                    setPrevData(null);
                                    setError(null);
                                }
                            }}
                                className={`min-w-0 rounded-xl px-3 py-2 text-xs font-semibold transition ${periodKey === k
                                    ? 'bg-cyan-400 text-slate-950 shadow-lg shadow-cyan-500/25'
                                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'}`}>
                                {v.label}
                            </button>
                        ))}
                    </div>
                    <select value={business} onChange={e => setBusiness(e.target.value)}
                        className="min-h-10 sm:ml-auto rounded-xl border border-slate-700 bg-slate-900/80 px-3 text-sm text-slate-200 outline-none transition focus:border-cyan-400/60">
                        <option value="">Todo el negocio</option>
                        <option value="MCH">MCH</option>
                        <option value="M&R">M&R</option>
                    </select>
                </div>
                {periodKey === 'custom' && (
                    <div className="mt-3 flex items-center gap-2 flex-wrap">
                        <Calendar className="w-4 h-4 text-cyan-300" />
                        <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)}
                            className="bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-sm" />
                        <ArrowRight className="w-4 h-4 text-slate-500" />
                        <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)}
                            className="bg-slate-900/80 border border-slate-700 rounded-xl px-3 py-2 text-sm" />
                        <button onClick={load} disabled={!range}
                            className="rounded-xl border border-cyan-400/40 bg-cyan-400/15 px-3 py-2 text-sm font-semibold text-cyan-200 transition hover:bg-cyan-400/25 disabled:opacity-40">
                            Analizar
                        </button>
                    </div>
                )}
                {range && (
                    <div className="mt-3 text-xs text-slate-500">
                        Período: {range.from} → {range.to}{business ? ` · ${business}` : ' · consolidado'}
                        {isPartial && <span className="text-amber-400/90 ml-2">· incluye días sin transcurrir</span>}
                    </div>
                )}
            </section>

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
                            prev={prevData?.pl?.rentabilidad_pct} partial={isPartial} unit="%" raw={pl.rentabilidad_pct} />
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

                    {/* Evolución: ventas vs ganancia neta (barras, granularidad elegible) */}
                    <div className={`${CARD}`}>
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                            <div className="text-sm font-semibold text-slate-300">Evolución</div>
                            <div className="ml-auto flex items-center gap-1">
                                <button onClick={() => panEvo(1)} title="Atrás en el tiempo" className="rounded-lg border border-slate-800 px-2 py-1.5 text-xs font-bold text-slate-400 hover:bg-slate-800 hover:text-slate-100">‹</button>
                                <button onClick={() => panEvo(-1)} disabled={evoAtHome} title="Adelante (hasta hoy)" className="rounded-lg border border-slate-800 px-2 py-1.5 text-xs font-bold text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-30">›</button>
                                {!evoAtHome && (<button onClick={resetEvoView} title="Volver a hoy" className="rounded-lg border border-cyan-900 px-2 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-slate-800">Hoy</button>)}
                                <button onClick={() => zoomEvo(-1)} title="Zoom in (menos barras)" className="rounded-lg border border-slate-800 px-2 py-1.5 text-xs font-bold text-slate-400 hover:bg-slate-800 hover:text-slate-100">−</button>
                                <button onClick={() => zoomEvo(1)} title="Zoom out (más barras)" className="rounded-lg border border-slate-800 px-2 py-1.5 text-xs font-bold text-slate-400 hover:bg-slate-800 hover:text-slate-100">+</button>
                            </div>
                            <div className="flex gap-1 rounded-xl border border-slate-800 bg-slate-900/65 p-1">
                                {Object.entries(GRANS).map(([k, v]) => (
                                    <button key={k} onClick={() => setGran(k)}
                                        className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${gran === k
                                            ? 'bg-cyan-400 text-slate-950 shadow'
                                            : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'}`}>
                                        {v.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="text-xs text-slate-500 mb-3">Ventas y ganancia neta · {evoAtHome ? GRANS[gran].sub : evoViewTxt}</div>
                        <div className="text-[11px] text-slate-600 mb-3">Arrastra ↔ para moverte en el tiempo · pellizca o usa -/+ para zoom</div>
                        {evoError && (
                            <button onClick={() => evoRebuild(evoSavedBackRef.current[gran] || 0)} className="mb-2 w-full rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left text-xs text-amber-300">
                                {evoError} <span className="font-semibold underline">Tocar para reintentar</span>
                            </button>
                        )}
                        {evoLoading && evoSegs.length === 0 ? (
                            <div className="h-56 md:h-64 flex items-center justify-center text-slate-500 text-sm">
                                <Loader2 className="w-5 h-5 animate-spin mr-2" /> Cargando serie…
                            </div>
                        ) : evoSegs.length === 0 ? (
                            <div className="h-56 md:h-64 flex items-center justify-center text-slate-500 text-sm">Sin datos para esta vista</div>
                        ) : (
                            <div className="flex w-full min-w-0 -ml-2">
                                {/* FIX 2026-09-27: eje Y FIJO fuera del area con transform del gesto.
                                    Misma altura total y mismos margenes top/bottom que las paginas
                                    (bottom = alto del XAxis) para alinear los ticks con las barras. */}
                                <div style={{ width: EVO_YCOL_W, flexShrink: 0 }} className="h-56 md:h-64">
                                    <ResponsiveContainer width="100%" height="100%">
                                        {/* data con una fila dummy + Bar invisible: recharts 3.x no
                                            renderiza los ticks del YAxis con data vacia aunque el
                                            domain sea explicito. La barra vale 0 (sin minPointSize) y
                                            es transparente: no se ve nada, solo salen los ticks. */}
                                        <BarChart data={[{ __yv: 0 }]} margin={EVO_YAXIS_MARGIN}>
                                            <YAxis tickFormatter={fmtShort} tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={false} width={EVO_YAXIS_W} domain={evoYDomain} />
                                            <Bar dataKey="__yv" fill="transparent" isAnimationActive={false} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                                <div ref={evoRef} onTouchStart={onEvoTouchStart} onTouchMove={onEvoTouchMove} onTouchEnd={onEvoTouchEnd} onTouchCancel={onEvoTouchEnd} style={{ touchAction: 'pan-y' }} className="h-56 md:h-64 flex-1 min-w-0 overflow-hidden">
                                    <div ref={evoInnerRef} className="flex h-full" style={{ willChange: 'transform', width: evoW ? evoW * evoSegs.length : '100%' }}>
                                        {evoSegs.map((s) => (
                                            <div key={s.back} style={{ width: evoW || '100%', flexShrink: 0 }} className="h-full">
                                                {s.buckets && s.buckets.length > 0 ? (
                                                    <ResponsiveContainer width="100%" height="100%">
                                                        <BarChart data={s.buckets} margin={EVO_PAGE_MARGIN} barCategoryGap="30%">
                                                            <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                                                            <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 10 }} tickLine={false} axisLine={{ stroke: '#334155' }} interval={0} angle={-35} textAnchor="end" height={EVO_XAXIS_H} />
                                                            <Tooltip content={<EvoTooltip />} cursor={{ fill: '#1e293b55' }} />
                                                            <Bar dataKey="ventas" name="Ventas" fill="#22d3ee" radius={[4, 4, 0, 0]} maxBarSize={44} minPointSize={3} isAnimationActive={false} />
                                                            <Bar dataKey="ganancia_neta" name="Ganancia neta" fill="#34d399" radius={[4, 4, 0, 0]} maxBarSize={44} minPointSize={3} isAnimationActive={false} />
                                                        </BarChart>
                                                    </ResponsiveContainer>
                                                ) : null}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}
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
                                        <Tooltip content={<WaterfallTooltip />} cursor={{ fill: '#1e293b55' }} />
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
                    {range && <PriceChangesReadOnly from={range.from} to={range.to} />}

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
