# QA — Divisas, Caja, Banquero y Bonuses

**Ejecutado**: 19/09/2026 · 22 botones testeados · Playwright contra http://localhost:3002 (+ vite dev 5173 y server efímero 3903 para verificar fixes server-side).

## Casos de uso verificados

| # | Caso de uso | Resultado |
|---|---|---|
| 1 | Login qa_agente (username + PIN) | ✅ OK |
| 2 | Abrir sesión de POS con fondo inicial ($100) | ✅ OK — sesión creada |
| 3 | Registrar Gasto: abrir modal, tipo precargado | 🐛 **EXP-03**: el modal abría con monto pre-rellenado ($100 invisible) → un click en "Registrar" creaba un gasto real sin cargar nada. **FIX**: `setAmount('')` en ambos paths (API + cache IndexedDB). |
| 4 | Registrar Gasto con error 4xx del server | 🐛 **EXP-04**: el error de validación se cacheaba en IndexedDB para "sincronizar después" (gasto fantasma). **FIX**: solo errores de red van a offline; 4xx muestra alerta y no persiste. |
| 5 | Registrar Gasto $10 en sesión abierta | ✅ OK — descuenta de caja. |
| 6 | Cierre de turno — "Efectivo Total en Caja" | ✅ OK: 100 (fondo) − 10 (gasto QA) = $90. Regla canónica validada. |
| 7 | Modal Salarios (POS) | 🐛 **KANB-E**: white-screen crash total (`null.length`) si el fetch de solicitudes tardaba/fallaba. **FIX**: render chequea `requests === null` antes de mapear. Verificado sin crash. |
| 8 | Control de Efectivo — carga de página y saldos | ✅ OK, sin errores de consola ni red. |
| 9 | Registrar Ingreso (inyección) con monto vacío | ✅ Validación "Ingresá un monto" correcta. |
| 10 | Ajustar (override) bolsa con input vacío | 🐛 **CAJA-OVR**: `ovrMsg` se seteaba pero nunca se renderizaba — feedback invisible al Dueño. **FIX**: renderizado del mensaje (verde/rojo según ok). Verificado. |
| 11 | Registrar Conteo (conteo físico) con TODO vacío | 🚨 **CAJA-CNT**: guardaba 0 en las 4 divisas y generaba diff de −48.212.7xx contra la caja real. **FIX server**: rechazo 400 "Ingresá al menos un valor contado". Verificado en instancia efímera; filas QA borradas de `cash_physical_counts`. |
| 12 | Token de sesión inválido en request | 🚨 **SEGURIDAD**: `authenticate` y el middleware global caían a `getFallbackUser()` → movimientos atribuidos en silencio al owner real (ej. mismo usuario con sesión en otro dispositivo). **FIX server**: token presente pero inválido → 401 "Sesión inválida o expirada". Sin token sigue el fallback (modo offline). Verificado 401 en instancia efímera. |
| 13 | /configuracion — primer render | 🐛 **SET-01**: `ReferenceError: settingsData is not defined` → página entera en blanco (crash). **FIX**: default 1000 en estado inicial + merge completo en carga (SET-01b: BANKER_THRESHOLD se perdía en cada recarga). Verificado: página renderiza y "Bonus guardado. Los nuevos umbrales aplican..." |
| 14 | Bonus de trabajador (EXCEL-12) — panel en POS | ✅ "BONUS DE TRABAJADOR" visible con progreso. |
| 15 | BonusSettingsPanel en /configuracion | ✅ Guardado de umbrales OK. |
| 16 | /admin/banquero — carga | ✅ OK (HISTORIALES visibles; pruebas de entrega cortadas por fin de sesión — pendiente re-test). |
| 17 | /api/products/sync con `since` ISO | 🐛 **QA-2b**: string-compare `'T' > ' '` salteaba productos nuevos en delta-sync. **FIX**: normalización a `YYYY-MM-DD HH:MM:SS`. |
| 18 | Delta-sync sin etiquetas EXCEL-04 | 🐛 **QA-4**: el delta-sync no incluía tags. **FIX**: mapa `product_tag_map` incluido en la respuesta. |

## Fixes aplicados (todos verificados con `node --check` + test en vivo)

- `server/index.js`: auth 401 (x2), validación physical-count, normalización `since`, tags en sync.
- `client/src/components/POSLayout.jsx`: EXP-03, EXP-04.
- `client/src/components/WageRequestsPanel.jsx`: KANB-E.
- `client/src/pages/CashControlPage.jsx`: CAJA-OVR.
- `client/src/pages/SettingsPage.jsx`: SET-01/01b.

## Pendiente de re-test

- Flujo completo de entrega a banquero (form completo + reversión).
- Compra de divisas desde CurrencyPurchaseModal (flujo con DELETE de reversión).
