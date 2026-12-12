import axios from 'axios';
import { saveProductsLocal, getProductsLocal, deleteProductsLocal, getMetaLocal, setMetaLocal } from './lib/localDB';
import { consumeClickCorrelationId, logEvent, getLastClick } from './lib/eventLog';

const API_URL = import.meta.env.VITE_API_URL || '/api';

// Configuración de Axios. Timeout holgado: en red Tailscale/móvil el primer hit
// puede tardar >3s. El modo offline NO depende de este timeout (usa navigator.onLine
// + IndexedDB antes de intentar la red), así que un timeout corto solo causa falsos errores.
const api = axios.create({
  baseURL: API_URL,
  timeout: 12000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Solo lectura: el backend resuelve autorización según el usuario autenticado.
export const getCashCompanyBalances = (companyId, custody) => api.get('/cash-company/v1/balances', { params: { companyId, custody } });
export const getCashCompanyOperations = (companyId, custody) => api.get('/cash-company/v1/operations', { params: { companyId, custody } });

// Interceptor para Token + correlation-id (EVENT LOG v2)
api.interceptors.request.use(config => {
  const token = localStorage.getItem('session_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // Cada peticion lleva un id de correlacion que el backend registra en su linea HTTP.
  // Si el clic del usuario genero un cid pendiente (<3 s), se consume aqui:
  // asi clic -> peticion -> error quedan encadenados por el mismo cid.
  const cid = consumeClickCorrelationId();
  config.headers['x-correlation-id'] = cid;
  config.metadata = { cid, start: Date.now() };
  return config;
});

// Interceptor para Errores de Auth (401/403)
api.interceptors.response.use(
  response => response,
  error => {
    // No redirigir si es el endpoint de sesión (para permitir SessionGuard funcionar)
    const isSessionEndpoint = error.config?.url?.includes('/sessions/');
    
    // FIX E19 (2026-09-20): solo 401 cierra la sesion. Un 403 es "sin permiso"
    // con sesion valida (p.ej. vendedor -> endpoint admin); desloguear ahi
    // expulsaba al usuario y lo redirigia a /. El 403 lo maneja quien llamo.
    try {
      const cfg = error.config || {};
      const cid = cfg.metadata?.cid || cfg.headers?.['x-correlation-id'] || null;
      const status = error.response?.status;
      const serverMsg = error.response?.data?.error || error.response?.data?.message || null;
      const lc = getLastClick();
      logEvent(status >= 500 ? 'error' : 'warn', 'API_ERROR',
        `${(cfg.method || 'GET').toUpperCase()} ${cfg.url || '?'} -> ${status || 'SIN_RED'}${serverMsg ? ': ' + String(serverMsg).slice(0, 200) : ''}`,
        {
          cid,
          status: status || null,
          method: cfg.method || null,
          url: (cfg.baseURL || '') + (cfg.url || ''),
          serverMsg: serverMsg ? String(serverMsg).slice(0, 500) : null,
          responseData: error.response?.data ? JSON.stringify(error.response.data).slice(0, 2000) : null,
          lastClick: lc ? (lc.desc + ' @' + lc.path) : null,
          lastClickTs: lc ? lc.ts : null
        });
    } catch (_) {}
    if (error.response && error.response.status === 401 && !isSessionEndpoint) {
      // Si es un error de autenticación, cerrar sesión limpiamente.
      // FIX 2026-09-27 (sesion zombie): antes solo se borraban 4 claves y quedaban
      // mch_user_data + claves de rol; el AuthGuard veia mch_user_data y renderizaba
      // la app como "logueada" con un token muerto -> cada fetch daba 401 en loop y
      // la UI mostraba "No autenticado" con todo aparentemente iniciado.
      // Ahora se borra TODA la identidad local y se va directo a /login.
      console.warn('Sesión expirada o inválida. Cerrando sesión...');
      [
        'session_token', 'token', 'isAuthenticated', 'currentUser', 'user_id',
        'mch_user_data', 'mch_user_email', 'mch_user_role', 'mch_current_role',
        'mch_current_user_name',
      ].forEach(k => localStorage.removeItem(k));

      // FIX 2026-09-21: no redirigir desde /login. El precache del AutoSyncEngine
      // corre en cada arranque (incluso en /login sin sesion); redirigir ahi
      // formaba un loop de recarga cada ~1s.
      const _authPath = window.location.pathname;
      if (_authPath !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// --- AUTH ---
export const getDeviceId = () => {
  let deviceId = localStorage.getItem('mch_device_id');
  if (!deviceId) {
    deviceId = 'dev_' + Math.random().toString(36).substring(2) + Date.now().toString(36);
    localStorage.setItem('mch_device_id', deviceId);
  }
  return deviceId;
};

export const login = async (username, pin, deviceId = getDeviceId()) => {
  const res = await api.post('/login', { username, pin, deviceId });
  return res.data;
};

export const register = async (username, email, pin, deviceId = getDeviceId()) => {
  const res = await api.post('/register', { username, email, pin, deviceId });
  return res.data;
};

export const sendOtp = async (email, deviceId = getDeviceId()) => {
  const res = await api.post('/auth/send-otp', { email, deviceId });
  return res.data;
};

export const verifyOtp = async (email, code, pin, deviceId = getDeviceId()) => {
  const res = await api.post('/auth/verify-otp', { email, code, pin, deviceId });
  return res.data;
};

export const getCurrentUser = async () => {
  const res = await api.get('/auth/me');
  return res.data;
};

export const updateSecurityConfig = async (config) => {
  const res = await api.post('/auth/security-config', config);
  return res.data;
};

export const getSecurityConfig = async () => {
  const res = await api.get('/auth/security-config');
  return res.data;
};

export const toggle2FA = async (enabled, pin) => {
  const res = await api.patch('/auth/2fa', { enabled, pin });
  return res.data;
};

// --- INVENTORIES (SEDES) ---
export const fetchInventories = async () => {
  if (!navigator.onLine) {
    try {
      const cached = localStorage.getItem('mch_cached_inventories');
      if (cached) return JSON.parse(cached);
    } catch (_) {}
    return [
      { id: 'alm', name: 'Almacén Central', is_default: 1 },
      { id: 'mch1', name: 'MCH 1', is_default: 0 },
      { id: 'mch2', name: 'MCH 2', is_default: 0 }
    ];
  }
  try {
    const res = await api.get('/inventories', { timeout: 8000 });
    if (Array.isArray(res.data) && res.data.length > 0) {
      localStorage.setItem('mch_cached_inventories', JSON.stringify(res.data));
    }
    return res.data;
  } catch (err) {
    try {
      const cached = localStorage.getItem('mch_cached_inventories');
      if (cached) return JSON.parse(cached);
    } catch (_) {}
    return [
      { id: 'alm', name: 'Almacén Central', is_default: 1 },
      { id: 'mch1', name: 'MCH 1', is_default: 0 },
      { id: 'mch2', name: 'MCH 2', is_default: 0 }
    ];
  }
};

// --- PRODUCTS ---
export const fetchProducts = async (search = '', inventoryId = '') => {
  // 1. Si no hay conexión, responder inmediatamente desde IndexedDB local
  if (!navigator.onLine) {
    try {
      const localProducts = await getProductsLocal(search, inventoryId);
      return localProducts || [];
    } catch (dbErr) {
      console.error('[API] Error leyendo IndexedDB local offline:', dbErr);
      return [];
    }
  }

  // 2. Si hay búsqueda específica con texto, consultar directo con filtro
  if (search && search.trim()) {
    try {
      const params = new URLSearchParams();
      params.append('search', search.trim());
      if (inventoryId) params.append('inventoryId', inventoryId);
      const res = await api.get(`/products?${params.toString()}`, { timeout: 8000 });
      return res.data;
    } catch (err) {
      return (await getProductsLocal(search, inventoryId)) || [];
    }
  }

  // 3. Flujo Delta Sync: Si ya tenemos catálogo local, pedir solo lo modificado desde la última marca de tiempo
  try {
    const localCatalog = await getProductsLocal('', inventoryId);
    const lastSync = await getMetaLocal('last_catalog_sync');

    if (localCatalog && localCatalog.length > 0 && lastSync) {
      const params = new URLSearchParams();
      params.append('since', lastSync);
      if (inventoryId) params.append('inventoryId', inventoryId);

      const res = await api.get(`/products/sync?${params.toString()}`, { timeout: 8000 });
      const delta = res.data;

      if (delta && delta.products && Array.isArray(delta.products)) {
        if (delta.products.length > 0) {
          // Solo se modificaron algunos productos: fusionar en IndexedDB local sin re-descargar todo
          await saveProductsLocal(delta.products);
          console.log(`[DeltaSync] Sincronización incremental completada: ${delta.products.length} productos actualizados.`);
        }
        // RECONCILIACIÓN: borrar localmente los productos que ya NO existen en el server
        // (evita "fantasmas" tipo tmp_qa_* del QA que quedan para siempre en la caché).
        try {
          const localIds = new Set(localCatalog.map(p => String(p.id)));
          const fullRes = await api.get(`/products${inventoryId ? `?inventoryId=${encodeURIComponent(inventoryId)}` : ''}`, { timeout: 10000 });
          if (Array.isArray(fullRes.data)) {
            const serverIds = new Set(fullRes.data.map(p => String(p.id)));
            const ghostIds = [...localIds].filter(id => !serverIds.has(id));
            if (ghostIds.length > 0) {
              await deleteProductsLocal(ghostIds);
              console.log(`[DeltaSync] Reconciliación: ${ghostIds.length} productos eliminados de la caché local (ya no existen en el server).`);
            }
          }
        } catch (reconErr) {
          console.warn('[DeltaSync] Reconciliación fallida (no bloquea el flujo):', reconErr?.message);
        }
        if (delta.server_time) {
          await setMetaLocal('last_catalog_sync', delta.server_time);
        }
        return await getProductsLocal('', inventoryId);
      }
    }

    // 4. Carga inicial completa (primer arranque o sin sync previo)
    const params = new URLSearchParams();
    if (inventoryId) params.append('inventoryId', inventoryId);
    const queryString = params.toString() ? `?${params.toString()}` : '';

    const res = await api.get(`/products${queryString}`, { timeout: 10000 });
    const products = res.data;

    if (Array.isArray(products)) {
      // RECONCILIACIÓN en carga completa: purgar de la caché local cualquier producto
      // que ya no exista en el server (fantasmas de QA o productos eliminados).
      try {
        const localCatalog2 = await getProductsLocal('', inventoryId);
        if (localCatalog2 && localCatalog2.length > 0) {
          const serverIds = new Set(products.map(p => String(p.id)));
          const ghostIds = localCatalog2.map(p => String(p.id)).filter(id => !serverIds.has(id));
          if (ghostIds.length > 0) {
            await deleteProductsLocal(ghostIds);
            console.log(`[CatalogSync] Reconciliación: ${ghostIds.length} productos fantasma eliminados de la caché local.`);
          }
        }
      } catch (reconErr) {
        console.warn('[CatalogSync] Reconciliación fallida (no bloquea):', reconErr?.message);
      }
      if (products.length > 0) {
        saveProductsLocal(products).catch(() => {});
        setMetaLocal('last_catalog_sync', new Date().toISOString()).catch(() => {});
      }
    }
    return products;
  } catch (error) {
    console.warn('[API] Servidor no disponible o error en sync, cargando desde IndexedDB local...', error.message);
    try {
      const localProducts = await getProductsLocal(search, inventoryId);
      if (localProducts && localProducts.length > 0) {
        return localProducts;
      }
    } catch (dbErr) {
      console.error('[API] Error leyendo IndexedDB local:', dbErr);
    }
    return [];
  }
};

export const createProduct = async (formData) => {
  const res = await api.post('/products', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

// --- STOCK ADJUSTMENTS ---
export const adjustStock = async (product_id, inventory_id, quantity, type) => {
  // type: 'set', 'add', 'subtract'
  const res = await api.post('/inventory/adjustment', {
    product_id,
    inventory_id,
    quantity,
    type
  });
  return res.data;
};

export const fetchDashboardStats = async (params = {}) => {
  const query = new URLSearchParams(params).toString();
  // Timeout ampliado: el dashboard agrega todo el histórico y en red móvil (Tailscale) 3s se quedan cortos
  try {
    const res = await api.get(`/dashboard/stats?${query}`, { timeout: 15000 });
    localStorage.setItem('mch_cached_dashboard', JSON.stringify(res.data));
    return res.data;
  } catch (err) {
    // Fallback offline: mostrar últimos datos cacheados en vez de pantalla de error
    const cached = localStorage.getItem('mch_cached_dashboard');
    if (cached) {
      const data = JSON.parse(cached);
      data._fromCache = true;
      return data;
    }
    throw err;
  }
};

export const fetchSettings = async () => {
  if (!navigator.onLine) {
    try {
      const cached = localStorage.getItem('mch_cached_settings');
      if (cached) return JSON.parse(cached);
    } catch (_) {}
    return {
      PRIMARY_CURRENCY: 'MXN',
      RATE_USD_MN: 550,
      RATE_MXN_USD: 19,
      RATE_EUR_MN: 590,
      MARGIN_MULTIPLIER: 3.5
    };
  }
  try {
    const res = await api.get('/settings', { timeout: 8000 });
    if (res.data) {
      localStorage.setItem('mch_cached_settings', JSON.stringify(res.data));
    }
    return res.data;
  } catch (err) {
    try {
      const cached = localStorage.getItem('mch_cached_settings');
      if (cached) return JSON.parse(cached);
    } catch (_) {}
    return {
      PRIMARY_CURRENCY: 'MXN',
      RATE_USD_MN: 550,
      RATE_MXN_USD: 19,
      RATE_EUR_MN: 590,
      MARGIN_MULTIPLIER: 3.5
    };
  }
};

// --- INVENTORY CRUD ---

export const createInventory = async (name) => {
  const res = await api.post('/inventories', { name });
  return res.data;
};

export const deleteInventory = async (id) => {
  await api.delete(`/inventories/${id}`);
};

// Product CRUD (Advanced)
export const updateProduct = async (id, formData) => {
  const res = await api.put(`/products/${id}`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

export const deleteProduct = async (id) => {
  await api.delete(`/products/${id}`);
};

export const deleteProductsBulk = async (ids) => {
  const res = await api.post('/products/bulk-delete', { ids });
  return res.data;
};

// --- EXCEL-04: Etiquetas de productos ---
export const fetchProductTags = async () => {
  const res = await api.get('/product-tags');
  return res.data;
};

export const createProductTag = async (name) => {
  const res = await api.post('/product-tags', { name });
  return res.data;
};

export const restoreBackup = async (backupData) => {
  const res = await api.post('/restore-json', backupData);
  return res.data;
};

// Migration
export const migrateLegacyData = async () => {
  const res = await api.post('/admin/migrate-legacy');
  return res.data;
};

export const uploadMnxFile = async (formData) => {
  const res = await api.post('/admin/upload-mnx', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
  return res.data;
};

export const checkLocalMnx = async () => {
  const res = await api.get('/admin/check-mnx');
  return res.data;
};

export const extractLocalMnx = async () => {
  const res = await api.post('/admin/extract-local-mnx');
  return res.data;
};

// Legacy History
export const fetchLegacyHistory = async (type) => {
  const res = await api.get(`/admin/legacy-history/${type}`);
  return res.data;
};


export const unifyProducts = async (productIds, data) => {
  const res = await api.post('/products/unify', { productIds, ...data });
  return res.data;
};

// --- NEXUS ---
// --- ENTRADAS HISTÓRICAS (entry docs) ---
// company_id es opcional: el server filtra por empresa (e incluye siempre los
// documentos legacy con company_id NULL). Sin parámetro mantiene el contrato viejo.
export const fetchEntryDocs = async (params = {}) => {
  const query = new URLSearchParams();
  for (const key of ['company_id', 'inventory_id']) {
    const value = params ? params[key] : undefined;
    if (value !== undefined && value !== null && String(value).trim() !== '') query.set(key, String(value));
  }
  const qs = query.toString();
  return (await api.get(`/entry-docs${qs ? `?${qs}` : ''}`)).data;
};
export const fetchEntryDoc = async (id) => (await api.get(`/entry-docs/${id}`)).data;
export const createEntryDoc = async (payload) => (await api.post('/entry-docs', payload)).data;
// Flujo de borradores avanzado. Mantiene compatibilidad con el POST histórico.
export const createEntryDraft = async (payload) => (await api.post('/entry-docs/drafts', payload)).data;
// El server expone la resolución como PATCH (no POST); antes apuntaba al verbo equivocado.
export const resolveEntryDocItem = async (docId, itemId, payload) => (await api.patch(`/entry-docs/${docId}/items/${itemId}/resolve`, payload)).data;
export const applyEntryDoc = async (id) => (await api.post(`/entry-docs/${id}/apply`)).data;
// Acciones auditables: archivar un borrador nunca borra su evidencia; anular una
// aplicada requiere motivo para que el backend haga la compensación registrada.
export const archiveEntryDoc = async (id) => (await api.post(`/entry-docs/${id}/archive`)).data;
export const voidEntryDoc = async (id, reason) => (await api.post(`/entry-docs/${id}/void`, { reason })).data;
export const updateEntryDocHeader = async (id, patch) => (await api.patch(`/entry-docs/${id}`, patch)).data;
export const updateEntryDocItems = async (id, payload) => (await api.put(`/entry-docs/${id}/items`, payload)).data;

export const fetchNexusNodes = async (archived = false) => (await api.get(`/nexus/nodes?${archived ? 'archived=true' : 'active=true'}`)).data;
export const createNexusNode = async node => (await api.post('/nexus/nodes', node)).data;
export const updateNexusNode = async (id, patch) => (await api.patch(`/nexus/nodes/${id}`, patch)).data;
export const archiveNexusNode = async id => (await api.post(`/nexus/nodes/${id}/archive`)).data;
export const restoreNexusNode = async id => (await api.post(`/nexus/nodes/${id}/restore`)).data;
export const deleteNexusNodePermanent = async id => (await api.delete(`/nexus/nodes/${id}`)).data;

// QA tarea 12: mermas con evidencia
export const fetchMermas = async (inventory = '', limit = 8) =>
  (await api.get('/mermas', { params: { inventory: inventory || undefined, limit } })).data;
export const createMerma = async (payload) => (await api.post('/mermas', payload)).data;

export default api;
