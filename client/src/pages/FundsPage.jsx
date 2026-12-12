import { useCallback, useEffect, useState } from 'react';
import api from '../api';

/**
 * FONDOS DE KIOSCO — bandeja de la administración y decisiones del Dueño (reglas §18 y §25).
 * - La administradora ve los fondos en disputa y elige una de las cuatro salidas.
 *   El menú se puede cerrar sin decidir: nada se aplica hasta pulsar una opción.
 * - El Dueño ve las pérdidas propuestas y decide quién las paga.
 */
const money = (n) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(n) || 0);

const STATUS_LABEL = {
    CARRY_PENDING: 'Sin confirmar',
    CARRY_ACCEPTED: 'Confirmado',
    DISPUTED: 'En disputa',
    RESPONSIBILITY_RETAINED: 'Responsabilidad de la anterior',
    LOSS_PROPOSED: 'Pérdida propuesta',
    LOSS_ACCEPTED: 'Pérdida aceptada',
    LOST_REPLACED: 'Pérdida repuesta',
};

export default function FundsPage() {
    const [disputes, setDisputes] = useState([]);
    const [losses, setLosses] = useState([]);
    const [report, setReport] = useState(null);
    const [people, setPeople] = useState([]);
    const [chosen, setChosen] = useState({});
    const [payer, setPayer] = useState({});
    const [busy, setBusy] = useState('');
    const [flash, setFlash] = useState('');
    const role = (localStorage.getItem('mch_current_role') || '').toLowerCase();
    const isOwner = role === 'owner';

    const load = useCallback(async () => {
        try {
            const { data } = await api.get('/fund/disputes');
            setDisputes(data?.disputes || []);
        } catch (_) { /* sin permisos o sin red */ }
        try {
            const { data } = await api.get('/fund/report');
            setReport(data || null);
        } catch (_) { /* noop */ }
        try {
            const { data } = await api.get('/users');
            const list = Array.isArray(data) ? data : (data?.users || []);
            setPeople(list);
        } catch (_) { /* noop */ }
        if (isOwner) {
            try {
                const { data } = await api.get('/fund/losses');
                setLosses(data?.losses || []);
            } catch (_) { /* noop */ }
        }
    }, [isOwner]);

    useEffect(() => { load(); }, [load]);

    const resolve = async (fund, decision) => {
        setBusy(fund.id + decision);
        setFlash('');
        try {
            const body = { decision };
            const receiver = chosen[fund.id] || fund.claimed_by;
            if (decision === 'ADMIN_HAS_CASH' || decision === 'CURRENT_SELLER_RECEIVED') {
                if (!receiver) { setFlash('Elige primero la vendedora que recibe el fondo.'); setBusy(''); return; }
                body.receiving_user_id = Number(receiver);
            }
            await api.post(`/fund/${fund.id}/resolve`, body);
            setFlash('Decisión aplicada.');
            await load();
        } catch (e) {
            setFlash(e?.response?.data?.error || 'No se pudo aplicar la decisión.');
        } finally { setBusy(''); }
    };

    const decideLoss = async (loss, accept) => {
        setBusy(loss.id + (accept ? 'y' : 'n'));
        setFlash('');
        try {
            if (accept) {
                const p = payer[loss.id];
                if (!p) { setFlash('Elige quién paga la pérdida.'); setBusy(''); return; }
                const person = people.find(u => String(u.id) === String(p));
                await api.post(`/fund/losses/${loss.id}/accept`, {
                    payer_user_id: Number(p),
                    payer_role: (person?.role === 'owner' || person?.role === 'admin') ? 'admin' : 'seller',
                });
            } else {
                await api.post(`/fund/losses/${loss.id}/reject`, { reason: 'El Dueño no acepta la pérdida' });
            }
            setFlash(accept ? 'Pérdida aceptada. Se descontará al pagar el salario.' : 'Pérdida rechazada: vuelve a la administración.');
            await load();
        } catch (e) {
            setFlash(e?.response?.data?.error || 'No se pudo registrar la decisión.');
        } finally { setBusy(''); }
    };

    const candidates = people.filter(u => ['seller', 'admin', 'owner'].includes(u.role));

    return (
        <div className="mx-auto max-w-5xl space-y-6 p-4 text-slate-100">
            <header>
                <h1 className="text-2xl font-bold">Fondos de los kioscos</h1>
                <p className="mt-1 text-sm text-slate-400">
                    El dinero que queda en un kiosco al cerrar. Quien entra tiene que confirmarlo; si no confirma, la responsabilidad sigue en la vendedora anterior.
                </p>
            </header>

            {flash && (
                <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">{flash}</div>
            )}

            {report && (
                <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                    <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Reporte de hoy</h2>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                        <div className="rounded-xl bg-slate-800/60 p-3">
                            <p className="text-xs text-slate-400">Fondos dejados</p>
                            <p className="text-xl font-semibold">{report.totals?.funds_left ?? 0}</p>
                        </div>
                        <div className="rounded-xl bg-slate-800/60 p-3">
                            <p className="text-xs text-slate-400">Importe</p>
                            <p className="text-xl font-semibold">{money(report.totals?.amount)} CUP</p>
                        </div>
                        <div className="rounded-xl bg-slate-800/60 p-3">
                            <p className="text-xs text-slate-400">En disputa</p>
                            <p className="text-xl font-semibold text-amber-300">{report.totals?.disputes ?? 0}</p>
                        </div>
                    </div>
                    <ul className="mt-3 space-y-1 text-sm text-slate-300">
                        {(report.kiosks || []).map(k => (
                            <li key={k.kiosk} className="flex flex-wrap gap-2">
                                <span className="font-medium text-white">{k.kiosk}:</span>
                                {k.funds.map(f => (
                                    <span key={f.id} className="rounded-md bg-slate-800 px-2 py-0.5">
                                        {money(f.amount)} {f.currency} · la dejó {f.left_by} · queda con {f.with_whom} · {STATUS_LABEL[f.status] || f.status}
                                    </span>
                                ))}
                            </li>
                        ))}
                        {(!report.kiosks || report.kiosks.length === 0) && (
                            <li className="text-slate-500">Hoy no quedó fondo pendiente en ningún kiosco.</li>
                        )}
                    </ul>
                </section>
            )}

            <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Pendientes de decidir</h2>
                {disputes.length === 0 && <p className="mt-3 text-sm text-slate-500">No hay fondos en disputa.</p>}
                <div className="mt-3 space-y-4">
                    {disputes.map(f => (
                        <article key={f.id} className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <h3 className="text-base font-semibold">
                                    {f.inventory_name || f.inventory_id} · {money(f.amount)} {f.currency}
                                </h3>
                                <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-xs text-amber-200">
                                    {STATUS_LABEL[f.status] || f.status}
                                </span>
                            </div>
                            <p className="mt-1 text-sm text-slate-300">
                                Lo dejó <span className="font-medium text-white">{f.origin_username}</span>. Lo reclama{' '}
                                <span className="font-medium text-white">{f.claimed_by_username || '—'}</span>.
                            </p>

                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                <label className="text-xs text-slate-400">Vendedora que recibe</label>
                                <select
                                    value={chosen[f.id] ?? f.claimed_by ?? ''}
                                    onChange={e => setChosen(prev => ({ ...prev, [f.id]: e.target.value }))}
                                    className="rounded-md border border-white/10 bg-slate-800 px-2 py-1 text-sm"
                                >
                                    <option value="">— elegir —</option>
                                    {candidates.map(u => (
                                        <option key={u.id} value={u.id}>{u.username}{u.role !== 'seller' ? ` (${u.role})` : ''}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="mt-3 grid gap-2 sm:grid-cols-2">
                                <button
                                    disabled={busy !== ''}
                                    onClick={() => resolve(f, 'ADMIN_HAS_CASH')}
                                    className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                                >
                                    El efectivo lo tengo yo y se lo entrego
                                </button>
                                <button
                                    disabled={busy !== ''}
                                    onClick={() => resolve(f, 'CURRENT_SELLER_RECEIVED')}
                                    className="rounded-lg bg-cyan-600 px-3 py-2 text-sm font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                                >
                                    El fondo sí le llegó a la vendedora
                                </button>
                                <button
                                    disabled={busy !== ''}
                                    onClick={() => resolve(f, 'PREVIOUS_SELLER_RESPONSIBLE')}
                                    className="rounded-lg border border-white/15 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                                >
                                    Es responsabilidad de la vendedora anterior
                                </button>
                                {isOwner ? (
                                    <button
                                        disabled={busy !== ''}
                                        onClick={() => resolve(f, 'LOSS_PROPOSED')}
                                        className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-50"
                                    >
                                        El fondo se perdió
                                    </button>
                                ) : (
                                    <button
                                        disabled={busy !== ''}
                                        onClick={() => resolve(f, 'LOSS_PROPOSED')}
                                        className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-50"
                                    >
                                        Se perdió · avisar al Dueño
                                    </button>
                                )}
                            </div>
                            <p className="mt-2 text-xs text-slate-500">
                                Nada se aplica hasta pulsar una opción. Puedes salir sin decidir y el fondo queda en disputa.
                            </p>
                        </article>
                    ))}
                </div>
            </section>

            {isOwner && (
                <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                    <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Pérdidas que solo tú puedes decidir</h2>
                    {losses.length === 0 && <p className="mt-3 text-sm text-slate-500">No hay pérdidas esperando tu decisión.</p>}
                    <div className="mt-3 space-y-3">
                        {losses.map(l => (
                            <article key={l.id} className="rounded-xl border border-red-500/30 bg-red-500/5 p-4">
                                <h3 className="text-base font-semibold">
                                    {l.inventory_id} · {money(l.amount)} {l.currency}
                                </h3>
                                <p className="mt-1 text-sm text-slate-300">
                                    Propuesta por <span className="font-medium text-white">{l.proposed_by}</span>. {l.reason ? `Motivo: ${l.reason}.` : ''}
                                </p>
                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                    <label className="text-xs text-slate-400">La paga</label>
                                    <select
                                        value={payer[l.id] || ''}
                                        onChange={e => setPayer(prev => ({ ...prev, [l.id]: e.target.value }))}
                                        className="rounded-md border border-white/10 bg-slate-800 px-2 py-1 text-sm"
                                    >
                                        <option value="">— elegir —</option>
                                        {candidates.map(u => (
                                            <option key={u.id} value={u.id}>{u.username}{u.role !== 'seller' ? ` (${u.role})` : ''}</option>
                                        ))}
                                    </select>
                                    <button
                                        disabled={busy !== ''}
                                        onClick={() => decideLoss(l, true)}
                                        className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                                    >
                                        Aceptar y descontar de su salario
                                    </button>
                                    <button
                                        disabled={busy !== ''}
                                        onClick={() => decideLoss(l, false)}
                                        className="rounded-lg border border-white/15 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                                    >
                                        Rechazar
                                    </button>
                                </div>
                            </article>
                        ))}
                    </div>
                </section>
            )}
        </div>
    );
}
