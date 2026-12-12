## Qué incluye esta rama

Cierre de la cola de auditoría del CRM, con cada módulo verificado por pruebas de integración contra una copia sandbox de la base (nunca contra producción).

### Módulo 2 — Divisas globales
- P1: `DELETE /api/currency-purchases/:id` borraba sin rastro y permitía alterar caja y banca de un día cerrado.
- Nueva bitácora `divisas_audit_log` + `GET /api/history/divisas-audit`; borrado bloqueado en sesión cerrada.
- `qa/test_divisas_auditoria.js` 14/14.

### Módulo 3 — Salarios
- P0 de negocio: se pagaba 5% de la **ganancia** en ambas empresas. Fórmula real (§15): ventas del corte × margen × 5% MCH / 3% M&R, redondeado a centenas.
- Fuente única `server/wage_rules.js` + espejo `client/src/lib/wageFormula.js`; `wages/diff` compara contra la fórmula real.
- `qa/test_salario_formula.js` 17/17.

### Módulo 4 — Stock, kioscos y banquero
- P1: el almacén podía abrir sesión y vender (`isWarehouseInventory` en `/sessions/open` y `/api/sales`).
- P1: merma con tipo inválido creaba pérdida sin tocar stock.
- `qa/test_modulo4_stock.js` 26/26.

### Módulo 5 — Permisos, carnet y reset
- P1: `GET /api/wages/diff` sin autenticación exponía la nómina completa.
- P0: `factory-reset` abortaba siempre por FK circulares; ahora difiere FK y limpia fondo y bitácora.
- P1: carnet (número + foto) obligatorio en API y pantalla; la foto no se puede borrar.
- `qa/test_modulo5_roles.js` 23/23 · `qa/test_modulo5b_reset.js` 9/9.

### Módulo 6 — Offline y revisión visual
- P1: reaplicar un lote QR de traslado sumaba stock al destino otra vez y nunca descontaba del origen.
- P1: `RoleGate requireAdmin` no se evaluaba (un vendedor veía Usuarios y admin por URL directa); `useRole` asumía Dueño sin rol guardado.
- `qa/test_modulo6_offline.js` 15/15 + recorrido visual con capturas en `docs/capturas/` (Dueño, Admin y Vendedor).

### Fondo de kiosco (§18, §25, §26)
- Backend completo (`fund_schema.js`, `routes_fund.js`, hook de cierre) + UI (`FundPrompt`, `FundsPage`, ruta `/admin/fondos`).
- `qa/test_fondo_ciclo.js` 20/20.

## Verificación
- 6 suites de integración en verde (14+17+26+23+9+15 = 104 comprobaciones) y `test_fondo_ciclo` 20/20.
- Build del cliente OK; `hermes verify --json --skip-start` ok:true.

## Nota
No mergear sin la revisión del dueño: la fórmula de salarios cambia el cálculo de nómina desde el próximo cierre.
