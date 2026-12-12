# 📊 CURRENT_STATE.md - Estado Actual del Proyecto

> **ESTADO GENERAL:** ✅ ESTABLE - Sistema funcional en desarrollo activo

**Fecha de actualización:** 2026-02-20  
**Versión del sistema:** v2.5+  
**Ambiente:** Local (SQLite) + Preparado para Railway (Producción)

---

## 🎯 Estado por Módulo

| Módulo | Estado | Último Cambio | Responsable |
|--------|--------|---------------|-------------|
| **POS (Punto de Venta)** | ✅ Estable | 2026-02-18 | Kimi |
| **Inventario** | ✅ Estable | 2026-02-18 | Kimi |
| **Devoluciones** | ✅ Estable | 2026-02-17 | Kimi |
| **Compras/Entradas** | ✅ Estable | 2026-02-18 | Kimi |
| **Control de Efectivo** | ✅ Estable | 2026-02-18 | Kimi |
| **Gestión de Usuarios** | ✅ Estable | 2026-02-18 | Kimi |
| **Configuración** | ✅ Estable | 2026-02-18 | Kimi |
| **Sistema Offline (PWA)** | ✅ Implementado | 2026-02-18 | Kimi |

---

## 🔥 Cambios Recientes (Últimos 7 días)

### 2026-09-25 - Fix: aristas de Nexus alineadas desde el primer render
**Tipo:** Bug Fix
**Estado:** ✅ Implementado y compilado

- **Problema:** al recargar Nexus, el origen de las aristas SVG quedaba desplazado del handle inferior hasta hacer pan o zoom.
- **Causa:** la ruta se calculaba inicialmente con una altura fallback de 160 px; la medición DOM posterior solo mutaba una ref y no provocaba un nuevo render.
- **Solución:** medir las alturas en `useLayoutEffect` y disparar una actualización cuando cambian, antes de pintar el frame inicial.
- **Verificación:** `npm run build` completado; el bundle generado en `client/dist` contiene la lógica nueva.

### 2026-02-20 - UI: Quitar 'SIN CÓDIGO' y mostrar stock en dropdown
**Tipo:** Mejora UX  
**Estado:** ✅ Completado

- **Cambios:**
  - Eliminado texto 'SIN CÓDIGO' de todos los productos (POSLayout, SearchBar, SearchDropdown, ReturnsModule)
  - Dropdown de búsqueda ahora muestra el stock disponible:
    - Línea del producto: "Stock: X unidades"
    - Debajo del precio: "X en stock"
  - Carrito muestra cantidad: "X unidad(es)" en lugar del código

### 2026-02-20 - Fix: Problemas de z-index en POS
**Tipo:** Bug Fix  
**Estado:** ✅ Completado

- **Problema:** La barra de búsqueda tenía `z-index: 100000` que la ponía por delante de modales y sidebar móvil
- **Causa:** Z-index extremadamente alto (100000) en contenedor de búsqueda y dropdown
- **Solución:** Contenedor `z-30`, Dropdown `z-40` (jerarquía: Sidebar z-100 > Modales z-50/60 > Dropdown z-40 > Contenedor z-30)

### 2026-02-20 - Fix: Productos se agregaban doble en POS
**Tipo:** Bug Fix  
**Estado:** ✅ Completado

- **Problema:** Al seleccionar un producto del dropdown de búsqueda en el POS, se agregaba dos veces al carrito
- **Causa:** El `renderResult` del `SearchBar` tenía un `onClick` duplicado
- **Solución:** Cambiado `motion.button` a `motion.div` y eliminado el `onClick` duplicado

### 2026-02-20 - Separación Backend/Frontend
**Tipo:** Arquitectura  
**Estado:** ✅ Completado

- Modificado `server/index.js` para separar backend y frontend en desarrollo local
- Backend corre en modo API-only (`localhost:3001`)
- Frontend corre en Vite (`localhost:5173`)
- Evita interferencias entre errores de frontend y backend

### 2026-02-20 - Organización de Documentación
**Tipo:** Infraestructura  
**Estado:** ✅ Completado

- Creada estructura `_docs/` para centralizar documentación
- Movidos screenshots a `registro-screenshots/`
- Limpieza de raíz del proyecto

### 2026-02-18 - Sistema de Salarios Implementado
**Tipo:** Feature  
**Estado:** ✅ Completado

- Cálculo: 5% de (Ventas - Costos)
- Salario acumulado entre sesiones
- Integración con Control de Efectivo
- Notificaciones para Admin/Dueño

### 2026-02-18 - Sistema de Notificaciones
**Tipo:** Feature  
**Estado:** ✅ Completado

- Notificaciones reales del backend
- Vendedor envía sesión → Admin recibe notificación
- Badge con contador en Header

### 2026-02-18 - Selector de Roles
**Tipo:** UX  
**Estado:** ✅ Completado

- Dropdown en Header para cambiar entre Dueño/Admin/Vendedor
- Persistencia en localStorage
- Recarga automática al cambiar rol

### 2026-02-18 - Módulo de Compras/Entradas
**Tipo:** Nuevo Módulo  
**Estado:** ✅ Completado

- Registro de compras con múltiples productos
- Costos variables por compra
- Actualización automática de inventario
- Soporte para múltiples divisas

### 2026-02-18 - Sistema de Imágenes Mejorado
**Tipo:** Mejora  
**Estado:** ✅ Completado

- Compresión multi-versión (original, medium, small, thumbnail)
- Procesamiento con Sharp
- Límite aumentado a 20MB

### 2026-02-17 - Módulo de Devoluciones
**Tipo:** Nuevo Módulo  
**Estado:** ✅ Completado

- 3 tipos: Interna (Merma), Producto Nuevo, Producto Dañado
- Captura de evidencia (cámara/archivo/portapapeles)
- Integración con inventario y caja

---

## 🚧 Pendientes Críticos

| Prioridad | Tarea | Módulo | Asignado |
|-----------|-------|--------|----------|
| 🔴 Alta | Implementar reportes de ganancias basados en costos históricos | Reportes | - |
| 🟡 Media | Cálculo de costo promedio ponderado en backend | Inventario | - |
| 🟡 Media | Vista previa de imágenes en diferentes tamaños | Inventario | - |
| 🟢 Baja | Mejorar mensajes de error en español | General | - |

---

## 🏗️ Decisiones Arquitectónicas Recientes

### 1. Separación Backend/Frontend (2026-02-20)
- **Decisión:** En desarrollo local, backend y frontend corren en servidores separados
- **Razón:** Evitar interferencias, logs limpios, hot reload rápido
- **Implementación:** Variable `isProduction` en `server/index.js`

### 2. Sistema Offline-First (PWA + SQLite WASM)
- **Decisión:** La aplicación funciona sin conexión a internet
- **Tecnología:** PWA + SQLite en WASM
- **Sincronización:** Automática cuando hay conexión

### 3. Multi-divisas con tasas configurables
- **Divisas soportadas:** USD, EUR, MN (Moneda Nacional), MXN
- **Tasas:** Configurables en Settings
- **Multiplicador:** Margen aplicable a todas las divisas

---

## 🔧 Configuración Actual

### Puertos de Desarrollo
```
Backend (API):  http://localhost:3001
Frontend:       http://localhost:5173
```

### Base de Datos
```
Tipo: SQLite
Archivo: server/inventory.db
Backup: backups/inventory_YYYY-MM-DD_HH-mm-ss.db
```

### Entorno
```
Modo: Desarrollo Local
Node.js: Compatible con v18+
Gestor de paquetes: npm
```

---

## 🐛 Issues Conocidos

| Issue | Estado | Workaround |
|-------|--------|------------|
| Ninguno crítico reportado | - | - |

---

## 📋 Próximos Pasos Sugeridos

1. **Testing completo del flujo de ventas** (POS → Cierre → Reporte)
2. **Validación del sistema offline** (desconectar internet, probar)
3. **Optimización de imágenes** en dispositivos móviles
4. **Preparación para deploy en Railway** (variables de entorno)

---

## 📝 Notas para el Siguiente Agente

- El sistema está estable, puedes trabajar con confianza
- Antes de hacer cambios mayores, revisa `history/2026-02.md` para contexto
- Si modificas lógica de negocio, actualiza este archivo
- Recuerda: Backend en 3001, Frontend en 5173 (no mezclar)

---

**¿Necesitas contexto histórico?** Lee `history/2026-02.md` y `history/2026-01.md`  
**¿Necesitas detalles de un módulo?** Revisa `modules/[NOMBRE].md`
