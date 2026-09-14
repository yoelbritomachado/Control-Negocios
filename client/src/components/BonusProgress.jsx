import React from 'react';
import BonusCelebration from './BonusCelebration';

/**
 * EXCEL-12 — Barra de progreso visible de bonus (vendedor: ventas del día,
 * admin: salario del mes) + host de celebración. Datos de GET /api/bonuses/status.
 */
const SYM = (v) => `$ ${Number(v || 0).toLocaleString('es-CU')}`;

export function BonusProgress({ status }) {
    const seller = status?.seller;
    const admin = status?.admin;
    if (!seller && !admin) return null;
    const Bar = ({ label, data, color }) => !data ? null : (
        <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-medium">{label}</span>
                <span className="tabular-nums text-slate-400">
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
                    : `Bonus: +${SYM(data.amount)}`}
            </p>
        </div>
    );
    return (
        <div className="glass-card p-4 space-y-3">
            <p className="text-xs uppercase tracking-wider text-slate-400 font-semibold">Bonus de trabajador</p>
            <Bar label="Ventas de hoy (vendedor)" data={seller} color="linear-gradient(90deg,#10b981,#34d399)" />
            <Bar label="Salario del mes (admin)" data={admin} color="linear-gradient(90deg,#06b6d4,#22d3ee)" />
        </div>
    );
}

export function BonusCelebrationHost({ celebration }) {
    if (!celebration) return null;
    return <BonusCelebration amount={celebration.amount} type={celebration.type} />;
}
