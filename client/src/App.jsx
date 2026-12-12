import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { CartProvider } from './components/CartProvider';
import { useCart } from './components/CartProvider';
import { useState, useEffect } from 'react';
import { apiGetInventories } from './lib/inventories';
import MainLayout from './components/MainLayout';
import POSPage from './pages/POSPage';
import InventoryPage from './pages/InventoryPage';
import EntradasPage from './pages/EntradasPage';
import PurchasesPage from './pages/PurchasesPage';
import DashboardPage from './pages/DashboardPage';
import MigrationTool from './components/MigrationTool';
import LegacyHistoryPage from './pages/LegacyHistoryPage';
import HistoryPage from './pages/HistoryPage';
import SettingsPage from './pages/SettingsPage';
import MermasPage from './pages/MermasPage';
import UsersPage from './pages/UsersPage';
import { NexusManager } from './nexus';
import HistorySalesPage from './pages/HistorySalesPage';
import HistoryPurchasesPage from './pages/HistoryPurchasesPage';
import HistoryMermasPage from './pages/HistoryMermasPage';
import HistoryWagesPage from './pages/HistoryWagesPage';
import HistoryCurrencyPage from './pages/HistoryCurrencyPage';
import TrasladosPage from './pages/TrasladosPage';
import CashControlPage from './pages/CashControlPage';
import AdminPeriodPage from './pages/AdminPeriodPage';
import BankerCustodyPage from './pages/BankerCustodyPage';
import FundsPage from './pages/FundsPage';
import EventLogPage from './pages/EventLogPage';
import AnalysisPage from './pages/AnalysisPage';
import InventoryValuePage from './pages/InventoryValuePage';
import LoginPage from './pages/LoginPage';
import { InventoryGate, TransferGate, RoleGate } from './components/EnablementGuard';
import './index.css';
import { PWAInstallPrompt } from './offline';

// Componente para proteger rutas privadas
function AuthGuard({ children }) {
  const token = localStorage.getItem('session_token');
  const user = localStorage.getItem('mch_user_data');
  const location = useLocation();

  // Si no hay sesión iniciada ni token, enviar a login (salvo que sea offline y ya tenga rol cacheado)
  const isOffline = !navigator.onLine;
  const hasLocalRole = !!localStorage.getItem('mch_current_role');

  if (!token && !user && (!isOffline || !hasLocalRole)) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
}

// El almacén central recibe compras y despacha mercancia a los quioscos.
// El POS solo esta disponible dentro de los puntos de venta (type 'kiosk').
// El tipo viene del server (inventories.type); fallback legacy: id 'alm'.
let _invTypeCache = null; // { id: type }
function InventoryAwarePOS() {
  const { currentInventory } = useCart();
  const [typeKnown, setTypeKnown] = useState(_invTypeCache !== null);
  useEffect(() => {
    if (_invTypeCache !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await apiGetInventories();
        if (cancelled) return;
        // FIX 2026-09-21 (POS pantalla azul): si la respuesta no trae arreglo,
        // no quedarse esperando para siempre -> fallback por id legacy.
        _invTypeCache = Array.isArray(data)
          ? Object.fromEntries(data.map(i => [i.id, i.type || null]))
          : {};
      } catch (_) { /* offline/timeout: fallback por id legacy */ _invTypeCache = {}; }
      if (!cancelled) setTypeKnown(true);
    })();
    return () => { cancelled = true; };
  }, []);
  const isWarehouse = typeKnown
    ? (_invTypeCache[currentInventory] === 'warehouse' || currentInventory === 'alm')
    : false;
  // FIX 2026-09-21 (POS pantalla azul): nunca renderizar null eternamente;
  // mostrar indicador de carga mientras se resuelve el tipo de inventario.
  if (!typeKnown) {
    return (
      <div className="flex items-center justify-center min-h-[60vh] text-sm text-muted-foreground">
        Cargando punto de venta…
      </div>
    );
  }
  return isWarehouse ? <Navigate to="/entradas" replace /> : <POSPage />;
}

// Árbol de habilitación (docs/FASE_ARBOL_HABILITACION.md §3):
// gates de VISTA para acceso directo por URL (los entry-points del menú ya
// están gated en Sidebar). Sin condiciones → empty-state, sin crash.
function GatedPOS() {
  return (
    <InventoryGate feature="Punto de Venta">
      <InventoryAwarePOS />
    </InventoryGate>
  );
}

function GatedInventory() {
  return (
    <InventoryGate feature="Inventario / Productos">
      <InventoryPage />
    </InventoryGate>
  );
}

function GatedTransfers() {
  return (
    <TransferGate>
      <TrasladosPage />
    </TransferGate>
  );
}

function App() {
  return (
    <BrowserRouter>
      <CartProvider>
        <Routes>
          {/* Ruta pública de Login */}
          <Route path="/login" element={<LoginPage />} />

          {/* Rutas Protegidas con Layout Principal (Sidebar y Header Global) */}
          <Route path="/" element={
            <AuthGuard>
              <MainLayout />
            </AuthGuard>
          }>
            <Route index element={<AnalysisPage />} />
            <Route path="dashboard" element={<Navigate to="/" replace />} />
            <Route path="pos" element={<GatedPOS />} />
            {/* /entradas ya NO usa WarehouseGate: con contexto POS seleccionado el gate
                bloqueaba la eleccion de empresa/almacen. El server re-valida warehouse
                por empresa (403/422), AuthGuard sigue vigente. */}
            <Route path="entradas" element={<EntradasPage />} />
            <Route path="inventario" element={<GatedInventory />} />
            <Route path="compras" element={<RoleGate requireEditor feature="Compras"><PurchasesPage /></RoleGate>} />
            <Route path="usuarios" element={<RoleGate requireAdmin feature="Usuarios"><UsersPage /></RoleGate>} />
            <Route path="admin/migracion" element={<RoleGate requireAdmin feature="Migracion"><MigrationTool /></RoleGate>} />
            <Route path="admin/logs" element={<RoleGate requireAdmin feature="Registro de Sucesos"><EventLogPage /></RoleGate>} />
            {/* Historial Legacy deshabilitado temporalmente
              <Route path="admin/historial-legacy" element={<LegacyHistoryPage />} />
              */}
            <Route path="historial" element={<HistoryPage />} />
            <Route path="historial/ventas" element={<HistorySalesPage />} />
            <Route path="historial/traslados" element={<HistoryPurchasesPage />} />
            <Route path="historial/compras" element={<Navigate to="/historial/traslados" replace />} />
            <Route path="historial-compras" element={<Navigate to="/historial/traslados" replace />} />
            <Route path="historial-traslados" element={<Navigate to="/historial/traslados" replace />} />
            <Route path="historial/mermas" element={<HistoryMermasPage />} />
            <Route path="historial/salarios" element={<HistoryWagesPage />} />
            <Route path="historial/divisas" element={<HistoryCurrencyPage />} />
            <Route path="mermas" element={<MermasPage />} />
            <Route path="traslados" element={<GatedTransfers />} />
            <Route path="configuracion" element={<SettingsPage />} />
            <Route path="control-efectivo" element={<CashControlPage />} />
            <Route path="admin/periodos" element={<RoleGate requireAdmin feature="Cierre de Periodo"><AdminPeriodPage /></RoleGate>} />
            <Route path="admin/banquero" element={<RoleGate requireAdmin feature="Banquero"><BankerCustodyPage /></RoleGate>} />
            <Route path="admin/fondos" element={<RoleGate requireAdmin feature="Fondos"><FundsPage /></RoleGate>} />
            <Route path="analisis" element={<AnalysisPage />} />
            <Route path="inventario-valorizado" element={<InventoryValuePage />} />
            <Route path="nexus" element={<RoleGate requireRealAdmin feature="Nexus"><NexusManager /></RoleGate>} />
          </Route>

          {/* Catch all: volver al inicio */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </CartProvider>
      <PWAInstallPrompt />
    </BrowserRouter>
  );
}

export default App;
