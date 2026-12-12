import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  User,
  ChevronDown,
  BarChart3,
  ShoppingCart,
  Package,
  ArrowLeftRight,
  Users,
  History,
  Crown,
  Shield,
  ShoppingBag,
  Check,
  Clock,
  CheckCheck,
  AlertCircle,
  Info,
  Grid3X3,
  Truck,
  AlertTriangle,
  Receipt,
  Trash2,
  Database,
  Settings,
  UserCheck,
  RefreshCw,
  Bot,
  LogOut,
  Wallet,
  DollarSign,
  PackageSearch,
  BellRing,
  X,
  WifiOff,
  Inbox,
  CircleDot,
  Sparkles,
  HandCoins,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { useNavigate, useLocation } from 'react-router-dom';
import { useCart } from './CartProvider';
import { useRole, ROLES } from '../hooks/useRole';
import { useNotifications } from '../hooks/useNotifications';
import { useConnectionStatus } from '../hooks/useConnectionStatus';
import { OfflineStatusBar } from '../offline';
import ConnectionIndicator from './ConnectionIndicator';
import HeaderActionButton from './HeaderActionButton';
import ProfileModal from './ProfileModal';
import UnifiedSyncModal from './UnifiedSyncModal';
import MichuAssistantModal from './MichuAssistantModal';

const pageTitles = {
  '/': { title: 'Análisis', subtitle: 'Resumen y análisis del negocio', icon: BarChart3 },
  '/pos': { title: 'Punto de Venta', subtitle: 'Sistema de cobro y gestion de ventas', icon: ShoppingCart },
  '/inventario': { title: 'Inventario', subtitle: 'Control de stock y productos', icon: Package },
  '/entradas': { title: 'Entradas de Mercancía', subtitle: 'Recepción y registro de compras', icon: ArrowLeftRight },
  '/compras': { title: 'Compras', subtitle: 'Gestión de órdenes y compras', icon: ArrowLeftRight },
  '/traslados': { title: 'Traslados', subtitle: 'Movimiento de stock entre sedes', icon: Truck },
  '/mermas': { title: 'Mermas y Ajustes', subtitle: 'Control de pérdidas y bajas de producto', icon: AlertTriangle },
  '/usuarios': { title: 'Usuarios y Permisos', subtitle: 'Administración de personal y accesos', icon: Users },
  '/nexus': { title: 'Nexus Node', subtitle: 'Arquitectura y topología nodal del negocio', icon: Grid3X3 },
  '/historial': { title: 'Historial', subtitle: 'Registro general de operaciones', icon: History },
  '/historial/ventas': { title: 'Historial de Ventas', subtitle: 'Auditoría de tickets y cobros', icon: Receipt },
  '/historial/traslados': { title: 'Historial de Traslados y Entradas', subtitle: 'Registro de transferencias y recepciones', icon: ArrowLeftRight },
  '/historial/mermas': { title: 'Historial de Mermas', subtitle: 'Auditoría de bajas y ajustes', icon: Trash2 },
  '/historial/salarios': { title: 'Historial de Salarios', subtitle: 'Pagos y liquidaciones a trabajadores', icon: Wallet },
  '/historial/divisas': { title: 'Historial de Divisas', subtitle: 'Compras de divisas (registro global de la empresa)', icon: DollarSign },
  '/configuracion': { title: 'Configuración', subtitle: 'Ajustes del sistema y preferencias', icon: Settings },
  '/control-efectivo': { title: 'Control de Efectivo', subtitle: 'Ingresos, egresos y saldos por moneda', icon: Wallet },
  '/inventario-valorizado': { title: 'Inventario Valorizado', subtitle: 'Ventas posibles, conteo físico y cambios de precio', icon: PackageSearch },
  '/admin/migracion': { title: 'Migración y Backups', subtitle: 'Gestión de datos y bases legadas', icon: Database },
  // FIX 2026-11-30: estas rutas no estaban en el mapa y caían en el fallback
  // ('Análisis'), mostrando el título equivocado en la barra superior.
  '/admin/banquero': { title: 'Banquero (Custodio)', subtitle: 'Entrega de divisas al custodio', icon: Shield },
  '/admin/fondos': { title: 'Fondos de los kioscos', subtitle: 'Fondo dejado, confirmación y pérdidas', icon: HandCoins },
  '/admin/periodos': { title: 'Cierre de Período', subtitle: 'Informes y cierres contables', icon: Clock },
  '/admin/logs': { title: 'Registro de Sucesos', subtitle: 'Visor del event log del sistema', icon: AlertCircle },
  '/admin/historial-legacy': { title: 'Historial Legacy', subtitle: 'Datos históricos de bases legadas', icon: History },
};

const inventoryLabels = {
  // FIX 2026-11-30: los IDs reales son mis_ch_1/mis_ch_2/almacen (antes mch1/mch2/alm).
  mis_ch_1: 'MCH 1',
  mis_ch_2: 'MCH 2',
  almacen: 'Almacén',
  mr_kiosco_1: 'MR Kiosco 1',
  mr_kiosco_2: 'MR Kiosco 2',
  mr_almacen: 'MR Almacén',
  // Alias legacy (por si algún dato viejo sigue con esos IDs)
  mch1: 'MCH 1',
  mch2: 'MCH 2',
  alm: 'Almacén'
};

// Icono según rol
const roleIcons = {
  [ROLES.OWNER.id]: Crown,
  [ROLES.ADMIN.id]: Shield,
  [ROLES.SELLER.id]: ShoppingBag
};

// Color de fondo según rol
const roleBgColors = {
  [ROLES.OWNER.id]: 'from-amber-500 to-orange-600',
  [ROLES.ADMIN.id]: 'from-violet-500 to-purple-600',
  [ROLES.SELLER.id]: 'from-emerald-500 to-teal-600'
};

// Icono según tipo de notificación
const notificationIcons = {
  session_pending: { icon: Clock, color: 'text-amber-400', bg: 'bg-amber-500/20' },
  session_approved: { icon: Check, color: 'text-emerald-400', bg: 'bg-emerald-500/20' },
  low_stock: { icon: AlertCircle, color: 'text-rose-400', bg: 'bg-rose-500/20' },
  transfer_created: { icon: Truck, color: 'text-cyan-400', bg: 'bg-cyan-500/20' },
  transfer_incoming: { icon: Truck, color: 'text-cyan-400', bg: 'bg-cyan-500/20' },
  transfer_received: { icon: Check, color: 'text-emerald-400', bg: 'bg-emerald-500/20' },
  transfer_rejected: { icon: AlertTriangle, color: 'text-rose-400', bg: 'bg-rose-500/20' },
  sale_registered: { icon: Receipt, color: 'text-violet-400', bg: 'bg-violet-500/20' },
  wage_request: { icon: Wallet, color: 'text-amber-400', bg: 'bg-amber-500/20' },
  wage_paid: { icon: CheckCheck, color: 'text-emerald-400', bg: 'bg-emerald-500/20' },
  default: { icon: Info, color: 'text-blue-400', bg: 'bg-blue-500/20' }
};

// Deep linking UI-02: ruta destino según el tipo de notificación y su data
const getNotificationRoute = (notification) => {
  const data = notification?.data || {};
  switch (notification?.type) {
    // Traslados -> página de traslados con el traslado en modo edición/visualización
    case 'transfer_created':
    case 'transfer_incoming':
    case 'transfer_received':
    case 'transfer_rejected':
    case 'transfer_reverted':
      if (data.transfer_id) return `/traslados?edit=${data.transfer_id}`;
      return '/traslados';
    // Ventas -> historial de ventas resaltando la venta
    case 'sale_registered':
      if (data.sale_id) return `/historial/ventas?sale=${data.sale_id}`;
      return '/historial/ventas';
    // Compras -> historial de traslados/compras
    case 'purchase_created':
    case 'currency_purchase':
      return '/historial/traslados';
    // Sesiones -> historial general (ya existía)
    case 'session_pending':
      return '/historial';
    case 'session_approved':
      return '/historial/ventas';
    // Salarios
    case 'wage_request':
    case 'wage_paid':
      return '/usuarios';
    default:
      return null;
  }
};

// Formatear tiempo relativo
const formatRelativeTime = (dateString) => {
  const date = new Date(dateString);
  const now = new Date();
  const diff = Math.floor((now - date) / 1000); // segundos
  
  if (diff < 60) return 'Hace un momento';
  if (diff < 3600) return `Hace ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `Hace ${Math.floor(diff / 3600)} h`;
  return `Hace ${Math.floor(diff / 86400)} d`;
};

export function Header() {
  const navigate = useNavigate();
  const location = useLocation();
  const { currentInventory } = useCart();
  const { currentRole, realRole, isRealOwner, viewAsActive, userName, changeRole, getRoleInfo, ROLES: RolesList } = useRole();
  const { notifications, unreadCount, markAsRead, markAllAsRead } = useNotifications();
  const { isOnline } = useConnectionStatus();
  const [roleDropdownOpen, setRoleDropdownOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationFilter, setNotificationFilter] = useState('all');
  const [profileOpen, setProfileOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [assistantModalOpen, setAssistantModalOpen] = useState(false);

  const currentPage = pageTitles[location.pathname] || pageTitles['/'];
  const PageIcon = currentPage.icon;
  
  const inventoryLabel = inventoryLabels[currentInventory] || currentInventory.toUpperCase();
  const roleInfo = getRoleInfo();
  const RoleIcon = roleIcons[currentRole] || User;

  // VIEW-AS (2026-09-27): el cambio va al backend (solo el dueno puede usarlo);
  // el rol real y el nombre de usuario quedan intactos. changeRole recarga la pagina.
  const handleRoleChange = async (roleId) => {
    setRoleDropdownOpen(false);
    const r = await changeRole(roleId);
    if (r && !r.ok) {
      console.warn('Cambio de rol rechazado:', r.error);
    }
  };

  const handleNotificationClick = (notification) => {
    if (!notification.is_read) {
      markAsRead(notification.id);
    }
    
    // UI-02: navegar según el tipo de notificación (deep linking)
    const route = getNotificationRoute(notification);
    if (route) {
      navigate(route);
    } else if (notification.type === 'session_pending') {
      navigate('/historial');
    }
    
    setNotificationsOpen(false);
  };

  const handleMarkAllRead = (e) => {
    e.stopPropagation();
    markAllAsRead();
  };

  const visibleNotifications = useMemo(() => (
    notificationFilter === 'unread'
      ? notifications.filter((notification) => !notification.is_read)
      : notifications
  ), [notificationFilter, notifications]);

  const isNexus = location.pathname.startsWith('/nexus');

  return (
    <header className={cn(
      "flex flex-col lg:flex-row lg:items-center justify-between gap-3 lg:gap-4",
      isNexus ? "mb-2 lg:mb-3" : "mb-6 lg:mb-8"
    )}>
            {/* VIEW-AS (2026-09-27): banner de "ver como" - solo visible para el dueno con rol efectivo distinto */}
      {viewAsActive && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5">
          <p className="text-xs text-amber-300">
            Vista de prueba: estas viendo como <strong>{roleInfo.label}</strong> (tu rol real sigue siendo Dueno; en Nexus no cambia nada)
          </p>
          <button
            type="button"
            onClick={() => handleRoleChange(ROLES.OWNER.id)}
            className="shrink-0 rounded-lg bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/30 transition-colors"
          >
            Volver a Dueno
          </button>
        </div>
      )}
      {/* Top Mobile Bar / Title Header */}
      <div className="flex items-center justify-between gap-2 min-w-0 max-w-full">
        <div className="min-w-0 pl-12 lg:pl-0 flex-1">
          <div className="flex items-center gap-2 lg:gap-3 mb-1">
            <div className="w-1.5 h-1.5 lg:w-2 lg:h-2 rounded-full bg-cyan-400 flex-shrink-0" />
            <p className="text-[10px] lg:text-xs font-medium text-muted-foreground uppercase tracking-wider truncate">
              {currentPage.subtitle}
            </p>
          </div>
          <h1 className="text-lg sm:text-xl lg:text-3xl font-bold tracking-tight flex items-center gap-1.5 lg:gap-3 min-w-0">
            <PageIcon className="w-5 h-5 lg:w-7 lg:h-7 text-cyan-400 flex-shrink-0" />
            <span className="truncate min-w-0" title={currentPage.title}>{currentPage.title}</span>
            <span className="gradient-text-cyan shrink-0 whitespace-nowrap hidden sm:inline" title={`Inventario: ${inventoryLabel}`}>: {inventoryLabel}</span>
          </h1>
        </div>

        {/* Action icons en móvil alineados a la derecha del header */}
        <div className="flex lg:hidden items-center gap-2 flex-shrink-0">
          {/* UI-01: Indicador de conexión compacto (móviles) */}
          <ConnectionIndicator isOnline={isOnline} showLabel />
          {/* Botón Sincronizar Móvil */}
          <HeaderActionButton
            icon={RefreshCw}
            label="Sincronizar"
            onClick={() => setSyncModalOpen(true)}
            className="bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-600/20"
          />
        </div>
      </div>

      {/* Right Side - Actions & Dropdowns — PATRÓN RESPONSIVO:
          max-w-full + flex-wrap: si los botones no entran, saltan de línea
          (nunca se recortan por el borde derecho). Cada botón es flex-shrink-0
          y se auto-reduce (solo icono < sm) vía HeaderActionButton. */}
      <div className="flex items-center justify-end gap-2 lg:gap-3 max-w-full flex-wrap lg:flex-nowrap">
        {/* Offline Status Bar (Desktop) — píldora 'Conectado': solo cuando hay
            ancho de sobra (2xl). Entre lg y 2xl se oculta para que Sincronizar
            y MichuSourcing nunca se corten por el borde derecho. */}
        <div className="hidden 2xl:block">
          <OfflineStatusBar />
        </div>

        {/* Botón Asistente MichuSourcing */}
        <HeaderActionButton
          icon={Bot}
          label="MichuSourcing"
          onClick={() => setAssistantModalOpen(true)}
          title="Asistente de Abastecimiento y Soporte"
          className="bg-pink-500/10 hover:bg-pink-500/20 border border-pink-500/30 text-pink-300 shadow-sm"
          iconClassName="text-pink-400"
        />

        {/* Sync Button Unificado */}
        <HeaderActionButton
          icon={RefreshCw}
          label="Sincronizar"
          onClick={() => setSyncModalOpen(true)}
          className="bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-600/25"
        />
        {/* Centro de notificaciones — Solo para Admin/Dueño */}
        {(currentRole === ROLES.ADMIN.id || currentRole === ROLES.OWNER.id) && (
          <div className="relative">
            <motion.button
              onClick={() => {
                setNotificationsOpen((open) => !open);
                setRoleDropdownOpen(false);
              }}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              aria-label={unreadCount > 0 ? `${unreadCount} notificaciones sin leer` : 'Notificaciones'}
              className={cn(
                'relative group flex h-10 w-10 items-center justify-center rounded-xl border transition-all duration-200',
                unreadCount > 0 && isOnline
                  ? 'border-cyan-400/30 bg-gradient-to-br from-cyan-500/20 via-sky-500/10 to-violet-500/20 shadow-lg shadow-cyan-500/10 hover:border-cyan-300/60'
                  : isOnline
                    ? 'border-slate-700/70 bg-secondary/50 hover:border-slate-600 hover:bg-secondary'
                    : 'border-slate-800 bg-slate-800/50 opacity-70'
              )}
              title={isOnline ? 'Centro de notificaciones' : 'Sin conexión al servidor'}
            >
              {unreadCount > 0 && isOnline && (
                <span className="absolute -inset-0.5 rounded-[0.85rem] border border-cyan-400/20 animate-pulse" />
              )}
              <BellRing className={cn(
                'relative z-10 h-4 w-4 lg:h-5 lg:w-5 transition-colors',
                unreadCount > 0 && isOnline ? 'text-cyan-300' : 'text-muted-foreground group-hover:text-slate-200'
              )} />
              {isOnline && unreadCount > 0 && (
                <span className="absolute -right-2 -top-2 z-20 min-w-5 h-5 rounded-full border-2 border-slate-950 bg-gradient-to-br from-rose-400 to-rose-600 px-1 text-[10px] font-black leading-4 text-white shadow-md shadow-rose-500/40">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
              {!isOnline && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-slate-500" />}
            </motion.button>

            <AnimatePresence>
              {notificationsOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 12, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.97 }}
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                  className="fixed sm:absolute right-2 sm:right-0 top-16 sm:top-full sm:mt-3 w-[calc(100vw-1rem)] sm:w-[25rem] max-w-md overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-950/95 shadow-2xl shadow-black/50 backdrop-blur-xl z-50"
                >
                  <div className="relative overflow-hidden border-b border-slate-800 bg-gradient-to-br from-cyan-500/15 via-slate-900 to-violet-500/10 px-4 pb-3 pt-4">
                    <div className="absolute -right-5 -top-7 h-20 w-20 rounded-full bg-cyan-400/10 blur-2xl" />
                    <div className="relative flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-400/20 bg-cyan-500/15 shadow-inner shadow-cyan-400/10">
                          <BellRing className="h-5 w-5 text-cyan-300" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-white">Centro de notificaciones</h3>
                          <p className="mt-0.5 text-xs text-slate-400">
                            {unreadCount > 0 ? `${unreadCount} pendiente${unreadCount === 1 ? '' : 's'} de revisar` : 'Todo está al día'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setNotificationsOpen(false)}
                        className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
                        aria-label="Cerrar notificaciones"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="relative mt-3 flex items-center justify-between gap-2">
                      <div className="flex rounded-lg border border-slate-700/80 bg-slate-950/50 p-0.5">
                        {[
                          { id: 'all', label: 'Todas', count: notifications.length },
                          { id: 'unread', label: 'Sin leer', count: unreadCount }
                        ].map(({ id, label, count }) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setNotificationFilter(id)}
                            className={cn(
                              'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-all',
                              notificationFilter === id ? 'bg-cyan-400/15 text-cyan-200 shadow-sm' : 'text-slate-400 hover:text-slate-200'
                            )}
                          >
                            {label}{count > 0 && <span className="ml-1 opacity-70">{count}</span>}
                          </button>
                        ))}
                      </div>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold text-cyan-300 transition-colors hover:bg-cyan-400/10 hover:text-cyan-100"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          Marcar leídas
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[min(28rem,calc(100vh-11rem))] overflow-y-auto custom-scrollbar">
                    {!isOnline ? (
                      <div className="px-6 py-10 text-center">
                        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-700 bg-slate-800/80">
                          <WifiOff className="h-5 w-5 text-slate-400" />
                        </div>
                        <p className="text-sm font-semibold text-slate-200">Sin conexión al servidor</p>
                        <p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-slate-500">Se actualizarán automáticamente al recuperar la conexión.</p>
                      </div>
                    ) : visibleNotifications.length === 0 ? (
                      <div className="px-6 py-10 text-center">
                        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-400/20 bg-emerald-500/10">
                          {notificationFilter === 'unread' ? <CircleDot className="h-5 w-5 text-emerald-300" /> : <Inbox className="h-5 w-5 text-emerald-300" />}
                        </div>
                        <p className="text-sm font-semibold text-slate-200">{notificationFilter === 'unread' ? 'No te queda nada por leer' : 'No hay notificaciones'}</p>
                        <p className="mt-1 text-xs text-slate-500">{notificationFilter === 'unread' ? 'Buen trabajo, todo está revisado.' : 'Las novedades del sistema aparecerán aquí.'}</p>
                      </div>
                    ) : (
                      <div className="p-2">
                        {visibleNotifications.map((notification) => {
                          const config = notificationIcons[notification.type] || notificationIcons.default;
                          const Icon = config.icon;
                          return (
                            <button
                              key={notification.id}
                              type="button"
                              onClick={() => handleNotificationClick(notification)}
                              className={cn(
                                'group relative mb-1 flex w-full gap-3 rounded-xl p-3 text-left transition-all last:mb-0',
                                notification.is_read ? 'hover:bg-slate-800/70' : 'border border-cyan-400/10 bg-gradient-to-r from-cyan-500/10 to-transparent hover:border-cyan-400/25 hover:from-cyan-500/15'
                              )}
                            >
                              {!notification.is_read && <span className="absolute bottom-3 left-0 top-3 w-0.5 rounded-r-full bg-cyan-400" />}
                              <div className={cn('flex h-9 w-9 items-center justify-center rounded-xl flex-shrink-0', config.bg)}>
                                <Icon className={cn('h-4 w-4', config.color)} />
                              </div>
                              <div className="min-w-0 flex-1 pr-1">
                                <div className="flex items-start justify-between gap-3">
                                  <p className={cn('line-clamp-1 text-sm', notification.is_read ? 'font-medium text-slate-300' : 'font-bold text-white')}>
                                    {notification.title}
                                  </p>
                                  {!notification.is_read && <Sparkles className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-cyan-300" />}
                                </div>
                                <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-400">{notification.message}</p>
                                <p className="mt-1.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">{formatRelativeTime(notification.created_at)}</p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Role & User Profile Dropdown */}
        <div className="relative">
          <motion.button
            onClick={() => {
              setRoleDropdownOpen(!roleDropdownOpen);
              setNotificationsOpen(false);
            }}
            whileHover={{ scale: 1.02 }}
            className={cn(
              'flex items-center gap-2 lg:gap-3 p-1.5 lg:p-2 pl-2 lg:pl-3 pr-2 lg:pr-3 rounded-xl',
              'bg-secondary/50 hover:bg-secondary transition-colors'
            )}
          >
            <div className={cn(
              'w-7 h-7 lg:w-8 lg:h-8 rounded-lg bg-gradient-to-br flex items-center justify-center flex-shrink-0',
              roleBgColors[currentRole] || roleBgColors[ROLES.ADMIN.id]
            )}>
              <RoleIcon className="w-3.5 h-3.5 lg:w-4 lg:h-4 text-white" />
            </div>
            <div className="hidden sm:block min-w-0 text-left">
              <p className="text-sm font-medium truncate">{userName}</p>
              <p className={cn('text-xs hidden lg:block', roleInfo.color)}>
                {roleInfo.label}
              </p>
            </div>
            <ChevronDown className={cn(
              'w-4 h-4 text-muted-foreground hidden sm:block transition-transform',
              roleDropdownOpen && 'rotate-180'
            )} />
          </motion.button>

          {/* Dropdown de Roles */}
          <AnimatePresence>
            {roleDropdownOpen && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.95 }}
                transition={{ duration: 0.15 }}
                className="fixed sm:absolute right-2 sm:right-0 top-16 sm:top-full sm:mt-2 w-[calc(100vw-1rem)] sm:w-56 max-w-xs bg-slate-900 border border-slate-800 rounded-xl shadow-2xl z-50 overflow-hidden"
              >
                <div className="p-3 border-b border-slate-800 flex items-center justify-between">
                  <p className="text-xs text-muted-foreground uppercase tracking-wider">Cambiar Rol</p>
                  <button
                    type="button"
                    onClick={() => {
                      setRoleDropdownOpen(false);
                      setProfileOpen(true);
                    }}
                    className="text-[11px] text-cyan-400 hover:text-cyan-300 font-medium hover:underline flex items-center gap-1"
                  >
                    <User className="w-3 h-3" />
                    <span>Mi Perfil</span>
                  </button>
                </div>
                
                {isRealOwner && Object.values(RolesList).map((role) => {
                  const Icon = roleIcons[role.id];
                  const isActive = currentRole === role.id;
                  
                  return (
                    <button
                      key={role.id}
                      onClick={() => handleRoleChange(role.id)}
                      className={cn(
                        'w-full flex items-center gap-3 px-3 py-2.5 hover:bg-slate-800/50 transition-colors text-left',
                        isActive && 'bg-slate-800/30'
                      )}
                    >
                      <div className={cn(
                        'w-8 h-8 rounded-lg bg-gradient-to-br flex items-center justify-center',
                        roleBgColors[role.id]
                      )}>
                        <Icon className="w-4 h-4 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className={cn(
                          'text-sm font-medium',
                          isActive ? role.color : 'text-foreground'
                        )}>
                          {role.label}
                        </p>
                      </div>
                      {isActive && (
                        <Check className={cn('w-4 h-4', role.color)} />
                      )}
                    </button>
                  );
                                })}
                {!isRealOwner && (
                  <p className="px-3 py-2.5 text-xs text-muted-foreground">Tu rol actual: <span className={cn('font-semibold', roleInfo.color)}>{roleInfo.label}</span></p>
                )}
                <div className="p-2 border-t border-slate-800 bg-slate-900/50 space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setRoleDropdownOpen(false);
                      // Cerrar sesión y redirigir
                      localStorage.removeItem('session_token');
                      localStorage.removeItem('mch_user_data');
                      localStorage.removeItem('mch_user_email');
                      localStorage.removeItem('mch_user_role');
                      localStorage.removeItem('mch_current_role');
                      localStorage.removeItem('mch_current_user_name');
                      window.location.href = '/login';
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors text-xs font-semibold"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Cerrar Sesión</span>
                  </button>
                  <p className="text-[10px] text-muted-foreground text-center">
                    Cambiar rol recargará la página
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>


      </div>

      {/* Backdrop para cerrar dropdowns */}
      {(roleDropdownOpen || notificationsOpen) && (
        <div 
          className="fixed inset-0 z-40"
          onClick={() => {
            setRoleDropdownOpen(false);
            setNotificationsOpen(false);
          }}
        />
      )}

      {/* Modal de Mi Perfil */}
      <ProfileModal 
        isOpen={profileOpen} 
        onClose={() => setProfileOpen(false)} 
      />

      {/* Centro Unificado de Sincronización */}
      <UnifiedSyncModal
        isOpen={syncModalOpen}
        onClose={() => setSyncModalOpen(false)}
        isOnline={isOnline}
      />

      {/* Asistente MichuSourcing */}
      <MichuAssistantModal
        isOpen={assistantModalOpen}
        onClose={() => setAssistantModalOpen(false)}
      />
    </header>
  );
}
