import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useCart } from './CartProvider';
import InventorySelector from './InventorySelector';
import api, { fetchProducts } from '../api';
import { computeWageLocal } from '../lib/wageFormula';
import SessionGuard from './SessionGuard';
import PaymentModal from './PaymentModal';
import SearchBar from './SearchBar';
import SearchDropdown from './SearchDropdown'; // Mantenido para compatibilidad
import ConfirmModal from './ConfirmModal';
import AlertModal from './AlertModal';
import ReturnsModule from './ReturnsModule';
import CurrencyPurchaseModal from './CurrencyPurchaseModal';
import WageRequestsPanel from './WageRequestsPanel';
import { useRole } from '../hooks/useRole';
import {
    ShoppingCart, Trash2, Banknote, Save, RotateCcw,
    Receipt, Search, History, LogOut, Loader2,
    CheckCircle2, Camera, Package2, X, Plus, Minus,
    TrendingUp, ArrowRight, Wallet, Edit, AlertTriangle,
    CreditCard, Calendar, Clock, QrCode, PlusCircle, Coins, Info, DollarSign, Split
    } from 'lucide-react';
import QRGeneratorModal from './QRGeneratorModal';
import { prepareSaleQRPayload } from '../lib/qrOfflineService';
import {
    savePendingSale, getPendingSales,
    savePendingExpense, saveExpenseTypesLocal, getExpenseTypesLocal
} from '../lib/localDB';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '../lib/utils';
import { getAdaptiveImageUrl } from '../lib/imageUtils';
import SwipeToConfirm from './SwipeToConfirm';
import { getAdaptiveImageUrl as getImgUrl } from '../lib/imageUtils';
import useMidnightWarning from '../hooks/useMidnightWarning';
import useBonuses from '../hooks/useBonuses'; // EXCEL-12
import { BonusProgress, BonusCelebrationHost } from '../components/BonusProgress'; // EXCEL-12

// DEV-06: Cargar devoluciones pendientes de auditoría de la sesión actual (para el CloseSessionModal)
const loadPendingAuditReturns = async (sessionId) => {
    const params = sessionId ? { session_id: sessionId } : {};
    const res = await api.get('/returns/pending', { params, timeout: 10000 });
    return res.data?.returns || [];
};

const PendingReturnsAudit = ({ sessionId, onProcessed }) => {
    const [returns, setReturns] = useState([]);
    const [loading, setLoading] = useState(true);
    const [processed, setProcessed] = useState([]);

    const load = useCallback(async () => {
        try {
            const rows = await loadPendingAuditReturns(sessionId);
            setReturns(rows);
        } catch (e) {
            console.error('Error cargando devoluciones pendientes:', e);
        } finally {
            setLoading(false);
        }
    }, [sessionId]);

    useEffect(() => { load(); }, [load]);

    const handleProcess = async (id, action) => {
        try {
            await api.post(`/returns/${id}/${action}`);
            setReturns(prev => prev.filter(r => r.id !== id));
            setProcessed(prev => [...prev, { id, action }]);
            if (onProcessed) onProcessed(action);
        } catch (e) {
            console.error(`Error ${action === 'approve' ? 'aprobando' : 'rechazando'} devolución:`, e);
        }
    };

    if (loading) {
        return <div className="p-3 text-xs text-slate-400">Cargando devoluciones pendientes...</div>;
    }

    return (
        <div className="p-4 rounded-xl bg-gradient-to-br from-rose-500/10 to-orange-500/10 border border-rose-500/20">
            <div className="flex items-center justify-between mb-2">
                <div className="text-xs text-rose-400 uppercase tracking-wider font-semibold">Devoluciones pendientes de auditoría</div>
                <div className="text-xs font-mono text-rose-300">{returns.length}</div>
            </div>
            {returns.length === 0 ? (
                <p className="text-xs text-slate-400">No hay devoluciones pendientes en este turno.</p>
            ) : (
                <div className="space-y-3 mt-2">
                    {returns.map(r => (
                        <div key={r.id} className="p-3 rounded-lg bg-black/20 border border-white/10">
                            <div className="flex items-start gap-3">
                                <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-800 shrink-0 flex items-center justify-center">
                                    {(() => {
                                        const ev = (r.evidence && r.evidence[0]) || r.evidence_url;
                                        const src = ev ? getImgUrl(ev) : (r.image_url ? getImgUrl(r.image_url) : null);
                                        return src
                                            ? <img src={src} alt="Evidencia" className="w-full h-full object-cover" />
                                            : <Camera className="w-6 h-6 text-slate-500" />;
                                    })()}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="text-sm font-semibold text-white truncate">{r.product_name || 'Producto'}</div>
                                    <div className="text-xs text-slate-400 line-clamp-2">{r.notes || r.type || 'Sin motivo especificado'}</div>
                                    <div className="flex items-center gap-2 mt-1">
                                        <span className="text-xs font-mono text-rose-400 font-bold">-${(r.amount_returned || 0).toFixed(2)}</span>
                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400">{r.payment_method === 'cash' ? 'Efectivo' : 'Transferencia'}</span>
                                        {(r.items || []).length > 1 && <span className="text-[10px] text-slate-500">{r.items.length} productos</span>}
                                    </div>
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2 mt-3">
                                <SwipeToConfirm
                                    label="Desliza para Aprobar"
                                    confirmLabel="Aprobada"
                                    color="emerald"
                                    onConfirm={() => handleProcess(r.id, 'approve')}
                                />
                                <SwipeToConfirm
                                    label="Desliza para Rechazar"
                                    confirmLabel="Rechazada"
                                    color="rose"
                                    onConfirm={() => handleProcess(r.id, 'reject')}
                                />
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// Helper para generar keys únicas y seguras (evita keys vacías que causan errores en React)
// NOTA: NUNCA usar Date.now() en keys - causa re-renders infinitos y pérdida de estado
const generateSafeKey = (prefix, item, index) => {
    const itemId = item?.id || item?.code || item?.product_id || item?.sale_id || item?.name;
    const safeId = itemId && String(itemId).trim() !== '' ? String(itemId) : `idx-${index}`;
    return `${prefix}-${safeId}`;
};

// Helper para verificar si un ID es temporal
const isTempId = (id) => {
    if (!id) return true;
    const strId = String(id);
    return strId.startsWith('session_') || strId.startsWith('temp_');
};

// --- SUBCOMPONENTS (MODALS) ---

const ModalOverlay = ({ children, onClose, className }) => {
    // FIX 2026-11-30: Escape cierra el modal. Antes solo cerraba con la X o
    // "Cancelar"; el usuario reportó que los pop-ups no respondían a Escape.
    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape' || e.key === 'Esc' || e.keyCode === 27) {
                e.stopPropagation();
                if (typeof onClose === 'function') onClose();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4">
            <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className={cn("glass-card w-full max-w-md overflow-hidden relative", className)}
            >
                <button
                    onClick={onClose}
                    className="absolute top-4 right-4 p-2 rounded-lg text-muted-foreground hover:text-white hover:bg-white/10 transition-all"
                >
                    <X className="w-5 h-5" />
                </button>
                {children}
            </motion.div>
        </div>
    );
};

// Modal de Inyección de Efectivo (aporte al turno, separado de ventas)
const InjectionModal = ({ onClose, onSave }) => {
    const [amount, setAmount] = useState('');
    const [concept, setConcept] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        const value = parseFloat(amount);
        if (!value || value <= 0) return;
        setSubmitting(true);
        try {
            await onSave({ amount: value, concept: concept.trim() || 'Inyección de fondo' });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <ModalOverlay onClose={onClose}>
            <div className="p-6 space-y-6">
                <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-emerald-500/20 flex items-center justify-center">
                        <PlusCircle className="w-6 h-6 text-emerald-500" />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-white">Inyectar Efectivo</h3>
                        <p className="text-sm text-muted-foreground">Aporte de dinero a la caja del turno (no es venta)</p>
                    </div>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                    <div className="space-y-2">
                        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Monto</label>
                        <div className="relative">
                            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground font-mono">$</span>
                            <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                placeholder="0.00"
                                value={amount}
                                onChange={e => setAmount(e.target.value)}
                                className="w-full bg-white/5 border border-white/10 rounded-xl pl-8 pr-4 py-3 text-white focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/50 outline-none transition-all font-mono text-lg"
                                autoFocus
                                required
                            />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Concepto (opcional)</label>
                        <input
                            type="text"
                            placeholder="Ej: Fondo adicional, cambio, aporte..."
                            value={concept}
                            onChange={e => setConcept(e.target.value)}
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/50 outline-none transition-all"
                        />
                    </div>

                    <div className="flex gap-3 pt-2">
                        <button type="button" onClick={onClose} className="flex-1 py-3 rounded-xl bg-white/5 border border-white/10 text-muted-foreground hover:bg-white/10 transition-all font-semibold">
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={submitting}
                            className="flex-1 py-3 rounded-xl bg-emerald-500 text-white font-bold hover:bg-emerald-400 transition-all active:scale-95 flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                            {submitting ? <Loader2 className="w-5 h-5 animate-spin" /> : <><PlusCircle className="w-5 h-5" /> Inyectar</>}
                        </button>
                    </div>
                </form>
            </div>
        </ModalOverlay>
    );
};

const ExpenseModal = ({ onClose, onSave }) => {
    const [type, setType] = useState('');
    const [amount, setAmount] = useState('');
    const [desc, setDesc] = useState('');
    const [paymentMethod, setPaymentMethod] = useState('cash');
    const [cashPart, setCashPart] = useState('');
    const [transferPart, setTransferPart] = useState('');
    const [expenseTypes, setExpenseTypes] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        loadExpenseTypes();
    }, []);

    const loadExpenseTypes = async () => {
        try {
            const res = await api.get('/expense-types');
            setExpenseTypes(res.data);
            // Cache local para uso 100% offline (EXP-01)
            saveExpenseTypesLocal(res.data).catch(() => {});
            // Set first type as default if available
            if (res.data.length > 0) {
                setType(res.data[0].id.toString());
                // QA FIX (EXP-03): NO pre-rellenar el monto con el precio del tipo.
                // Antes el modal abría con $100 invisible-para-el-usuario y un click en
                // "Registrar" registraba un gasto real de $100 sin cargar nada.
                setAmount('');
                setPaymentMethod(res.data[0].payment_method || 'cash');
            }
        } catch (e) {
            console.error('Error loading expense types:', e);
            // Fallback offline: leer cache de IndexedDB
            try {
                const cached = await getExpenseTypesLocal();
                if (cached.length > 0) {
                    setExpenseTypes(cached);
                    setType(cached[0].id.toString());
                    setAmount(''); // QA FIX (EXP-03): sin monto pre-rellenado
                    setPaymentMethod(cached[0].payment_method || 'cash');
                }
            } catch (_) {}
        }
        setLoading(false);
    };

    const handleTypeChange = (typeId) => {
        setType(typeId);
        const selectedType = expenseTypes.find(t => t.id.toString() === typeId);
        if (selectedType) {
            setAmount(selectedType.amount.toString());
            setPaymentMethod(selectedType.payment_method || 'cash');
            setCashPart('');
            setTransferPart('');
            // Limpiar descripción al cambiar de tipo
            setDesc('');
        }
    };

    const isCustomExpense = () => {
        const selectedType = expenseTypes.find(t => t.id.toString() === type);
        return selectedType?.name?.toLowerCase().includes('otro') ||
            selectedType?.name?.toLowerCase().includes('otros') ||
            selectedType?.amount === 0;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        const selectedType = expenseTypes.find(t => t.id.toString() === type);
        const payload = {
            type: selectedType?.name || 'Otro',
            amount: parseFloat(amount),
            description: isCustomExpense() ? desc : selectedType?.name,
            payment_method: paymentMethod
        };
        if (paymentMethod === 'mixed') {
            payload.amount_cash = parseFloat(cashPart) || 0;
            payload.amount_transfer = parseFloat(transferPart) || 0;
        }
        await onSave(payload);
    };

    return (
        <ModalOverlay onClose={onClose}>
            <div className="p-6 space-y-6">
                <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-amber-500/20 flex items-center justify-center">
                        <Receipt className="w-6 h-6 text-amber-500" />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-white">Registrar Gasto</h3>
                        <p className="text-sm text-muted-foreground">Registra un gasto del turno actual</p>
                    </div>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                    <div className="space-y-2">
                        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Tipo de Gasto</label>
                        <select
                            value={type}
                            onChange={(e) => handleTypeChange(e.target.value)}
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 outline-none transition-all"
                        >
                            {expenseTypes.map((expenseType, index) => (
                                <option key={generateSafeKey('expense-type', expenseType, index)} value={expenseType?.id} className="bg-gray-900">
                                    {expenseType.name} (${expenseType.amount.toFixed(2)})
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Descripción para gasto "Otros" */}
                    {isCustomExpense() && (
                        <div className="space-y-2">
                            <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                Descripción del Gasto
                            </label>
                            <textarea
                                placeholder="Describe el gasto... Ej: Compra de material de oficina, reparación de equipo, etc."
                                value={desc}
                                onChange={e => setDesc(e.target.value)}
                                className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 outline-none transition-all h-20 resize-none"
                                required={isCustomExpense()}
                            />
                            <p className="text-xs text-slate-500">
                                El tipo se registrará como "Otros" con esta descripción
                            </p>
                        </div>
                    )}

                    {/* Monto */}
                    <div className="space-y-2">
                        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Monto</label>
                        <div className="relative">
                            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground font-mono">$</span>
                            <input
                                type="number"
                                step="0.01"
                                placeholder="0.00"
                                value={amount}
                                onChange={e => setAmount(e.target.value)}
                                className="w-full bg-white/5 border border-white/10 rounded-xl pl-8 pr-4 py-3 text-white focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 outline-none transition-all font-mono text-lg"
                                required
                            />
                        </div>
                    </div>

                    {/* Método de Pago */}
                    <div className="space-y-2">
                        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                            Método de Pago
                        </label>
                        <div className="grid grid-cols-3 gap-3">
                            <button
                                type="button"
                                onClick={() => setPaymentMethod('cash')}
                                className={cn(
                                    "flex items-center justify-center gap-2 px-4 py-3 rounded-xl border transition-all",
                                    paymentMethod === 'cash'
                                        ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-400"
                                        : "bg-white/5 border-white/10 text-muted-foreground hover:bg-white/10"
                                )}
                            >
                                <Banknote className="w-5 h-5" />
                                Efectivo
                            </button>
                            <button
                                type="button"
                                onClick={() => setPaymentMethod('transfer')}
                                className={cn(
                                    "flex items-center justify-center gap-2 px-4 py-3 rounded-xl border transition-all",
                                    paymentMethod === 'transfer'
                                        ? "bg-blue-500/20 border-blue-500/50 text-blue-400"
                                        : "bg-white/5 border-white/10 text-muted-foreground hover:bg-white/10"
                                )}
                            >
                                <CreditCard className="w-5 h-5" />
                                Transferencia
                            </button>
                            <button
                                type="button"
                                onClick={() => setPaymentMethod('mixed')}
                                className={cn(
                                    "flex items-center justify-center gap-2 px-4 py-3 rounded-xl border transition-all",
                                    paymentMethod === 'mixed'
                                        ? "bg-violet-500/20 border-violet-500/50 text-violet-400"
                                        : "bg-white/5 border-white/10 text-muted-foreground hover:bg-white/10"
                                )}
                            >
                                <Split className="w-5 h-5" />
                                Mixto
                            </button>
                        </div>
                        {paymentMethod === 'mixed' && (
                            <div className="space-y-3 mt-3 p-4 rounded-xl bg-violet-500/5 border border-violet-500/20">
                                <p className="text-xs text-violet-300 font-medium">
                                    Desglose del pago mixto (debe sumar ${parseFloat(amount || 0).toFixed(2)})
                                </p>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label className="text-xs text-muted-foreground block mb-1">Efectivo</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-mono text-sm">$</span>
                                            <input
                                                type="number"
                                                step="0.01"
                                                min="0"
                                                placeholder="0.00"
                                                value={cashPart}
                                                onChange={e => setCashPart(e.target.value)}
                                                className="w-full bg-white/5 border border-white/10 rounded-xl pl-7 pr-3 py-2.5 text-white focus:border-violet-500/50 outline-none transition-all font-mono"
                                            />
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs text-muted-foreground block mb-1">Transferencia</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-mono text-sm">$</span>
                                            <input
                                                type="number"
                                                step="0.01"
                                                min="0"
                                                placeholder="0.00"
                                                value={transferPart}
                                                onChange={e => setTransferPart(e.target.value)}
                                                className="w-full bg-white/5 border border-white/10 rounded-xl pl-7 pr-3 py-2.5 text-white focus:border-violet-500/50 outline-none transition-all font-mono"
                                            />
                                        </div>
                                    </div>
                                </div>
                                {(() => {
                                    const total = (parseFloat(cashPart) || 0) + (parseFloat(transferPart) || 0);
                                    const target = parseFloat(amount) || 0;
                                    if (total === 0) return null;
                                    const balanced = Math.abs(total - target) < 0.01;
                                    return (
                                        <p className={cn("text-xs font-medium", balanced ? "text-emerald-400" : "text-rose-400")}>
                                            Desglosado: ${total.toFixed(2)} {balanced ? '✓ cuadra' : `≠ $${target.toFixed(2)} (faltan $${Math.abs(target - total).toFixed(2)})`}
                                        </p>
                                    );
                                })()}
                            </div>
                        )}
                        <p className="text-xs text-slate-500 mt-2">
                            Este gasto se restará del {paymentMethod === 'mixed' ? 'efectivo y la transferencia según el desglose' : paymentMethod === 'cash' ? 'efectivo' : 'transferencia'} al cerrar la sesión
                        </p>
                    </div>

                    <div className="flex gap-3 pt-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-4 py-3 rounded-xl text-muted-foreground hover:text-white hover:bg-white/5 font-medium transition-all"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            className="flex-1 px-4 py-3 bg-gradient-to-r from-amber-600 to-amber-500 text-white rounded-xl font-semibold hover:shadow-lg hover:shadow-amber-500/25 transition-all"
                        >
                            Registrar
                        </button>
                    </div>
                </form>
            </div>
        </ModalOverlay>
    );
};

const CloseSessionModal = ({ onClose, onSave, metrics, summary, role }) => {
    const [cash, setCash] = useState('');
        const [notes, setNotes] = useState('');
        const [requestWagePayment, setRequestWagePayment] = useState(false);
        const [wagePaymentMethod, setWagePaymentMethod] = useState('cash');
        const isSeller = role === 'seller';
        // DEV-06: solo Dueño/Admin audita devoluciones pendientes en el cierre
        const canAuditReturns = role === 'owner' || role === 'admin';

        // KANB-F: destino del efectivo al cerrar — solo decisión, el monto es el total calculado
        const [destino, setDestino] = useState('entregar'); // 'entregar' | 'fondo'

        // Support both old format (summary) and new format (metrics.current)
        const data = metrics?.current || summary || {};
        const accumulated = metrics?.accumulated || {};
        const finalData = metrics?.final || {};
        const sessionFund = (parseFloat(metrics?.session?.initial_cash) || 0);
        const sessionInjections = (parseFloat(metrics?.session?.injections_total) || 0);
    
    // Extract values from the correct format
    const cashSales = data.sales?.cash || 0;
    const transferSales = data.sales?.transfer || 0;
    const totalSales = data.sales?.total || 0;
    const totalCost = data.cost?.total || 0;
    const cashExpenses = data.expenses?.cash || 0;
    const transferExpenses = data.expenses?.transfer || 0;
    const totalExpenses = data.expenses?.total || 0;
    
    // Calculate derived values
    const profit = Math.max(0, totalSales - totalCost);
    const currentWage = data.wage || computeWageLocal({ inventoryId: currentInventory, salesTotal: totalSales });
    
    // Final amounts to deliver
    const finalCash = finalData.cash || (cashSales - cashExpenses);
    const finalTransfer = finalData.transfer || (transferSales - transferExpenses);

    // KANB-F: derivado del destino elegido — el monto siempre es el total calculado, no editable
    const cashDelivered = destino === 'entregar' ? finalCash : 0;
    const leftoverCash = destino === 'fondo' ? finalCash : 0;
    
    // Accumulated wage (all unpaid sessions)
    const totalPendingWage = accumulated.total_pending_wage || currentWage;
    const previousWage = accumulated.previous_sessions_wage || 0;
    const pendingSessions = accumulated.pending_sessions_count || 0;

    // SES-02/03: liquidación de salario en el cierre
    // Si hay saldo suficiente: se liquida del efectivo (admin entrega menos). Si no: se difiere a caja central.
    const wageSettledPreview = requestWagePayment ? Math.min(totalPendingWage, Math.max(0, finalCash)) : 0;
    const wageDeferredPreview = requestWagePayment ? Math.max(0, totalPendingWage - wageSettledPreview) : 0;
    const cashDeliveredPreview = Math.max(0, (destino === 'entregar' ? finalCash : 0) - wageSettledPreview);

    // SES-04: redondeo del pago final a centenas (±$50). El total en caja queda histórico;
    // el ajuste es un desglose del destino (vendedor absorbe si es hacia abajo, admin pone si es hacia arriba).
    const roundedCashPreview = Math.round(cashDeliveredPreview / 100) * 100;
    const roundingAdjustmentPreview = roundedCashPreview - cashDeliveredPreview;

    const handleSubmit = (e) => {
        e.preventDefault();
        // KANB-F: pasar destino del efectivo (entrega y fondo) al handler de cierre
        // El servidor descuenta el salario liquidado del efectivo a entregar (fuente de verdad única)
        // QA-T19: el arqueo viaja como numero; vacio => se declara el efectivo calculado
        const declaredCash = cash === '' || cash === null ? Math.round(finalCash * 100) / 100 : (parseFloat(cash) || 0);
        onSave(declaredCash, notes, requestWagePayment, wagePaymentMethod, totalPendingWage, {
            cash_delivered: destino === 'entregar' ? finalCash : 0,
            leftover_cash: leftoverCash,
            wage_withdrawal: requestWagePayment && totalPendingWage > 0
        });
    };

    return (
        <ModalOverlay onClose={onClose}>
            <div className="p-6 space-y-5 max-h-[90vh] overflow-y-auto">
                <div className="flex items-center gap-3">
                    <div className={cn(
                        "w-12 h-12 rounded-xl flex items-center justify-center",
                        isSeller ? "bg-emerald-500/20" : "bg-violet-500/20"
                    )}>
                        <LogOut className={cn("w-6 h-6", isSeller ? "text-emerald-500" : "text-violet-500")} />
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-white">
                            {isSeller ? 'Enviar Sesión' : 'Cerrar Sesión'}
                        </h3>
                        <p className="text-sm text-muted-foreground">
                            {isSeller ? 'Envía tu sesión para revisión del administrador' : 'Finaliza la sesión de trabajo'}
                        </p>
                    </div>
                </div>
                
                {/* Banner informativo para vendedor */}
                {isSeller && (
                    <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                        <p className="text-sm text-emerald-400">
                            Al enviar tu sesión, el administrador podrá revisar tus ventas y aprobar el cierre.
                        </p>
                    </div>
                )}

                {/* Resumen Detallado */}
                <div className="space-y-3">
                    {/* Ventas */}
                    <div className="p-4 rounded-xl bg-gradient-to-br from-emerald-500/10 to-emerald-600/10 border border-emerald-500/20">
                        <div className="text-xs text-emerald-400 uppercase tracking-wider mb-2 font-semibold">Ventas del Turno</div>
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <div className="text-xs text-slate-400">Efectivo</div>
                                <div className="text-lg font-bold text-white font-mono">${cashSales.toFixed(2)}</div>
                            </div>
                            <div>
                                <div className="text-xs text-slate-400">Transferencia</div>
                                <div className="text-lg font-bold text-white font-mono">${transferSales.toFixed(2)}</div>
                            </div>
                        </div>
                    </div>

                    {/* Gastos */}
                    {totalExpenses > 0 && (
                        <div className="p-4 rounded-xl bg-gradient-to-br from-rose-500/10 to-rose-600/10 border border-rose-500/20">
                            <div className="text-xs text-rose-400 uppercase tracking-wider mb-2 font-semibold">Gastos Registrados</div>
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <div className="text-xs text-slate-400">Efectivo</div>
                                    <div className="text-lg font-bold text-rose-400 font-mono">-${cashExpenses.toFixed(2)}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-slate-400">Transferencia</div>
                                    <div className="text-lg font-bold text-rose-400 font-mono">-${transferExpenses.toFixed(2)}</div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* KANB-F: Desglose de Caja - Fondo + Inyecciones + Operaciones */}
                    <div className="p-4 rounded-xl bg-gradient-to-br from-violet-500/10 to-purple-500/10 border border-violet-500/20">
                        <div className="text-xs text-violet-400 uppercase tracking-wider mb-3 font-semibold">Efectivo en Caja</div>

                        {/* Desglose de composición de la caja */}
                        <div className="space-y-1.5 text-sm mb-3">
                            {sessionFund > 0 && (
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Fondo de apertura:</span>
                                    <span className="text-emerald-400 font-mono font-semibold">${sessionFund.toFixed(2)}</span>
                                </div>
                            )}
                            {sessionInjections > 0 && (
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Inyecciones de efectivo:</span>
                                    <span className="text-cyan-400 font-mono font-semibold">+${sessionInjections.toFixed(2)}</span>
                                </div>
                            )}
                            {cashSales > 0 && (
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Ventas en efectivo:</span>
                                    <span className="text-emerald-400 font-mono">+${cashSales.toFixed(2)}</span>
                                </div>
                            )}
                            {cashExpenses > 0 && (
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Gastos en efectivo:</span>
                                    <span className="text-rose-400 font-mono">-${cashExpenses.toFixed(2)}</span>
                                </div>
                            )}
                        </div>

                        <div className="mt-3 pt-3 border-t border-white/10">
                            <div className="text-xs text-slate-400">Efectivo Total en Caja</div>
                            <div className="text-2xl font-bold text-emerald-400 font-mono">${finalCash.toFixed(2)}</div>
                        </div>

                        <div className="mt-3 pt-3 border-t border-white/10 grid grid-cols-2 gap-4">
                            <div>
                                <div className="text-xs text-slate-400">Transferencia</div>
                                <div className="text-xl font-bold text-blue-400 font-mono">${finalTransfer.toFixed(2)}</div>
                            </div>
                            <div>
                                <div className="text-xs text-slate-400">Total General</div>
                                <div className="text-xl font-bold text-white font-mono">${(finalCash + finalTransfer).toFixed(2)}</div>
                            </div>
                        </div>
                    </div>

                    {/* QA-T19: arqueo - conteo fisico del cajero contra el efectivo calculado */}
                    <div className="p-4 rounded-xl bg-gradient-to-br from-cyan-500/10 to-sky-500/10 border border-cyan-500/20">
                        <div className="flex items-center justify-between mb-2">
                            <div className="text-xs text-cyan-400 uppercase tracking-wider font-semibold">Arqueo de Efectivo</div>
                            <button
                                type="button"
                                onClick={() => setCash(finalCash.toFixed(2))}
                                className="text-[11px] px-2 py-1 rounded bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30"
                            >
                                Usar el calculado
                            </button>
                        </div>
                        <label className="text-xs text-slate-400">Efectivo contado en caja (lo que hay fisicamente)</label>
                        <input
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            min="0"
                            value={cash}
                            onChange={e => setCash(e.target.value)}
                            placeholder={`Calculado: $${finalCash.toFixed(2)}`}
                            className="mt-1 w-full p-3 rounded-lg bg-black/30 border border-white/10 text-white font-mono focus:border-cyan-500/50 outline-none"
                        />
                        {cash !== '' && Math.abs((parseFloat(cash) || 0) - finalCash) >= 0.01 && (
                            <p className="text-xs text-amber-400 mt-2">
                                Descuadre: {((parseFloat(cash) || 0) - finalCash) > 0 ? '+' : ''}{((parseFloat(cash) || 0) - finalCash).toFixed(2)} respecto al calculado (${finalCash.toFixed(2)})
                            </p>
                        )}
                        {cash === '' && (
                            <p className="text-[11px] text-slate-500 mt-1">Si lo dejas vacio se registra el calculado por el sistema.</p>
                        )}
                    </div>

                    {/* KANB-F: Destino del Efectivo - el total es calculado, solo se decide el reparto */}
                    <div className="p-4 rounded-xl bg-gradient-to-br from-amber-500/10 to-orange-500/10 border border-amber-500/20">
                        <div className="text-xs text-amber-400 uppercase tracking-wider mb-3 font-semibold">Destino del Efectivo al Cerrar</div>
                        <p className="text-xs text-slate-400 mb-3">
                            Los ${finalCash.toFixed(2)} en caja son un valor calculado (no editable). Decidí su destino:
                        </p>
                        <div className="grid grid-cols-2 gap-3">
                            <button
                                type="button"
                                onClick={() => setDestino('entregar')}
                                className={`p-3 rounded-lg border text-left transition-all ${destino === 'entregar'
                                    ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                                    : 'bg-secondary/40 border-border text-slate-300 hover:bg-secondary/70'
                                }`}
                            >
                                <div className="text-sm font-bold">Entregar todo al Admin</div>
                                <div className="text-xs text-slate-400 mt-0.5">La próxima sesión abre sin fondo</div>
                            </button>
                            <button
                                type="button"
                                onClick={() => setDestino('fondo')}
                                className={`p-3 rounded-lg border text-left transition-all ${destino === 'fondo'
                                    ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                                    : 'bg-secondary/40 border-border text-slate-300 hover:bg-secondary/70'
                                }`}
                            >
                                <div className="text-sm font-bold">Dejar todo de Fondo</div>
                                <div className="text-xs text-slate-400 mt-0.5">Se hereda a la próxima sesión</div>
                            </button>
                        </div>
                        {roundingAdjustmentPreview !== 0 && (
                            <div className="mt-3 flex items-center justify-between p-3 rounded-lg bg-black/20 border border-white/5">
                                <span className="text-xs text-slate-400">Redondeo a centenas:</span>
                                <span className="text-lg font-bold font-mono text-cyan-400">{roundingAdjustmentPreview > 0 ? '+' : '-'}${Math.abs(roundingAdjustmentPreview).toFixed(2)}</span>
                            </div>
                        )}
                        <div className="mt-3 flex items-center justify-between p-3 rounded-lg bg-black/20 border border-white/5">
                            <span className="text-xs text-slate-400">Efectivo a entregar al admin:</span>
                            <span className="text-lg font-bold font-mono text-amber-400">${(destino === 'entregar' ? roundedCashPreview : 0).toFixed(2)}</span>
                        </div>
                        <div className="mt-2 flex items-center justify-between p-3 rounded-lg bg-black/20 border border-white/5">
                            <span className="text-xs text-slate-400">Efectivo a dejar de fondo:</span>
                            <span className="text-lg font-bold font-mono text-emerald-400">${(destino === 'fondo' ? finalCash : 0).toFixed(2)}</span>
                        </div>
                        <p className="mt-2 text-[11px] text-slate-500">
                            El fondo dejado se heredará automáticamente como efectivo inicial de la próxima sesión en esta sede.
                        </p>
                    </div>

                    {/* Comisión - 5% de ganancia real */}
                    <div className="p-4 rounded-xl bg-gradient-to-br from-amber-500/10 to-orange-500/10 border border-amber-500/20">
                        <div className="flex items-center justify-between mb-2">
                            <div className="text-xs text-amber-400 uppercase tracking-wider font-semibold">
                                Tu Salario Acumulado ({pendingSessions > 1 ? `${pendingSessions} sesiones` : 'Esta sesión'})
                            </div>
                            <div className="text-lg font-bold text-amber-400 font-mono">${totalPendingWage.toFixed(2)}</div>
                        </div>
                        
                        {/* Breakdown */}
                        <div className="space-y-2 text-xs border-t border-white/10 pt-2 mt-2">
                            <div className="flex justify-between">
                                <span className="text-slate-400">Esta sesión:</span>
                                <span className="text-white font-mono">${currentWage.toFixed(2)}</span>
                            </div>
                            {previousWage > 0 && (
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Sesiones anteriores:</span>
                                    <span className="text-amber-300 font-mono">${previousWage.toFixed(2)}</span>
                                </div>
                            )}
                            <div className="flex justify-between border-t border-white/10 pt-1 mt-1">
                                <span className="text-emerald-400">Total a cobrar:</span>
                                <span className="text-emerald-400 font-bold font-mono">${totalPendingWage.toFixed(2)}</span>
                            </div>
                        </div>
                        
                        {/* Cálculo de esta sesión */}
                        <div className="mt-3 pt-2 border-t border-white/10">
                            <div className="text-[10px] text-slate-500 uppercase tracking-wider mb-1">Cálculo esta sesión</div>
                            <div className="grid grid-cols-2 gap-2 text-xs">
                                <div className="text-slate-400">Ventas: <span className="text-white">${totalSales.toFixed(2)}</span></div>
                                <div className="text-slate-400">Costos: <span className="text-rose-400">-${totalCost.toFixed(2)}</span></div>
                                <div className="text-slate-400 col-span-2">Ganancia: <span className="text-emerald-400">${profit.toFixed(2)} × 5% = ${currentWage.toFixed(2)}</span></div>
                            </div>
                        </div>
                    </div>
                    {/* DEV-06: Auditoría de devoluciones pendientes — aprobar/rechazar antes de cerrar */}
                    {canAuditReturns && (
                        <PendingReturnsAudit
                            sessionId={metrics?.session?.id}
                            onProcessed={() => window.dispatchEvent(new Event('mch-returns-audited'))}
                        />
                    )}

                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                    {/* Opción de solicitar pago - Solo para vendedores */}
                    {isSeller && totalPendingWage > 0 && (
                        <div className="space-y-3 p-4 rounded-xl bg-emerald-500/5 border border-emerald-500/20">
                            <label className="flex items-center gap-3 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={requestWagePayment}
                                    onChange={(e) => setRequestWagePayment(e.target.checked)}
                                    className="w-5 h-5 rounded border-emerald-500/50 bg-white/5 text-emerald-500 focus:ring-emerald-500/50"
                                />
                                <span className="text-sm font-medium text-emerald-400">
                                    Solicitar pago de mi salario acumulado (${totalPendingWage.toFixed(2)})
                                </span>
                            </label>
                            
                            {requestWagePayment && (
                                <div className="pl-8 space-y-2">
                                    <label className="text-xs text-slate-400">Método de pago preferido</label>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setWagePaymentMethod('cash')}
                                            className={cn(
                                                "flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all",
                                                wagePaymentMethod === 'cash'
                                                    ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/50"
                                                    : "bg-white/5 text-slate-400 border border-white/10 hover:bg-white/10"
                                            )}
                                        >
                                            Efectivo
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setWagePaymentMethod('transfer')}
                                            className={cn(
                                                "flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all",
                                                wagePaymentMethod === 'transfer'
                                                    ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/50"
                                                    : "bg-white/5 text-slate-400 border border-white/10 hover:bg-white/10"
                                            )}
                                        >
                                            Transferencia
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* SES-02/03: Efectivo en Caja — calculado, JAMÁS editable */}
                    <div className="space-y-2">
                        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Efectivo en Caja (calculado)</label>
                        <div className="flex items-center justify-between w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3">
                            <span className="text-muted-foreground font-mono">$</span>
                            <span className="text-white font-mono text-lg font-bold">{finalCash.toFixed(2)}</span>
                            <span className="text-[10px] text-slate-500 uppercase">No editable</span>
                        </div>
                    </div>

                    {/* SES-02/03: desglose del destino del efectivo con liquidación de salario */}
                    {requestWagePayment && totalPendingWage > 0 && (
                        <div className="p-4 rounded-xl bg-black/20 border border-white/10 space-y-1.5 text-sm">
                            <div className="text-xs text-slate-400 uppercase tracking-wider mb-2 font-semibold">Desglose de entrega</div>
                            <div className="flex justify-between">
                                <span className="text-slate-400">Efectivo total en caja:</span>
                                <span className="text-white font-mono">${finalCash.toFixed(2)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-slate-400">Salario liquidado del turno:</span>
                                <span className="text-violet-400 font-mono">-${wageSettledPreview.toFixed(2)}</span>
                            </div>
                            {wageDeferredPreview > 0 && (
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Salario diferido a caja central:</span>
                                    <span className="text-amber-400 font-mono">${wageDeferredPreview.toFixed(2)}</span>
                                </div>
                            )}
                            {roundingAdjustmentPreview !== 0 && (
                                <div className="flex justify-between">
                                    <span className="text-slate-400">Redondeo a centenas:</span>
                                    <span className="text-cyan-400 font-mono">{roundingAdjustmentPreview > 0 ? '+' : '-'}${Math.abs(roundingAdjustmentPreview).toFixed(2)}</span>
                                </div>
                            )}
                            <div className="flex justify-between border-t border-white/10 pt-1.5 mt-1">
                                <span className="text-emerald-400 font-medium">Efectivo a entregar al admin (redondeado):</span>
                                <span className="text-emerald-400 font-bold font-mono">${roundedCashPreview.toFixed(2)}</span>
                            </div>
                        </div>
                    )}

                    <div className="space-y-2">
                        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Notas del Turno</label>
                        <textarea
                            placeholder="Observaciones, incidencias, etc..."
                            value={notes}
                            onChange={e => setNotes(e.target.value)}
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:border-violet-500/50 focus:ring-1 focus:ring-violet-500/50 outline-none transition-all h-24 resize-none"
                        />
                    </div>

                    <div className="flex gap-3 pt-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-4 py-3 rounded-xl text-muted-foreground hover:text-white hover:bg-white/5 font-medium transition-all"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            className={cn(
                                "flex-1 px-4 py-3 rounded-xl font-semibold hover:shadow-lg transition-all flex items-center justify-center gap-2",
                                isSeller 
                                    ? "bg-gradient-to-r from-emerald-600 to-teal-500 hover:shadow-emerald-500/25 text-white"
                                    : "bg-gradient-to-r from-violet-600 to-purple-500 hover:shadow-violet-500/25 text-white"
                            )}
                        >
                            <LogOut className="w-4 h-4" />
                            {isSeller ? 'Enviar para Revisión' : 'Cerrar y Calcular'}
                        </button>
                    </div>
                </form>
            </div>
        </ModalOverlay>
    );
};

// --- MAIN LAYOUT ---

/**
 * Aviso de medianoche (kanb-j): si la sesión del vendedor cruza las 00:00,
 * se auto-cierra y va a revisión. Muestra advertencia desde las 23:00 y
 * aviso claro cuando ya cruzó la medianoche.
 */
function MidnightSessionBanner() {
    const { phase, minutesToMidnight } = useMidnightWarning();

    if (phase === 'none') return null;

    if (phase === 'soon') {
        return (
            <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-gradient-to-r from-amber-500/20 to-orange-500/20 border-b border-amber-500/30 px-4 py-2 flex items-center gap-3"
            >
                <Clock className="w-4 h-4 text-amber-400 flex-shrink-0" />
                <span className="text-sm text-amber-300">
                    <strong>Tu sesión será enviada a revisión a las 00:00.</strong>{' '}
                    {minutesToMidnight != null && minutesToMidnight <= 30 && (
                        <>Quedan ~{minutesToMidnight} min. Cerrá el turno a tiempo para revisarla vos mismo.</>
                    )}
                </span>
            </motion.div>
        );
    }

    // phase === 'crossed'
    return (
        <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-gradient-to-r from-rose-500/20 to-red-500/20 border-b border-rose-500/30 px-4 py-2 flex items-center gap-3"
        >
            <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0" />
            <span className="text-sm text-rose-300">
                <strong>La sesión ya cruzó la medianoche.</strong> Tu sesión fue enviada a revisión automáticamente — las nuevas ventas entran al turno de hoy.
            </span>
        </motion.div>
    );
}

export default function POSLayout() {
    const { cart, setCart, removeFromCart, updateQuantity, total, subtotal, itemDiscountTotal, globalDiscount, setGlobalDiscount, clearCart, addToCart, currentInventory, editingSession, setEditingSession } = useCart();
    const { isSeller, currentRole, isOwner } = useRole();
    const canDeleteTickets = currentRole === 'owner' || currentRole === 'admin';

    // QA-07 (2026-12-01): permiso pos_discounts (mismo criterio que el backend)
    const canDiscount = useMemo(() => {
        try {
            const raw = localStorage.getItem('mch_user_data');
            const u = raw ? JSON.parse(raw) : null;
            let perms = u && u.permissions;
            if (typeof perms === 'string') perms = JSON.parse(perms || '{}');
            perms = perms || {};
            if (perms.pos_discounts !== undefined) return !!perms.pos_discounts;
            const role = String(localStorage.getItem('mch_current_role') || localStorage.getItem('mch_user_role') || '').toLowerCase();
            return ['owner', 'admin', 'administrador', 'administrator'].includes(role);
        } catch (_) { return false; }
    }, []);
    const { status: bonusStatus, showBanner: showBonusBanner, celebration: bonusCelebration } = useBonuses(); // EXCEL-12

    const handleDeleteTicket = (type, id, label) => {
        setConfirmModal({
            isOpen: true,
            title: 'Eliminar del turno',
            message: `¿Seguro que querés eliminar ${label} del turno? Esta acción no se puede deshacer.`,
            type: 'danger',
            onConfirm: async () => {
                try {
                    const endpoints = {
                        expense: `/expenses/${id}`,
                        injection: `/sessions/injections/${id}`,
                        currency: `/currency-purchases/${id}`,
                        sale: `/sales/${id}`
                    };
                    await api.delete(endpoints[type]);
                    if (type === 'expense') setExpenses(prev => prev.filter(x => x.id !== id));
                    if (type === 'injection') setInjections(prev => prev.filter(x => x.id !== id));
                    if (type === 'currency') setCurrencyPurchases(prev => prev.filter(x => x.id !== id));
                    if (type === 'sale') setRecentSales(prev => prev.filter(x => x.id !== id));
                    setAlertModal({ isOpen: true, title: 'Eliminado', message: `${label} eliminado del turno.`, type: 'success' });
                } catch (e) {
                    setAlertModal({ isOpen: true, title: 'Error', message: e.response?.data?.error || 'No se pudo eliminar.', type: 'danger' });
                }
            }
        });
    };

    const [search, setSearch] = useState('');
    const [loadingProduct, setLoadingProduct] = useState(false);
    const [searchResults, setSearchResults] = useState([]);
    const [showSearchDropdown, setShowSearchDropdown] = useState(false);
    const inputRef = useRef(null);
    const productsCacheRef = useRef([]);

    // Modals
    const [showExpense, setShowExpense] = useState(false);
    const [showReturn, setShowReturn] = useState(false);
    const [showClose, setShowClose] = useState(false);
    const [showPayment, setShowPayment] = useState(false);
    const [showSaveTicketModal, setShowSaveTicketModal] = useState(false);
    const [showInjection, setShowInjection] = useState(false);
    const [showCurrency, setShowCurrency] = useState(false); // Modal de compra de divisas
    const [showWagePanel, setShowWagePanel] = useState(false); // KANB-E: solicitudes de salario
    const [pendingWageCount, setPendingWageCount] = useState(0);
    const [pendingSessionReviewCount, setPendingSessionReviewCount] = useState(0); // KANB-D: sesiones pendientes de revisión

    // KANB-E & KANB-D: badges de auditoría para admin/owner, refresca cada 60s
    useEffect(() => {
        if (!canDeleteTickets || !navigator.onLine) return;
        let mounted = true;
        const fetchAuditCounts = async () => {
            try {
                const [wagesRes, sessionsRes] = await Promise.allSettled([
                    api.get('/wage-requests/pending-count', { timeout: 8000 }),
                    api.get('/sessions/pending-count', { timeout: 8000 })
                ]);
                if (mounted) {
                    if (wagesRes.status === 'fulfilled') {
                        setPendingWageCount(wagesRes.value.data.count || 0);
                    }
                    if (sessionsRes.status === 'fulfilled') {
                        setPendingSessionReviewCount(sessionsRes.value.data.count || 0);
                    }
                }
            } catch (_) { /* silencioso */ }
        };
        fetchAuditCounts();
        const iv = setInterval(fetchAuditCounts, 60000);
        return () => { mounted = false; clearInterval(iv); };
    }, [canDeleteTickets]);
    const [ticketCustomName, setTicketCustomName] = useState('');
    // Ticket que se está editando: al guardarlo conserva el mismo nombre e ID.
    const [editingSavedSale, setEditingSavedSale] = useState(null);
    const [sessionMetrics, setSessionMetrics] = useState(null);
    const [qrModalOpen, setQrModalOpen] = useState(false);
    const [qrPayload, setQrPayload] = useState(null);

    // Confirm Modals
    const [showCartConfirm, setShowCartConfirm] = useState(false);
    const [showSavedConfirm, setShowSavedConfirm] = useState(false);
    const [pendingAction, setPendingAction] = useState(null);

    // Alert Modals
    const [alertModal, setAlertModal] = useState({ isOpen: false, title: '', message: '', type: 'info' });
    const [confirmModal, setConfirmModal] = useState({ isOpen: false, title: '', message: '', onConfirm: null, type: 'warning' });

    // State
    const [recentSales, setRecentSales] = useState([]);
    const [savedSales, setSavedSales] = useState([]); // Ventas guardadas (pendientes)
    const [expenses, setExpenses] = useState([]); // Gastos del turno
    const [currencyPurchases, setCurrencyPurchases] = useState([]); // Compras de divisas del turno
    const [injections, setInjections] = useState([]); // Inyecciones de efectivo del turno
    const [checkoutProcessing, setCheckoutProcessing] = useState(false);
    const [closingSessionLoading, setClosingSessionLoading] = useState(false);
    const [serverDate, setServerDate] = useState(null); // Fecha del servidor (no del dispositivo)
    const [sessionFund, setSessionFund] = useState(0); // Fondo inicial + inyecciones del turno
    const [initialCash, setInitialCash] = useState(0); // Fondo de apertura
    const [injectionTotal, setInjectionTotal] = useState(0); // Inyecciones acumuladas

    // Cargar fecha del servidor al montarse
        useEffect(() => {
                    if (navigator.onLine) {
                        api.get('/sessions/status', { timeout: 10000 }).then(res => {
                            if (res.data.serverDate) setServerDate(res.data.serverDate);
                            // Fondo inicial de apertura de caja
                            const ic = parseFloat(res.data.session?.initial_cash) || 0;
                            setInitialCash(ic);
                        }).catch(() => {});
                        // Inyecciones acumuladas del turno
                        api.get('/sessions/injections', { timeout: 10000 }).then(res => {
                            if (res.data.success) {
                                setInjectionTotal(res.data.total || 0);
                                if (Array.isArray(res.data.injections)) {
                                    setInjections(res.data.injections);
                                }
                            }
                        }).catch(() => {});
                        // Compras de divisas de la sesión actual
                        api.get('/sessions/currency-purchases', { timeout: 10000 }).then(res => {
                            if (res.data.success && Array.isArray(res.data.purchases)) {
                                setCurrencyPurchases(res.data.purchases);
                            }
                        }).catch(() => {});
                    }
                }, []);

    // Mobile view state
    const [mobileView, setMobileView] = useState('cart'); // 'cart' | 'tickets'

    // Nota: La búsqueda ahora la maneja el componente SearchBar internamente
    // con debounce y búsqueda desde la primera letra

    const performSearch = useCallback(async (query) => {
        if (!query || query.length < 1) {
            setSearchResults([]);
            setShowSearchDropdown(false);
            return;
        }
        setLoadingProduct(true);
        try {
            const products = await fetchProducts(query, currentInventory);
            // Filter products that have stock in current inventory
            const availableProducts = products.filter(p => {
                const stock = p.inventory?.[currentInventory] || p.quantity || 0;
                return stock > 0;
            });
            setSearchResults(availableProducts);
            setShowSearchDropdown(availableProducts.length > 0);
        } catch (err) {
            console.error(err);
            setSearchResults([]);
        } finally {
            setLoadingProduct(false);
        }
    }, [currentInventory]);

    const handleSearchKeyDown = async (e) => {
        if (e.key === 'Enter' && search.trim()) {
            setShowSearchDropdown(false);
            setLoadingProduct(true);
            try {
                const products = await fetchProducts(search.trim(), currentInventory);
                if (products && products.length > 0) {
                    const p = products[0];
                    const stock = p.inventory?.[currentInventory] || p.quantity || 0;
                    if (stock > 0) {
                        addToCart(p);
                        setSearch('');
                        setSearchResults([]);
                    }
                    else {
                        setAlertModal({
                            isOpen: true,
                            title: 'Producto agotado',
                            message: 'Producto agotado en esta sede',
                            type: 'warning'
                        });
                    }
                } else {
                    setAlertModal({
                        isOpen: true,
                        title: 'Producto no encontrado',
                        message: 'No se encontró el producto buscado',
                        type: 'warning'
                    });
                }
            } catch (err) {
                console.error(err);
            }
            finally {
                setLoadingProduct(false);
            }
        }
    };

    const handleSelectProduct = (product) => {
        addToCart(product);
        setSearch('');
        setSearchResults([]);
        setShowSearchDropdown(false);
    };

    // FIX 2026-12-01: Escape cierra el modal de guardar ticket (igual que el resto).
    useEffect(() => {
        if (!showSaveTicketModal) return;
        const onKey = (e) => {
            if (e.key === 'Escape') {
                setShowSaveTicketModal(false);
                setEditingSavedSale(null);
                setTicketCustomName('');
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [showSaveTicketModal]);

    const handleSaveSale = () => {
        if (cart.length === 0) return;
        // Si el carrito proviene de un ticket editado, conservar su cliente/referencia.
        // Solo se inicia vacío al crear un ticket nuevo.
        setTicketCustomName(prev => editingSavedSale?.name || prev || '');
        setShowSaveTicketModal(true);
    };

    // FIX 2026-12-01: candado anti-duplicado. Antes, como el modal no se cerraba,
    // cada clic en "Guardar Ticket" volvía a añadir el mismo ticket a la lista.
    const saveTicketLockRef = useRef(false);

    const confirmSaveSale = (customName) => {
        if (cart.length === 0) return;
        if (saveTicketLockRef.current) return;
        saveTicketLockRef.current = true;
        setTimeout(() => { saveTicketLockRef.current = false; }, 600);

        const defaultLabel = `Ticket #${savedSales.length + 1}`;
        const finalName = (customName && customName.trim() !== '') ? customName.trim() : defaultLabel;

        const savedSale = {
            id: `saved-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            name: finalName,
            items: [...cart],
            total: total,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            status: 'saved',
            inventoryId: currentInventory
        };

        setSavedSales(prev => editingSavedSale
            ? [{ ...savedSale, id: editingSavedSale.id, name: finalName }, ...prev.filter(s => s.id !== editingSavedSale.id)]
            : [savedSale, ...prev]
        );
        clearCart();
        setEditingSavedSale(null);
        setShowSaveTicketModal(false);
        setTicketCustomName('');
        setAlertModal({
            isOpen: true,
            title: 'Ticket Guardado',
            message: `Ticket "${finalName}" guardado con éxito. Puedes recuperarlo en cualquier momento desde la lista lateral.`,
            type: 'info'
        });
    };

    const handleEditSavedSale = async (sale) => {
        // Conservar el ticket original: al guardar de nuevo se actualizará, no se duplicará.
        setEditingSavedSale(sale);
        setTicketCustomName(sale.name || `Ticket #${sale.id}`);
        // Verificar si hay items con IDs temporales
        const itemsWithTempIds = sale.items?.filter(item => isTempId(item.id) && isTempId(item.product_id)) || [];
        if (itemsWithTempIds.length > 0) {
            setAlertModal({
                isOpen: true,
                title: 'Venta no editable',
                message: `Esta venta guardada tiene ${itemsWithTempIds.length} producto(s) con ID temporal (${itemsWithTempIds[0].name}). Por favor elimine esta venta guardada y cree una nueva desde el catálogo.`,
                type: 'warning'
            });
            return;
        }

        // Validación de stock en tiempo real antes de cargar
        let availableItems = [];
        let stockWarnings = [];

        try {
            const currentCatalog = await fetchProducts('');
            const catalogMap = new Map(currentCatalog.map(p => [p.id, p]));

            for (const item of (sale.items || [])) {
                const prodId = item.product_id || item.id;
                const freshProduct = catalogMap.get(prodId);
                const currentStock = freshProduct?.inventory?.[currentInventory] ?? freshProduct?.total_quantity ?? 0;

                if (!freshProduct || currentStock <= 0) {
                    stockWarnings.push(`• ${item.name || 'Producto'}: Agotado en este momento (0 disponibles).`);
                } else if (currentStock < item.quantity) {
                    stockWarnings.push(`• ${item.name || 'Producto'}: Se ajustó de ${item.quantity} a ${currentStock} uds por disponibilidad.`);
                    availableItems.push({
                        ...item,
                        id: prodId,
                        quantity: currentStock
                    });
                } else {
                    availableItems.push({
                        ...item,
                        id: prodId
                    });
                }
            }
        } catch (e) {
            console.warn('No se pudo verificar el stock fresco, cargando items guardados:', e);
            availableItems = (sale.items || []).map(item => ({
                ...item,
                id: item.product_id || item.id
            }));
        }

        if (availableItems.length === 0) {
            setAlertModal({
                isOpen: true,
                title: 'Productos No Disponibles',
                message: (
                    <div className="space-y-2">
                        <p className="text-rose-400 font-medium">Ninguno de los productos de este ticket tiene stock disponible actualmente en esta sede:</p>
                        <div className="text-xs text-muted-foreground space-y-1 bg-secondary/30 p-2 rounded-lg">
                            {stockWarnings.map((w, idx) => <div key={idx}>{w}</div>)}
                        </div>
                    </div>
                ),
                type: 'danger'
            });
            return;
        }

        const proceedLoadingCart = () => {
            setCart(availableItems);
            setSavedSales(prev => prev.filter(s => s.id !== sale.id));
            if (stockWarnings.length > 0) {
                setAlertModal({
                    isOpen: true,
                    title: 'Ajuste de Disponibilidad',
                    message: (
                        <div className="space-y-2">
                            <p className="text-amber-400 font-medium">Algunos productos cambiaron de stock mientras el ticket estaba en espera:</p>
                            <div className="text-xs text-muted-foreground space-y-1 bg-secondary/30 p-2 rounded-lg">
                                {stockWarnings.map((w, idx) => <div key={idx}>{w}</div>)}
                            </div>
                        </div>
                    ),
                    type: 'warning'
                });
            }
        };

        // Si hay productos en el carrito actual, preguntar qué hacer
        if (cart.length > 0) {
            setConfirmModal({
                isOpen: true,
                title: 'Carrito con productos',
                message: 'Tienes productos en el carrito actual. ¿Deseas guardar el carrito actual como ticket pendiente y cargar este ticket guardado?',
                type: 'warning',
                onConfirm: () => {
                    const savedCurrent = {
                        id: `pending-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                        name: sale.name || `Ticket #${savedSales.length + 1}`,
                        items: [...cart],
                        total: total,
                        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                        status: 'saved',
                        inventoryId: currentInventory
                    };
                    setSavedSales(prev => [savedCurrent, ...prev.filter(s => s.id !== sale.id)]);
                    setCart(availableItems);
                    if (stockWarnings.length > 0) {
                        setAlertModal({
                            isOpen: true,
                            title: 'Ajuste de Disponibilidad',
                            message: (
                                <div className="space-y-2">
                                    <p className="text-amber-400 font-medium">Algunos productos cambiaron de stock mientras el ticket estaba en espera:</p>
                                    <div className="text-xs text-muted-foreground space-y-1 bg-secondary/30 p-2 rounded-lg">
                                        {stockWarnings.map((w, idx) => <div key={idx}>{w}</div>)}
                                    </div>
                                </div>
                            ),
                            type: 'warning'
                        });
                    }
                }
            });
            return;
        }

        proceedLoadingCart();
    };

    const handleDeleteSavedSale = (saleId) => {
        setConfirmModal({
            isOpen: true,
            title: 'Eliminar venta guardada',
            message: '¿Eliminar esta venta guardada?',
            type: 'danger',
            onConfirm: () => {
                setSavedSales(prev => prev.filter(s => s.id !== saleId));
            }
        });
    };

    const handleEditSale = (sale) => {
        if (!sale.items || sale.items.length === 0) {
            setAlertModal({
                isOpen: true,
                title: 'Venta no editable',
                message: 'Esta venta no puede ser editada porque no tiene items guardados.',
                type: 'warning'
            });
            return;
        }

        // Verificar si hay items con IDs temporales
        const itemsWithTempIds = sale.items.filter(item => isTempId(item.id) && isTempId(item.product_id));
        if (itemsWithTempIds.length > 0) {
            setAlertModal({
                isOpen: true,
                title: 'Venta no editable',
                message: `Esta venta tiene ${itemsWithTempIds.length} producto(s) con ID temporal (${itemsWithTempIds[0].name}). No se puede editar ventas antiguas con este problema.`,
                type: 'warning'
            });
            return;
        }

        // Si hay productos en el carrito, guardarlos primero como venta guardada
        if (cart.length > 0) {
            setConfirmModal({
                isOpen: true,
                title: 'Carrito con productos',
                message: 'Tienes productos en el carrito. ¿Guardar el carrito actual como ticket pendiente y cargar esta venta?',
                type: 'warning',
                onConfirm: () => {
                    // Guardar carrito actual como venta guardada
                    const savedSale = {
                        id: `pending-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                        items: [...cart],
                        total: total,
                        time: new Date().toLocaleTimeString(),
                        date: new Date().toISOString()
                    };
                    setSavedSales(prev => [savedSale, ...prev]);

                    // Reemplazar completamente el carrito con los items de la venta
                    const newCartItems = sale.items.map((item) => ({
                        ...item,
                        id: item.product_id || item.id
                    }));
                    setCart(newCartItems);

                    // Eliminar la venta original
                    setRecentSales(prev => prev.filter(s => s.id !== sale.id));
                }
            });
            return;
        }

        // Cargar items de la venta al carrito (reemplazo completo)
        const newCartItems = sale.items.map((item) => ({
            ...item,
            id: item.product_id || item.id
        }));
        setCart(newCartItems);
        // Eliminar la venta original
        setRecentSales(prev => prev.filter(s => s.id !== sale.id));
    };

    const handleGenerateSaleQR = (sale) => {
        const payload = prepareSaleQRPayload(
            {
                id: sale.id,
                ticket_code: `VTA-${sale.id}`,
                inventory_id: currentInventory,
                total_amount: sale.total,
                payment_method: sale.method || 'cash',
                cash_received: sale.cashAmount || (sale.method === 'cash' ? sale.total : 0),
                transfer_received: sale.transferAmount || (sale.method === 'transfer' ? sale.total : 0),
                created_at: new Date().toISOString()
            },
            (sale.items || []).map(i => ({
                product_id: i.product_id || i.id,
                name: i.name || 'Producto',
                quantity: i.quantity,
                sale_price: i.sale_price_manual || i.price,
                total_price: (i.quantity || 1) * (i.sale_price_manual || i.price || 0)
            }))
        );
        setQrPayload(payload);
        setQrModalOpen(true);
    };

    const handleDeleteSale = (saleId) => {
        setConfirmModal({
            isOpen: true,
            title: 'Eliminar venta',
            message: '¿Eliminar esta venta? Esta accion no se puede deshacer.',
            type: 'danger',
            onConfirm: async () => {
                try {
                    await api.delete(`/sales/${saleId}`);
                    setRecentSales(prev => prev.filter(s => s.id !== saleId));
                } catch (e) {
                    const msg = e?.response?.data?.error || e?.message || 'Error desconocido';
                    setConfirmModal({
                        isOpen: true,
                        title: 'Error',
                        message: `No se pudo eliminar la venta en el servidor: ${msg}`,
                        type: 'danger',
                    });
                }
            }
        });
    };

    const handleCheckoutClick = () => { if (cart.length > 0) setShowPayment(true); };

    const checkoutLockRef = useRef(false);

    const processPayment = async (paymentData) => {
        // FIX 2026-12-01: candado con ref (el estado llega tarde frente a un doble clic).
        if (checkoutLockRef.current) return;
        checkoutLockRef.current = true;
        if (checkoutProcessing) { checkoutLockRef.current = false; return; }
        setCheckoutProcessing(true);
        try {
            // Validar que todos los items tengan ID válido (no temporal)
            const tempIdItems = cart.filter(item => 
                !item.id || 
                String(item.id).startsWith('session_') || 
                String(item.id).startsWith('temp_')
            );
            if (tempIdItems.length > 0) {
                throw new Error(
                    `Hay ${tempIdItems.length} producto(s) con ID temporal (${tempIdItems[0].name}). ` +
                    `Por favor elimine estos productos y agréguelos nuevamente desde el catálogo.`
                );
            }

            // Determinar el método de pago principal
            let paymentMethod = 'cash';
            if (paymentData.method === 'mixed') {
                paymentMethod = 'mixed';
            } else if (paymentData.transferAmount > 0) {
                paymentMethod = 'transfer';
            }

            // Preparar items para el backend
            const itemsForBackend = cart.map(item => ({
                ...item,
                id: item.id
            }));

            let res = null;
            let isOfflineRecorded = false;
            let localSaleId = null;

            try {
                res = await api.post('/sales', {
                    items: itemsForBackend,
                    total: total,
                    paymentMethod: paymentMethod,
                    amountReceived: paymentData.amountReceived,
                    change: paymentData.change,
                    inventoryId: currentInventory,
                    cashAmount: paymentData.cashAmount,
                    transferAmount: paymentData.transferAmount,
                    discount: globalDiscount || 0,
                    idempotencyKey: paymentData.idempotencyKey,
                    date: new Date().toISOString()
                }, { timeout: 10000 });
            } catch (networkError) {
                // FIX 2026-12-01: si el servidor RESPONDIO (4xx/5xx: stock insuficiente,
                // sesion cerrada, producto inexistente...) NO es un problema de red:
                // la venta fue RECHAZADA. Se propaga para mostrar el error real y no
                // guardar una venta fantasma en la cola offline.
                if (networkError && networkError.response) {
                    throw networkError;
                }
                console.warn('[POS] Sin conexión al servidor, guardando venta localmente (Offline)...');
                const offlineRecord = await savePendingSale({
                    items: itemsForBackend,
                    total: total,
                    payment_method: paymentMethod,
                    amount_received: paymentData.amountReceived,
                    change: paymentData.change,
                    inventory_id: currentInventory,
                    cash_amount: paymentData.cashAmount,
                    transfer_amount: paymentData.transferAmount,
                    discount: globalDiscount || 0,
                    idempotency_key: paymentData.idempotencyKey,
                    created_at: new Date().toISOString()
                });
                isOfflineRecorded = true;
                localSaleId = offlineRecord.local_id;
            }

            if (isOfflineRecorded || (res && res.data && res.data.success)) {
                const saleIdToUse = isOfflineRecorded ? localSaleId : res.data.saleId;
                // UI-03: adjuntar imagen de catálogo a cada item para el carrusel del ticket
                const catalogProducts = productsCacheRef.current || [];
                const findImage = (pid, code) => {
                    const prod = catalogProducts.find(p => String(p.id) === String(pid) || (code && p.code === code));
                    return prod ? (prod.image_url || prod.image || (Array.isArray(prod.images) ? prod.images[0] : null)) : null;
                };
                const completedSale = {
                    id: saleIdToUse,
                    is_offline: isOfflineRecorded,
                    items: cart.map(item => ({
                        id: item.product_id || item.id,
                        product_id: item.product_id || item.id,
                        name: item.name,
                        code: item.code,
                        quantity: item.quantity,
                        sale_price_manual: item.sale_price_manual,
                        cost_mn: item.cost_mn,
                        image_url: item.image_url || findImage(item.product_id || item.id, item.code)
                    })),
                    total: total,
                    time: new Date().toLocaleTimeString(),
                    method: paymentMethod,
                    cashAmount: paymentData.cashAmount,
                    transferAmount: paymentData.transferAmount
                };

                setRecentSales(prev => [completedSale, ...prev]);
                clearCart();
                setShowPayment(false);

                // EXCEL-12: celebración de bonus si la venta alcanzó el hito del día
                showBonusBanner(res?.data || null);

                if (isOfflineRecorded) {
                    setAlertModal({
                        isOpen: true,
                        title: '⚡ Venta Guardada Offline',
                        message: 'La venta se registró localmente en este dispositivo. Podrás sincronizarla con el servidor o por código QR desde el botón Sincronizar.',
                        type: 'info'
                    });
                }
            } else {
                throw new Error('No se pudo procesar la venta');
            }
        } catch (e) {
            console.error('Error al cobrar:', e);
            setAlertModal({
                isOpen: true,
                title: 'Error al cobrar',
                message: e.response?.data?.error || e.message || "Error al cobrar",
                type: 'danger'
            });
        }
        finally {
            checkoutLockRef.current = false;
            setCheckoutProcessing(false);
        }
    };

    const [closeSummary, setCloseSummary] = useState(null);

    const handleCloseSession = async (cash, notes, requestWagePayment = false, wagePaymentMethod = 'cash', totalPendingWage = 0, cashDestination = null) => {
        try {
            localStorage.setItem('mch_offline_session_open', 'false');

            if (!navigator.onLine) {
                setAlertModal({
                    isOpen: true,
                    title: 'Turno Finalizado (Offline)',
                    message: 'El turno se ha cerrado localmente en este dispositivo. Cuando vuelvas a tener conexión se sincronizarán los registros.',
                    type: 'success',
                    onClose: () => window.location.reload()
                });
                return;
            }

            // Usar endpoint diferente según el rol
            const endpoint = isSeller ? '/sessions/send-for-review' : '/sessions/close';
            const payload = { declared_cash: cash, notes, date: new Date().toISOString() };
            // KANB-F: destino del efectivo al cerrar (solo cierre directo, no revisión)
            if (!isSeller && cashDestination) {
                payload.leftover_cash = cashDestination.leftover_cash || 0;
                payload.cash_delivered = cashDestination.cash_delivered || 0;
                // SES-02/03: liquidación del salario en el cierre (el servidor valida saldo y difiere si no alcanza)
                payload.wage_withdrawal = !!cashDestination.wage_withdrawal;
            }
            const res = await api.post(endpoint, payload, { timeout: 10000 });
            setCloseSummary(res.data.summary);
            
            // Obtener salario acumulado de la respuesta o usar el pasado al modal
            const responseTotalWage = res.data.accumulated?.total_pending_wage || res.data.wage || totalPendingWage;
            
            // Si es vendedor y solicitó pago de salario, crear solicitud
            if (isSeller && requestWagePayment && responseTotalWage > 0) {
                try {
                    await api.post('/wages/request', {
                        session_id: res.data.session_id,
                        amount: responseTotalWage,
                        payment_method: wagePaymentMethod
                    });
                } catch (wageError) {
                    console.error('Error requesting wage payment:', wageError);
                    // No bloquear el cierre por error en solicitud de salario
                }
            }
            
            if (isSeller) {
                // Mensaje para vendedor que envía sesión
                setAlertModal({
                    isOpen: true,
                    title: 'Sesión enviada para revisión',
                    message: (
                        <div className="space-y-2">
                            <p className="text-emerald-400">Tu sesión ha sido enviada al administrador para revisión.</p>
                            <div className="grid grid-cols-2 gap-2 text-sm pt-2 border-t border-white/10">
                                <div className="text-slate-400">Ventas:</div>
                                <div className="text-right font-mono">${res.data.summary?.sales?.total?.toFixed(2) || '0.00'}</div>
                                <div className="text-slate-400">Gastos:</div>
                                <div className="text-right font-mono text-rose-400">-${res.data.summary?.expenses?.total?.toFixed(2) || '0.00'}</div>
                                <div className="text-slate-400">Neto Efectivo:</div>
                                <div className="text-right font-mono text-emerald-400">${res.data.summary?.final?.cash?.toFixed(2) || '0.00'}</div>
                                <div className="text-slate-400">Transferencia:</div>
                                <div className="text-right font-mono text-blue-400">${res.data.summary?.final?.transfer?.toFixed(2) || '0.00'}</div>
                            </div>
                            <p className="pt-2 border-t border-white/10">
                                Salario de esta sesión (5%): <span className="text-violet-400 font-mono">${res.data.wage?.toFixed(2)}</span>
                            </p>
                            {(res.data.accumulated?.total_pending_wage || totalPendingWage) > res.data.wage && (
                                <p className="text-xs text-amber-400">
                                    Total acumulado pendiente: <span className="font-mono font-bold">${(res.data.accumulated?.total_pending_wage || totalPendingWage).toFixed(2)}</span>
                                    {res.data.accumulated?.pending_sessions_count > 1 && (
                                        <span className="ml-1">({res.data.accumulated.pending_sessions_count} sesiones)</span>
                                    )}
                                </p>
                            )}
                            {requestWagePayment && <p className="text-emerald-400 text-xs">✓ Solicitud de pago enviada</p>}
                            <p className="text-xs text-muted-foreground mt-2">Recibirás una notificación cuando sea aprobada.</p>
                        </div>
                    ),
                    type: 'success',
                    onClose: () => window.location.reload()
                });
            } else {
                // Mensaje para admin/dueño que cierra sesión
                setAlertModal({
                    isOpen: true,
                    title: 'Sesión cerrada exitosamente',
                    message: (
                        <div className="space-y-2">
                            <p>Resumen del turno:</p>
                            <div className="grid grid-cols-2 gap-2 text-sm">
                                <div className="text-slate-400">Ventas:</div>
                                <div className="text-right font-mono">${res.data.summary?.sales?.total?.toFixed(2) || '0.00'}</div>
                                <div className="text-slate-400">Gastos:</div>
                                <div className="text-right font-mono text-rose-400">-${res.data.summary?.expenses?.total?.toFixed(2) || '0.00'}</div>
                                <div className="text-slate-400">Neto Efectivo:</div>
                                <div className="text-right font-mono text-emerald-400">${res.data.summary?.final?.cash?.toFixed(2) || '0.00'}</div>
                                <div className="text-slate-400">Transferencia:</div>
                                <div className="text-right font-mono text-blue-400">${res.data.summary?.final?.transfer?.toFixed(2) || '0.00'}</div>
                            </div>
                            <p className="pt-2 border-t border-white/10">Salario del vendedor (5%): <span className="text-violet-400 font-mono">${res.data.wage?.toFixed(2)}</span></p>
                            {/* SES-02/03: cómo quedó liquidado el salario en el cierre */}
                            {res.data.wage_settlement?.requested && (
                                res.data.wage_settlement.deferred > 0 ? (
                                    <p className="text-amber-400 text-sm">
                                        ⏳ Diferido a caja central: <span className="font-mono font-bold">${res.data.wage_settlement.deferred.toFixed(2)}</span> (queda pendiente de pago)
                                    </p>
                                ) : res.data.wage_settlement.settled > 0 ? (
                                    <p className="text-emerald-400 text-sm">
                                        ✓ Salario liquidado del turno: <span className="font-mono font-bold">${res.data.wage_settlement.settled.toFixed(2)}</span>
                                        {' '}— Efectivo entregado: <span className="font-mono">${res.data.wage_settlement.cash_delivered.toFixed(2)}</span>
                                    </p>
                                ) : null
                            )}
                            {/* QA-T19: resultado del arqueo (contado vs calculado) */}
                            {res.data.arqueo && res.data.arqueo.difference !== null && (
                                <p className={`pt-2 border-t border-white/10 text-sm ${Math.abs(res.data.arqueo.difference) < 0.01 ? 'text-emerald-400' : 'text-amber-400'}`}>
                                    Arqueo: contado <span className="font-mono">${res.data.arqueo.declared_cash.toFixed(2)}</span> vs calculado <span className="font-mono">${res.data.arqueo.calculated_cash.toFixed(2)}</span>
                                    {' '}— {Math.abs(res.data.arqueo.difference) < 0.01 ? 'cuadra' : `descuadre ${res.data.arqueo.difference > 0 ? '+' : ''}$${res.data.arqueo.difference.toFixed(2)}`}
                                </p>
                            )}
                        </div>
                    ),
                    type: 'success',
                    onClose: () => window.location.reload()
                });
            }
        } catch (e) {
            setAlertModal({
                isOpen: true,
                title: 'Error',
                message: isSeller ? "Error al enviar sesión" : "Error al cerrar sesion",
                type: 'danger'
            });
        }
    };

    const checkBeforeCloseSession = () => {
        // Verificar si hay items en el carrito
        if (cart.length > 0) {
            setShowCartConfirm(true);
            return false;
        }

        // Verificar si hay ventas guardadas
        if (savedSales.length > 0) {
            setShowSavedConfirm(true);
            return false;
        }

        // Si llegamos aquí, no hay nada pendiente
        return true;
    };

    const handleCartConfirm = (shouldPay) => {
        if (shouldPay) {
            // Volver al POS para cobrar
            setShowCartConfirm(false);
        } else {
            // Borrar carrito y verificar ventas guardadas
            setCart([]);
            setShowCartConfirm(false);
            // Verificar si hay ventas guardadas después de borrar carrito
            setTimeout(() => {
                if (savedSales.length > 0) {
                    setShowSavedConfirm(true);
                } else {
                    // No hay nada pendiente, mostrar modal de cierre
                    fetchMetricsDirect();
                }
            }, 100);
        }
    };

    const handleSavedConfirm = (shouldPay) => {
        if (shouldPay) {
            // Volver al POS para cobrar las ventas guardadas
            setShowSavedConfirm(false);
        } else {
            // Eliminar ventas guardadas
            setSavedSales([]);
            setShowSavedConfirm(false);
            // Mostrar modal de cierre
            fetchMetricsDirect();
        }
    };

    const fetchMetricsDirect = async () => {
        setClosingSessionLoading(true);
        try {
            if (!navigator.onLine) {
                // Modo Offline puro: Calcular métricas directamente de IndexedDB + ventas locales en memoria
                const offlinePending = await getPendingSales();
                
                // Unificar ventas offline pendientes y las cobradas en la sesión activa
                const allSales = [...offlinePending];
                const seenIds = new Set(allSales.map(s => s.local_id || s.id));
                recentSales.forEach(s => {
                    if (!seenIds.has(s.id)) {
                        allSales.push({
                            id: s.id,
                            total: s.total,
                            cash_amount: s.cashAmount || (s.method === 'cash' ? s.total : 0),
                            transfer_amount: s.transferAmount || (s.method === 'transfer' ? s.total : 0),
                            items: s.items || []
                        });
                    }
                });

                const totalSales = allSales.reduce((acc, s) => acc + (Number(s.total) || 0), 0);
                const cashSales = allSales.reduce((acc, s) => acc + (Number(s.cash_amount || s.cashAmount) || (s.payment_method === 'cash' || s.method === 'cash' ? Number(s.total) : 0)), 0);
                const transferSales = allSales.reduce((acc, s) => acc + (Number(s.transfer_amount || s.transferAmount) || (s.payment_method === 'transfer' || s.method === 'transfer' ? Number(s.total) : 0)), 0);
                
                let totalCost = 0;
                allSales.forEach(s => {
                    (s.items || []).forEach(it => {
                        totalCost += (Number(it.cost || it.cost_mn || it.cost_price) || 0) * (Number(it.quantity || it.qty) || 1);
                    });
                });

                // QA-T9 (2026-12-01): los gastos locales del POS guardan el método en
                // `payment_method` (snake_case), no en `paymentMethod`/`method`. Antes el
                // filtro no los reconocía: un gasto por TRANSFERENCIA caía en el `|| !e.method`
                // y se restaba del EFECTIVO, y un gasto MIXTO se restaba entero del efectivo.
                const expMethod = (e) => String(e.payment_method || e.paymentMethod || e.method || 'cash').toLowerCase();
                const cashExpenses = expenses.filter(e => expMethod(e) !== 'transfer')
                    .reduce((acc, e) => acc + (expMethod(e) === 'mixed'
                        ? (Number(e.amount_cash) || 0)
                        : (Number(e.amount) || 0)), 0);
                const transferExpenses = expenses.filter(e => expMethod(e) !== 'cash')
                    .reduce((acc, e) => acc + (expMethod(e) === 'mixed'
                        ? (Number(e.amount_transfer) || 0)
                        : (Number(e.amount) || 0)), 0);
                const totalExpenses = cashExpenses + transferExpenses;

                const profit = Math.max(0, totalSales - totalCost);
                const wage = computeWageLocal({ inventoryId: currentInventory, salesTotal: totalSales });
                const finalCash = cashSales - cashExpenses;
                const finalTransfer = transferSales - transferExpenses;

                setSessionMetrics({
                    isOpen: true,
                    current: {
                        sales: {
                            total: totalSales,
                            cash: cashSales,
                            transfer: transferSales,
                            other: 0
                        },
                        cost: { total: totalCost },
                        expenses: {
                            total: totalExpenses,
                            cash: cashExpenses,
                            transfer: transferExpenses
                        },
                        profit,
                        wage
                    },
                    final: {
                        cash: finalCash,
                        transfer: finalTransfer,
                        total: finalCash + finalTransfer
                    },
                    accumulated: {
                        current_session_wage: wage,
                        previous_sessions_wage: 0,
                        total_pending_wage: wage,
                        pending_sessions_count: 1
                    }
                });
                setShowClose(true);
                return;
            }

            // Conexión activa: Consultar backend central
            try {
                const res = await api.get('/sessions/metrics', { timeout: 10000 });
                setSessionMetrics(res.data);
                setShowClose(true);
            } catch (e) {
                console.error('Error fetching metrics from backend, using local fallback:', e);
                // Fallback local en caso de error de red con el backend
                const offlinePending = await getPendingSales();
                const totalSales = offlinePending.reduce((acc, s) => acc + (Number(s.total) || 0), 0) + recentSales.reduce((acc, s) => acc + (Number(s.total) || 0), 0);
                const cashSales = offlinePending.reduce((acc, s) => acc + (Number(s.cash_amount) || 0), 0) + recentSales.reduce((acc, s) => acc + (Number(s.cashAmount) || 0), 0);
                const transferSales = offlinePending.reduce((acc, s) => acc + (Number(s.transfer_amount) || 0), 0) + recentSales.reduce((acc, s) => acc + (Number(s.transferAmount) || 0), 0);
                
                const finalCash = cashSales;
                const finalTransfer = transferSales;
                const profit = totalSales;
                const wage = computeWageLocal({ inventoryId: currentInventory, salesTotal: totalSales });

                setSessionMetrics({
                    isOpen: true,
                    current: {
                        sales: { total: totalSales, cash: cashSales, transfer: transferSales, other: 0 },
                        cost: { total: 0 },
                        expenses: { total: 0, cash: 0, transfer: 0 },
                        profit,
                        wage
                    },
                    final: { cash: finalCash, transfer: finalTransfer, total: finalCash + finalTransfer },
                    accumulated: { current_session_wage: wage, previous_sessions_wage: 0, total_pending_wage: wage, pending_sessions_count: 1 }
                });
                setShowClose(true);
            }
        } finally {
            setClosingSessionLoading(false);
        }
    };

    const fetchMetrics = async () => {
        // Verificar si hay items pendientes antes de mostrar el modal
        if (!checkBeforeCloseSession()) {
            return; // No mostrar el modal, se mostrarán los confirm
        }

        await fetchMetricsDirect();
    };

    return (
        <SessionGuard>
            <div className="h-[calc(100vh-6rem)] sm:h-[calc(100vh-8rem)] w-full flex flex-col bg-background text-foreground font-sans overflow-hidden rounded-2xl border border-border/50">

                {/* Aviso de medianoche (kanb-j): la sesión abierta se envía a revisión a las 00:00 */}
                <MidnightSessionBanner />

                {/* Editing Session Banner */}
                {editingSession && (
                    <motion.div
                        initial={{ opacity: 0, y: -20 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="bg-gradient-to-r from-cyan-500/20 to-blue-500/20 border-b border-cyan-500/30 px-4 py-2 flex items-center justify-between"
                    >
                        <div className="flex items-center gap-3">
                            <RotateCcw className="w-4 h-4 text-cyan-400" />
                            <span className="text-sm">
                                <strong>Editando sesión #{editingSession.sale_id}</strong> • {editingSession.inventory} • {editingSession.seller}
                            </span>
                        </div>
                        <button
                            onClick={() => {
                                setEditingSession(null);
                                clearCart();
                            }}
                            className="text-xs px-3 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-400 transition-colors"
                        >
                            Terminar edición
                        </button>
                    </motion.div>
                )}

                {/* --- CONTENT AREA --- */}
                <div className="flex flex-1 min-h-0 flex-col lg:flex-row">

                    {/* LEFT COLUMN: Cart - Full width on mobile, 60% on desktop */}
                    <div className="w-full lg:w-[60%] flex flex-col min-h-0 h-full border-b lg:border-b-0 lg:border-r border-border/50 bg-gradient-to-br from-background via-background to-card/30 relative">

                        {/* Search Bar Premium - Componente Modular */}
                        <div className="h-12 sm:h-16 flex-none px-2 sm:px-4 flex items-center gap-2 sm:gap-4 border-b border-border/50 bg-card/30 backdrop-blur-sm relative z-30">
                            <div className="relative flex-1 min-w-0">
                                <SearchBar
                                    ref={inputRef}
                                    value={search}
                                    onChange={setSearch}
                                    onSearch={useCallback((query, isNumber) => {
                                        if (query.length >= 1) {
                                            performSearch(query);
                                        } else {
                                            setSearchResults([]);
                                        }
                                    }, [performSearch])}
                                    onSelect={handleSelectProduct}
                                    results={searchResults}
                                    loading={loadingProduct}
                                    placeholder="Buscar producto..."
                                    variant="large"
                                    showDropdown={true}
                                    autoFocus={true}
                                    renderResult={(product, index) => {
                                        const stock = product.inventory?.[currentInventory] || 0;
                                        return (
                                            <motion.div
                                                key={generateSafeKey('prod-result', product, index)}
                                                initial={{ opacity: 0, x: -10 }}
                                                animate={{ opacity: 1, x: 0 }}
                                                transition={{ delay: index * 0.03 }}
                                                className="w-full flex items-center gap-3 p-3 rounded-lg bg-slate-800/80 hover:bg-cyan-950/50 border border-slate-700 hover:border-cyan-500/40 transition-all text-left group"
                                            >
                                                <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-cyan-500/20 to-blue-500/20 flex items-center justify-center border border-cyan-500/30 shrink-0">
                                                    <Package2 className="w-5 h-5 text-cyan-400" />
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="font-semibold text-foreground text-sm truncate group-hover:text-cyan-400 transition-colors">
                                                        {product.name}
                                                    </div>
                                                    <div className="text-xs text-muted-foreground flex items-center gap-2">
                                                        <span>{product.code || 'S/C'}</span>
                                                        <span className="w-1 h-1 rounded-full bg-muted-foreground/50"></span>
                                                        <span className={stock <= 0 ? "text-amber-400 font-medium" : "text-emerald-400 font-medium"}>
                                                            Stock: {stock} {stock <= 0 && '(Venta contingencia)'}
                                                        </span>
                                                    </div>
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <div className="font-bold text-foreground text-sm font-mono">
                                                        ${product.sale_price_manual?.toFixed(2) || '0.00'}
                                                    </div>
                                                    <div className="text-[10px] text-muted-foreground">MN</div>
                                                </div>
                                            </motion.div>
                                        );
                                    }}
                                />
                            </div>

                        </div>

                        {/* Cart List Premium - Hidden on mobile when viewing tickets */}
                        <div className={cn(
                            "flex-1 min-h-0 overflow-y-auto p-2 sm:p-3 scrollbar-thin relative z-0 pb-24 lg:pb-0",
                            mobileView !== 'cart' && "hidden lg:block"
                        )}>
                            {cart.length > 0 ? (
                                <div className="space-y-2" style={{ position: 'relative', zIndex: 0 }}>
                                    <AnimatePresence mode="popLayout">
                                        {cart.map((item, index) => (
                                            <motion.div
                                                key={generateSafeKey('cart-item', item, index)}
                                                initial={{ opacity: 0, y: -10, scale: 0.95 }}
                                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                                exit={{ opacity: 0, x: -100, scale: 0.9 }}
                                                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                                                className="group relative p-2 sm:p-3 rounded-xl bg-slate-800 border border-slate-700 hover:border-cyan-500/30 hover:bg-slate-700 transition-all"
                                            >
                                                <div className="flex items-center gap-2 sm:gap-3">
                                                    {/* Quantity Controls */}
                                                    <div className="flex items-center gap-1 bg-secondary/50 rounded-lg p-1 border border-white/5">
                                                        <button
                                                            onClick={() => updateQuantity(item.id, item.quantity - 1)}
                                                            className="w-9 h-9 sm:w-7 sm:h-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-white hover:bg-white/10 transition-all min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0"
                                                        >
                                                            <Minus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                                        </button>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            value={item.quantity}
                                                            onChange={(e) => {
                                                                const val = parseInt(e.target.value);
                                                                if (val > 0) updateQuantity(item.id, val);
                                                            }}
                                                            onBlur={(e) => {
                                                                const val = parseInt(e.target.value);
                                                                if (!val || val < 1) updateQuantity(item.id, 1);
                                                            }}
                                                            className="w-10 text-center font-bold tabular-nums bg-transparent border-none outline-none text-foreground text-base sm:text-sm"
                                                        />
                                                        <button
                                                            onClick={() => updateQuantity(item.id, item.quantity + 1)}
                                                            className="w-9 h-9 sm:w-7 sm:h-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-white hover:bg-white/10 transition-all min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0"
                                                        >
                                                            <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                                        </button>
                                                    </div>

                                                    {/* Product Info */}
                                                    <div className="flex-1 min-w-0">
                                                        <h4 className="font-semibold text-foreground truncate text-sm leading-tight">{item.name}</h4>
                                                    </div>

                                                    {/* Prices (QA-07: bruto, descuento por producto y neto) */}
                                                    <div className="text-right">
                                                        {(() => {
                                                            const gross = (item.sale_price_manual || 0) * (item.quantity || 0);
                                                            const disc = Math.min(Math.max(0, Number(item.discount) || 0), gross);
                                                            return (
                                                                <>
                                                                    <div className="font-bold text-emerald-400 font-mono">${(gross - disc).toFixed(2)}</div>
                                                                    {disc > 0 && (
                                                                        <div className="text-[11px] text-amber-400 line-through font-mono">${gross.toFixed(2)}</div>
                                                                    )}
                                                                    {canDiscount && (
                                                                        <input
                                                                            type="number"
                                                                            min="0"
                                                                            step="any"
                                                                            value={item.discount || ''}
                                                                            placeholder="Desc $"
                                                                            title="Descuento en pesos para este producto"
                                                                            onChange={(e) => {
                                                                                const val = Math.max(0, Number(e.target.value) || 0);
                                                                                setCart(prev => prev.map(x => x.id === item.id ? { ...x, discount: val } : x));
                                                                            }}
                                                                            className="mt-1 w-20 text-right text-xs px-1.5 py-0.5 rounded bg-slate-900/70 border border-slate-600 text-amber-300 focus:outline-none focus:border-amber-400"
                                                                        />
                                                                    )}
                                                                    <div className="text-xs text-slate-500">
                                                                        {(item.inventory?.[currentInventory] || 0) - item.quantity} en stock
                                                                    </div>
                                                                </>
                                                            );
                                                        })()}
                                                    </div>

                                                    {/* Delete Button */}
                                                    <button
                                                        onClick={() => removeFromCart(item.id)}
                                                        className="p-2 rounded-lg text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition-all"
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </motion.div>
                                        ))}
                                    </AnimatePresence>
                                </div>
                            ) : (
                                <div className="h-full flex flex-col items-center justify-center text-muted-foreground/40">
                                    <motion.div
                                        initial={{ scale: 0.8, opacity: 0 }}
                                        animate={{ scale: 1, opacity: 1 }}
                                        className="w-20 h-20 rounded-xl bg-gradient-to-br from-cyan-500/10 to-blue-500/10 border border-cyan-500/20 flex items-center justify-center mb-3"
                                    >
                                        <ShoppingCart className="w-8 h-8 text-cyan-500/50" />
                                    </motion.div>
                                    <p className="text-base font-medium">Carrito vacío</p>
                                    <p className="text-xs">Escanea un producto para comenzar</p>
                                </div>
                            )}
                        </div>

                        {/* Mobile View Tabs - Only visible on mobile */}
                        <div className="lg:hidden fixed bottom-[72px] left-0 right-0 z-50 h-11 flex-none bg-card/95 backdrop-blur-xl border-y border-border/50 flex shadow-[0_-6px_20px_rgba(0,0,0,0.25)]">
                            <button
                                onClick={() => setMobileView('cart')}
                                className={cn(
                                    "flex-1 flex items-center justify-center gap-1.5 text-xs font-medium transition-all",
                                    mobileView === 'cart'
                                        ? "bg-cyan-500/10 text-cyan-400 border-b-2 border-cyan-500"
                                        : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                <ShoppingCart className="w-3.5 h-3.5" />
                                Carrito {cart.length > 0 && <span className="bg-cyan-500 text-white text-[10px] px-1.5 py-0 rounded-full">{cart.length}</span>}
                            </button>
                            <button
                                onClick={() => setMobileView('tickets')}
                                className={cn(
                                    "flex-1 flex items-center justify-center gap-1.5 text-xs font-medium transition-all",
                                    mobileView === 'tickets'
                                        ? "bg-violet-500/10 text-violet-400 border-b-2 border-violet-500"
                                        : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                <History className="w-3.5 h-3.5" />
                                Tickets {(recentSales.length + savedSales.length + expenses.length + currencyPurchases.length + injections.length) > 0 && <span className="bg-violet-500 text-white text-[10px] px-1.5 py-0 rounded-full">{recentSales.length + savedSales.length + expenses.length + currencyPurchases.length + injections.length}</span>}
                            </button>
                        </div>

                        {/* Footer Premium - Fixed Bottom Bar on Mobile */}
                        <div className="sticky bottom-0 lg:static min-h-[72px] lg:min-h-[80px] flex-none bg-card/95 lg:bg-card/80 backdrop-blur-xl border-t border-border/50 px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-3 z-40 lg:z-auto pb-safe">
                            {/* Total Display */}
                            <div className="flex flex-col justify-center">
                                <div className="text-[10px] sm:text-xs text-muted-foreground uppercase tracking-wider font-semibold mb-0.5">
                                    Total {(itemDiscountTotal + (globalDiscount || 0)) > 0 && <span className="text-amber-400">(desc. ${(itemDiscountTotal + (globalDiscount || 0)).toFixed(2)})</span>}
                                </div>
                                <div className="flex items-baseline gap-1">
                                    <span className="text-base sm:text-xl text-emerald-500 font-medium">$</span>
                                    <span className="text-xl sm:text-4xl font-black text-foreground tracking-tight tabular-nums">{total.toFixed(2)}</span>
                                </div>
                                {canDiscount && cart.length > 0 && (
                                    <div className="mt-1 flex items-center gap-1">
                                        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Desc. total</span>
                                        <input
                                            type="number"
                                            min="0"
                                            step="any"
                                            value={globalDiscount || ''}
                                            placeholder="0"
                                            title="Descuento sobre el total del ticket"
                                            onChange={(e) => setGlobalDiscount(e.target.value)}
                                            className="w-20 text-right text-xs px-1.5 py-0.5 rounded bg-slate-900/70 border border-slate-600 text-amber-300 focus:outline-none focus:border-amber-400"
                                        />
                                    </div>
                                )}
                            </div>

                            {/* Action Buttons */}
                                                        <div className="min-w-0 flex flex-wrap items-center justify-end gap-2 sm:gap-3">
                                {/* Save Button */}
                                <button
                                    onClick={handleSaveSale}
                                    disabled={cart.length === 0}
                                    className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2.5 sm:px-4 sm:py-3 rounded-xl bg-secondary/50 border border-white/5 text-muted-foreground hover:text-foreground hover:bg-secondary hover:border-white/10 transition-all justify-center disabled:opacity-50 disabled:cursor-not-allowed"
                                    aria-label="Guardar venta"
                                >
                                    <Save className="w-5 h-5 sm:w-4 sm:h-4" />
                                    <span className="text-xs sm:text-sm font-semibold hidden sm:inline">Guardar</span>
                                </button>

                                {/* Checkout Button */}
                                <button
                                    onClick={handleCheckoutClick}
                                    disabled={cart.length === 0 || checkoutProcessing}
                                    className="flex min-w-0 flex-wrap items-center justify-center gap-2 px-4 py-2.5 sm:px-6 sm:py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 text-white font-semibold shadow-lg shadow-cyan-500/25 hover:shadow-cyan-500/40 hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {checkoutProcessing ? (
                                        <Loader2 className="animate-spin w-5 h-5 sm:w-4 sm:h-4" />
                                    ) : (
                                        <Banknote className="w-5 h-5 sm:w-4 sm:h-4" />
                                    )}
                                    <span className="text-sm sm:text-base whitespace-nowrap">Cobrar</span>
                                    <ArrowRight className="w-4 h-4 hidden sm:block" />
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* RIGHT COLUMN: Sidebar - Full width on mobile when viewing tickets, 40% on desktop */}
                    <div className={cn(
                        "flex-col min-h-0 h-full bg-card/30 [@media(max-height:560px)]:overflow-y-auto",
                        mobileView === 'tickets' ? "flex lg:hidden w-full" : "hidden lg:flex lg:w-[40%]"
                    )}>

                        {/* Session Info */}
                        <div className="min-h-14 flex-none px-3 py-2 border-b border-border/50 flex flex-wrap items-center justify-between gap-2 bg-card/50">
                                                    <div className="min-w-0 flex flex-wrap items-center gap-2">
                                                        <History className="w-4 h-4 shrink-0 text-muted-foreground" />
                                                        <span className="text-sm font-semibold text-muted-foreground">Tickets y ventas del turno</span>
                                                        {(initialCash > 0 || injectionTotal > 0) && (
                                                            <span
                                                                className="max-w-full px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-bold font-mono"
                                                                title="Fondo de apertura + inyecciones del turno"
                                                            >
                                                                Fondo: ${(initialCash + injectionTotal).toFixed(2)}
                                                            </span>
                                                        )}
                                                    </div>
                            <button
                                onClick={fetchMetrics}
                                disabled={closingSessionLoading}
                                className={cn(
                                    "flex shrink-0 items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all active:scale-95 disabled:opacity-50",
                                    isSeller
                                        ? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20"
                                        : "bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500/20"
                                )}
                            >
                                {closingSessionLoading ? (
                                    <>
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                        <span>Calculando...</span>
                                    </>
                                ) : (
                                    <>
                                        <LogOut className="w-3 h-3" />
                                        <span>{isSeller ? 'Enviar Sesión' : 'Cerrar Sesión'}</span>
                                    </>
                                )}
                            </button>
                        </div>

                        {/* Recent Sales List */}
                        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2 pb-24 lg:pb-3">
                            {/* Ventas Guardadas (Pendientes) */}
                            <AnimatePresence>
                                {savedSales.map((sale, index) => (
                                    <motion.div
                                        key={generateSafeKey('saved-sale', sale, index)}
                                        initial={{ opacity: 0, x: 20 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        exit={{ opacity: 0, x: -20 }}
                                        transition={{ delay: index * 0.05 }}
                                        className="p-3 rounded-xl bg-amber-500/5 border border-amber-500/20 hover:border-amber-500/40 transition-all group"
                                    >
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/30 flex items-center justify-center">
                                                    <Save className="w-4 h-4 text-amber-400" />
                                                </div>
                                                <div>
                                                    <div className="font-semibold text-foreground text-sm flex items-center gap-2">
                                                        <span>{sale.name || `Ticket #${sale.id}`}</span>
                                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/20 text-amber-400">EN ESPERA</span>
                                                    </div>
                                                    <div className="text-xs text-muted-foreground">{sale.time} • {sale.items?.length || 0} producto(s)</div>
                                                </div>
                                            </div>
                                            <div className="font-bold font-mono text-foreground">${sale.total?.toFixed(2)}</div>
                                        </div>
                                        <div className="flex gap-2 mt-2">
                                            <button
                                                onClick={() => handleEditSavedSale(sale)}
                                                className="flex-1 py-1.5 rounded-lg bg-cyan-500/20 text-cyan-400 text-xs font-semibold hover:bg-cyan-500/30 transition-all flex items-center justify-center gap-1"
                                            >
                                                <Edit className="w-3 h-3" /> Editar
                                            </button>
                                            <button
                                                onClick={() => handleDeleteSavedSale(sale.id)}
                                                className="px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-400 text-xs font-semibold hover:bg-rose-500/30 transition-all flex items-center justify-center gap-1"
                                            >
                                                <Trash2 className="w-3 h-3" /> Eliminar
                                            </button>
                                        </div>
                                    </motion.div>
                                ))}
                            </AnimatePresence>

                            {/* Inyecciones de Efectivo al Turno */}
                            <AnimatePresence>
                                {injections.map((inj, index) => (
                                    <motion.div
                                        key={generateSafeKey('injection', inj, index)}
                                        initial={{ opacity: 0, x: 20 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        exit={{ opacity: 0, x: -20 }}
                                        transition={{ delay: index * 0.05 }}
                                        className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 hover:border-emerald-500/40 hover:bg-emerald-500/10 transition-all"
                                    >
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center">
                                                    <DollarSign className="w-4 h-4 text-emerald-400" />
                                                </div>
                                                <div>
                                                    <div className="font-semibold text-foreground text-sm flex items-center gap-2">
                                                        <span>{inj.concept || 'Inyección de fondo'}</span>
                                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-400 uppercase">
                                                            Aporte Caja
                                                        </span>
                                                    </div>
                                                    <div className="text-xs text-muted-foreground">
                                                        {inj.created_at ? new Date(inj.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Turno actual'}
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="text-right flex items-center gap-2">
                                                <div>
                                                    <div className="font-bold font-mono text-emerald-400">+${(inj.amount || 0).toFixed(2)}</div>
                                                    <div className="text-[10px] text-muted-foreground font-mono">entrada fondo</div>
                                                </div>
                                                {canDeleteTickets && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); handleDeleteTicket('injection', inj.id, 'Inyección', ); }}
                                                        className="p-1.5 rounded-lg text-muted-foreground/50 hover:text-rose-400 hover:bg-rose-500/10 transition-all"
                                                        title="Eliminar inyección"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </motion.div>
                                ))}
                            </AnimatePresence>

                            {/* Gastos */}
                            <AnimatePresence>
                                {expenses.map((expense, index) => (
                                    <motion.div
                                        key={generateSafeKey('expense', expense, index)}
                                        initial={{ opacity: 0, x: 20 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        exit={{ opacity: 0, x: -20 }}
                                        transition={{ delay: index * 0.05 }}
                                        className="p-3 rounded-xl bg-card/50 border border-border/50 hover:border-rose-500/30 hover:bg-card/80 transition-all"
                                    >
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-lg bg-rose-500/10 border border-rose-500/20 flex items-center justify-center">
                                                    <Receipt className="w-4 h-4 text-rose-500" />
                                                </div>
                                                <div>
                                                    <div className="font-semibold text-foreground text-sm">{expense.name}</div>
                                                    <div className="text-xs text-muted-foreground">
                                                        {expense.time} • {expense.description || 'Gasto registrado'}
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="text-right flex items-center gap-2">
                                                <div className="font-bold font-mono text-rose-400">-${expense.amount?.toFixed(2)}</div>
                                                {canDeleteTickets && expense.id && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); handleDeleteTicket('expense', expense.id, 'Gasto'); }}
                                                        className="p-1.5 rounded-lg text-muted-foreground/50 hover:text-rose-400 hover:bg-rose-500/10 transition-all"
                                                        title="Eliminar gasto"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </motion.div>
                                ))}
                            </AnimatePresence>

                            {/* Compras de Divisas del Turno */}
                            <AnimatePresence>
                                {currencyPurchases.map((cp, index) => (
                                    <motion.div
                                        key={generateSafeKey('currency-purchase', cp, index)}
                                        initial={{ opacity: 0, x: 20 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        exit={{ opacity: 0, x: -20 }}
                                        transition={{ delay: index * 0.05 }}
                                        className="p-3 rounded-xl bg-cyan-500/5 border border-cyan-500/20 hover:border-cyan-500/40 hover:bg-cyan-500/10 transition-all"
                                    >
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center">
                                                    <Coins className="w-4 h-4 text-cyan-400" />
                                                </div>
                                                <div>
                                                    <div className="font-semibold text-foreground text-sm flex items-center gap-2">
                                                        <span>Divisas: {cp.amount_divisas} {cp.currency || 'USD'}</span>
                                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cyan-500/20 text-cyan-400 uppercase">
                                                            {cp.status === 'approved' ? 'Aprobada' : 'Pend. Revisión'}
                                                        </span>
                                                    </div>
                                                    <div className="text-xs text-muted-foreground">
                                                        {cp.time || (cp.date ? new Date(cp.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')} • Costo: ${(cp.cost_per_divisa || 0).toFixed(2)} MN
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="text-right flex items-center gap-2">
                                                <div>
                                                    <div className="font-bold font-mono text-cyan-400">-${(cp.amount_mn || 0).toFixed(2)}</div>
                                                    <div className="text-[10px] text-muted-foreground font-mono">salida caja</div>
                                                </div>
                                                {canDeleteTickets && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); handleDeleteTicket('currency', cp.id, 'Compra de divisas'); }}
                                                        className="p-1.5 rounded-lg text-muted-foreground/50 hover:text-rose-400 hover:bg-rose-500/10 transition-all"
                                                        title="Eliminar compra de divisas"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </motion.div>
                                ))}
                            </AnimatePresence>

                            {/* Ventas Cobradas */}
                            <AnimatePresence>
                                {recentSales.map((sale, index) => (
                                    <motion.div
                                        key={generateSafeKey('recent-sale', sale, index)}
                                        initial={{ opacity: 0, x: 20 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        exit={{ opacity: 0, x: -20 }}
                                        transition={{ delay: index * 0.05 }}
                                        className="p-3 rounded-xl bg-card/50 border border-border/50 hover:border-emerald-500/30 hover:bg-card/80 transition-all cursor-pointer group"
                                    >
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                                                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                                                </div>
                                                <div>
                                                    <div className="font-semibold text-foreground text-sm">Venta #{sale.id}</div>
                                                    <div className="text-xs text-muted-foreground flex items-center gap-2">
                                                        <span>{sale.time}</span>
                                                        <span className="w-1 h-1 rounded-full bg-muted-foreground/50"></span>
                                                        <span className={cn(
                                                            "px-1.5 py-0.5 rounded text-[10px] font-medium uppercase",
                                                            sale.method === 'transfer'
                                                                ? "bg-blue-500/10 text-blue-400"
                                                                : "bg-emerald-500/10 text-emerald-400"
                                                        )}>
                                                            {sale.method === 'transfer' ? 'Transf' : 'Efectivo'}
                                                        </span>
                                                        {/* UI-03: badge ONLINE/OFFLINE según cómo se registró la venta */}
                                                        <span className={cn(
                                                            "px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase",
                                                            sale.is_offline
                                                                ? "bg-amber-500/10 text-amber-400"
                                                                : "bg-emerald-500/10 text-emerald-400"
                                                        )}>
                                                            {sale.is_offline ? 'OFFLINE' : 'ONLINE'}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="font-bold font-mono text-foreground">${sale.total?.toFixed(2)}</div>
                                        </div>
                                        <div className="flex gap-2 mt-2">
                                            <button
                                                onClick={() => handleGenerateSaleQR(sale)}
                                                className="px-2.5 py-1.5 rounded-lg bg-pink-500/20 text-pink-400 text-xs font-semibold hover:bg-pink-500/30 transition-all flex items-center justify-center gap-1"
                                                title="Generar QR de esta venta para sincronizar al Admin"
                                            >
                                                <QrCode className="w-3 h-3" /> QR
                                            </button>
                                            <button
                                                onClick={() => handleEditSale(sale)}
                                                className="flex-1 py-1.5 rounded-lg bg-cyan-500/20 text-cyan-400 text-xs font-semibold hover:bg-cyan-500/30 transition-all flex items-center justify-center gap-1"
                                            >
                                                <Edit className="w-3 h-3" /> Editar
                                            </button>
                                            <button
                                                onClick={() => handleDeleteSale(sale.id)}
                                                className="px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-400 text-xs font-semibold hover:bg-rose-500/30 transition-all flex items-center justify-center gap-1"
                                            >
                                                <Trash2 className="w-3 h-3" /> Borrar
                                            </button>
                                        </div>
                                    </motion.div>
                                ))}
                            </AnimatePresence>

                            {recentSales.length === 0 && savedSales.length === 0 && expenses.length === 0 && currencyPurchases.length === 0 && injections.length === 0 && (
                                <div className="h-full flex flex-col items-center justify-center text-muted-foreground/40 py-8">
                                    <History className="w-10 h-10 mb-2 opacity-50" />
                                    <p className="text-sm">Sin movimientos en este turno</p>
                                </div>
                            )}
                        </div>

                        {/* Quick Actions */}
                        {/* 2 columnas: el panel es angosto; 4 chips por fila desbordaban el texto.
                            min-w-0 + truncate evitan que el contenido se salga del boton. */}
                        <div className="flex-none p-3 border-t border-border/50 bg-card/50">
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    onClick={() => setShowExpense(true)}
                                    className="flex min-w-0 items-center gap-2 px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-500 hover:bg-amber-500/20 transition-all group"
                                >
                                    <div className="w-8 h-8 shrink-0 rounded-lg bg-amber-500/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                                        <Receipt className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0 text-left">
                                        <div className="truncate font-semibold text-sm leading-tight">Gastos</div>
                                        <div className="truncate text-[10px] leading-tight text-amber-400/70">Registrar</div>
                                    </div>
                                </button>

                                <button
                                    onClick={() => setShowInjection(true)}
                                    className="flex min-w-0 items-center gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 hover:bg-emerald-500/20 transition-all group"
                                >
                                    <div className="w-8 h-8 shrink-0 rounded-lg bg-emerald-500/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                                        <PlusCircle className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0 text-left">
                                        <div className="truncate font-semibold text-sm leading-tight">Inyectar</div>
                                        <div className="truncate text-[10px] leading-tight text-emerald-400/70">Efectivo</div>
                                    </div>
                                </button>

                                <button
                                    onClick={() => setShowReturn(true)}
                                    className="flex min-w-0 items-center gap-2 px-2.5 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 hover:bg-rose-500/20 transition-all group"
                                >
                                    <div className="w-8 h-8 shrink-0 rounded-lg bg-rose-500/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                                        <RotateCcw className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0 text-left">
                                        <div className="truncate font-semibold text-sm leading-tight">Devolución</div>
                                        <div className="truncate text-[10px] leading-tight text-rose-400/70">Procesar</div>
                                    </div>
                                </button>

                                <button
                                    onClick={() => setShowCurrency(true)}
                                    className="flex min-w-0 items-center gap-2 px-2.5 py-1.5 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-500 hover:bg-cyan-500/20 transition-all group"
                                >
                                    <div className="w-8 h-8 shrink-0 rounded-lg bg-cyan-500/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                                        <Coins className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0 text-left">
                                        <div className="truncate font-semibold text-sm leading-tight">Divisas</div>
                                        <div className="truncate text-[10px] leading-tight text-cyan-400/70">Compra</div>
                                    </div>
                                </button>

                                {canDeleteTickets && (
                                    <button
                                        onClick={() => { setShowWagePanel(true); setPendingWageCount(0); }}
                                        className="relative col-span-2 flex min-w-0 items-center gap-2 px-2.5 py-1.5 rounded-xl bg-violet-500/10 border border-violet-500/20 text-violet-400 hover:bg-violet-500/20 transition-all group"
                                    >
                                        <div className="w-8 h-8 shrink-0 rounded-lg bg-violet-500/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                                            <Wallet className="w-4 h-4" />
                                        </div>
                                        <div className="min-w-0 text-left">
                                            <div className="truncate font-semibold text-sm leading-tight">Salarios</div>
                                            <div className="truncate text-[10px] leading-tight text-violet-400/70">Solicitudes</div>
                                        </div>
                                        {pendingWageCount > 0 && (
                                            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center animate-pulse">
                                                {pendingWageCount}
                                            </span>
                                        )}
                                    </button>
                                )}

                                {canDeleteTickets && pendingSessionReviewCount > 0 && (
                                    <button
                                        onClick={() => window.location.assign('/historial/ventas?status=pending_review')}
                                        className="relative col-span-2 flex min-w-0 items-center gap-2 px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 hover:bg-amber-500/20 transition-all group"
                                        title="Ver sesiones de venta pendientes de revisión de administradores"
                                    >
                                        <div className="w-8 h-8 shrink-0 rounded-lg bg-amber-500/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                                            <Receipt className="w-4 h-4" />
                                        </div>
                                        <div className="min-w-0 text-left">
                                            <div className="truncate font-semibold text-sm leading-tight">Auditoría</div>
                                            <div className="truncate text-[10px] leading-tight text-amber-400/70">En Revisión</div>
                                        </div>
                                        <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-black text-[10px] font-extrabold flex items-center justify-center animate-bounce">
                                            {pendingSessionReviewCount}
                                        </span>
                                    </button>
                                )}
                            </div>
                            <div className="mt-2 flex items-center justify-center gap-1.5 text-[10px] text-rose-400/80">
                                <Info className="w-3 h-3 shrink-0" />
                                <span>La devolución descuenta del efectivo del turno</span>
                            </div>
                        </div>

                        {/* EXCEL-12: progreso de bonus. Vive dentro de la columna derecha
                            (no al final del layout) para que nunca se estire a todo el ancho
                            ni se monte encima de las tarjetas de acciones. */}
                        <div className="flex-none px-3 pb-2 [@media(max-height:560px)]:hidden">
                            <BonusProgress status={bonusStatus} />
                        </div>
                    </div>
                </div>

                {/* Modals */}
                <AnimatePresence>
                    {showExpense && (
                        <ExpenseModal
                            key="expense-modal"
                            onClose={() => setShowExpense(false)}
                            onSave={async (data) => {
                                try {
                                    const res = await api.post('/expenses', data);
                                    // Agregar el gasto a la lista local
                                    const newExpense = {
                                        id: `exp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                                        type: 'expense',
                                        name: data.type,
                                        amount: data.amount,
                                        description: data.description,
                                        payment_method: data.payment_method,
                                        amount_cash: data.amount_cash,
                                        amount_transfer: data.amount_transfer,
                                        time: new Date().toLocaleTimeString(),
                                        isExpense: true
                                    };
                                    setExpenses(prev => [newExpense, ...prev]);
                                    setShowExpense(false);
                                } catch (e) {
                                    // QA FIX (EXP-04): el fallback offline es SOLO para errores de
                                    // red. Un 4xx del server (monto inválido, etc.) no debe guardarse
                                    // en IndexedDB para "sincronizar después" — se informa y listo.
                                    if (e.response) {
                                        setAlertModal({
                                            isOpen: true,
                                            title: 'Error',
                                            message: e.response?.data?.error || 'Error al registrar el gasto',
                                            type: 'danger'
                                        });
                                        return;
                                    }
                                    // EXP-01: fallback offline — guardar en IndexedDB y sincronizar después
                                    try {
                                        const record = await savePendingExpense({
                                            type: data.type,
                                            amount: data.amount,
                                            description: data.description,
                                            payment_method: data.payment_method || 'cash',
                                            amount_cash: data.amount_cash,
                                            amount_transfer: data.amount_transfer
                                        });
                                        const newExpense = {
                                            id: record.local_id,
                                            type: 'expense',
                                            name: data.type,
                                            amount: data.amount,
                                            description: data.description,
                                            payment_method: data.payment_method,
                                            amount_cash: data.amount_cash,
                                            amount_transfer: data.amount_transfer,
                                            time: new Date().toLocaleTimeString(),
                                            isExpense: true,
                                            isOffline: true
                                        };
                                        setExpenses(prev => [newExpense, ...prev]);
                                        setShowExpense(false);
                                        setAlertModal({
                                            isOpen: true,
                                            title: 'Guardado offline',
                                            message: 'El gasto se guardó localmente y se sincronizará automáticamente cuando haya conexión.',
                                            type: 'info'
                                        });
                                    } catch (offlineErr) {
                                        setAlertModal({
                                            isOpen: true,
                                            title: 'Error',
                                            message: "Error al registrar el gasto",
                                            type: 'danger'
                                        });
                                    }
                                }
                            }}
                        />
                    )}
                    {showInjection && (
                        <InjectionModal
                            key="injection-modal"
                            onClose={() => setShowInjection(false)}
                            onSave={async (data) => {
                                try {
                                    if (navigator.onLine) {
                                        await api.post('/sessions/inject-cash', data);
                                        // Refrescar total e inyecciones del turno
                                        api.get('/sessions/injections', { timeout: 10000 }).then(r2 => {
                                            if (r2.data.success) {
                                                setInjectionTotal(r2.data.total || 0);
                                                if (Array.isArray(r2.data.injections)) {
                                                    setInjections(r2.data.injections);
                                                }
                                            }
                                        }).catch(() => {});
                                    } else {
                                        // Offline: guardar en IndexedDB (store meta) para sincronizar luego
                                        const { getMetaLocal, setMetaLocal } = await import('../lib/localDB');
                                        const queue = (await getMetaLocal('pending_injections'))?.queue || [];
                                        queue.push({ ...data, created_at: new Date().toISOString(), local_id: `inj-${Date.now()}` });
                                        await setMetaLocal('pending_injections', { queue });
                                    }
                                    setAlertModal({
                                        isOpen: true,
                                        title: 'Efectivo inyectado',
                                        message: `Se agregaron $${data.amount.toFixed(2)} a la caja del turno.`,
                                        type: 'success'
                                    });
                                    setShowInjection(false);
                                } catch (e) {
                                    setAlertModal({
                                        isOpen: true,
                                        title: 'Error',
                                        message: e.response?.data?.error || "Error al inyectar el efectivo",
                                        type: 'danger'
                                    });
                                }
                            }}
                        />
                    )}
                    {showCurrency && (
                        <CurrencyPurchaseModal
                            key="currency-purchase-modal"
                            open={showCurrency}
                            onClose={() => setShowCurrency(false)}
                            onSaved={async (purchaseData) => {
                                try {
                                    // Agregar la compra de divisas de inmediato a la lista de tickets del turno
                                    if (purchaseData?.purchase) {
                                        setCurrencyPurchases(prev => [purchaseData.purchase, ...prev]);
                                    } else {
                                        // Si no viniera el objeto completo, recargar del backend
                                        const cpRes = await api.get('/sessions/currency-purchases', { timeout: 10000 });
                                        if (cpRes.data.success && Array.isArray(cpRes.data.purchases)) {
                                            setCurrencyPurchases(cpRes.data.purchases);
                                        }
                                    }

                                    // Refrescar fondo del turno tras compra de divisas
                                    if (navigator.onLine) {
                                        const [statusRes, injRes] = await Promise.all([
                                            api.get('/sessions/status', { timeout: 10000 }),
                                            api.get('/sessions/injections', { timeout: 10000 })
                                        ]);
                                        const ic = parseFloat(statusRes.data.session?.initial_cash) || 0;
                                        setInitialCash(ic);
                                        if (injRes.data.success) {
                                            setInjectionTotal(injRes.data.total || 0);
                                            if (Array.isArray(injRes.data.injections)) {
                                                setInjections(injRes.data.injections);
                                            }
                                        }
                                    }
                                } catch (e) {
                                    console.error('Error refrescando fondo tras compra de divisas:', e);
                                }
                                setShowCurrency(false);
                            }}
                        />
                    )}
                    {showReturn && (
                        <ReturnsModule
                            key="returns-module"
                            onClose={() => setShowReturn(false)}
                            onSave={async (returnData) => {
                                try {
                                    // Crear FormData para enviar imágenes
                                    const formData = new FormData();
                                    formData.append('type', returnData.type);
                                    formData.append('items', JSON.stringify(returnData.items));
                                    formData.append('total_amount', returnData.total_amount);
                                    formData.append('notes', returnData.notes);
                                    formData.append('inventory_id', returnData.inventory_id);
                                    // QA-08 (2026-12-01): sin esto toda devolución se grababa como
                                    // efectivo y una venta por transferencia descuadraba la caja.
                                    formData.append('payment_method', returnData.payment_method || 'cash');

                                    // Agregar imágenes
                                    returnData.images.forEach((image, index) => {
                                        formData.append(`evidence_${index}`, image);
                                    });

                                    await api.post('/returns', formData, {
                                        headers: { 'Content-Type': 'multipart/form-data' }
                                    });

                                    setShowReturn(false);
                                    setAlertModal({
                                        isOpen: true,
                                        title: 'Devolución registrada',
                                        message: 'Devolución registrada exitosamente',
                                        type: 'success'
                                    });
                                } catch (e) {
                                    console.error('Error saving return:', e);
                                    setAlertModal({
                                        isOpen: true,
                                        title: 'Error',
                                        message: e.response?.data?.error || 'Error al registrar la devolución',
                                        type: 'danger'
                                    });
                                }
                            }}
                        />
                    )}
                    {showClose && (
                        <CloseSessionModal
                            key="close-session-modal"
                            metrics={sessionMetrics}
                            summary={closeSummary}
                            onClose={() => setShowClose(false)}
                            onSave={handleCloseSession}
                            role={currentRole}
                        />
                    )}
                    <WageRequestsPanel
                        isOpen={showWagePanel}
                        onClose={() => setShowWagePanel(false)}
                        isAdmin={canDeleteTickets}
                    />
                    {showPayment && (
                        <PaymentModal
                            key="payment-modal"
                            total={total}
                            isProcessing={checkoutProcessing}
                            onClose={() => !checkoutProcessing && setShowPayment(false)}
                            onConfirm={processPayment}
                        />
                    )}

                    {/* Modal Guardar Ticket con Nombre Personalizado */}
                    {showSaveTicketModal && (
                        <motion.div
                            key="save-ticket-modal"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.15 }}
                            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
                        >
                            <motion.div
                                initial={{ opacity: 0, scale: 0.95 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.95 }}
                                className="bg-card border border-border/60 rounded-2xl p-6 w-full max-w-md shadow-2xl relative"
                            >
                                <div className="flex items-center justify-between pb-3 border-b border-border/40">
                                    <div className="flex items-center gap-2.5">
                                        <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
                                            <Save className="w-5 h-5" />
                                        </div>
                                        <div>
                                            <h3 className="font-bold text-foreground text-lg">{editingSavedSale ? 'Actualizar Ticket' : 'Guardar Ticket'}</h3>
                                            <p className="text-xs text-muted-foreground">{editingSavedSale ? 'Conservá el nombre o cambialo si hace falta' : 'Ponle un nombre o referencia para identificarlo'}</p>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => { setShowSaveTicketModal(false); setEditingSavedSale(null); setTicketCustomName(''); }}
                                                                                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                </div>

                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        confirmSaveSale(ticketCustomName);
                                    }}
                                    className="mt-4 space-y-4"
                                >
                                    <div>
                                        <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                                            Nombre del Cliente o Referencia:
                                        </label>
                                        <input
                                            type="text"
                                            autoFocus
                                            value={ticketCustomName}
                                            onChange={(e) => setTicketCustomName(e.target.value)}
                                            placeholder={`Ej: Cliente Juan / Ticket #${savedSales.length + 1}`}
                                            className="w-full px-4 py-2.5 rounded-xl bg-secondary/50 border border-border focus:border-amber-500/50 focus:ring-2 focus:ring-amber-500/20 text-foreground text-sm outline-none transition-all placeholder:text-muted-foreground/50"
                                        />
                                        <span className="text-[11px] text-muted-foreground mt-1 block">
                                            Si lo dejas vacío, se guardará como <strong>Ticket #{savedSales.length + 1}</strong>.
                                        </span>
                                    </div>

                                    <div className="bg-secondary/30 rounded-xl p-3 border border-white/5 flex items-center justify-between text-xs">
                                        <span className="text-muted-foreground">Productos en ticket: <strong>{cart.length}</strong></span>
                                        <span className="text-amber-400 font-bold font-mono text-sm">${total.toFixed(2)} CUP</span>
                                    </div>

                                    <div className="flex items-center justify-end gap-2 pt-2">
                                        <button
                                            type="button"
                                            onClick={() => { setShowSaveTicketModal(false); setEditingSavedSale(null); setTicketCustomName(''); }}
                                                                                        className="px-4 py-2 rounded-xl text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-secondary transition-all"
                                        >
                                            Cancelar
                                        </button>
                                        <button
                                            type="submit"
                                            className="px-5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 font-bold text-xs shadow-lg shadow-amber-500/20 hover:shadow-amber-500/30 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center gap-1.5"
                                        >
                                            <Save className="w-4 h-4" />
                                            Guardar Ticket
                                        </button>
                                    </div>
                                </form>
                            </motion.div>
                        </motion.div>
                    )}

                    {/* Confirm Modals */}
                    {showCartConfirm && (
                        <ConfirmModal
                            key="cart-confirm"
                            isOpen={showCartConfirm}
                            onClose={() => setShowCartConfirm(false)}
                            onConfirm={() => handleCartConfirm(true)}
                            title="Carrito con productos"
                            message={
                                <>
                                    Tienes <strong>{cart.length} producto(s)</strong> en el carrito por <strong>${total.toFixed(2)}</strong>.
                                    <br /><br />
                                    ¿Deseas <strong>COBRAR</strong> esta venta antes de cerrar sesión?
                                </>
                            }
                            confirmText="Cobrar venta"
                            cancelText="Borrar carrito"
                            type="warning"
                            icon={ShoppingCart}
                        />
                    )}

                    {showSavedConfirm && (
                        <ConfirmModal
                            key="saved-confirm"
                            isOpen={showSavedConfirm}
                            onClose={() => setShowSavedConfirm(false)}
                            onConfirm={() => handleSavedConfirm(true)}
                            title="Ventas guardadas pendientes"
                            message={
                                <>
                                    Tienes <strong>{savedSales.length} venta(s) guardada(s)</strong> por <strong>${savedSales.reduce((sum, s) => sum + s.total, 0).toFixed(2)}</strong>.
                                    <br /><br />
                                    ¿Deseas <strong>COBRARLAS</strong> antes de cerrar sesión?
                                </>
                            }
                            confirmText="Cobrar ventas"
                            cancelText="Eliminar guardadas"
                            type="info"
                            icon={Save}
                        />
                    )}

                    {/* Dynamic Alert Modal */}
                    <AlertModal
                        key="alert-modal"
                        isOpen={alertModal.isOpen}
                        onClose={() => {
                            if (alertModal.onClose) {
                                alertModal.onClose();
                            }
                            setAlertModal({ ...alertModal, isOpen: false });
                        }}
                        title={alertModal.title}
                        message={alertModal.message}
                        type={alertModal.type}
                    />

                    {/* Dynamic Confirm Modal */}
                    <ConfirmModal
                        key="confirm-modal"
                        isOpen={confirmModal.isOpen}
                        onClose={() => setConfirmModal({ ...confirmModal, isOpen: false })}
                        onConfirm={() => {
                            if (confirmModal.onConfirm) {
                                confirmModal.onConfirm();
                            }
                            setConfirmModal({ ...confirmModal, isOpen: false });
                        }}
                        title={confirmModal.title}
                        message={confirmModal.message}
                        type={confirmModal.type}
                    />

                    {/* Modal Generador de QR para la Venta/Cierre */}
                    {qrModalOpen && qrPayload && (
                        <QRGeneratorModal
                            isOpen={qrModalOpen}
                            onClose={() => setQrModalOpen(false)}
                            payload={qrPayload}
                            title="Código QR de Venta / Sincronización"
                            type="SALE"
                        />
                    )}

                    {/* EXCEL-12: la barra de bonus vive dentro de la columna derecha (ver arriba) */}
                    <BonusCelebrationHost celebration={bonusCelebration} />


                </AnimatePresence>
            </div>
        </SessionGuard>
    );
}
