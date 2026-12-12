import React from 'react';
import BonusCelebration from './BonusCelebration';

/**
 * EXCEL-12 — Barra de progreso visible de bonus + host de celebración.
 * Datos de GET /api/bonuses/status.
 *
 * Regla de visibilidad (para que no aparezcan barras que no aplican):
 *  - Vendedor: solo su barra de ventas del día.
 *  - Admin/Dueño: solo la barra del salario del mes.
 *  - El dueño que además vende ve la barra de vendedor únicamente si tiene
 *    ventas hoy (accumulated > 0), nunca un $0/$30.000 sin sentido.
 */
const SYM = (v) => `$ ${Number(v || 0).toLocaleString('es-CU', { useGrouping: false })}`;

export function BonusProgress({ status }) {
    if (!status) return null;
    const role = String(status.role || '').toLowerCase();
    const seller = status?.seller;
    const admin = status?.admin;

    const verSeller = !!seller && (role === 'seller' || Number(seller.accumulated) > 0);
    const verAdmin = !!admin && (role === 'admin' || role === 'owner');

    if (!verSeller && !verAdmin) return null;

    const Bar = ({ label, data, color }) => {
        if (!data) return null;
        const falta = Math.max(0, Number(data.threshold || 0) - Number(data.accumulated || 0));
        return (
            <div className="space-y-1">
                <div className="flex items-center justify-between text-xs gap-2">
                    <span className="text-slate-300 font-medium truncate">{label}</span>
                    <span className="tabular-nums text-slate-400 shrink-0">
                        {SYM(data.accumulated)} / {SYM(data.threshold)}
                    </span>
                </div>
                <div className="h-2.5 rounded-full bg-secondary/60 overflow-hidden">
                    <div
                        className={`h-full rounded-full transition-all duration-700 ${data.achieved ? 'animate-pulse' : ''}`}
                        style={{ width: `${Math.min(100, data.percent || 0)}%`, background: color }}
                    />
                </div>
                <p className="text-[11px] text-slate-500">
                    {data.achieved
                        ? (data.already_awarded ? '🎉 Hito alcanzado · bonus aplicado' : '🎉 ¡Hito alcanzado!')
                        : `Bonus de +${SYM(data.amount)} al llegar a ${SYM(data.threshold)} · faltan ${SYM(falta)}`}
                </p>
            </div>
        );
    };

    return (
        <details className="glass-card px-3 py-2 group" open={false}>
            <summary className="flex items-center justify-between cursor-pointer list-none">
                <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Bonus de trabajador</span>
                <span className="text-[11px] text-slate-500 group-open:hidden">
                    {verSeller && `${Math.round(seller.percent || 0)}% día`}
                    {verSeller && verAdmin && ' · '}
                    {verAdmin && `${Math.round(admin.percent || 0)}% mes`}
                </span>
            </summary>
            <div className="space-y-3 pt-2">
                {verSeller && <Bar label="Ventas de hoy (vendedor)" data={seller} color="linear-gradient(90deg,#10b981,#34d399)" />}
                {verAdmin && <Bar label="Salario del mes (admin)" data={admin} color="linear-gradient(90deg,#06b6d4,#22d3ee)" />}
            </div>
        </details>
    );
}

export function BonusCelebrationHost({ celebration }) {
    if (!celebration) return null;
    return <BonusCelebration amount={celebration.amount} type={celebration.type} />;
}
