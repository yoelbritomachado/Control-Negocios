# Rediseño de Control de Efectivo por empresa

## Motivo

El control actual calcula bolsas desde sesiones y tablas separadas, filtra todavía por negocio en partes del flujo y usa un ledger de solo lectura reconstruido. Eso no modela de forma explícita quién custodia cada saldo, ni garantiza aislamiento estricto por empresa, doble efecto enlazado o una auditoría uniforme.

`docs/CONTROL_EFECTIVO_REPLANTEAMIENTO.md` es la fuente de negocio. Aunque conserva el estado histórico “no aprobado”, la autorización directa posterior del dueño —“Ok Dana, mete la caña” y la confirmación de trabajo in-place con checkpoints— prevalece y aprueba avanzar. Esta aprobación no resuelve reglas que el documento dejó abiertas: no se implementarán esas partes hasta decidirlas.

## Cambio propuesto

Crear un ledger de efectivo por `company_id`, append-only y auditable, con dos custodias:

- tesorería de la empresa, visible y operable solo por el dueño;
- fondo operativo de administración, visible por admin de esa empresa y controlable por el dueño.

Cada custodia tendrá bolsas separadas `MN`, `USD`, `EUR`, `MXN` y `TRANSFER`, sin neteo ni conversión implícita. Aperturas, ajustes, traspasos, compras de divisas y complementos de sesión producirán movimientos fechados, con actor, origen, destino, vínculo e idempotencia. Las transferencias entre custodias se aplicarán atómicamente.

El flujo de compra de divisas conservará el efectivo líquido de sesión como primera fuente. Ante déficit, quedará una solicitud pendiente; el admin deberá atestiguar la entrega física, debitando su fondo y acreditando la sesión antes de aprobar la compra. Nunca se financiará directamente una compra del vendedor desde tesorería.

## Alcance y compatibilidad

El nuevo modelo coexistirá inicialmente con `/api/cash-control`, `currency_purchases`, `cash_injections`, `banker_deliveries`, overrides y ledger previo. Se introducirá detrás de activación por empresa, con lectura comparativa y sin reescribir historia. La migración histórica y el corte definitivo requieren conciliación y aprobación separadas.

## Fuera de alcance hasta decisión

Quedan bloqueados/diferidos: retroactividad y cierres; precisión/redondeo; saldos negativos; semántica de inversión; estrategia de migración histórica; política exacta de inmutabilidad/reversos; identidad libre o CRM de compradores; reset contable; y conciliación/fórmulas exactas de Excel.