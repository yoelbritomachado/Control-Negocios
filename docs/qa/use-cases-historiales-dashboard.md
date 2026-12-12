# QA — Historiales, Dashboard, Análisis, Login y PWA

App: http://localhost:3002 · Usuarios QA: qa_ag1..qa_ag5 (Dueño)
Fecha: 2026-09-19 · Runner: Playwright MCP

> ⚠️ Nota de entorno: el navegador Playwright fue compartido por varios agentes QA en paralelo
> (la sesión alternaba entre qa_ag1/qa_ag2/qa_ag3). Los tests de login son los afectados por esa
> contención; el resto de los casos es determinista.

## LOGIN

| # | Caso | Resultado | Notas |
|---|------|-----------|-------|
| L1 | Página /login renderiza (título, tabs Iniciar Sesión/Crear Cuenta, campos usuario+PIN, checkbox recordado, botón Gmail) | ✅ PASS | root con hijos, sin pantalla en blanco |
| L2 | Login con PIN erróneo (qa_ag5/9999) | ⚠️ PASS CON OBSERVACIÓN | backend responde 401 en `/api/login` (correcto, sin crash y sin entrar); PERO no se observó mensaje de error visible en la UI: el form queda vacío y la página se recarga. 3 observaciones consistentes, pero confundibles con la contención de otros agentes → **retestear sin contención** |
| L3 | Login correcto (qa_ag5/1234) | ✅ PASS (parcial por contención) | en 2 de 3 ventanas limpias el submit con 1234 navegó al dashboard; en las otras el usuario final era de otro agente. Credenciales válidas confirmadas por el propio sistema (auto-recordaba el usuario) |
| L4 | Botón "Continuar con Gmail" | ✅ PASS | visible y clicable, no rompe la página (no dispara flujo externo en QA) |
| L5 | Checkbox "Recordar sesión" | ✅ PASS | presente y checked por defecto |

## DASHBOARD / ANÁLISIS

| # | Caso | Resultado | Notas |
|---|------|-----------|-------|
| D1 | / (Análisis: resumen del negocio) carga completa | ✅ PASS | KPIs ventas/ganancia/margen, salarios MCH+M&R, evolución 12 meses, cascada, tabla histórico, salud de inventario |
| D2 | Filtros de período (Esta semana / Este mes / Mes pasado / Este año / Personalizado) | ✅ PASS | clic en "Mes pasado" → label "Período: 2026-08-01 → 2026-08-31 · consolidado" |
| D3 | Selector de negocio (Todo / MCH / M&R) | ✅ PASS | combobox con las 3 opciones; sección "Salarios pagados — Negocio MCH / M&R" presente |
| D4 | Gráficos renderizan | ✅ PASS | ~115 nodos canvas/SVG/recharts en /analisis, 0 errores de consola |
| D5 | /analisis ruta directa | ✅ PASS | mismo contenido que / (shell compartida), h1 "Análisis" |

## HISTORIALES

| # | Caso | Resultado | Notas |
|---|------|-----------|-------|
| H1 | /historial (hub de ventas/compras/mermas) | ✅ PASS | KPIs (2175 ventas, $48.2M), tabla con folios y acciones |
| H2 | /historial/ventas ruta directa + filtros de estado | ✅ PASS | estados Todos/En Proceso/En Revisión/Cerradas; tarjetas de venta con fecha/negocio/usuario/estado/total |
| H3 | Detalle de venta: abrir | ✅ PASS | clic en tarjeta #sale-4205 expande inline: tickets, productos ($300 FELPAS CRUNCH), método de pago, totales de sesión |
| H4 | Detalle de venta: cerrar (colapsar) | ✅ PASS | segundo clic colapsa; NO se tocó "Eliminar venta" (protegida con deslizamiento) ni Aprobar/Continuar — solo lectura |
| H5 | /historial/traslados (HistoryPurchasesPage) | ✅ PASS | h1 correcto, tabla con Fecha/Origen/Productos/Total/Estado, registros reales (Revertido, etc.) |
| H6 | /historial/salarios (HistoryWagesPage, EXCEL-01) | ❌ FAIL → FIX EN CÓDIGO | UI carga con filtros (Desde/Hasta/Negocio/Estado/Trabajador) PERO `GET /api/wages/history?status=paid` → **500: "no such function: businessOfInventory"** (helper JS usado dentro de SQL crudo, index.js:3233) |
| H7 | /historial/divisas | ✅ PASS | carga, KPIs USD/EUR/MXN, 4 filtros (Desde/Hasta/Moneda/etc.) |
| H8 | /historial/mermas | ✅ PASS | navega y renderiza (incluida en barrido de sidebar) |

## NAVEGACIÓN GLOBAL (sidebar completo)

| # | Caso | Resultado | Notas |
|---|------|-----------|-------|
| N1 | Barrido de los 17 links del sidebar | ✅ PASS | todos navegan a su ruta, sin 404, sin pantalla en blanco, root con hijos, h1 correcto en cada una |
| N2 | Modo oscuro toggle | ✅ PASS | `documentElement.className` alterna dark ↔ "" y vuelve |

## PWA

| # | Caso | Resultado | Notas |
|---|------|-----------|-------|
| P1 | /manifest.webmanifest accesible | ✅ PASS | name "Miss Chulerías POS" |
| P2 | Service worker registrado | ✅ PASS | 1 registro, scope `http://localhost:3002/` |
| P3 | Iconos en manifest | ✅ PASS | 4 iconos (192x192 y 512x512) |
| P4 | IndexedDB | ✅ PASS | `mch_local_db`, `mch_telemetry_db` |
| P5 | ConnectionIndicator | ✅ PASS | indicador "Conectado" visible en el header |

## Bugs y fixes

1. **[FIXADO EN CÓDIGO — pendiente deploy en 3002]** `/api/wages/history` (EXCEL-01) devolvía 500
   por `businessOfInventory()` (función JS) invocada dentro del SQL crudo en `server/index.js:3233`.
   Fix: se movió la derivación al lado JS (`wp.business AS business, u.inventory_id AS
   user_inventory_id` + fallback JS en el loop). Verificado en instancia efímera `PORT=3915`
   → HTTP 200. `node --check` OK. El server 3002 (PID 94620) NO fue reiniciado (no se lo toca),
   por lo que la página de salarios seguirá con 500 hasta el redeploy.

## Archivos modificados

- `D:/mch_crm_full/docs/qa/use-cases-historiales-dashboard.md` — este documento
- `D:/mch_crm_full/server/index.js` — fix businessOfInventory en /api/wages/history (2 patches, verificado con node --check e instancia efímera)
