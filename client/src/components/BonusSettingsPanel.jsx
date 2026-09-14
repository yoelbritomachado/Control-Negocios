import { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Trophy, Save, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import api from '../api';

/**
 * EXCEL-12 — Panel de admin 'Bonus de trabajador' (Configuración).
 * Edita los 4 settings: SELLER_BONUS_THRESHOLD / SELLER_BONUS_AMOUNT /
 * ADMIN_BONUS_THRESHOLD / ADMIN_BONUS_AMOUNT (GET/PUT /api/bonuses/settings).
 */
const FIELDS = [
    { key: 'SELLER_BONUS_THRESHOLD', label: 'Meta de ventas del vendedor (CUP/día)', hint: 'Al llegar a este acumulado de ventas en el día gana el bonus.' },
    { key: 'SELLER_BONUS_AMOUNT', label: 'Bonus vendedor (CUP)', hint: 'Monto sumado a su salario al alcanzar la meta.' },
    { key: 'ADMIN_BONUS_THRESHOLD', label: 'Meta de salario del admin (CUP/mes)', hint: 'Salario acumulado del mes que activa el bonus.' },
    { key: 'ADMIN_BONUS_AMOUNT', label: 'Bonus admin (CUP)', hint: 'Monto del bonus al alcanzar la meta mensual.' },
];

export default function BonusSettingsPanel() {
    const [settings, setSettings] = useState({});
    const [draft, setDraft] = useState({});
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await api.get('/bonuses/settings', { timeout: 8000 });
            const s = res.data?.settings || {};
            setSettings(s);
            setDraft(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v)])));
        } catch (e) {
            setMsg({ ok: false, text: e.response?.data?.error || 'No se pudo cargar la configuración de bonus.' });
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const save = async () => {
        setSaving(true);
        setMsg(null);
        try {
            const payload = {};
            for (const [k, v] of Object.entries(draft)) {
                const n = parseFloat(v);
                if (Number.isFinite(n) && n >= 0) payload[k] = n;
            }
            const res = await api.put('/bonuses/settings', { settings: payload });
            const s = res.data?.settings || {};
            setSettings(s);
            setDraft(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v)])));
            setMsg({ ok: true, text: 'Bonus guardado. Los nuevos umbrales aplican desde ya.' });
        } catch (e) {
            setMsg({ ok: false, text: e.response?.data?.error || 'Error al guardar.' });
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="glass rounded-2xl p-6">
                <div className="flex items-center justify-center py-6"><Loader2 className="w-6 h-6 animate-spin text-amber-400" /></div>
            </motion.div>
        );
    }

    return (
        <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08 }}
            className="glass rounded-2xl p-6"
        >
            <div className="flex items-center gap-3 mb-6">
                <div className="p-2 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600">
                    <Trophy className="w-5 h-5 text-white" />
                </div>
                <div>
                    <h2 className="text-lg font-semibold">Bonus de trabajador</h2>
                    <p className="text-sm text-muted-foreground">
                        Hitos de gamificación: metas de ventas/salario y su bonus
                    </p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                {FIELDS.map(f => (
                    <div key={f.key} className="space-y-1.5">
                        <label className="text-sm font-medium text-muted-foreground">{f.label}</label>
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm">$</span>
                            <input
                                type="number"
                                min="0"
                                value={draft[f.key] ?? ''}
                                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                                className="w-full pl-8 pr-3 py-2 rounded-lg bg-background border border-border focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none"
                            />
                        </div>
                        <p className="text-[11px] text-slate-500">{f.hint}</p>
                    </div>
                ))}
            </div>

            {msg && (
                <div className={`mb-4 p-3 rounded-xl text-sm flex items-center gap-2 border ${msg.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}`}>
                    {msg.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />} {msg.text}
                </div>
            )}

            <div className="flex items-center justify-end gap-3">
                <button
                    onClick={save}
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white text-sm font-semibold shadow-lg shadow-amber-500/20 disabled:opacity-50 transition-all flex items-center gap-2"
                >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    Guardar bonus
                </button>
            </div>
        </motion.div>
    );
}
