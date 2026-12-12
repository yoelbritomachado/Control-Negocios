import { useState, useEffect, useCallback } from 'react';
import {
    CalendarCheck, Loader2, FileBarChart, History, Wallet, Banknote,
    ArrowLeftRight, AlertTriangle, AlertCircle, CheckCircle2, Coins, Pencil
} from 'lucide-react';
import api from '../api';
import { useRole } from '../hooks/useRole';
import SwipeToConfirm from '../components/SwipeToConfirm';

/**
 * EXCEL-07/08/09 — Cierre de período y pago al administrador.
 * Pestaña exclusiva de Admin/Dueño (el vendedor NO ve nada).
 *
 * EXCEL-07: botón "Cerrar período" → informe automático (ventas global/por negocio,
 *           ingresos, mercancía comprada, entradas al almacén, gastos, salarios) +
 *           histórico de períodos cerrados. Rango editable, default mes actual.
 * EXCEL-08: al solicitar el pago se valida contra pagos ya cobrados: si hay solape,
 *           se AVISA (no bloquea). El Dueño puede editar las fechas antes de confirmar.
 * EXCEL-09: slide de pago con SwipeToConfirm: efectivo o transferencia, moneda
 *           MN (default) o USD (conversión a tasa del día, descuenta de caja USD).
 *           Redondeo a centenas del monto en MN.
 */

const fmtMoney = (v) => Number(v ?? 0).toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
const todayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const monthStart = (offset = 0) => {
    const d = new Date();
    d.setMonth(d.getMonth() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};
const monthEnd = (offset = 0) => {
    const d = new Date();
    d.setMonth(d.getMonth() + offset + 1, 0);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function AdminPeriodPage() {
    const { isAdmin, isOwner } = useRole();

    // --- EXCEL-07: cierre de período ---
    const [from, setFrom] = useState(monthStart(0));
    const [to, setTo] = useState(todayStr());
    const [business, setBusiness] = useState('');
    const [preview, setPreview] = useState(null);
    const [previewing, setPreviewing] = useState(false);
    const [closing, setClosing] = useState(false);
    const [msg, setMsg] = useState(null);

    // --- Histórico ---
    const [periods, setPeriods] = useState([]);
    const [loading, setLoading] = useState(true);

    // --- EXCEL-09: slide de pago ---
    const [payPeriod, setPayPeriod] = useState(null);       // período seleccionado para pagar
    const [payMethod, setPayMethod] = useState('cash');
    const [payCurrency, setPayCurrency] = useState('mn');
    const [payAmount, setPayAmount] = useState('');
    const [payFrom, setPayFrom] = useState('');
    const [payTo, setPayTo] = useState('');
    const [rate, setRate] = useState(550);
    const [payOverlap, setPayOverlap] = useState(null);
    const [payBusy, setPayBusy] = useState(false);
    const [payMsg, setPayMsg] = useState(null);
    const [requestingId, setRequestingId] = useState(null); // IDEMPOTENCIA front (2026-09-30): evita doble clic en Solicitar pago

    const loadPeriods = useCallback(async () => {
        setLoading(true);
        try {
            const res = await api.get('/admin-periods', { timeout: 10000 });
            setPeriods(Array.isArray(res.data?.periods) ? res.data.periods : []);
        } catch (e) {
            console.error('Error cargando períodos:', e);
            setPeriods([]);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { loadPeriods(); }, [loadPeriods]);
    useEffect(() => {
        api.get('/admin-periods/rate').then(r => setRate(Number(r.data?.rate_usd_mn) || 550)).catch(() => {});
    }, []);

    const previewReport = async () => {
        setPreviewing(true);
        setMsg(null);
        try {
            const params = new URLSearchParams({ from, to });
            if (business) params.set('business', business);
            const res = await api.get(`/admin-periods/preview?${params.toString()}`, { timeout: 10000 });
            setPreview(res.data?.report || null);
        } catch (e) {
            setMsg({ kind: 'error', text: e.response?.data?.error || 'Error generando el informe.' });
        } finally {
            setPreviewing(false);
        }
    };

    const closePeriod = async () => {
        setClosing(true);
        setMsg(null);
        try {
            const res = await api.post('/admin-periods/close', { from, to, business: business || null });
            setMsg({ kind: 'ok', text: `Período ${from} → ${to} cerrado y guardado.` });
            setPreview(res.data?.period?.report || null);
            await loadPeriods();
        } catch (e) {
            setMsg({ kind: 'error', text: e.response?.data?.error || 'Error cerrando el período.' });
        } finally {
            setClosing(false);
        }
    };

    // EXCEL-08: al abrir el slide de pago, chequear solapes
    const openPay = async (p) => {
        setPayPeriod(p);
        setPayMsg(null);
        setPayMethod('cash');
        setPayCurrency('mn');
        setPayFrom(p.period_start);
        setPayTo(p.period_end);
        const suggested = p.report?.salario_sugerido || p.payment_amount || 0;
        setPayAmount(suggested ? String(suggested) : '');
        setPayOverlap(null);
        try {
            const res = await api.get(`/admin-periods/overlap-check?from=${p.period_start}&to=${p.period_end}`);
            setPayOverlap(res.data);
        } catch (e) {
            setPayOverlap(null);
        }
    };

    // Re-chequear solapes cuando el dueño edita las fechas
    const recheckOverlap = async (f, t) => {
        if (!f || !t || f > t) { setPayOverlap(null); return; }
        try {
            const res = await api.get(`/admin-periods/overlap-check?from=${f}&to=${t}`);
            setPayOverlap(res.data);
        } catch (e) { setPayOverlap(null); }
    };

    const confirmPay = async () => {
        if (!payPeriod) return;
        setPayBusy(true);
        setPayMsg(null);
        try {
            const res = await api.post(`/admin-periods/${payPeriod.id}/pay`, {
                payment_method: payMethod,
                currency: payCurrency,
                amount: parseFloat(payAmount) || 0,
                period_start: payFrom,
                period_end: payTo
            });
            setPayMsg({ kind: 'ok', text: res.data?.message || 'Pago realizado.' });
            setPayPeriod(null);
            await loadPeriods();
            return true;
        } catch (e) {
            setPayMsg({ kind: 'error', text: e.response?.data?.error || 'Error procesando el pago.' });
            return false;
        } finally {
            setPayBusy(false);
        }
    };

    const usdEquivalent = (mn) => {
        const n = parseFloat(mn);
        if (!Number.isFinite(n) || !(rate > 0)) return null;
        return Math.round((Math.round(n / 100) * 100) / rate * 100) / 100;
    };

    if (!isAdmin) {
        return (
            <div className="p-6 max-w-7xl mx-auto">
                <div className="p-6 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
                    No tienes permisos para ver el cierre de períodos. Solo el Dueño o un
                    Administrador puede acceder a esta sección.
                </div>
            </div>
        );
    }

    const G = preview?.global || {};
    const porNegocio = preview?.por_negocio || {};

    return (
        <div className="p-4 md:p-6 max-w-[1400px] space-y-4">
            {/* Encabezado */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600">
                        <CalendarCheck className="w-5 h-5 text-white" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold gradient-text">Cierre de Período</h1>
                        <p className="text-muted-foreground text-sm">
                            Informe automático del período y pago al administrador
                        </p>
                    </div>
                </div>
            </div>

            {msg && (
                <div className={`p-3 rounded-lg border text-sm ${msg.kind === 'ok'
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/40 text-rose-300'}`}>
                    {msg.text}
                </div>
            )}

            {/* EXCEL-07: rango + informe */}
            <div className="glass rounded-2xl p-4 space-y-4">
                <div className="flex flex-wrap gap-3 items-end">
                    <div>
                        <label className="block text-xs text-muted-foreground mb-1">Desde</label>
                        <input type="date" value={from} onChange={e => setFrom(e.target.value)}
                            className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div>
                        <label className="block text-xs text-muted-foreground mb-1">Hasta</label>
                        <input type="date" value={to} onChange={e => setTo(e.target.value)}
                            className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div>
                        <label className="block text-xs text-muted-foreground mb-1">Negocio</label>
                        <select value={business} onChange={e => setBusiness(e.target.value)}
                            className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                            <option value="">Todos</option>
                            <option value="MCH">MCH</option>
                            <option value="M&R">M&R</option>
                        </select>
                    </div>
                    <button onClick={() => { setFrom(monthStart(-1)); setTo(monthEnd(-1)); }}
                        className="px-3 py-2 rounded-lg bg-secondary text-sm hover:bg-secondary/70">
                        Mes anterior
                    </button>
                    <button onClick={() => { setFrom(monthStart(0)); setTo(todayStr()); }}
                        className="px-3 py-2 rounded-lg bg-secondary text-sm hover:bg-secondary/70">
                        Mes actual
                    </button>
                    <div className="flex-1" />
                    <button onClick={previewReport} disabled={previewing}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-600/80 hover:bg-cyan-600 text-white text-sm font-semibold disabled:opacity-50">
                        {previewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileBarChart className="w-4 h-4" />}
                        Generar informe
                    </button>
                    <button onClick={closePeriod} disabled={closing}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600/80 hover:bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50">
                        {closing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarCheck className="w-4 h-4" />}
                        Cerrar período
                    </button>
                </div>

                {preview && (
                    <div className="space-y-3">
                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                            {[
                                { label: 'Ventas (netas)', v: G.ventas, c: 'text-cyan-300' },
                                { label: 'Ingresos', v: G.ingresos, c: 'text-emerald-300' },
                                { label: 'Mercancía comprada', v: G.mercancia_comprada, c: 'text-amber-300' },
                                { label: 'Entradas al almacén', v: G.entradas_almacen, c: 'text-blue-300' },
                                { label: 'Gastos', v: G.gastos, c: 'text-rose-300' },
                                { label: 'Salarios pagados', v: G.salarios_pagados, c: 'text-violet-300' },
                            ].map(({ label, v, c }) => (
                                <div key={label} className="p-3 rounded-xl bg-secondary/50 border border-border/60">
                                    <div className="text-xs text-muted-foreground mb-1">{label}</div>
                                    <div className={`text-lg font-bold font-mono ${c}`}>${fmtMoney(v)}</div>
                                </div>
                            ))}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {Object.entries(porNegocio).map(([biz, r]) => (
                                <div key={biz} className="p-3 rounded-xl bg-violet-500/5 border border-violet-500/20">
                                    <div className="text-sm font-semibold text-violet-300 mb-2">{biz}</div>
                                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                                        <span className="text-muted-foreground">Ventas</span><span className="font-mono text-right">${fmtMoney(r.ventas_netas)}</span>
                                        <span className="text-muted-foreground">Ingresos</span><span className="font-mono text-right">${fmtMoney(r.ingresos)}</span>
                                        <span className="text-muted-foreground">Mercancía comprada</span><span className="font-mono text-right">${fmtMoney(r.mercancia_comprada)}</span>
                                        <span className="text-muted-foreground">Entradas al almacén</span><span className="font-mono text-right">${fmtMoney(r.entradas_almacen)}</span>
                                        <span className="text-muted-foreground">Gastos</span><span className="font-mono text-right">${fmtMoney(r.gastos)}</span>
                                        <span className="text-muted-foreground">Salarios</span><span className="font-mono text-right">${fmtMoney(r.salarios_pagados)}</span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* Histórico de períodos cerrados */}
            <div className="glass rounded-2xl p-4 overflow-x-auto">
                <div className="flex items-center gap-2 mb-3">
                    <History className="w-4 h-4 text-muted-foreground" />
                    <h2 className="text-sm font-semibold">Histórico de períodos cerrados</h2>
                </div>
                {loading ? (
                    <div className="flex items-center justify-center py-10 text-muted-foreground">
                        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Cargando...
                    </div>
                ) : periods.length === 0 ? (
                    <div className="text-center py-10 text-muted-foreground text-sm">
                        <FileBarChart className="w-8 h-8 mx-auto mb-2 opacity-40" />
                        Aún no hay períodos cerrados.
                    </div>
                ) : (
                    <table className="w-full min-w-[900px] text-sm">
                        <thead>
                            <tr className="text-muted-foreground border-b border-border/60 text-xs">
                                <th className="text-left py-2 pr-3 font-medium">Período</th>
                                <th className="text-left py-2 px-3 font-medium">Negocio</th>
                                <th className="text-right py-2 px-3 font-medium">Ventas</th>
                                <th className="text-right py-2 px-3 font-medium">Ingresos</th>
                                <th className="text-right py-2 px-3 font-medium">Compras</th>
                                <th className="text-right py-2 px-3 font-medium">Gastos</th>
                                <th className="text-right py-2 px-3 font-medium">Salarios</th>
                                <th className="text-left py-2 px-3 font-medium">Pago</th>
                                <th className="text-left py-2 pl-3 font-medium">Acción</th>
                            </tr>
                        </thead>
                        <tbody>
                            {periods.map(p => (
                                <tr key={p.id} className="border-b border-border/40 hover:bg-secondary/40">
                                    <td className="py-2.5 pr-3 font-mono text-xs whitespace-nowrap">{p.period_start} → {p.period_end}</td>
                                    <td className="py-2.5 px-3"><span className="px-2 py-0.5 rounded-full bg-secondary text-xs font-semibold">{p.business}</span></td>
                                    <td className="py-2.5 px-3 text-right font-mono">${fmtMoney(p.total_sales)}</td>
                                    <td className="py-2.5 px-3 text-right font-mono">${fmtMoney(p.total_income)}</td>
                                    <td className="py-2.5 px-3 text-right font-mono">${fmtMoney(p.purchases)}</td>
                                    <td className="py-2.5 px-3 text-right font-mono">${fmtMoney(p.expenses)}</td>
                                    <td className="py-2.5 px-3 text-right font-mono">${fmtMoney(p.wages_paid)}</td>
                                    <td className="py-2.5 px-3">
                                        {p.payment_status === 'paid' ? (
                                            <span className="inline-flex items-center gap-1 text-emerald-400 text-xs font-semibold">
                                                <CheckCircle2 className="w-3.5 h-3.5" />
                                                {p.payment_currency === 'usd' ? `USD ${fmtMoney(p.payment_amount)}` : `$${fmtMoney(p.payment_amount)}`}
                                            </span>
                                        ) : p.payment_id ? (
                                            <span className="text-amber-400 text-xs font-semibold">Pendiente</span>
                                        ) : (
                                            <span className="text-muted-foreground text-xs">Sin solicitar</span>
                                        )}
                                    </td>
                                    <td className="py-2.5 pl-3">
                                        {!p.payment_id || p.payment_status === 'pending' ? (
                                            p.payment_id ? (
                                                (isOwner ? (
                                                    <button onClick={() => openPay(p)}
                                                        className="px-3 py-1.5 rounded-lg bg-violet-600/70 hover:bg-violet-600 text-white text-xs font-semibold">
                                                        Pagar
                                                    </button>
                                                ) : (
                                                    <span className="text-muted-foreground text-xs">Esperando dueño</span>
                                                ))
                                            ) : (
                                                <button disabled={requestingId === p.id} onClick={async () => {
                                                    if (requestingId) return; // IDEMPOTENCIA front (2026-09-30)
                                                    setRequestingId(p.id);
                                                    try {
                                                        const res = await api.post(`/admin-periods/${p.id}/request-payment`);
                                                        if (res.data?.overlap?.message) {
                                                            setMsg({ kind: 'warn', text: res.data.overlap.message });
                                                        } else {
                                                            setMsg({ kind: 'ok', text: 'Solicitud de pago enviada al dueño.' });
                                                        }
                                                        await loadPeriods();
                                                    } catch (e) {
                                                        setMsg({ kind: 'error', text: e.response?.data?.error || 'Error solicitando el pago.' });
                                                    } finally {
                                                        setRequestingId(null);
                                                    }
                                                }}
                                                    className="px-3 py-1.5 rounded-lg bg-amber-600/70 hover:bg-amber-600 text-white text-xs font-semibold disabled:opacity-50">
                                                    {requestingId === p.id ? 'Solicitando…' : 'Solicitar pago'}
                                                </button>
                                            )
                                        ) : (
                                            <span className="text-muted-foreground text-xs">—</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>

            {/* EXCEL-09: Slide de pago (modal lateral con SwipeToConfirm) */}
            {payPeriod && (
                <div className="fixed inset-0 z-50 flex justify-end">
                    <div className="absolute inset-0 bg-black/60" onClick={() => setPayPeriod(null)} />
                    <div className="relative w-full max-w-md h-full bg-background border-l border-border p-5 overflow-y-auto space-y-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold flex items-center gap-2">
                                <Wallet className="w-5 h-5 text-violet-400" /> Pagar período
                            </h3>
                            <button onClick={() => setPayPeriod(null)} className="text-muted-foreground hover:text-foreground">✕</button>
                        </div>

                        <div className="text-sm space-y-1">
                            <div className="font-mono">{payPeriod.period_start} → {payPeriod.period_end}</div>
                            <div className="text-muted-foreground">Negocio: {payPeriod.business}</div>
                            <div className="text-muted-foreground">Ventas del período: ${fmtMoney(payPeriod.total_sales)}</div>
                        </div>

                        {/* EXCEL-08: aviso de solapes (NO bloquea) */}
                        {payOverlap?.message && (
                            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/40 text-amber-300 text-xs flex gap-2">
                                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                <span>{payOverlap.message}</span>
                            </div>
                        )}

                        {/* EXCEL-08: el Dueño puede editar las fechas antes de confirmar */}
                        {isOwner && (
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs text-muted-foreground mb-1">Desde (editable)</label>
                                    <input type="date" value={payFrom} onChange={e => { setPayFrom(e.target.value); recheckOverlap(e.target.value, payTo); }}
                                        className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                                </div>
                                <div>
                                    <label className="block text-xs text-muted-foreground mb-1">Hasta (editable)</label>
                                    <input type="date" value={payTo} onChange={e => { setPayTo(e.target.value); recheckOverlap(payFrom, e.target.value); }}
                                        className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                                </div>
                            </div>
                        )}

                        {/* Monto */}
                        <div>
                            <label className="block text-xs text-muted-foreground mb-1">Monto (MN, se redondea a centenas)</label>
                            <input type="number" min="0" step="100" value={payAmount} onChange={e => setPayAmount(e.target.value)}
                                className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm font-mono" />
                            <div className="text-[11px] text-muted-foreground mt-1">
                                Redondeado a centenas: ${fmtMoney(Math.round((parseFloat(payAmount) || 0) / 100) * 100)}
                            </div>
                        </div>

                        {/* Método y moneda */}
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className="block text-xs text-muted-foreground mb-1">Método</label>
                                <select value={payMethod} onChange={e => setPayMethod(e.target.value)}
                                    className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                                    <option value="cash">Efectivo</option>
                                    <option value="transfer">Transferencia</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs text-muted-foreground mb-1">Moneda</label>
                                <select value={payCurrency} onChange={e => setPayCurrency(e.target.value)}
                                    className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                                    <option value="mn">MN (CUP)</option>
                                    <option value="usd">USD</option>
                                </select>
                            </div>
                        </div>

                        {payCurrency === 'usd' && (
                            <div className="p-3 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs space-y-1">
                                <div className="flex items-center gap-2 font-semibold">
                                    <Coins className="w-4 h-4" /> Conversión a la tasa del día
                                </div>
                                <div className="font-mono">
                                    ${fmtMoney(Math.round((parseFloat(payAmount) || 0) / 100) * 100)} MN ÷ {fmtMoney(rate)} = {fmtMoney(usdEquivalent(payAmount))} USD
                                </div>
                                <div className="text-cyan-400/80">Se descuenta de la caja USD (no de MN).</div>
                            </div>
                        )}

                        {payMsg && (
                            <div className={`p-3 rounded-lg border text-xs ${payMsg.kind === 'ok'
                                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                                : 'bg-rose-500/10 border-rose-500/40 text-rose-300'}`}>
                                {payMsg.text}
                            </div>
                        )}

                        {/* EXCEL-09: slide de confirmación */}
                        <SwipeToConfirm
                            onConfirm={confirmPay}
                            label="Desliza para pagar"
                            confirmLabel="¡Pagado!"
                            color="emerald"
                            disabled={payBusy}
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
