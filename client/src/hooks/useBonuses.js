import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../api';

/**
 * EXCEL-12 — Gamificación + Bonos (cliente).
 * - Carga /api/bonuses/status al abrir la app (verificación de hitos no solo al vender).
 * - Expone showBanner(bonusPayload) para el hook post-venta (respuesta de POST /api/sales).
 * - Sonido de celebración: arpegio Web Audio API (sin archivo externo).
 * - UI: barra de progreso + toast/partículas en components/BonusProgress.jsx.
 */
export default function useBonuses() {
    const [status, setStatus] = useState(null);
    const [celebration, setCelebration] = useState(null);
    const shownRef = useRef(new Set());

    const loadStatus = useCallback(async () => {
        try {
            const res = await api.get('/bonuses/status', { timeout: 8000 });
            setStatus(res.data);
        } catch (_) { /* silencioso: servidor aún sin módulo */ }
    }, []);

    useEffect(() => { loadStatus(); }, [loadStatus]);

    const beep = useCallback(() => {
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            const ctx = new Ctx();
            const now = ctx.currentTime;
            // Arpegio agradable C5-E5-G5 (celebración)
            [523.25, 659.25, 783.99].forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.value = freq;
                gain.gain.setValueAtTime(0.0001, now + i * 0.12);
                gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.12 + 0.03);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.12 + 0.45);
                osc.connect(gain).connect(ctx.destination);
                osc.start(now + i * 0.12);
                osc.stop(now + i * 0.12 + 0.5);
            });
            setTimeout(() => ctx.close().catch(() => {}), 1400);
        } catch (_) { /* audio no disponible */ }
    }, []);

    const showBanner = useCallback((payload) => {
        if (!payload?.bonus_awarded) return;
        const key = `${payload.bonus_type}-${payload.bonus_id || Date.now()}`;
        if (shownRef.current.has(key)) return;
        shownRef.current.add(key);
        beep();
        setCelebration({ amount: payload.bonus_amount || 0, type: payload.bonus_type });
        loadStatus(); // refrescar barra
        setTimeout(() => setCelebration(null), 7000);
    }, [beep, loadStatus]);

    return { status, showBanner, celebration, reload: loadStatus };
}
