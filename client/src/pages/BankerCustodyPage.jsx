import { useState, useEffect, useCallback } from 'react';
import {
    Banknote, HandCoins, Loader2, AlertTriangle, CheckCircle2, Coins, History, ShieldCheck
} from 'lucide-react';
import api from '../api';
import { useRole } from '../hooks/useRole';
import SwipeToConfirm from '../components/SwipeToConfirm';

/**
 * EXCEL-10 — Entrega de Divisas a banquero (custodio).
 * Pestaña exclusiva de Admin/Dueño. El admin acumula USD en caja (bolsa USD de
 * Control de Efectivo); al llegar al umbral (settings BANKER_THRESHOLD, default 1000)
 * se entrega al banquero que protege el dinero FUERA del país.
 *
 * - Saldo USD en caja (bolsa USD: compras de divisas − pagos admin − entregas banquero)
 * - USD en custodia del banquero (historial de entregas)
 * - Aviso visual cuando USD en caja ≥ umbral: "Ya podés entregar al banquero"
 * - Entrega con SwipeToConfirm (solo Dueño): monto, a quién (nombre libre), nota opcional
 * - Validación server-side: monto ≤ USD disponible en caja
 * - Historial con filtros por fecha
 */

// Regla del usuario (no negociable): sin separadores de miles, solo decimales.
const fmtMoney = (v) => Number(v ?? 0).toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
const todayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const monthStart = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};

export default function BankerCustodyPage() {
    const { isOwner } = useRole();

    // --- Saldos + umbral ---
    const [summary, setSummary] = useState(null);
    const [loading, setLoading] = useState(true);
    const [msg, setMsg] = useState(null); // { type: 'success'|'error', text }

    // --- Formulario de entrega ---
    const [showForm, setShowForm] = useState(false);
    const [amount, setAmount] = useState('');
    const [receivedBy, setReceivedBy] = useState('');
    const [note, setNote] = useState('');
    const [delivering, setDelivering] = useState(false);
    const [formError, setFormError] = useState(null);

    // --- Historial ---
    const [deliveries, setDeliveries] = useState([]);
    const [from, setFrom] = useState(monthStart());
    const [to, setTo] = useState(todayStr());
    // FIX 2026-11-30: estado del formulario de DEVOLUCIÓN del banquero
    const [showReturnForm, setShowReturnForm] = useState(false);
    const [returnAmount, setReturnAmount] = useState('');
    const [returnBank, setReturnBank] = useState('');
    const [returnNote, setReturnNote] = useState('');
    const [returning, setReturning] = useState(false);
    const [returnError, setReturnError] = useState(null);

    const loadSummary = useCallback(async () => {
        try {
            // El saldo acumulado de la banca es exclusivo del Dueño (regla 13).
            // El administrador solo ve su propia bolsa USD en caja.
            const res = await api.get(isOwner ? '/banker/summary' : '/banker/my-summary', { timeout: 10000 });
            setSummary(res.data);
        } catch (e) {
            setMsg({ type: 'error', text: e.response?.data?.error || 'Error al cargar saldos.' });
        }
    }, [isOwner]);

    const loadDeliveries = useCallback(async () => {
        if (!isOwner) { setDeliveries([]); return; }
        try {
            const params = new URLSearchParams();
            if (from) params.append('from', from);
            if (to) params.append('to', to);
            const res = await api.get(`/banker/deliveries?${params.toString()}`, { timeout: 10000 });
            setDeliveries(res.data?.deliveries || []);
        } catch (e) {
            setMsg({ type: 'error', text: e.response?.data?.error || 'Error al cargar el historial.' });
        }
    }, [from, to, isOwner]);

    useEffect(() => {
        Promise.all([loadSummary(), loadDeliveries()]).finally(() => setLoading(false));
    }, [loadSummary, loadDeliveries]);

    const openForm = () => {
        setAmount('');
        setReceivedBy('');
        setNote('');
        setFormError(null);
        setShowForm(true);
    };

    const amountNum = parseFloat(amount);
    const available = Number(summary?.usd_cash ?? 0);
    const clientOver = Number.isFinite(amountNum) && amountNum > available;
    const returnAmountNum = parseFloat(returnAmount);
    const custodyAvailable = Number(summary?.banker_custody ?? 0);
    const returnOver = Number.isFinite(returnAmountNum) && returnAmountNum > custodyAvailable;

    const doDeliver = async () => {
        setDelivering(true);
        setFormError(null);
        try {
            const res = await api.post('/banker/deliveries', {
                amount_usd: amountNum,
                received_by: receivedBy,
                note: note || null
            });
            setMsg({ type: 'success', text: res.data?.message || 'Entrega registrada.' });
            setShowForm(false);
            await Promise.all([loadSummary(), loadDeliveries()]);
        } catch (e) {
            setFormError(e.response?.data?.error || 'Error al registrar la entrega.');
        } finally {
            setDelivering(false);
        }
    };

    // FIX 2026-11-30: devolución del banquero — inverso de la entrega.
    // Baja la custodia y devuelve el USD a la caja.
    const doReturn = async () => {
        setReturning(true);
        setReturnError(null);
        try {
            const res = await api.post('/banker/returns', {
                amount_usd: returnAmountNum,
                bank_name: returnBank,
                note: returnNote || null
            });
            setMsg({ type: 'success', text: res.data?.message || 'Devolución registrada.' });
            setShowReturnForm(false);
            await Promise.all([loadSummary(), loadDeliveries()]);
        } catch (e) {
            setReturnError(e.response?.data?.error || 'Error al registrar la devolución.');
        } finally {
            setReturning(false);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center h-64">
                <Loader2 className="w-8 h-8 animate-spin text-cyan-400" />
            </div>
        );
    }

    // FIX QA-13 (2026-12-01): el detalle imprimía "−0.00" cuando el egreso era 0
    // (el signo estaba escrito a mano en el JSX). Ahora el signo depende del valor.
    const signedMoney = (v) => {
        const n = Number(v) || 0;
        return n > 0 ? `−${fmtMoney(n)}` : fmtMoney(0);
    };
    const threshold = Number(summary?.threshold ?? 1000);
    const usdCash = Number(summary?.usd_cash ?? 0);
    const custody = Number(summary?.banker_custody ?? 0);
    const shouldDeliver = !!summary?.should_deliver;

    return (
        <div className="p-4 md:p-6 space-y-6 max-w-5xl mx-auto">
            <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600">
                    <HandCoins className="w-6 h-6 text-white" />
                </div>
                <div>
                    <h1 className="text-2xl font-bold">Banquero (Custodio)</h1>
                    <p className="text-sm text-muted-foreground">
                        Entrega de divisas acumuladas al custodio que protege el dinero fuera del país.
                    </p>
                </div>
            </div>

            {msg && (
                <div className={`glass rounded-xl p-3 flex items-center gap-2 ${msg.type === 'success' ? 'border-emerald-500/40' : 'border-rose-500/40'}`}>
                    {msg.type === 'success'
                        ? <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                        : <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />}
                    <span className={msg.type === 'success' ? 'text-emerald-300' : 'text-rose-300'}>{msg.text}</span>
                </div>
            )}

            {/* Saldos */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="glass rounded-2xl p-5">
                    <div className="flex items-center gap-2 text-cyan-400 mb-2">
                        <Banknote className="w-5 h-5" />
                        <span className="text-sm font-medium">USD en caja</span>
                    </div>
                    <div className="text-3xl font-bold text-cyan-300">{fmtMoney(usdCash)} <span className="text-base font-normal text-muted-foreground">USD</span></div>
                    {summary?.usd_cash_detail && (
                        <p className="text-xs text-muted-foreground mt-2">
                            Compras: {fmtMoney(summary.usd_cash_detail.compras)} · Admin: {signedMoney(summary.usd_cash_detail.admin_usd)} · Banquero: {signedMoney(summary.usd_cash_detail.entregado_banquero)}
                        </p>
                    )}
                </div>
                {isOwner ? (
                <div className="glass rounded-2xl p-5">
                    <div className="flex items-center gap-2 text-amber-400 mb-2">
                        <ShieldCheck className="w-5 h-5" />
                        <span className="text-sm font-medium">USD en custodia del banquero</span>
                    </div>
                    <div className="text-3xl font-bold text-amber-300">{fmtMoney(custody)} <span className="text-base font-normal text-muted-foreground">USD</span></div>
                    <p className="text-xs text-muted-foreground mt-2">Saldo neto en custodia: entregas − devoluciones (fuera del país).</p>
                </div>
                ) : (
                <div className="glass rounded-2xl p-5 flex flex-col justify-center">
                    <div className="flex items-center gap-2 text-muted-foreground mb-2">
                        <ShieldCheck className="w-5 h-5" />
                        <span className="text-sm font-medium">Banca del negocio</span>
                    </div>
                    <p className="text-sm text-muted-foreground">El saldo de la banca es privado del Dueño.</p>
                </div>
                )}
            </div>

            {/* Umbral */}
            <div className={`glass rounded-2xl p-4 flex flex-col md:flex-row items-start md:items-center gap-3 ${shouldDeliver ? 'border-emerald-500/50' : ''}`}>
                <div className="flex items-center gap-2">
                    <Coins className="w-5 h-5 text-muted-foreground" />
                    <span className="text-sm">Umbral: <strong>{fmtMoney(threshold)} USD</strong> (configurable en Settings)</span>
                </div>
                {shouldDeliver && (
                    <div className="flex items-center gap-2 bg-emerald-500/15 border border-emerald-500/40 rounded-lg px-3 py-1.5 text-emerald-300 text-sm font-medium">
                        <CheckCircle2 className="w-4 h-4" />
                        Ya podés entregar al banquero
                    </div>
                )}
            </div>

            {/* Acción: solo Dueño */}
            {isOwner ? (
                !showForm && !showReturnForm ? (
                    <div className="flex flex-col md:flex-row gap-3 w-full md:w-auto">
                        <button
                            onClick={openForm}
                            className="w-full md:w-auto px-5 py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 text-white font-semibold flex items-center justify-center gap-2 hover:opacity-90"
                        >
                            <HandCoins className="w-5 h-5" />
                            Entregar al banquero
                        </button>
                        <button
                            onClick={() => { setShowReturnForm(true); setReturnError(null); setReturnBank(''); }}
                            className="w-full md:w-auto px-5 py-3 rounded-xl border border-emerald-500/50 text-emerald-300 font-semibold flex items-center justify-center gap-2 hover:bg-emerald-500/10"
                        >
                            <HandCoins className="w-5 h-5 rotate-180" />
                            Devolución del banquero
                        </button>
                    </div>
                ) : showReturnForm ? (
                    <div className="glass rounded-2xl p-5 space-y-4">
                        <h2 className="text-lg font-semibold">Devolución del banquero</h2>
                        <p className="text-xs text-muted-foreground">
                            El dinero vuelve de la custodia a la caja. En custodia hay {fmtMoney(custodyAvailable)} USD.
                        </p>
                        {returnError && (
                            <div className="flex items-center gap-2 bg-rose-500/15 border border-rose-500/40 rounded-lg px-3 py-2 text-rose-300 text-sm">
                                <AlertTriangle className="w-4 h-4 shrink-0" />
                                {returnError}
                            </div>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1">
                                <label className="text-sm text-muted-foreground">Monto (USD) — en custodia: {fmtMoney(custodyAvailable)} USD</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={returnAmount}
                                    onChange={(e) => setReturnAmount(e.target.value)}
                                    placeholder="Ej: 500"
                                    className="w-full px-3 py-2 rounded-lg bg-background border border-border focus:border-emerald-500 outline-none"
                                />
                                {returnOver && (
                                    <p className="text-xs text-rose-400 flex items-center gap-1">
                                        <AlertTriangle className="w-3 h-3" /> El monto excede lo que tiene el banquero en custodia.
                                    </p>
                                )}
                            </div>
                            <div className="space-y-1">
                                <label className="text-sm text-muted-foreground">Banquero que devuelve</label>
                                <input
                                    type="text"
                                    value={returnBank}
                                    onChange={(e) => setReturnBank(e.target.value)}
                                    placeholder="Nombre del custodio"
                                    className="w-full px-3 py-2 rounded-lg bg-background border border-border focus:border-emerald-500 outline-none"
                                />
                            </div>
                        </div>
                        <div className="space-y-1">
                            <label className="text-sm text-muted-foreground">Nota (opcional)</label>
                            <input
                                type="text"
                                value={returnNote}
                                onChange={(e) => setReturnNote(e.target.value)}
                                placeholder="Motivo de la devolución"
                                className="w-full px-3 py-2 rounded-lg bg-background border border-border focus:border-emerald-500 outline-none"
                            />
                        </div>
                        <div className="flex flex-col md:flex-row gap-3">
                            <button
                                onClick={doReturn}
                                disabled={returning || !Number.isFinite(returnAmountNum) || returnAmountNum <= 0 || returnOver}
                                className="px-5 py-3 rounded-xl bg-emerald-600 text-white font-semibold disabled:opacity-40 flex items-center justify-center gap-2"
                            >
                                {returning ? <Loader2 className="w-5 h-5 animate-spin" /> : <HandCoins className="w-5 h-5 rotate-180" />}
                                Registrar devolución
                            </button>
                            <button
                                onClick={() => { setShowReturnForm(false); setReturnAmount(''); setReturnBank(''); setReturnNote(''); setReturnError(null); }}
                                className="px-5 py-3 rounded-xl border border-border text-muted-foreground hover:text-foreground"
                            >
                                Cancelar
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="glass rounded-2xl p-5 space-y-4">
                        <h2 className="text-lg font-semibold">Nueva entrega al banquero</h2>
                        {formError && (
                            <div className="flex items-center gap-2 bg-rose-500/15 border border-rose-500/40 rounded-lg px-3 py-2 text-rose-300 text-sm">
                                <AlertTriangle className="w-4 h-4 shrink-0" />
                                {formError}
                            </div>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1">
                                <label className="text-sm text-muted-foreground">Monto (USD) — disponible: {fmtMoney(available)} USD</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={amount}
                                    onChange={(e) => setAmount(e.target.value)}
                                    placeholder="Ej: 1000"
                                    className="w-full px-3 py-2 rounded-lg bg-background border border-border focus:border-cyan-500 outline-none"
                                />
                                {clientOver && (
                                    <p className="text-xs text-rose-400 flex items-center gap-1">
                                        <AlertTriangle className="w-3 h-3" /> El monto excede el USD disponible en caja.
                                    </p>
                                )}
                            </div>
                            <div className="space-y-1">
                                <label className="text-sm text-muted-foreground">A quién (banquero)</label>
                                <input
                                    type="text"
                                    value={receivedBy}
                                    onChange={(e) => setReceivedBy(e.target.value)}
                                    placeholder="Nombre del banquero"
                                    className="w-full px-3 py-2 rounded-lg bg-background border border-border focus:border-cyan-500 outline-none"
                                />
                            </div>
                        </div>
                        <div className="space-y-1">
                            <label className="text-sm text-muted-foreground">Nota (opcional)</label>
                            <input
                                type="text"
                                value={note}
                                onChange={(e) => setNote(e.target.value)}
                                placeholder="Ej: entrega quincenal"
                                className="w-full px-3 py-2 rounded-lg bg-background border border-border focus:border-cyan-500 outline-none"
                            />
                        </div>
                        <SwipeToConfirm
                            onConfirm={doDeliver}
                            disabled={delivering || !receivedBy.trim() || !Number.isFinite(amountNum) || amountNum <= 0 || clientOver}
                            label="Deslizá para entregar"
                            confirmLabel="Entregando..."
                            color="emerald"
                        />
                        <button
                            onClick={() => setShowForm(false)}
                            className="text-sm text-muted-foreground hover:text-foreground underline"
                        >
                            Cancelar
                        </button>
                    </div>
                )
            ) : (
                <div className="glass rounded-xl p-3 text-sm text-muted-foreground flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4" />
                    Solo el Dueño puede confirmar entregas al banquero.
                </div>
            )}

            {/* Historial */}
            <div className="glass rounded-2xl p-5">
                <div className="flex items-center gap-2 mb-4">
                    <History className="w-5 h-5 text-muted-foreground" />
                    <h2 className="text-lg font-semibold">Historial de movimientos (entregas y devoluciones)</h2>
                </div>
                <div className="flex flex-wrap items-end gap-3 mb-4">
                    <div className="space-y-1">
                        <label className="text-xs text-muted-foreground">Desde</label>
                        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)}
                            className="px-3 py-1.5 rounded-lg bg-background border border-border text-sm outline-none" />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs text-muted-foreground">Hasta</label>
                        <input type="date" value={to} onChange={(e) => setTo(e.target.value)}
                            className="px-3 py-1.5 rounded-lg bg-background border border-border text-sm outline-none" />
                    </div>
                    <button
                        onClick={loadDeliveries}
                        className="px-4 py-1.5 rounded-lg bg-secondary text-sm hover:opacity-80"
                    >
                        Filtrar
                    </button>
                </div>
                {deliveries.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Sin movimientos en el período seleccionado.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-muted-foreground border-b border-border">
                                    <th className="py-2 pr-4">Fecha</th>
                                    <th className="py-2 pr-4">Tipo</th>
                                    <th className="py-2 pr-4">Monto</th>
                                    <th className="py-2 pr-4">A quién</th>
                                    <th className="py-2 pr-4">Quién entregó</th>
                                    <th className="py-2">Nota</th>
                                </tr>
                            </thead>
                            <tbody>
                                {deliveries.map((d) => (
                                    <tr key={d.id} className="border-b border-border/50">
                                        <td className="py-2 pr-4">{String(d.date || '').slice(0, 10)}</td>
                                        <td className="py-2 pr-4">
                                            {Number(d.amount_usd) < 0 || d.kind === 'return' ? (
                                                <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">Devolución</span>
                                            ) : (
                                                <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/40">Entrega</span>
                                            )}
                                        </td>
                                        <td className={`py-2 pr-4 font-semibold ${Number(d.amount_usd) < 0 ? 'text-emerald-300' : 'text-cyan-300'}`}>{fmtMoney(d.amount_usd)} USD</td>
                                        <td className="py-2 pr-4">{d.received_by}</td>
                                        <td className="py-2 pr-4">{d.delivered_by_name || '—'}</td>
                                        <td className="py-2 text-muted-foreground">{d.note || '—'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
