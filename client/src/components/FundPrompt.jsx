import { useEffect, useState } from 'react';
import api from '../api';

/**
 * FONDO DE VENDEDORA — aviso al abrir el kiosco.
 * Regla §18/§25: quien entra tiene que CONFIRMAR que recibe el fondo. Si no lo confirma,
 * el dinero sigue bajo responsabilidad de la vendedora que lo dejó y la administración
 * recibe la alerta. La venta NUNCA se bloquea.
 */
const money = (n) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(n) || 0);

export default function FundPrompt() {
    const [fund, setFund] = useState(null);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState('');

    const inventoryId = (() => {
        try {
            return localStorage.getItem('mch_current_inventory') || localStorage.getItem('mch_inventory_id') || '';
        } catch (_) { return ''; }
    })();

    useEffect(() => {
        let alive = true;
        if (!inventoryId) return;
        (async () => {
            try {
                const { data } = await api.get('/fund/pending', { params: { inventory_id: inventoryId } });
                if (alive) setFund(data?.fund || null);
            } catch (_) { /* sin conexión: se reintenta en la próxima apertura */ }
        })();
        return () => { alive = false; };
    }, [inventoryId]);

    if (!fund && !done) return null;

    const confirmIt = async () => {
        setBusy(true);
        try {
            await api.post(`/fund/${fund.id}/accept`, {});
            setFund(null);
            setDone('Listo. El fondo quedó a tu nombre.');
        } catch (e) {
            setDone(e?.response?.data?.error || 'No se pudo confirmar. Avisa a la administradora.');
        } finally { setBusy(false); }
    };

    const disputeIt = async () => {
        setBusy(true);
        try {
            await api.post(`/fund/${fund.id}/dispute`, { reason: 'La vendedora declara que no recibió el fondo' });
            setFund(null);
            setDone('Avisamos a la administradora. Puedes vender normal, pero ese fondo no está disponible para ti.');
        } catch (e) {
            setDone(e?.response?.data?.error || 'No se pudo registrar. Avisa a la administradora.');
        } finally { setBusy(false); }
    };

    if (done) {
        return (
            <div className="fixed bottom-4 right-4 z-[90] max-w-sm rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200 shadow-lg">
                <div className="flex items-start gap-2">
                    <span className="mt-0.5">✔</span>
                    <p className="leading-snug">{done}</p>
                    <button onClick={() => setDone('')} className="ml-2 text-emerald-300/70 hover:text-emerald-200">×</button>
                </div>
            </div>
        );
    }

    return (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-5 text-slate-100 shadow-2xl">
                <h2 className="text-lg font-semibold">Fondo que quedó en el kiosco</h2>
                <p className="mt-2 text-sm text-slate-300">
                    Ayer <span className="font-semibold text-white">{fund.origin_username || 'la vendedora anterior'}</span> dejó{' '}
                    <span className="font-semibold text-white">{money(fund.amount)} {fund.currency === 'CUP' ? 'CUP' : fund.currency}</span> en este kiosco.
                </p>
                <p className="mt-1 text-sm text-slate-400">¿Recibiste todo ese dinero?</p>

                <div className="mt-4 space-y-2">
                    <button
                        disabled={busy}
                        onClick={confirmIt}
                        className="w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                        Sí, recibí {money(fund.amount)} {fund.currency === 'CUP' ? 'CUP' : fund.currency}
                    </button>
                    <button
                        disabled={busy}
                        onClick={disputeIt}
                        className="w-full rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                    >
                        No recibí el fondo completo
                    </button>
                </div>

                <p className="mt-3 text-xs text-slate-500">
                    Si no recibiste el dinero, avisamos a la administradora y ella decide. Puedes vender normal.
                </p>
            </div>
        </div>
    );
}
