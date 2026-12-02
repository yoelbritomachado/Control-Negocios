import React, { useEffect, useMemo, useState } from 'react';

/**
 * EXCEL-12 — Celebración de bonus: toast + partículas flotantes.
 * Reusa el patrón de partículas de BurstFeedback.jsx (deterministas, CSS keyframes,
 * autolimpieza) pero en dorado/estrella. El sonido va aparte (Web Audio API en useBonuses).
 */
export default function BonusCelebration({ amount = 0, type = 'seller_sales_day' }) {
    const [leaving, setLeaving] = useState(false);

    useEffect(() => {
        const t = setTimeout(() => setLeaving(true), 5800);
        return () => clearTimeout(t);
    }, []);

    const particles = useMemo(() => {
        const arr = [];
        for (let i = 0; i < 18; i++) {
            arr.push({
                x: (i / 18) * 100 + (i % 3) * 2,
                delay: (i % 6) * 0.12,
                dur: 2.2 + (i % 4) * 0.5,
                size: 6 + (i % 3) * 3,
                drift: ((i % 5) - 2) * 14,
            });
        }
        return arr;
    }, []);

    const isSeller = type === 'seller_sales_day';

    return (
        <div
            className="fixed z-[9999] left-1/2 -translate-x-1/2 top-6 pointer-events-none transition-opacity duration-500"
            style={{ opacity: leaving ? 0 : 1 }}
        >
            {/* Partículas flotantes (doradas) */}
            {particles.map((p, i) => (
                <span
                    key={i}
                    className="absolute rounded-full animate-bonus-float"
                    style={{
                        left: `${p.x}%`,
                        width: p.size,
                        height: p.size,
                        background: isSeller ? '#fbbf24' : '#22d3ee',
                        boxShadow: `0 0 10px ${isSeller ? 'rgba(251,191,36,0.8)' : 'rgba(34,211,238,0.8)'}`,
                        animationDelay: `${p.delay}s`,
                        animationDuration: `${p.dur}s`,
                        ['--drift']: `${p.drift}px`,
                    }}
                />
            ))}
            {/* Toast */}
            <div
                className="relative mt-8 px-5 py-3 rounded-2xl border shadow-2xl flex items-center gap-3"
                style={{
                    background: 'linear-gradient(135deg, rgba(30,41,59,0.97), rgba(15,23,42,0.97))',
                    borderColor: isSeller ? 'rgba(251,191,36,0.5)' : 'rgba(34,211,238,0.5)',
                    animation: 'bonus-pop 0.4s ease-out',
                }}
            >
                <span className="text-2xl">🎉</span>
                <div>
                    <p className="font-bold text-amber-300">
                        ¡Hito alcanzado! Bonus +$ {Number(amount).toLocaleString('es-CU', { useGrouping: false })}
                    </p>
                    <p className="text-xs text-slate-400">
                        {isSeller
                            ? 'Llegaste a la meta de ventas del día · sumado a tu salario'
                            : 'Meta de salario del mes alcanzada · bonus aplicado'}
                    </p>
                </div>
            </div>
        </div>
    );
}
