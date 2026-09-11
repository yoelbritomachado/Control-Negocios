import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    Receipt,
    Search,
    Calendar,
    DollarSign,
    Package,
    Edit3,
    Eye,
    Clock,
    User,
    Store,
    ChevronDown,
    ChevronUp,
    ShoppingBag,
    AlertCircle,
    RotateCcw,
    Save,
    QrCode,
    Camera,
    CheckCircle2,
    Loader2
} from 'lucide-react';
import SwipeToConfirm from '../components/SwipeToConfirm';
import { cn } from '../lib/utils';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCart } from '../components/CartProvider';
import QRScannerModal from '../components/QRScannerModal';
import { recordLog } from '../lib/telemetryLogger';
import { savePendingSale, getPendingSales } from '../lib/localDB';
import QRScanResultModal from '../components/QRScanResultModal';
import api from '../api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

// Ventas de ejemplo para demostración
const SAMPLE_SALES = [
    {
        id: 1001,
        date: new Date(Date.now() - 86400000 * 0.5).toISOString(), // Hace 12 horas
        inventory: 'MCH 1',
        seller: 'Vendedor 1',
        seller_id: 2,
        total: 2450.00,
        status: 'closed',
        audited_by: 'Administrador',
        items: [
            { name: 'Vaso Decorativo', quantity: 2, price: 450.00 },
            { name: 'Plato Cerámico', quantity: 1, price: 350.00 },
            { name: 'Jarrón Azul', quantity: 1, price: 1200.00 }
        ],
        payment_method: 'cash',
        notes: 'Venta regular del día'
    },
    {
        id: 1002,
        date: new Date(Date.now() - 86400000 * 1.2).toISOString(), // Ayer
        inventory: 'MCH 1',
        seller: 'Administrador',
        seller_id: 1,
        total: 1890.50,
        status: 'closed',
        audited_by: 'Administrador',
        items: [
            { name: 'Lámpara de Mesa', quantity: 1, price: 890.50 },
            { name: 'Portavelas Set x3', quantity: 2, price: 500.00 }
        ],
        payment_method: 'transfer',
        notes: 'Pago por transferencia'
    },
    {
        id: 1003,
        date: new Date(Date.now() - 86400000 * 2).toISOString(),
        inventory: 'MCH 2',
        seller: 'Vendedor 2',
        seller_id: 3,
        total: 3200.00,
        status: 'closed',
        audited_by: null,
        items: [
            { name: 'Espejo Redondo', quantity: 1, price: 1500.00 },
            { name: 'Repisa Flotante', quantity: 2, price: 850.00 }
        ],
        payment_method: 'cash',
        notes: ''
    },
    {
        id: 1004,
        date: new Date(Date.now() - 86400000 * 0.2).toISOString(), // Hace ~5 horas
        inventory: 'MCH 1',
        seller: 'Vendedor 1',
        seller_id: 2,
        total: 5675.00,
        status: 'pending_review',
        audited_by: null,
        items: [
            { name: 'Mueble Organizador', quantity: 1, price: 3200.00 },
            { name: 'Cajas Decorativas', quantity: 3, price: 450.00 },
            { name: 'Alfombra Tejida', quantity: 1, price: 1125.00 }
        ],
        payment_method: 'mixed',
        notes: 'Pago mixto: $3000 efectivo, resto transfer'
    },
    {
        id: 1005,
        date: new Date(Date.now() - 86400000 * 3).toISOString(),
        inventory: 'MCH 1',
        seller: 'Administrador',
        seller_id: 1,
        total: 890.00,
        status: 'closed',
        audited_by: 'Administrador',
        items: [
            { name: 'Cuadro Decorativo', quantity: 1, price: 890.00 }
        ],
        payment_method: 'cash',
        notes: 'Cliente frecuente'
    },
    {
        id: 1006,
        date: new Date(Date.now() - 86400000 * 0.8).toISOString(), // Hace ~19 horas
        inventory: 'Almacén',
        seller: 'Vendedor 1',
        seller_id: 2,
        total: 12500.00,
        status: 'open',
        audited_by: null,
        items: [
            { name: 'Silla Ergonómica', quantity: 2, price: 2500.00 },
            { name: 'Escritorio Minimal', quantity: 1, price: 4500.00 },
            { name: 'Lámpara LED', quantity: 3, price: 833.33 }
        ],
        payment_method: null,
        notes: 'Venta en proceso - Sesión activa'
    },
    {
        id: 1007,
        date: new Date(Date.now() - 86400000 * 4).toISOString(),
        inventory: 'MCH 2',
        seller: 'Vendedor 2',
        seller_id: 3,
        total: 2100.00,
        status: 'closed',
        audited_by: 'Administrador',
        items: [
            { name: 'Set de Tazas', quantity: 2, price: 450.00 },
            { name: 'Termo Premium', quantity: 1, price: 1200.00 }
        ],
        payment_method: 'transfer',
        notes: ''
    }
];

const STATUS_CONFIG = {
    open: {
        label: 'EN PROCESO',
        color: 'blue',
        icon: Clock,
        description: 'Sesión activa'
    },
    pending_review: {
        label: 'EN REVISIÓN',
        color: 'amber',
        icon: AlertCircle,
        description: 'Esperando aprobación'
    },
    closed: {
        label: 'CERRADA',
        color: 'green',
        icon: Eye,
        description: 'Venta completada'
    }
};

export default function HistorySalesPage() {
    const navigate = useNavigate();
    const { currentInventory, cart, setCart, setSavedSales } = useCart();
    const [sales, setSales] = useState([]);
    const [loading, setLoading] = useState(true);
    const [qrScannerOpen, setQrScannerOpen] = useState(false);
    const [qrConfirmationModal, setQrConfirmationModal] = useState(null); // { type, checkResult, qrData }
    const [scanResultDetails, setScanResultDetails] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [dateFilter, setDateFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [expandedSale, setExpandedSale] = useState(null);
    const [showEditConfirm, setShowEditConfirm] = useState(null);
    const [searchParams, setSearchParams] = useSearchParams();
    const [approvingSessionId, setApprovingSessionId] = useState(null);
    const [actionFeedback, setActionFeedback] = useState(null); // { type: 'success' | 'error', message: '' }
    // KANB-H: modales de confirmación con swipe
    const [deleteConfirm, setDeleteConfirm] = useState(null); // { saleId, inventory }
    const [approveConfirm, setApproveConfirm] = useState(null); // { sessionId, total, seller }

    // Rol de usuario actual para permisos de auditoría
    const userRole = (localStorage.getItem('mch_user_role') || '').toLowerCase();
    const isOwnerOrAdmin = ['owner', 'admin', 'dueño', 'dueno', 'administrador'].includes(userRole);

    // Sincronizar filtro si viene por query param ?status=pending_review
    useEffect(() => {
        const statusParam = searchParams.get('status');
        if (statusParam) {
            setStatusFilter(statusParam);
        }
    }, [searchParams]);

    // UI-02 Deep linking: si viene ?sale=ID, expandir y resaltar esa venta cuando cargue
    const highlightSaleId = searchParams.get('sale');
    useEffect(() => {
        if (!highlightSaleId || loading) return;
        setExpandedSale((prev) => prev ?? highlightSaleId);
        const t = setTimeout(() => {
            document.getElementById(`sale-${highlightSaleId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 300);
        return () => clearTimeout(t);
    }, [highlightSaleId, loading]);

    const fetchSales = async () => {
        setLoading(true);
        try {
            const token = localStorage.getItem('token');
            const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
            // Dueño/Admin ven todas las sedes; el vendedor solo la suya
            const invParam = (!isOwnerOrAdmin && currentInventory) ? `?inventory=${encodeURIComponent(currentInventory)}` : '?inventory=all';
            
            // Timeout corto para modo offline
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);

            const res = await fetch(`${API_URL}/history/sales${invParam}`, { 
                headers, 
                signal: controller.signal 
            });
            clearTimeout(timeoutId);

            if (!res.ok) throw new Error('Error al obtener ventas');
            const data = await res.json();
            setSales(Array.isArray(data) ? data : []);
        } catch (err) {
            console.warn('[Historial Ventas] Backend desconectado, consultando base local:', err.message);
            try {
                const pendingSales = await getPendingSales();
                const offlineList = pendingSales.map(s => ({
                    id: s.local_id || s.id,
                    total: s.total || 0,
                    payment_method: s.paymentMethod || s.payment_method || 'cash',
                    created_at: s.created_at || new Date().toISOString(),
                    items: s.items || [],
                    is_offline: true,
                    status: 'completed'
                }));
                setSales(offlineList);
            } catch (dbErr) {
                console.error('Error cargando ventas locales:', dbErr);
                setSales([]);
            }
        } finally {
            setLoading(false);
        }
    };

        const handleExpandSale = (sale) => {
        // KANB-I: los tickets ya vienen en el payload agrupado — solo alternar expansión
        setExpandedSale(expandedSale === sale.id ? null : sale.id);
    };

    // KANB-H: eliminar venta con restauración
    const handleDeleteSale = async (saleId) => {
        try {
            const res = await api.delete(`/history/sales/${saleId}`, { timeout: 10000 });
            setActionFeedback({ type: 'success', message: res.data?.message || `Venta #${saleId} eliminada.` });
            setDeleteConfirm(null);
            setExpandedSale(null);
            await fetchSales();
            setTimeout(() => setActionFeedback(null), 5000);
        } catch (err) {
            setActionFeedback({ type: 'error', message: err.response?.data?.error || 'Error al eliminar la venta.' });
            setDeleteConfirm(null);
            setTimeout(() => setActionFeedback(null), 5000);
        }
    };

    // KANB-D: Aprobar sesión pendiente de revisión
    const handleApproveSession = async (sessionId, e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        if (!sessionId) return;
        setApprovingSessionId(sessionId);
        try {
            await api.post(`/sessions/${sessionId}/approve`);
            setActionFeedback({ type: 'success', message: `Sesión #${sessionId} aprobada y cerrada correctamente.` });
            await fetchSales();
            setTimeout(() => setActionFeedback(null), 4000);
        } catch (err) {
            console.error('Error aprobando sesión:', err);
            setActionFeedback({ type: 'error', message: err.response?.data?.error || err.message || 'Error al aprobar la sesión' });
            setTimeout(() => setActionFeedback(null), 5000);
        } finally {
            setApprovingSessionId(null);
        }
    };

    // Conciliación de QR de Venta o Cierre desde el Dispositivo del Vendedor
    const handleScanSaleSuccess = async (scannedData, rawType = null) => {
        setQrScannerOpen(false);
        let qrData = null;
        try {
            qrData = scannedData?.data !== undefined ? scannedData.data : scannedData;
            recordLog('info', 'QR_SALE_SCAN_START', 'Iniciando verificación de QR de venta', { qrData });
            const checkRes = await api.post('/sales/qr-import', {
                qrData,
                action: 'check'
            }, { timeout: 3500 });

            const { exists, isModified, difference, currentTotal, newTotal, message } = checkRes.data;

            if (exists && !isModified) {
                setQrConfirmationModal({
                    type: 'ALREADY_EXISTS_IDENTICAL',
                    message: `Esta venta ya fue registrada y cobrada previamente sin ninguna modificación.`,
                    qrData
                });
            } else if (exists && isModified) {
                setQrConfirmationModal({
                    type: 'EXISTS_MODIFIED',
                    message,
                    difference,
                    currentTotal,
                    newTotal,
                    qrData
                });
            } else {
                // Venta totalmente nueva
                applySaleFromQR(qrData);
            }
        } catch (err) {
            console.warn('[QR Venta] Sin conexión central, guardando localmente:', err.message);
            recordLog('warn', 'QR_SALE_OFFLINE_FALLBACK', 'Venta QR guardada localmente', { error: err.message, qrData });
            try {
                await savePendingSale(qrData);
                setScanResultDetails({
                    type: 'SALE',
                    data: qrData,
                    isOffline: true,
                    message: '⚠️ Modo Offline: La venta fue absorbida y guardada localmente en tu dispositivo. Tu historial y caja ya fueron actualizados.'
                });
            } catch (localErr) {
                alert('Error al procesar código QR de venta: ' + (err.response?.data?.error || err.message));
            }
            fetchSales();
        }
    };

    const applySaleFromQR = async (qrData) => {
        try {
            const res = await api.post('/sales/qr-import', {
                qrData,
                action: 'apply'
            });
            setScanResultDetails({
                type: 'SALE',
                data: qrData,
                isOffline: false,
                message: res.data?.message || '¡Venta sincronizada y asentada contablemente en el servidor central!'
            });
            setQrConfirmationModal(null);
            fetchSales();
        } catch (err) {
            alert('Error al aplicar venta desde QR: ' + (err.response?.data?.error || err.message));
        }
    };

    useEffect(() => {
        fetchSales();
    }, [currentInventory]);

    const filteredSales = sales.filter(sale => {
        if (!sale) return false;
        const matchesSearch = !searchQuery || 
            (sale.id && sale.id.toString().includes(searchQuery)) ||
            (sale.seller && sale.seller.toLowerCase().includes(searchQuery.toLowerCase())) ||
            (Array.isArray(sale.items) && sale.items.some(item => item?.name && item.name.toLowerCase().includes(searchQuery.toLowerCase())));
        
        const matchesDate = !dateFilter || 
            (sale.date && new Date(sale.date).toISOString().split('T')[0] === dateFilter);
        
        const matchesStatus = !statusFilter || (sale.status || 'closed') === statusFilter;
        
        return matchesSearch && matchesDate && matchesStatus;
    });

    const handleEditSession = (sale) => {
        // Si hay productos en el carrito actual, guardarlos primero
        if (cart.length > 0) {
            setShowEditConfirm(sale);
            return;
        }
        
        // Si no hay carrito, ir directo al POS con la sesión
        loadSessionInPOS(sale);
    };

    const confirmEditWithSave = () => {
        const sale = showEditConfirm;
        
        // Guardar carrito actual como ticket pendiente
        if (cart.length > 0) {
            const savedSale = {
                id: `pending-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                items: [...cart],
                total: cart.reduce((sum, item) => sum + (item.sale_price_manual * item.quantity), 0),
                time: new Date().toLocaleTimeString(),
                date: new Date().toISOString(),
                status: 'saved',
                inventoryId: (sale.inventory || currentInventory || 'MCH 1').toLowerCase().replace(' ', '')
            };
            setSavedSales(prev => [savedSale, ...prev]);
        }
        
        setShowEditConfirm(null);
        loadSessionInPOS(sale);
    };

    const loadSessionInPOS = (sale) => {
        // Cargar los items de la venta en el carrito
        const cartItems = sale.items.map((item, index) => ({
            // Usar ID existente o crear uno estable basado en datos del item (NO usar Date.now())
            id: item?.product_id || item?.id || `hist-item-${sale.id}-${index}-${item.name?.replace(/\s+/g, '-') || 'unknown'}`,
            product_id: item?.product_id || item?.id, // Preservar product_id para referencia
            name: item.name,
            code: item?.code || '',
            sale_price_manual: item.price,
            cost_mn: item.cost || item.price * 0.6,
            quantity: item.quantity
        }));
        
        setCart(cartItems);
        
        // Guardar info de la sesión en localStorage para el POS
        localStorage.setItem('editing_session', JSON.stringify({
            sale_id: sale.id,
            inventory: sale.inventory || currentInventory || 'MCH 1',
            seller: sale.seller,
            status: sale.status,
            original_total: sale.total
        }));
        
        // Navegar al POS
        navigate('/pos');
    };

    const formatDate = (dateStr) => {
        const date = new Date(dateStr);
        return date.toLocaleDateString('es-ES', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center h-96">
                <motion.div
                    animate={{ rotate: 360 }}
                    transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                    className="w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full"
                />
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600">
                        <Receipt className="w-5 h-5 text-white" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold gradient-text">Historial de Ventas</h1>
                        <p className="text-muted-foreground">
                            Consulta y gestiona todas las ventas realizadas
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    <button
                        onClick={() => setQrScannerOpen(true)}
                        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-medium hover:shadow-lg hover:shadow-cyan-500/25 transition-all active:scale-95 text-sm"
                        title="Escanear QR de ventas o cierre del vendedor"
                    >
                        <Camera className="w-4 h-4" />
                        Escanear Venta/Cierre QR
                    </button>
                    <button
                        onClick={() => navigate('/pos')}
                        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 text-white font-medium hover:shadow-lg hover:shadow-pink-500/25 transition-all active:scale-95 text-sm"
                    >
                        <ShoppingBag className="w-4 h-4" />
                        Nueva Venta
                    </button>
                </div>
            </div>

            {/* Notification / Feedback Banner */}
            <AnimatePresence>
                {actionFeedback && (
                    <motion.div
                        initial={{ opacity: 0, y: -10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        className={cn(
                            "p-4 rounded-xl border flex items-center justify-between shadow-lg",
                            actionFeedback.type === 'success'
                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                                : "bg-rose-500/10 border-rose-500/30 text-rose-400"
                        )}
                    >
                        <div className="flex items-center gap-2">
                            {actionFeedback.type === 'success' ? (
                                <CheckCircle2 className="w-5 h-5 shrink-0" />
                            ) : (
                                <AlertCircle className="w-5 h-5 shrink-0" />
                            )}
                            <span className="text-sm font-medium">{actionFeedback.message}</span>
                        </div>
                        <button
                            onClick={() => setActionFeedback(null)}
                            className="text-xs opacity-70 hover:opacity-100 underline ml-4"
                        >
                            Cerrar
                        </button>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Filters */}
            <div className="glass rounded-2xl p-4 flex flex-col sm:flex-row gap-4">
                <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Buscar por vendedor, producto o #venta..."
                        className="w-full pl-10 pr-4 py-2 rounded-xl bg-background border border-border focus:border-cyan-500 outline-none"
                    />
                </div>
                <div className="relative sm:w-40">
                    <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <input
                        type="date"
                        value={dateFilter}
                        onChange={(e) => setDateFilter(e.target.value)}
                        className="w-full pl-10 pr-4 py-2 rounded-xl bg-background border border-border focus:border-cyan-500 outline-none"
                    />
                </div>
                <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="px-4 py-2 rounded-xl bg-background border border-border focus:border-cyan-500 outline-none"
                >
                    <option value="">Todos los estados</option>
                    <option value="open">En Proceso</option>
                    <option value="pending_review">En Revisión</option>
                    <option value="closed">Cerradas</option>
                </select>
            </div>

            {/* Sales List */}
            <div className="space-y-3">
                {filteredSales.length === 0 ? (
                    <div className="glass rounded-2xl p-12 text-center text-muted-foreground">
                        <Package className="w-16 h-16 mx-auto mb-4 opacity-20" />
                        <p className="text-lg">No se encontraron ventas</p>
                        <p className="text-sm mt-1">Intenta con otros filtros</p>
                    </div>
                ) : (
                    filteredSales.map((sale, index) => {
                        const statusKey = sale?.status || 'closed';
                        const status = STATUS_CONFIG[statusKey] || STATUS_CONFIG.closed;
                        const StatusIcon = status?.icon || Eye;
                        const isExpanded = expandedSale === sale.id;

                        return (
                            <motion.div
                                key={sale?.id || `sale-${index}`}
                                id={`sale-${sale?.id}`}
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                className={cn(
                                    "glass rounded-2xl overflow-hidden transition-all",
                                    statusKey === 'open' && "border-l-4 border-l-cyan-500",
                                    statusKey === 'pending_review' && "border-l-4 border-l-amber-500",
                                    String(highlightSaleId) === String(sale?.id) && "ring-2 ring-cyan-400 shadow-lg shadow-cyan-500/20"
                                )}
                            >
                                {/* Main Row */}
                                <div 
                                    className="p-4 cursor-pointer hover:bg-secondary/20 transition-colors"
                                    onClick={() => handleExpandSale(sale)}
                                >
                                    <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                                        {/* Date & Session */}
                                        <div className="flex items-start gap-3 lg:w-1/4">
                                            <div className="p-2 rounded-lg bg-secondary">
                                                <Clock className="w-4 h-4 text-muted-foreground" />
                                            </div>
                                            <div>
                                                <p className="font-medium">{formatDate(sale.date)}</p>
                                                <p className="text-xs text-muted-foreground flex items-center gap-1">
                                                    <Receipt className="w-3 h-3" />
                                                    Venta #{sale.id}
                                                    {/* UI-03: badge OFFLINE si algún ticket de la sesión se registró en contingencia */}
                                                    {(sale.tickets || []).some(t => t.is_offline) && (
                                                        <span className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-amber-500/10 text-amber-400 border border-amber-500/30">
                                                            Contingencia
                                                        </span>
                                                    )}
                                                </p>
                                            </div>
                                        </div>

                                        {/* Business */}
                                        <div className="flex items-center gap-2 lg:w-1/6">
                                            <Store className="w-4 h-4 text-muted-foreground" />
                                            <span className="text-sm">{sale.inventory}</span>
                                        </div>

                                        {/* Seller */}
                                        <div className="flex items-center gap-2 lg:w-1/6">
                                            <User className="w-4 h-4 text-muted-foreground" />
                                            <span className="text-sm">{sale.seller}</span>
                                        </div>

                                        {/* Status */}
                                        <div className="lg:w-1/6">
                                            <span className={cn(
                                                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium",
                                                status.color === 'blue' && "bg-blue-500/20 text-blue-400 border border-blue-500/30",
                                                status.color === 'amber' && "bg-amber-500/20 text-amber-400 border border-amber-500/30",
                                                status.color === 'green' && "bg-green-500/20 text-green-400 border border-green-500/30"
                                            )}>
                                                <StatusIcon className="w-3 h-3" />
                                                {status.label}
                                            </span>
                                            {sale.audited_by && (
                                                <p className="text-xs text-muted-foreground mt-1">
                                                    Auditado: {sale.audited_by}
                                                </p>
                                            )}
                                        </div>

                                        {/* Total & Actions */}
                                        <div className="flex items-center justify-between lg:justify-end gap-4 lg:w-1/4">
                                            <span className="text-xl font-bold">
                                                ${parseFloat(sale.total).toFixed(2)}
                                            </span>
                                            <div className="flex items-center gap-2">
                                                {/* KANB-D: Botón Aprobar Sesión para Admin/Owner si está en pending_review — con modal de confirmación */}
                                                {sale.status === 'pending_review' && isOwnerOrAdmin && sale.session_id && (
                                                    <motion.button
                                                        whileHover={{ scale: 1.05 }}
                                                        whileTap={{ scale: 0.95 }}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setApproveConfirm({
                                                                sessionId: sale.session_id,
                                                                total: sale.total,
                                                                seller: sale.seller,
                                                                itemsCount: Array.isArray(sale.items) ? sale.items.length : 0
                                                            });
                                                        }}
                                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 border border-emerald-500/30 transition-all"
                                                        title="Aprobar y cerrar definitivamente esta sesión de ventas"
                                                    >
                                                        <CheckCircle2 className="w-4 h-4" />
                                                        <span>Aprobar</span>
                                                    </motion.button>
                                                )}

                                                {/* Edit Session Button */}
                                                <motion.button
                                                    whileHover={{ scale: 1.05 }}
                                                    whileTap={{ scale: 0.95 }}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleEditSession(sale);
                                                    }}
                                                    className={cn(
                                                        "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors",
                                                        sale.status === 'open'
                                                            ? "bg-cyan-500/20 text-cyan-400 hover:bg-cyan-500/30"
                                                            : "bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground"
                                                    )}
                                                    title={sale.status === 'open' ? 'Continuar sesión' : 'Editar sesión'}
                                                >
                                                    <Edit3 className="w-4 h-4" />
                                                    {sale.status === 'open' ? 'Continuar' : 'Editar'}
                                                </motion.button>
                                                
                                                <motion.button
                                                    whileHover={{ scale: 1.05 }}
                                                    whileTap={{ scale: 0.95 }}
                                                    className="p-2 rounded-lg bg-secondary hover:bg-secondary/80 transition-colors"
                                                >
                                                    {isExpanded ? (
                                                        <ChevronUp className="w-4 h-4" />
                                                    ) : (
                                                        <ChevronDown className="w-4 h-4" />
                                                    )}
                                                </motion.button>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Expanded Details */}
                                <AnimatePresence>
                                    {isExpanded && (
                                        <motion.div
                                            initial={{ height: 0, opacity: 0 }}
                                            animate={{ height: 'auto', opacity: 1 }}
                                            exit={{ height: 0, opacity: 0 }}
                                            className="border-t border-border/30 bg-secondary/10"
                                        >
                                            <div className="p-4 space-y-4">
                                                {/* KANB-I: Tickets de la sesión — una línea por producto: foto, cantidad, nombre, c/u, total */}
                                                {(sale.tickets || []).length > 0 && (
                                                    <div>
                                                        <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                                                            <Receipt className="w-4 h-4 text-muted-foreground" />
                                                            Tickets ({sale.tickets.length})
                                                        </h4>
                                                        <div className="space-y-2">
                                                            {sale.tickets.map((ticket, tIdx) => (
                                                                <div key={ticket.id || `t-${tIdx}`} className="rounded-lg border border-border/40 bg-background/40 overflow-hidden">
                                                                    {/* Items: una línea por producto */}
                                                                    <div className="divide-y divide-border/20">
                                                                        {(ticket.items || []).map((item, idx) => {
                                                                            const qty = parseInt(item?.quantity) || 1;
                                                                            const price = parseFloat(item?.price) || 0;
                                                                            const lineTotal = price * qty;
                                                                            const imgUrl = item?.image_url
                                                                                ? (item.image_url.startsWith('http') ? item.image_url : `http://localhost:3002${item.image_url}`)
                                                                                : null;
                                                                            return (
                                                                                <div key={`${ticket.id}-${idx}`} className="flex items-center gap-3 px-3 py-2">
                                                                                    {/* Foto del producto */}
                                                                                    {imgUrl ? (
                                                                                        <img
                                                                                            src={imgUrl}
                                                                                            alt={item?.name || 'Producto'}
                                                                                            className="w-9 h-9 rounded-lg object-cover border border-border/40 flex-shrink-0 bg-secondary"
                                                                                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                                                                        />
                                                                                    ) : (
                                                                                        <div className="w-9 h-9 rounded-lg bg-secondary flex items-center justify-center flex-shrink-0">
                                                                                            <Package className="w-4 h-4 text-muted-foreground" />
                                                                                        </div>
                                                                                    )}
                                                                                    {/* Cantidad */}
                                                                                    <span className="w-6 h-6 rounded-full bg-cyan-500/20 text-cyan-300 flex items-center justify-center text-xs font-bold flex-shrink-0">
                                                                                        {qty}
                                                                                    </span>
                                                                                    {/* Nombre + precio unitario */}
                                                                                    <div className="flex-1 min-w-0">
                                                                                        <div className="text-sm truncate">{item?.name || 'Producto'}</div>
                                                                                        {price > 0 && (
                                                                                            <div className="text-[11px] text-muted-foreground">${price.toFixed(2)} c/u</div>
                                                                                        )}
                                                                                    </div>
                                                                                    {/* Total de la línea — totalmente a la derecha */}
                                                                                    <span className="text-sm font-bold font-mono text-right flex-shrink-0">
                                                                                        ${lineTotal.toFixed(2)}
                                                                                    </span>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                    {/* Total del ticket — pie discreto */}
                                                                    <div className="flex items-center justify-between px-3 py-1.5 bg-secondary/30 border-t border-border/30">
                                                                        <span className="text-[11px] text-slate-400 flex items-center gap-2">
                                                                            {ticket.payment_method === 'cash' ? 'Efectivo' : ticket.payment_method === 'transfer' ? 'Transferencia' : 'Mixto'}
                                                                            {/* UI-03: badge origen de la venta (sync offline→online) */}
                                                                            <span className={cn(
                                                                                "px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide",
                                                                                ticket.is_offline
                                                                                    ? "bg-amber-500/10 text-amber-400 border border-amber-500/30"
                                                                                    : "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                                                                            )}>
                                                                                {ticket.is_offline ? 'Contingencia' : 'ONLINE'}
                                                                            </span>
                                                                        </span>
                                                                        <span className="text-sm font-bold font-mono text-cyan-400">${parseFloat(ticket.total || 0).toFixed(2)}</span>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* KANB-I: Totales de la sesión — efectivo / transferencia */}
                                                <div className="p-4 rounded-xl bg-gradient-to-br from-cyan-500/10 to-blue-500/10 border border-cyan-500/20">
                                                    <div className="text-xs text-cyan-400 uppercase tracking-wider mb-3 font-semibold">Total de la Sesión</div>
                                                    <div className="grid grid-cols-2 gap-4">
                                                        <div>
                                                            <div className="text-xs text-slate-400">Efectivo</div>
                                                            <div className="text-xl font-bold text-emerald-400 font-mono">
                                                                ${parseFloat(sale.cash_amount || 0).toFixed(2)}
                                                            </div>
                                                        </div>
                                                        <div>
                                                            <div className="text-xs text-slate-400">Transferencia</div>
                                                            <div className="text-xl font-bold text-blue-400 font-mono">
                                                                ${parseFloat(sale.transfer_amount || 0).toFixed(2)}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <div className="mt-3 pt-3 border-t border-white/10 flex justify-between items-center">
                                                        <span className="text-xs text-slate-400">Total General ({sale.tickets_count || (sale.tickets || []).length} tickets)</span>
                                                        <span className="text-2xl font-black text-white font-mono">${parseFloat(sale.total).toFixed(2)}</span>
                                                    </div>
                                                </div>

                                                {/* Payment Info */}
                                                {sale.payment_method && (
                                                    <div className="flex items-center gap-4 text-sm">
                                                        <span className="text-muted-foreground">Método de pago:</span>
                                                        <span className="px-2 py-1 rounded-lg bg-secondary capitalize">
                                                            {sale.payment_method === 'cash' ? 'Efectivo' : 
                                                             sale.payment_method === 'transfer' ? 'Transferencia' : 
                                                             sale.payment_method === 'mixed' ? 'Mixto' : sale.payment_method}
                                                        </span>
                                                    </div>
                                                )}

                                                {/* Notes */}
                                                {sale.notes && (
                                                    <div className="text-sm text-muted-foreground">
                                                        <span className="font-medium text-foreground">Notas:</span> {sale.notes}
                                                    </div>
                                                )}

                                                {/* KANB-H: Zona de peligro — eliminar venta */}
                                                {isOwnerOrAdmin && sale.status !== 'open' && (
                                                    <div className="pt-3 border-t border-rose-500/20">
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setDeleteConfirm({ saleId: sale.id, total: sale.total, inventory: sale.inventory });
                                                            }}
                                                            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/30 transition-all"
                                                        >
                                                            <RotateCcw className="w-4 h-4" />
                                                            Eliminar venta (restaurar productos)
                                                        </button>
                                                        <p className="text-[11px] text-slate-500 mt-1.5">
                                                            La eliminación devuelve los productos al inventario y revierte la venta por completo. Requiere confirmación con deslizamiento.
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </motion.div>
                        );
                    })
                )}
            </div>

            {/* Confirm Modal */}
            <AnimatePresence>
                {showEditConfirm && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
                        onClick={() => setShowEditConfirm(null)}
                    >
                        <motion.div
                            initial={{ scale: 0.9, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.9, opacity: 0 }}
                            className="glass rounded-2xl p-6 max-w-md w-full"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center gap-3 mb-4">
                                <div className="p-3 rounded-xl bg-amber-500/20">
                                    <Save className="w-6 h-6 text-amber-400" />
                                </div>
                                <h3 className="text-xl font-bold">Carrito con productos</h3>
                            </div>
                            
                            <p className="text-muted-foreground mb-6">
                                Tienes <strong>{cart.length} producto(s)</strong> en el carrito actual. 
                                ¿Deseas guardarlos como ticket pendiente antes de editar la sesión 
                                <strong>#{showEditConfirm.id}</strong>?
                            </p>

                            <div className="flex gap-3">
                                <button
                                    onClick={() => setShowEditConfirm(null)}
                                    className="flex-1 px-4 py-3 rounded-xl bg-secondary hover:bg-secondary/80 font-medium transition-colors"
                                >
                                    Cancelar
                                </button>
                                <button
                                    onClick={confirmEditWithSave}
                                    className="flex-1 px-4 py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 text-white font-medium hover:shadow-lg hover:shadow-cyan-500/25 transition-all"
                                >
                                    Guardar y Continuar
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Escáner de QR de Ventas/Cierres */}
            <QRScannerModal
                isOpen={qrScannerOpen}
                onClose={() => setQrScannerOpen(false)}
                onScanSuccess={handleScanSaleSuccess}
                title="Escanear Venta / Cierre QR"
                expectedType="SALE"
            />

            {/* Modal de Confirmación y Alerta Diferencial ($) */}
            {qrConfirmationModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
                    <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-6 shadow-2xl space-y-4">
                        <div className="flex items-center gap-3">
                            <div className={cn(
                                "p-3 rounded-xl",
                                qrConfirmationModal.type === 'ALREADY_EXISTS_IDENTICAL' 
                                    ? "bg-cyan-500/20 text-cyan-400" 
                                    : "bg-amber-500/20 text-amber-400"
                            )}>
                                <QrCode className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="text-lg font-bold text-white">
                                    {qrConfirmationModal.type === 'ALREADY_EXISTS_IDENTICAL' ? 'Venta Ya Registrada' : 'Venta Modificada'}
                                </h3>
                                <p className="text-xs text-slate-400">Conciliación de Ventas QR</p>
                            </div>
                        </div>

                        {qrConfirmationModal.difference > 0 && (
                            <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-sm space-y-2">
                                <div className="flex items-center gap-2 font-bold text-amber-400">
                                    <AlertCircle className="w-5 h-5" />
                                    <span>¡DIFERENCIA A COBRAR EN EFECTIVO!</span>
                                </div>
                                <p>
                                    La venta aumentó de <strong>${qrConfirmationModal.currentTotal}</strong> a <strong>${qrConfirmationModal.newTotal}</strong>.
                                </p>
                                <div className="text-base font-extrabold text-amber-200 bg-amber-500/20 py-1.5 px-3 rounded-lg text-center">
                                    Cobrar al vendedor: +${qrConfirmationModal.difference.toFixed(2)}
                                </div>
                            </div>
                        )}

                        {qrConfirmationModal.difference < 0 && (
                            <div className="p-4 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-300 text-sm space-y-2">
                                <div className="flex items-center gap-2 font-bold text-blue-400">
                                    <AlertCircle className="w-5 h-5" />
                                    <span>Venta reducida</span>
                                </div>
                                <p>
                                    La venta bajó de <strong>${qrConfirmationModal.currentTotal}</strong> a <strong>${qrConfirmationModal.newTotal}</strong> (Diferencia: ${Math.abs(qrConfirmationModal.difference).toFixed(2)}).
                                </p>
                            </div>
                        )}

                        <p className="text-sm text-slate-300 leading-relaxed bg-slate-800/60 p-3.5 rounded-xl border border-slate-700/60">
                            {qrConfirmationModal.message}
                        </p>

                        <div className="flex justify-end gap-3 pt-2">
                            {qrConfirmationModal.type === 'ALREADY_EXISTS_IDENTICAL' ? (
                                <button
                                    onClick={() => setQrConfirmationModal(null)}
                                    className="px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-600 text-white font-medium text-sm transition-colors"
                                >
                                    Entendido
                                </button>
                            ) : (
                                <>
                                    <button
                                        onClick={() => setQrConfirmationModal(null)}
                                        className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-sm transition-colors"
                                    >
                                        Cancelar
                                    </button>
                                    <button
                                        onClick={() => applySaleFromQR(qrConfirmationModal.qrData)}
                                        className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-semibold text-sm transition-colors shadow-lg shadow-amber-500/20"
                                    >
                                        Asentar y Actualizar Venta
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de Desglose y Resumen Post-Escaneo */}
            <QRScanResultModal
                isOpen={!!scanResultDetails}
                onClose={() => setScanResultDetails(null)}
                scanResult={scanResultDetails}
            />

            {/* KANB-H: Modal de confirmación para ELIMINAR venta — con SwipeToConfirm */}
            <AnimatePresence>
                {deleteConfirm && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
                        onClick={() => setDeleteConfirm(null)}
                    >
                        <motion.div
                            initial={{ scale: 0.95, y: 20 }}
                            animate={{ scale: 1, y: 0 }}
                            exit={{ scale: 0.95, y: 20 }}
                            className="bg-slate-900 border border-rose-500/30 rounded-2xl max-w-md w-full p-6 shadow-2xl"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center gap-3 mb-4">
                                <div className="w-12 h-12 rounded-full bg-rose-500/20 flex items-center justify-center">
                                    <AlertCircle className="w-6 h-6 text-rose-400" />
                                </div>
                                <h3 className="text-lg font-bold text-white">¿Eliminar esta venta?</h3>
                            </div>
                            <div className="text-sm text-slate-300 space-y-2 mb-5">
                                <p>Se eliminará la venta <span className="font-bold text-white">#{deleteConfirm.saleId}</span> (${parseFloat(deleteConfirm.total || 0).toFixed(2)}) del sistema de ventas.</p>
                                <ul className="list-disc list-inside space-y-1 text-slate-400 text-[13px]">
                                    <li>Los productos <span className="text-emerald-400">regresarán al inventario</span>.</li>
                                    <li>Los gastos se restaurarán al control definitivo.</li>
                                    <li>La venta quedará como si nunca se hubiera realizado.</li>
                                </ul>
                            </div>
                            <SwipeToConfirm
                                color="rose"
                                label="Desliza para eliminar"
                                confirmLabel="✔ Venta eliminada"
                                onConfirm={() => handleDeleteSale(deleteConfirm.saleId)}
                            />
                            <button
                                onClick={() => setDeleteConfirm(null)}
                                className="w-full mt-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-sm transition-colors"
                            >
                                Cancelar
                            </button>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* KANB-D: Modal de confirmación para APROBAR sesión — con SwipeToConfirm */}
            <AnimatePresence>
                {approveConfirm && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
                        onClick={() => setApproveConfirm(null)}
                    >
                        <motion.div
                            initial={{ scale: 0.95, y: 20 }}
                            animate={{ scale: 1, y: 0 }}
                            exit={{ scale: 0.95, y: 20 }}
                            className="bg-slate-900 border border-emerald-500/30 rounded-2xl max-w-md w-full p-6 shadow-2xl"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center gap-3 mb-4">
                                <div className="w-12 h-12 rounded-full bg-emerald-500/20 flex items-center justify-center">
                                    <CheckCircle2 className="w-6 h-6 text-emerald-400" />
                                </div>
                                <h3 className="text-lg font-bold text-white">¿Aprobar esta sesión?</h3>
                            </div>
                            <div className="text-sm text-slate-300 space-y-2 mb-5">
                                <p>Vas a aprobar y cerrar <span className="font-bold text-white">definitivamente</span> la sesión de <span className="text-cyan-400">{approveConfirm.seller || 'vendedor'}</span> por un total de <span className="font-bold text-white">${parseFloat(approveConfirm.total || 0).toFixed(2)}</span>.</p>
                                <ul className="list-disc list-inside space-y-1 text-slate-400 text-[13px]">
                                    <li>Los productos se <span className="text-rose-400">descontarán del inventario</span> permanentemente.</li>
                                    <li>El efectivo y las transferencias se sumarán a la caja del negocio.</li>
                                    <li>Los gastos se aplicarán al control definitivo.</li>
                                    <li>Esta acción <span className="text-rose-400">no se puede deshacer</span>.</li>
                                </ul>
                            </div>
                            <SwipeToConfirm
                                color="emerald"
                                label="Desliza para aprobar"
                                confirmLabel="✔ Sesión aprobada"
                                onConfirm={() => {
                                    const sid = approveConfirm.sessionId;
                                    setApproveConfirm(null);
                                    handleApproveSession(sid, null);
                                }}
                            />
                            <button
                                onClick={() => setApproveConfirm(null)}
                                className="w-full mt-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-sm transition-colors"
                            >
                                Cancelar
                            </button>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
