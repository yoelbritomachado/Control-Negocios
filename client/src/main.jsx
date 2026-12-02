import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { initAutoSyncEngine } from './lib/autoSyncEngine'
import { recordLog, flushOfflineLogs } from './lib/telemetryLogger'
import { initEventLog, logEvent } from './lib/eventLog'

// Iniciar motor de sincronización automática y telemetría
initAutoSyncEngine();
flushOfflineLogs();

// EVENT LOG v2 (2026-09-22): captura de clics, navegacion y correlacion.
// Debe estar ACTIVO mientras el sistema este en desarrollo.
initEventLog();

import { CartProvider } from './components/CartProvider.jsx'
import { OfflineProvider } from './offline'
import { registerSW } from 'virtual:pwa-register'

// Registrar Service Worker para PWA con recarga automática limpia ante nuevas versiones
if ('serviceWorker' in navigator) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      // FIX 2026-12-01: antes solo se logueaba y NUNCA se aplicaba la versión nueva,
      // así que el navegador seguía ejecutando el bundle viejo indefinidamente.
      console.log('[PWA] Nueva versión disponible: aplicando y recargando...');
      try { updateSW(true); } catch (e) { location.reload(); }
    },
    onOfflineReady() {
      console.log('[PWA] Aplicación lista para operar 100% offline.');
    },
    onRegisteredSW(swUrl, registration) {
      // Buscar actualizaciones cada 5 minutos mientras la app esté abierta.
      if (registration) setInterval(() => { registration.update().catch(() => {}); }, 5 * 60 * 1000);
    }
  });
}

// Capturador Global de Errores para Logging Centralizado y Offline (EVENT LOG v2)
window.addEventListener('error', (event) => {
  logEvent('error', 'FRONTEND_UNCAUGHT', event.message, {
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
    stack: event.error?.stack
  });
});

window.addEventListener('unhandledrejection', (event) => {
  logEvent('warn', 'FRONTEND_UNHANDLED_REJECTION', event.reason?.message || String(event.reason), {
    stack: event.reason?.stack
  });
});

createRoot(document.getElementById('root')).render(
  <OfflineProvider>
    <CartProvider>
      <App />
    </CartProvider>
  </OfflineProvider>,
)
