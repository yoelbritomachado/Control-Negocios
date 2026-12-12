# Tareas: Control de Efectivo por empresa

## 1. Cerrar decisiones habilitantes

- [ ] 1.1 Registrar reglas aprobadas de precisión/redondeo, fechas retroactivas y cierres. _(Regla de presentación Yoe 17/10/2026: montos se muestran redondeados a centenas, como el Excel. Pendiente definir si también se redondea al guardar, además de fechas retroactivas/cierres.)_
- [ ] 1.2 Definir negativos, reversos/inmutabilidad, identidad de compradores y reset contable.
- [ ] 1.3 Definir inversión (reserva o salida), migración histórica y conciliación exacta con Excel. _(Criterio operativo Yoe 17/10/2026: separar gastos del viaje (pasaje/hospedaje/taxi/comida/otros) de mercancía; la cifra de mercancía se compara aproximadamente con la entrada a almacén (tolerancia propuesta ~±50-100 USD). Pendiente definir si este control fino vale la pena y el tratamiento contable.)_
- [ ] 1.4 Actualizar requisitos/escenarios afectados; no implementar fases bloqueadas antes de estas decisiones.

## 2. Núcleo de ledger

- [x] 2.1 Crear migración aditiva para cuentas, operaciones, asientos, solicitudes FX y rollout, con claves e índices por empresa.
- [x] 2.2 Implementar servicio de scope/autorización: una empresa exacta, tesorería owner-only y fondo admin aislado.
- [x] 2.3 Implementar saldos derivados y ledger append-only para `MN`, `USD`, `EUR`, `MXN`, `TRANSFER`.
- [x] 2.4 Implementar idempotencia y escritura SQLite transaccional; probar que un fallo no deja medio movimiento.

## 3. Operaciones y API

- [x] 3.1 Exponer saldos/historial sin filtrar datos owner a admin/seller.
- [ ] 3.2 Implementar aperturas/ajustes solo según reglas ya resueltas.
- [x] 3.3 Implementar traspasos owner↔admin con débito/crédito enlazados y validación de saldo.
- [x] 3.4 Implementar solicitudes FX, déficit visible, complemento atestiguado por admin y aprobación posterior.
- [x] 3.5 Garantizar que seller nunca financie compras desde tesorería y que admin/owner respeten permisos confirmados.

## 4. Interfaz

- [ ] 4.1 Rediseñar Control de Efectivo con contexto de empresa validado, sin selector paralelo de negocio. _(Parcial: empresa desde `mch_active_company`; `load()` híbrido y wages con guardia de carrera por ticket+abort; metadata no MCH/M&R no llama legacy sin filtro. UI legacy completamente oculta detrás de `LEGACY_CASH_UI_ENABLED=false`, incluidos resumen, historial y formularios (decisión Yoe 17/10/2026). Pendiente gate verificable de conciliación y runtime autenticado.)_
- [x] 4.2 Mostrar las cinco bolsas por custodia; ocultar tesorería al admin y seller. _(Completado: las 5 bolsas [MN, USD, EUR, MXN, TRANSFER] siempre se muestran en cuadrícula para cada custodia activa; seller bloqueado; admin ve únicamente su fondo admin; montos formateados a centenas; operaciones paginadas y filtradas.)_
- [ ] 4.3 Integrar solicitud FX y confirmación de entrega física dentro de revisión/cierre de sesión.
- [ ] 4.4 Mostrar cronología, actor, fechas, vínculos y estados sin editar asientos confirmados.

## 5. Rollout seguro

- [ ] 5.1 Agregar modos `legacy`, `shadow`, `active`, `paused` por empresa.
- [ ] 5.2 Ejecutar shadow con operaciones nuevas y reporte de diferencias, sin importar ni alterar historia.
- [ ] 5.3 Ensayar apertura/corte y migración en clon con backup; exigir conciliación y aprobación separadas.
- [ ] 5.4 Activar una empresa piloto y verificar aislamiento, permisos, idempotencia, atomicidad y FX end-to-end.
- [ ] 5.5 Verificar rollback a legado sin borrar movimientos del ledger; documentar discrepancias antes de ampliar rollout.

## Registro de sesión 17/10/2026 (cash-ui-rollout)
- Control de Efectivo: la empresa por defecto ahora coincide con el Sidebar (id 1); antes mostraba "Sin empresa válida".
- Backend :3002 reiniciado (PID anterior 62712 con código previo al ledger; nuevo PID 35512) desde server/ con Node v24.
- Verificado en navegador: balances owner_treasury/admin_fund 200, operations 200; la pantalla muestra las 5 bolsas por custodia.
- Engram: guardado pendiente por rechazo de la herramienta mem_save (proyecto mch_crm_full no registrado).
