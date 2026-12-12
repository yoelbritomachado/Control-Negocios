import { useState, useEffect, useCallback } from 'react';
import {
    DollarSign, Search, Loader2, User, Coins, Globe
} from 'lucide-react';
import api from '../api';
import { useRole } from '../hooks/useRole';

/**
 * EXCEL-02: Historial de Compras de Divisas.
 * Regla de negocio CRÍTICA: las compras de divisas son GLOBALES (un solo
 * registro por empresa completa, NO separadas MCH vs M&R como en el Excel viejo).
 * Los inventarios siguen separados; solo divisas se une.
 * Visible solo para Dueño/Admin.
 */
export default function HistoryCurrencyPage() {
    const { isAdmin } = useRole();
    const [purchases, setPurchases] = useState([]);
    const [summary, setSummary] = useState({ total_mn: 0, by_currency: {} });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [currencyFilter, setCurrencyFilter] = useState('');
    const [userFilter, setUserFilter] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const params = new URLSearchParams();
            if (dateFrom) params.append('from', dateFrom);
            if (dateTo) params.append('to', dateTo);
            if (currencyFilter) params.append('currency', currencyFilter);
            if (userFilter.trim()) params.append('user', userFilter.trim());
            const res = await api.get(`/history/currency-purchases?${params.toString()}`, { timeout: 10000 });
            setPurchases(Array.isArray(res.data?.purchases) ? res.data.purchases : []);
            setSummary({
                total_mn: res.data?.total_mn || 0,
                by_currency: res.data?.by_currency || {}
            });
        } catch (e) {
            console.error('Error cargando historial de divisas:', e);
            setError(e.response?.data?.error || 'Error al cargar el historial de compras de divisas');
            setPurchases([]);
        } finally {
            setLoading(false);
        }
    }, [dateFrom, dateTo, currencyFilter, userFilter]);

    useEffect(() => { load(); }, [load]);

    const statusLabel = (s) => {
        if (s === 'pending_review') return 'pendiente';
        if (s === 'approved') return 'aprobada';
        if (s === 'rejected') return 'rechazada';
        return s || '—';
    };

    if (!isAdmin) {
        return (
            <div className="p-6 max-w-7xl mx-auto">
                <div className="p-6 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
                    No tienes permisos para ver el historial de compras de divisas. Solo el Dueño o un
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
                    <div className="p-2 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600">
                        <DollarSign className="w-5 h-5 text-white" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold gradient-text">Historial de Divisas</h1>
                        <p className="text-muted-foreground text-sm">
                            Compras de divisas — registro global de la empresa (MCH + M&amp;R)
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-secondary">
                    <Globe className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-semibold text-slate-200">Negocio: Global</span>
                </div>
            </div>

            {/* Resumen */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/20">
                    <div className="flex items-center gap-2 text-slate-400 text-xs mb-1">
                        <DollarSign className="w-4 h-4" />
                        <span>Total MN pagado</span>
                    </div>
                    <div className="text-2xl font-bold text-white font-mono">
                        ${Number(summary.total_mn || 0).toLocaleString('es-CU', { maximumFractionDigits: 2, useGrouping: false })}
                    </div>
                </div>
                {['USD', 'EUR', 'MXN'].map(cur => (
                    <div key={cur} className="p-4 rounded-xl bg-blue-500/10 border border-blue-500/20">
                        <div className="flex items-center gap-2 text-slate-400 text-xs mb-1">
                            <Coins className="w-4 h-4" />
                            <span>Total comprado — {cur}</span>
                        </div>
                        <div className="text-2xl font-bold text-white font-mono">
                            {Number(summary.by_currency?.[cur] || 0).toLocaleString('es-CU', { maximumFractionDigits: 2, useGrouping: false })}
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
                    <label className="block text-xs text-muted-foreground mb-1">Moneda</label>
                    <select value={currencyFilter} onChange={e => setCurrencyFilter(e.target.value)}
                        className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                        <option value="">Todas</option>
                        <option value="USD">USD</option>
                        <option value="EUR">EUR</option>
                        <option value="MXN">MXN</option>
                    </select>
                </div>
                <div className="flex-1 min-w-[180px]">
                    <label className="block text-xs text-muted-foreground mb-1">Comprador</label>
                    <div className="relative">
                        <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                        <input type="text" placeholder="Nombre de usuario" value={userFilter}
                            onChange={e => setUserFilter(e.target.value)}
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
                        <Loader2 className="w-6 h-6 animate-spin mr-2" /> Cargando compras...
                    </div>
                ) : purchases.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground text-sm">
                        <DollarSign className="w-8 h-8 mx-auto mb-2 opacity-40" />
                        No hay compras de divisas para los filtros seleccionados.
                    </div>
                ) : (
                    <table className="w-full min-w-[900px] text-sm">
                        <thead>
                            <tr className="text-muted-foreground border-b border-border/60 text-xs">
                                <th className="text-left py-2 pr-3 font-medium">Fecha</th>
                                <th className="text-left py-2 px-3 font-medium">Comprador</th>
                                <th className="text-left py-2 px-3 font-medium">Razón/Descripción</th>
                                <th className="text-left py-2 px-3 font-medium">Moneda</th>
                                <th className="text-right py-2 px-3 font-medium">Monto</th>
                                <th className="text-right py-2 px-3 font-medium">Tasa</th>
                                <th className="text-right py-2 px-3 font-medium">Total MN</th>
                                <th className="text-left py-2 px-3 font-medium">Estado</th>
                                <th className="text-left py-2 pl-3 font-medium">Negocio</th>
                            </tr>
                        </thead>
                        <tbody>
                            {purchases.map(p => (
                                <tr key={p.id} className="border-b border-border/40 hover:bg-secondary/40">
                                    <td className="py-2.5 pr-3 text-slate-300 whitespace-nowrap font-mono text-xs">
                                        {p.date ? new Date(p.date).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                                    </td>
                                    <td className="py-2.5 px-3 font-semibold text-foreground">{p.purchased_by || `Usuario #${p.user_id}`}</td>
                                    <td className="py-2.5 px-3 text-xs text-muted-foreground max-w-[240px] truncate" title={p.reason || ''}>
                                        {p.reason || '—'}
                                    </td>
                                    <td className="py-2.5 px-3 uppercase font-semibold text-cyan-300">{String(p.currency || 'USD')}</td>
                                    <td className="py-2.5 px-3 text-right font-bold font-mono text-white">
                                        {Number(p.amount_divisas || 0).toLocaleString('es-CU', { maximumFractionDigits: 2, useGrouping: false })}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono text-slate-300">
                                        ${Number(p.cost_per_divisa || 0).toLocaleString('es-CU', { maximumFractionDigits: 2, useGrouping: false })}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-bold font-mono text-cyan-300">
                                        ${Number(p.amount_mn || 0).toLocaleString('es-CU', { maximumFractionDigits: 2, useGrouping: false })}
                                    </td>
                                    <td className="py-2.5 px-3">
                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                            p.status === 'approved' ? 'bg-emerald-500/20 text-emerald-300'
                                            : p.status === 'rejected' ? 'bg-rose-500/20 text-rose-300'
                                            : 'bg-amber-500/20 text-amber-300'
                                        }`}>
                                            {statusLabel(p.status)}
                                        </span>
                                    </td>
                                    <td className="py-2.5 pl-3">
                                        <span className="px-2 py-0.5 rounded-full bg-secondary text-xs font-semibold text-slate-200">Global</span>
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
