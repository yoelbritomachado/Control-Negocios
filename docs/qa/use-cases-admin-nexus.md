# QA — Administración, Nexus/Empresas y Usuarios (Playwright)

- App: http://localhost:3002
- Usuario QA: qa_ag4 (PIN 1234)
- Fecha: 19/09/2026
- Reglas: solo entidad "QA TEST"; borrar al final de cada caso; FactoryResetFlow y cierres de período: solo abrir y CANCELAR; NO git commit.

---

## Casos

### U1 — Crear usuario QA TEST (PASS)
- Pasos: `/usuarios` → botón "Nuevo Usuario" → Nombre "QA TEST", PIN 9999, rol Vendedor → "Crear Usuario".
- Resultado: usuario creado, aparece en el listado como ID #28 • seller, estado de cuenta "En Espera", 2 permisos activos, email autogenerado qatest@mch.local.
- Nota: el modal de creación usa confirm() nativo — requiere aceptar el diálogo (en CDP, Page.handleJavaScriptDialog).

### U2 — Cambiar permisos granulares (PASS)
- Pasos: tarjeta QA TEST → "Configurar" → pestaña "Permisos Granulares" → click en toggle "Aplicar descuentos manuales" → "Guardar Cambios".
- Resultado: el contador de la tarjeta pasó de "2 activos" a "3 activos" y el PUT /api/users/28 respondió OK.

### U3 — Activar/desactivar "Autorizado a Trabajar" (PASS)
- Pasos: Configurar → pestaña "Cuenta y Rol" → switch "Autorizado a Trabajar" OFF → Guardar → verificar → repetir ON.
- Resultado: OFF muestra "Acceso bloqueado / suspendido" en la tarjeta; ON vuelve a "Acceso activo al sistema y POS". Ambas direcciones verificadas.
- ISSUE-1 (menor): el banner PWA "Instalar Miss Chulerías" (div.fixed z-50, bottom-right) se superpone al modal de Configuración y roba los clicks de los controles del lado derecho (switch y toggles de permisos). Ocultándolo con display:none todo funciona; en pantalla real un usuario no podría togglear esos controles mientras el banner esté visible.
- ISSUE-2 (menor): en un intento, tras "Guardar Cambios" el botón quedó atascado en "Guardando..." (el PUT /api/users/28 sí completó en 27 ms y la lista se refrescó; el spinner no se reseteó hasta reload).

### U4 — Archivar y restaurar usuario (PASS)
- Pasos: botón tacho "Archivar usuario" en la tarjeta → confirm() nativo ("¿Deseas archivar al usuario QA TEST?") → pestaña "Archivados / Histórico" → "Desarchivar" → volver a "Personal Activo".
- Resultado: al archivar desaparece del listado activo y aparece en Archivados con "Usuario archivado. Toda su trazabilidad histórica se conserva."; al desarchivar, alert "Usuario "QA TEST" desarchivado con éxito..." y reaparece activo con acceso activo.

### U5 — Archivar → aparece en Archivados (PASS, cubierto en U4/U6)
- Segundo archivado verificado antes del borrado definitivo.

### U6 — Hard-delete en Archivados con confirmación (PASS)
- Pasos: en "Archivados / Histórico", botón tacho "Eliminar permanentemente" → confirm() nativo "⚠️ ELIMINACIÓN PERMANENTE..." → DELETE /api/users/28?force=true.
- Resultado: QA TEST desaparece de Archivados (listado queda vacío). El usuario QA quedó eliminado al final del caso, como exige el protocolo.

