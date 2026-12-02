import api, { fetchProducts } from '../api';
import { flushOfflineLogs } from './telemetryLogger';
import {
  getPendingSales,
  getPendingTransfers,
  markSaleSynced,
  markTransferSynced,
  saveProductsLocal,
  saveNexusNodesLocal,
  saveUsersLocal,
  getPendingCounts,
  getPendingReturns,
  markReturnSynced,
  getPendingExpenses,
  markExpenseSynced,
  saveExpenseTypesLocal
} from './localDB';

let isSyncInProgress = false;
const listeners = new Set();

export function subscribeSyncEvents(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

function notifySync(event) {
  listeners.forEach(cb => {
    try {
      cb(event);
    } catch (e) {
      console.error('[AutoSync] Error notificando listener:', e);
    }
  });
}

/**
 * Ejecuta la sincronización completa de operaciones pendientes con el backend central
 */
export async function performFullSync(silent = true) {
  if (isSyncInProgress) return { running: true };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { skipped: true, reason: 'offline' };
  }
  // FIX 2026-09-21: sin sesion no hay nada que sincronizar. Sin este guard, el
  // precache disparaba 401s en /login que alimentaban el loop de recargas.
  if (typeof localStorage !== 'undefined' && !localStorage.getItem('session_token')) {
    return { skipped: true, reason: 'no-session' };
  }

  isSyncInProgress = true;
  notifySync({ type: 'start', silent });

  let salesUploaded = 0;
  let transfersUploaded = 0;
  let returnsUploaded = 0;
  let errors = [];

  try {
    // 1. Sincronizar ventas offline pendientes
    const pendingSales = await getPendingSales();
    for (const sale of pendingSales) {
      try {
        // QR-02 (2026-09-21): si esta venta se transmitio por QR, el receptor
        // puede haberla asentado ya via /sales/qr-import (marcador
        // [QR_CODE:VTA-<local_id>]). Verificar antes de reenviar para no
        // duplicarla. El POST solo se omite si el total coincide (evita
        // falsos positivos del LIKE). Ante cualquier error, se sigue con el
        // envio normal (la clave de idempotencia protege ese camino).
        if (sale.qr_transmitted && sale.local_id) {
          try {
            const chk = await api.post('/sales/qr-import', {
              qrData: { id: sale.local_id, total: Number(sale.total) || 0 },
              action: 'check'
            }, { timeout: 7000 });
            if (chk.data?.exists && chk.data?.saleId) {
              const diff = Math.abs(Number(chk.data.difference) || 0);
              if (diff < 0.01) {
                await markSaleSynced(sale.local_id, chk.data.saleId);
                salesUploaded++;
                continue;
              }
            }
          } catch (chkErr) {
            console.warn(`[AutoSync] No se pudo verificar QR previo de ${sale.local_id}, se reenvia normal:`, chkErr?.message);
          }
        }
        // Sanitizar items para asegurar que tengan formato válido
        const sanitizedItems = (sale.items || []).map(item => ({
          id: item.product_id || item.id,
          product_id: item.product_id || item.id,
          name: item.name || 'Producto',
          code: item.code || '',
          barcode: item.barcode || '',
          quantity: Number(item.quantity) || 1,
          sale_price_manual: Number(item.sale_price_manual || item.price || item.unit_price) || 0,
          cost_mn: Number(item.cost_mn || item.cost) || 0,
          // QA-07 (2026-12-01): el descuento por producto debe sobrevivir la cola offline;
          // si se pierde, el server recalcula el bruto y la venta se asienta mas cara
          // de lo que el cajero cobro.
          discount: Number(item.discount || item.discount_amount) || 0
        }));

        const res = await api.post('/sales', {
          items: sanitizedItems,
          total: Number(sale.total) || 0,
          paymentMethod: sale.payment_method || sale.method || 'cash',
          amountReceived: Number(sale.amount_received) || 0,
          change: Number(sale.change) || 0,
          inventoryId: sale.inventory_id || sale.inventoryId || 'mch1',
          cashAmount: Number(sale.cash_amount || sale.cashAmount) || 0,
          transferAmount: Number(sale.transfer_amount || sale.transferAmount) || 0,
          // QA-07: descuento global del ticket tambien viaja al sincronizar
          discount: Number(sale.discount || sale.discount_amount) || 0,
          isOfflineSync: true,
          // IDEM-01: reenviar la MISMA clave de idempotencia del intento original.
          // El servidor calcula opId = offlineId || idempotencyKey; si el primer
          // intento llegó al servidor pero la respuesta se perdió, el reintento
          // debe usar la misma clave o la venta se insertaría duplicada.
          offlineId: sale.idempotency_key || sale.local_id,
          idempotencyKey: sale.idempotency_key || sale.local_id
        }, { timeout: 7000 });

        if (res.data?.success) {
          await markSaleSynced(sale.local_id, res.data.saleId);
          salesUploaded++;
        } else {
          const errMsg = res.data?.error || 'Respuesta no exitosa del servidor';
          errors.push(`${sale.local_id}: ${errMsg}`);
        }
      } catch (err) {
        const errMsg = err?.response?.data?.error || err.message;
        console.warn(`[AutoSync] Error subiendo venta ${sale.local_id}:`, errMsg);
        errors.push(`${sale.local_id}: ${errMsg}`);
      }
    }

    // 2. Sincronizar traslados offline pendientes (si los hay)
    const pendingTransfers = await getPendingTransfers();
    for (const trf of pendingTransfers) {
      try {
        let res;
        // Si el traslado ya fue recibido localmente (por QR o contingencia offline), usar el endpoint de importación QR
        if (trf.status === 'received' || trf.is_received) {
          res = await api.post('/transfers/qr-import', {
            qrData: trf,
            action: 'apply'
          }, { timeout: 7000 });
        } else {
          // Si es un traslado nuevo originado en este dispositivo
          const payload = {
            source_inventory: trf.source_inventory || trf.src || trf.from_inventory || 'alm',
            target_inventory: trf.target_inventory || trf.tgt || trf.to_inventory || 'mch1',
            items: (trf.items || []).map(it => ({
              product_id: it.product_id || it.pid || it.id,
              quantity: Number(it.quantity || it.qty || 1)
            })),
            notes: trf.notes || trf.note || '',
            isOfflineSync: true,
            offlineId: trf.local_id
          };
          res = await api.post('/transfers', payload, { timeout: 7000 });
        }

        if (res.data?.success) {
          await markTransferSynced(trf.local_id);
          transfersUploaded++;
        } else {
          const errMsg = res.data?.error || 'Respuesta no exitosa al sincronizar traslado';
          errors.push(`Traslado ${trf.local_id}: ${errMsg}`);
        }
      } catch (err) {
        const errMsg = err?.response?.data?.error || err.message;
        console.warn(`[AutoSync] Error subiendo traslado ${trf.local_id}:`, errMsg);
        errors.push(`Traslado ${trf.local_id}: ${errMsg}`);
      }
    }

    let expensesUploaded = 0;
    // 2.5. Sincronizar gastos offline pendientes (EXP-01)
    const pendingExpenses = await getPendingExpenses();
    for (const exp of pendingExpenses) {
      try {
        const res = await api.post('/expenses', {
          type: exp.type || 'Otros',
          amount: Number(exp.amount) || 0,
          description: exp.description || '',
          payment_method: exp.payment_method || 'cash',
          amount_cash: exp.amount_cash != null ? Number(exp.amount_cash) : undefined,
          amount_transfer: exp.amount_transfer != null ? Number(exp.amount_transfer) : undefined,
          isOfflineSync: true,
          offlineId: exp.local_id
        }, { timeout: 7000 });

        if (res.data?.success) {
          await markExpenseSynced(exp.local_id, res.data.id);
          expensesUploaded++;
        } else {
          const errMsg = res.data?.error || 'Respuesta no exitosa del servidor';
          errors.push(`Gasto ${exp.local_id}: ${errMsg}`);
        }
      } catch (err) {
        const errMsg = err?.response?.data?.error || err.message;
        console.warn(`[AutoSync] Error subiendo gasto ${exp.local_id}:`, errMsg);
        errors.push(`Gasto ${exp.local_id}: ${errMsg}`);
      }
    }

    // 3. Subir logs de telemetría y diagnósticos pendientes
    try {
      await flushOfflineLogs();
    } catch (_) {}

    // 4. Precachear datos maestros para uso 100% offline (Catálogo, Usuarios, Nexus y sus imágenes)
    try {
      const [prodsRes, usersRes, nexusRes] = await Promise.allSettled([
        fetchProducts(''),
        api.get('/users'),
        api.get('/nexus/nodes?active=true')
      ]);
      if (prodsRes.status === 'fulfilled' && Array.isArray(prodsRes.value)) {
        await saveProductsLocal(prodsRes.value);
        // Pre-cargar imágenes de productos en caché del Service Worker
        if ('caches' in window) {
          const imgCache = await caches.open('images-cache');
          for (const p of prodsRes.value.slice(0, 50)) {
            const imgUrl = p.image_url || p.image || (Array.isArray(p.images) ? p.images[0] : null);
            if (imgUrl && typeof imgUrl === 'string' && !imgUrl.startsWith('data:')) {
              const fullUrl = imgUrl.startsWith('http') ? imgUrl : (imgUrl.startsWith('/') ? imgUrl : `/${imgUrl}`);
              imgCache.add(fullUrl).catch(() => {});
            }
          }
        }
      }
      if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value?.data)) {
        await saveUsersLocal(usersRes.value.data);
        // Pre-cargar avatares de usuarios en caché
        if ('caches' in window) {
          const imgCache = await caches.open('images-cache');
          for (const u of usersRes.value.data) {
            if (u.avatar_url && typeof u.avatar_url === 'string' && !u.avatar_url.startsWith('data:')) {
              const fullUrl = u.avatar_url.startsWith('http') ? u.avatar_url : (u.avatar_url.startsWith('/') ? u.avatar_url : `/${u.avatar_url}`);
              imgCache.add(fullUrl).catch(() => {});
            }
          }
        }
      }
      if (nexusRes.status === 'fulfilled' && Array.isArray(nexusRes.value?.data)) {
        await saveNexusNodesLocal(nexusRes.value.data);
      }
      // Precachear tipos de gasto (EXP-01: gastos offline)
      try {
        const expTypesRes = await api.get('/expense-types', { timeout: 7000 });
        if (Array.isArray(expTypesRes.data)) {
          await saveExpenseTypesLocal(expTypesRes.data);
        }
      } catch (_) {}
    } catch (_) {}

    // 3. DEV-06: Sincronizar devoluciones offline pendientes (se suben con status 'pending'
    //    para que el Dueño/Admin las apruebe en el arqueo/cierre de sesión)
    try {
      const pendingReturns = await getPendingReturns();
      for (const ret of pendingReturns) {
        try {
          const formData = new FormData();
          formData.append('type', ret.type || 'new_product');
          formData.append('items', JSON.stringify(ret.items || []));
          formData.append('total_amount', Number(ret.total_amount) || 0);
          formData.append('notes', ret.notes || '');
          formData.append('inventory_id', ret.inventory_id || 'mch1');
          // QA-08: el método viaja también en las devoluciones hechas sin conexión
          formData.append('payment_method', ret.payment_method || 'cash');
          formData.append('status', 'pending');
          // Las imágenes offline se capturan como dataURL/blob; convertimos cada una a Blob
          for (let i = 0; i < (ret.images || []).length; i++) {
            const img = ret.images[i];
            let blob = null;
            if (img instanceof Blob) blob = img;
            else if (typeof img === 'string' && img.startsWith('data:')) {
              const [meta, b64] = img.split(',');
              const mime = (meta.match(/data:(.*?);/) || [])[1] || 'image/jpeg';
              blob = await (await fetch(img)).blob();
            }
            if (blob) formData.append(`evidence_${i}`, blob, `evidence_${i}.jpg`);
          }
          const res = await api.post('/returns', formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            timeout: 7000
          });
          if (res.data?.success) {
            await markReturnSynced(ret.local_id, res.data.id);
            returnsUploaded++;
          } else {
            errors.push(`${ret.local_id}: ${res.data?.error || 'Error subiendo devolución'}`);
          }
        } catch (err) {
          const errMsg = err?.response?.data?.error || err.message;
          console.warn(`[AutoSync] Error subiendo devolución ${ret.local_id}:`, errMsg);
          errors.push(`${ret.local_id}: ${errMsg}`);
        }
      }
    } catch (e) {
      console.warn('[AutoSync] Error leyendo devoluciones pendientes:', e.message);
    }

    const counts = await getPendingCounts();
    notifySync({
      type: 'complete',
      salesUploaded,
      transfersUploaded,
      counts,
      errors,
      silent
    });

    return {
      success: errors.length === 0,
      salesUploaded,
      transfersUploaded,
      returnsUploaded,
      expensesUploaded,
      errors,
      remainingPending: counts.totalPending
    };
  } catch (globalErr) {
    console.error('[AutoSync] Error crítico en auto-sincronización:', globalErr);
    notifySync({ type: 'error', error: globalErr, silent });
    return { success: false, error: globalErr.message };
  } finally {
    isSyncInProgress = false;
  }
}

let autoSyncInitialized = false;

// Triggers an immediate non-blocking sync attempt
export function triggerImmediateSync(reason = 'manual') {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  performFullSync(true).catch(e => console.warn(`[AutoSync] Error en sync (${reason}):`, e));
}

/**
 * Inicializa el observador global de red y polling automático
 */
export function initAutoSyncEngine() {
  if (autoSyncInitialized || typeof window === 'undefined') return;
  autoSyncInitialized = true;

  console.log('[AutoSyncEngine] Motor de sincronización automática activado con detección rápida');

  // 1. Sincronizar de inmediato al detectar 'online'
  window.addEventListener('online', () => {
    console.log('[AutoSyncEngine] Evento online detectado: sincronizando de inmediato...');
    triggerImmediateSync('event:online');
  });

  // 2. Sincronizar de inmediato cuando el usuario regresa o desbloquea la app (visibilidad/enfoque)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      console.log('[AutoSyncEngine] Pestaña visible: verificando pendientes...');
      triggerImmediateSync('event:visible');
    }
  });

  window.addEventListener('focus', () => {
    if (navigator.onLine) {
      triggerImmediateSync('event:focus');
    }
  });

  // 3. Polling adaptativo rápido: cada 6 segundos si hay pendientes, cada 20s si está en reposo
  setInterval(async () => {
    if (!navigator.onLine) return;
    try {
      const counts = await getPendingCounts();
      if (counts.totalPending > 0) {
        console.log(`[AutoSyncEngine] Polling detectó ${counts.totalPending} operaciones pendientes. Sincronizando...`);
        await performFullSync(true);
      }
    } catch (_) {}
  }, 6000);

  // 4. Intento inmediato al cargar la app
  setTimeout(() => {
    if (navigator.onLine) {
      triggerImmediateSync('app:init');
    }
  }, 800);
}
