import { useState, useEffect, useCallback } from 'react';
import {
    Wallet, Search, Calendar, Building2, Loader2, User, Banknote,
    ArrowLeftRight, FileText, CircleDollarSign
} from 'lucide-react';
import api from '../api';
import { useRole } from '../hooks/useRole';

/**
 * EXCEL-01: Historial de Salarios.
 * Lista todos los pagos de salario (pagos por caja central, liquidaciones en
 * cierre de sesión y solicitudes aprobadas). Solo Dueño/Admin.
 */
export default function HistoryWagesPage() {
    const { isAdmin } = useRole();
    const [payments, setPayments] = useState([]);
    const [summary, setSummary] = useState({ total_paid: 0, by_business: { 'MCH': 0, 'M&R': 0 } });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [businessFilter, setBusinessFilter] = useState('');
    const [workerFilter, setWorkerFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('paid');

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const params = new URLSearchParams();
            if (dateFrom) params.append('from', dateFrom);
            if (dateTo) params.append('to', dateTo);
            if (businessFilter) params.append('business', businessFilter);
            if (workerFilter.trim()) params.append('worker', workerFilter.trim());
            if (statusFilter && statusFilter !== 'all') params.append('status', statusFilter);
            const res = await api.get(`/wages/history?${params.toString()}`, { timeout: 10000 });
            setPayments(Array.isArray(res.data?.payments) ? res.data.payments : []);
            setSummary({
                total_paid: res.data?.total_paid || 0,
                by_business: res.data?.by_business || { 'MCH': 0, 'M&R': 0 }
            });
        } catch (e) {
            console.error('Error cargando historial de salarios:', e);
            setError(e.response?.data?.error || 'Error al cargar el historial de salarios');
            setPayments([]);
        } finally {
            setLoading(false);
        }
    }, [dateFrom, dateTo, businessFilter, workerFilter, statusFilter]);

    useEffect(() => { load(); }, [load]);

    const methodLabel = (m) => (m === 'transfer' ? 'Transferencia' : 'Efectivo');
    const sourceLabel = (s) => {
        if (s === 'session_close') return 'Liquidado en cierre';
        if (s === 'manual') return 'Pago manual';
        return 'Caja central';
    };

    if (!isAdmin) {
        return (
            <div className="p-6 max-w-7xl mx-auto">
                <div className="p-6 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
                    No tienes permisos para ver el historial de salarios. Solo el Dueño o un
                    Administrador puede acceder a esta sección.
                </div>
            </div>
        );
    }

    return (
        <div className="p-4 md:p-6 max-w-[1400px] space-y-4">
            {/* Encabezado */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-600">
                        <Wallet className="w-5 h-5 text-white" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold gradient-text">Historial de Salarios</h1>
                        <p className="text-muted-foreground text-sm">
                            Pagos registrados a los trabajadores (incluye liquidaciones en cierre)
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-secondary">
                    <CircleDollarSign className="w-4 h-4 text-violet-400" />
                    <span className="text-sm font-semibold font-mono text-violet-300">
                        Total pagado: ${Number(summary.total_paid || 0).toLocaleString('es-CU', { maximumFractionDigits: 2, useGrouping: false })}
                    </span>
                </div>
            </div>

            {/* Resumen por negocio */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {['MCH', 'M&R'].map(biz => (
                    <div key={biz} className="p-4 rounded-xl bg-violet-500/10 border border-violet-500/20">
                        <div className="flex items-center gap-2 text-slate-400 text-xs mb-1">
                            <Building2 className="w-4 h-4" />
                            <span>Salarios pagados — {biz}</span>
                        </div>
                        <div className="text-2xl font-bold text-white font-mono">
                            ${Number(summary.by_business?.[biz] || 0).toLocaleString('es-CU', { maximumFractionDigits: 2, useGrouping: false })}
                        </div>
                    </div>
                ))}
            </div>

            {/* Filtros */}
            <div className="glass rounded-2xl p-4 flex flex-wrap gap-3 items-end">
                <div>
                    <label className="block text-xs text-muted-foreground mb-1">Desde</label>
                    <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                        className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                    <label className="block text-xs text-muted-foreground mb-1">Hasta</label>
                    <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                        className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                    <label className="block text-xs text-muted-foreground mb-1">Negocio</label>
                    <select value={businessFilter} onChange={e => setBusinessFilter(e.target.value)}
                        className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                        <option value="">Todos</option>
                        <option value="MCH">MCH</option>
                        <option value="M&R">M&R</option>
                    </select>
                </div>
                <div>
                    <label className="block text-xs text-muted-foreground mb-1">Estado</label>
                    <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
                        className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                        <option value="paid">Pagados</option>
                        <option value="pending">Pendientes</option>
                        <option value="all">Todos</option>
                    </select>
                </div>
                <div className="flex-1 min-w-[180px]">
                    <label className="block text-xs text-muted-foreground mb-1">Trabajador</label>
                    <div className="relative">
                        <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                        <input type="text" placeholder="Nombre del trabajador" value={workerFilter}
                            onChange={e => setWorkerFilter(e.target.value)}
                            className="w-full bg-secondary/50 border border-border rounded-lg pl-9 pr-3 py-2 text-sm" />
                    </div>
                </div>
            </div>

            {error && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/40 text-rose-300 text-sm">{error}</div>
            )}

            {/* Tabla */}
            <div className="glass rounded-2xl p-4 overflow-x-auto">
                {loading ? (
                    <div className="flex items-center justify-center py-12 text-muted-foreground">
                        <Loader2 className="w-6 h-6 animate-spin mr-2" /> Cargando pagos...
                    </div>
                ) : payments.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground text-sm">
                        <Wallet className="w-8 h-8 mx-auto mb-2 opacity-40" />
                        No hay pagos de salario para los filtros seleccionados.
                    </div>
                ) : (
                    <table className="w-full min-w-[760px] text-sm">
                        <thead>
                            <tr className="text-muted-foreground border-b border-border/60 text-xs">
                                <th className="text-left py-2 pr-3 font-medium">Fecha de pago</th>
                                <th className="text-left py-2 px-3 font-medium">Trabajador</th>
                                <th className="text-right py-2 px-3 font-medium">Monto</th>
                                <th className="text-left py-2 px-3 font-medium">Método</th>
                                <th className="text-left py-2 px-3 font-medium">Moneda</th>
                                <th className="text-left py-2 px-3 font-medium">Negocio</th>
                                <th className="text-left py-2 pl-3 font-medium">Nota</th>
                            </tr>
                        </thead>
                        <tbody>
                            {payments.map(p => (
                                <tr key={p.id} className="border-b border-border/40 hover:bg-secondary/40">
                                    <td className="py-2.5 pr-3 text-slate-300 whitespace-nowrap font-mono text-xs">
                                        {p.paid_at ? new Date(p.paid_at).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                                            : `Solicitado: ${p.requested_at ? new Date(p.requested_at).toLocaleDateString('es-ES') : '—'}`}
                                    </td>
                                    <td className="py-2.5 px-3 font-semibold text-foreground">{p.worker_name || `Trabajador #${p.user_id}`}</td>
                                    <td className="py-2.5 px-3 text-right font-bold font-mono text-violet-300">
                                        ${Number(p.amount || 0).toLocaleString('es-CU', { maximumFractionDigits: 2, useGrouping: false })}
                                        {p.status !== 'paid' && (
                                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold uppercase">pendiente</span>
                                        )}
                                    </td>
                                    <td className="py-2.5 px-3">
                                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                                            {p.payment_method === 'transfer'
                                                ? <ArrowLeftRight className="w-3.5 h-3.5 text-cyan-400" />
                                                : <Banknote className="w-3.5 h-3.5 text-emerald-400" />}
                                            {methodLabel(p.payment_method)}
                                        </span>
                                    </td>
                                    <td className="py-2.5 px-3 uppercase text-slate-300">{String(p.currency || 'mn')}</td>
                                    <td className="py-2.5 px-3">
                                        <span className="px-2 py-0.5 rounded-full bg-secondary text-xs font-semibold text-slate-200">{p.business || '—'}</span>
                                    </td>
                                    <td className="py-2.5 pl-3 text-xs text-muted-foreground max-w-[260px] truncate" title={p.notes || ''}>
                                        {p.notes || (p.source === 'session_close' ? 'Liquidado en cierre de sesión' : '')}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
}