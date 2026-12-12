import React, { useState, useEffect, useCallback } from 'react';

// Roles disponibles
export const ROLES = {
  OWNER: { id: 'owner', label: 'Dueño', color: 'text-amber-400' },
  ADMIN: { id: 'admin', label: 'Administrador', color: 'text-cyan-400' },
  SELLER: { id: 'seller', label: 'Vendedor', color: 'text-emerald-400' }
};

const API_URL = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_URL) || '/api';

// VIEW-AS (2026-09-27): el backend es la fuente de verdad del rol real (DB)
// y del rol efectivo (sesión). Sin conexión se usan las claves locales.
async function fetchRoleState() {
  try {
    const token = localStorage.getItem('session_token') || localStorage.getItem('token');
    if (!token) return null;
    // FIX VIEW-AS-CACHE (2026-09-27): no-store. Sin esto el navegador podia
    // servir el /api/auth/me cacheado (rol anterior) tras un switch-role y la
    // UI rebotaba a Dueno. El backend tambien manda Cache-Control: no-store.
    const res = await fetch(`${API_URL}/auth/me`, {
      headers: { 'Authorization': `Bearer ${token}` },
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.authenticated) return null;
    const realRole = data.realRole || (data.user && data.user.role) || null;
    const effectiveRole = data.effectiveRole || realRole;
    if (!realRole) return null;
    return { realRole, effectiveRole };
  } catch (_) {
    return null;
  }
}

export function useRole() {
  // currentRole = rol EFECTIVO (lo que la UI muestra y respeta: view-as incluido)
  const [currentRole, setCurrentRole] = useState(() => {
    const eff = localStorage.getItem('mch_current_role');
    const real = localStorage.getItem('mch_user_role');
    return eff || real || ROLES.SELLER.id; // FIX Módulo 6: sin rol guardado NO se asume Dueño (fail-closed)
  });

  // realRole = rol REAL de la DB (nunca cambia con el view-as)
  const [realRole, setRealRole] = useState(() => {
    const real = localStorage.getItem('mch_user_role');
    const eff = localStorage.getItem('mch_current_role');
    return real || eff || ROLES.SELLER.id; // FIX Módulo 6: fail-closed
  });

  const [userName, setUserName] = useState(() => {
    const saved = localStorage.getItem('mch_current_user_name');
    return saved || 'Yoel Brito';
  });

  const [userEmail, setUserEmail] = useState(() => {
    return localStorage.getItem('mch_user_email') || '';
  });

  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const u = localStorage.getItem('mch_user_data');
      return u ? JSON.parse(u) : null;
    } catch (_) {
      return null;
    }
  });

  // Sincronizar roles con el backend al montar (fuente de verdad).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const st = await fetchRoleState();
      if (!cancelled && st) {
        setRealRole(st.realRole);
        setCurrentRole(st.effectiveRole);
        localStorage.setItem('mch_user_role', st.realRole);
        localStorage.setItem('mch_current_role', st.effectiveRole);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const handleSyncRole = () => {
      try {
        const u = localStorage.getItem('mch_user_data');
        if (u) {
          const parsed = JSON.parse(u);
          setCurrentUser(parsed);
          // NOTA (2026-09-27): el rol efectivo/real YA NO se deriva de
          // mch_user_data (ese era el bug que revertía el cambio de rol al
          // recargar: user_data siempre trae el rol real). Solo datos de usuario.
          if (parsed.username) setUserName(parsed.username);
          if (parsed.email) setUserEmail(parsed.email);
          const rr = localStorage.getItem('mch_user_role');
          const er = localStorage.getItem('mch_current_role');
          if (rr) setRealRole(rr);
          if (er) setCurrentRole(er);
        } else {
          const savedRole = localStorage.getItem('mch_current_role') || localStorage.getItem('mch_user_role');
          const savedName = localStorage.getItem('mch_current_user_name');
          if (savedRole) setCurrentRole(savedRole);
          if (savedName) setUserName(savedName);
        }
      } catch (_) {}
    };

    window.addEventListener('storage', handleSyncRole);
    window.addEventListener('mch-role-changed', handleSyncRole);

    // Al montar, sincronizar inmediatamente con el usuario autenticado real
    handleSyncRole();

    return () => {
      window.removeEventListener('storage', handleSyncRole);
      window.removeEventListener('mch-role-changed', handleSyncRole);
    };
  }, []);

  // VIEW-AS (2026-09-27): cambiar el rol efectivo vía backend (solo el dueño
  // puede; el backend responde 403 en otro caso). No toca el rol real ni el
  // nombre de usuario. Recarga la página como promete la UI.
  const changeRole = useCallback(async (roleId) => {
    const key = String(roleId || '').toUpperCase();
    if (!ROLES[key]) return { ok: false, error: 'Rol inválido' };
    const token = localStorage.getItem('session_token') || localStorage.getItem('token');
    if (!token) return { ok: false, error: 'Sin sesión' };
    try {
      const res = await fetch(`${API_URL}/auth/switch-role`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ role: ROLES[key].id })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
      // Rol real intacto; solo cambia el efectivo.
      localStorage.setItem('mch_user_role', data.realRole);
      localStorage.setItem('mch_current_role', data.effectiveRole);
      setRealRole(data.realRole);
      setCurrentRole(data.effectiveRole);
      window.dispatchEvent(new Event('mch-role-changed'));
      // Recargar para aplicar cambios
      window.location.reload();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }, []);

  const setUserSession = useCallback((userData, token) => {
    if (token) localStorage.setItem('session_token', token);
    if (userData) {
      localStorage.setItem('mch_user_data', JSON.stringify(userData));
      localStorage.setItem('mch_user_email', userData.email || '');
      localStorage.setItem('mch_current_user_name', userData.username || userData.email || 'Usuario');
      const normalizedRole = (userData.role === 'owner' || userData.role === 'admin') ? userData.role : 'seller';
      localStorage.setItem('mch_user_role', normalizedRole);    // REAL (DB)
      localStorage.setItem('mch_current_role', normalizedRole); // efectivo = real al iniciar sesión
      setCurrentUser(userData);
      setUserName(userData.username || userData.email || 'Usuario');
      setUserEmail(userData.email || '');
      setRealRole(normalizedRole);
      setCurrentRole(normalizedRole);
    }
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('session_token');
    localStorage.removeItem('mch_user_data');
    localStorage.removeItem('mch_user_email');
    localStorage.removeItem('mch_user_role');
    localStorage.removeItem('mch_current_role');
    localStorage.removeItem('mch_current_user_name');
    window.location.href = '/login';
  }, []);

  const getRoleInfo = useCallback(() => {
    return Object.values(ROLES).find(r => r.id === currentRole) || ROLES.ADMIN;
  }, [currentRole]);

  // Rol EFECTIVO (view-as incluido): lo que ve y respeta la interfaz
  const isOwner = currentRole === ROLES.OWNER.id;
  const isAdmin = currentRole === ROLES.ADMIN.id || currentRole === ROLES.OWNER.id;
  const isSeller = currentRole === ROLES.SELLER.id;
  // Rol REAL (DB): para Nexus y para saber quién puede usar el "ver como"
  const isRealOwner = realRole === ROLES.OWNER.id;
  const isRealAdmin = realRole === ROLES.ADMIN.id || realRole === ROLES.OWNER.id;
  const viewAsActive = currentRole !== realRole;

  return {
    currentRole,
    realRole,
    userName,
    userEmail,
    user: currentUser,
    currentUser,
    setUserSession,
    logout,
    changeRole,
    getRoleInfo,
    isOwner,
    isAdmin,
    isSeller,
    isRealOwner,
    isRealAdmin,
    viewAsActive,
    ROLES
  };
}
