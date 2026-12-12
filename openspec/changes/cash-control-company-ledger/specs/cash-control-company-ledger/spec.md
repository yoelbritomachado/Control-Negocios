# Especificación: ledger de efectivo por empresa

## REQ-01 — Aislamiento por empresa

Toda cuenta, operación, consulta y autorización MUST pertenecer a exactamente un `company_id` válido. El servidor MUST derivar/verificar el alcance y MUST rechazar referencias cruzadas o empresa ausente; nunca deberá ampliar un scope vacío al consolidado.

### Scenario: intento entre empresas
- GIVEN origen de empresa A y destino de empresa B
- WHEN se intenta registrar un movimiento
- THEN se rechaza sin asientos ni cambio de saldo.

## REQ-02 — Custodias y permisos

Cada empresa MUST tener tesorería del dueño y fondo operativo admin. Solo `owner` MUST ver u operar tesorería. El admin MUST ver y operar únicamente el fondo de su empresa según permisos; seller MUST ver solo su sesión.

### Scenario: admin consulta tesorería
- GIVEN un admin autenticado
- WHEN solicita saldos o movimientos de tesorería
- THEN recibe 403 y ningún dato privado.

## REQ-03 — Bolsas separadas

Ambas custodias MUST soportar `MN`, `USD`, `EUR`, `MXN` y `TRANSFER`. Los saldos MUST calcularse por suma de movimientos de una única bolsa. El sistema MUST NOT netear monedas ni convertir sin operación explícita; MXN MUST capturar costo/tasa manual en cada compra.

### Scenario: compra de MXN
- GIVEN una fuente con saldo suficiente
- WHEN se registra MN→MXN con tasa manual
- THEN se debita MN y acredita MXN, enlazados y sin alterar otras bolsas.

## REQ-04 — Ledger append-only y auditable

Cada movimiento confirmado MUST registrar empresa, custodia, bolsa, importe con signo, tipo, estado, fecha efectiva, fecha de captura, actor, motivo, idempotency key y vínculos de operación. MUST conservarse el evento original; la corrección se diseñará como evento compensatorio cuando se confirme la política pendiente.

### Scenario: reintento
- GIVEN una operación ya registrada
- WHEN se reenvía la misma idempotency key
- THEN se devuelve el resultado original sin duplicar saldo.

## REQ-05 — Transferencia atómica de custodia

Un traspaso dueño↔admin MUST validar empresa, moneda y saldo de origen, y escribir débito/crédito enlazados en una transacción. MUST NOT clasificarse como venta, gasto, ingreso operativo o cambio de moneda.

### Scenario: saldo insuficiente
- GIVEN saldo menor al importe
- WHEN se confirma el traspaso
- THEN falla sin débito ni crédito parcial.

## REQ-06 — Compra de divisas

Owner MAY ejecutar cualquier operación; admin MAY comprar divisas. Seller MAY iniciar compra solo con efectivo líquido suficiente. Si falta, MUST crearse solicitud pendiente con déficit visible y sin contabilizar la compra. En revisión/cierre, admin MUST atestiguar el complemento físico: débito del fondo admin y crédito enlazado a sesión. Solo después MAY aprobarse la compra. Tesorería MUST NOT financiar directamente al seller.

### Scenario: complemento confirmado
- GIVEN solicitud pendiente por déficit
- WHEN admin confirma el monto entregado y alcanza el total
- THEN el complemento se registra una vez y la compra queda habilitada.

## REQ-07 — Coexistencia y rollout

El ledger nuevo MUST activarse por empresa, coexistir con flujos actuales y ofrecer comparación sin reescribir registros previos. La activación MUST tener rollback que detenga nuevas escrituras sin borrar el ledger.

### Scenario: empresa no activada
- GIVEN una empresa fuera del rollout
- WHEN usa Control de Efectivo
- THEN conserva el comportamiento legado sin escrituras nuevas.

## Reglas pendientes de decisión

NO activar el nuevo ledger en producción hasta aprobar las reglas pendientes: retroactividad y cierres; tratamiento de negativos, reversos e inmutabilidad; significado contable y conciliación de inversión de viajes; migración histórica y conciliación con Excel. La UI puede presentar importes redondeados a centenas con mitades alejándose de cero (150→200 y −150→−200); esto no autoriza cambiar los datos originales ni redondear la persistencia. Mantener el ledger sin escrituras/activación productiva hasta completar esas decisiones.