# Diseño: ledger de efectivo por empresa

## Estado verificado

`server/index.js` calcula cuatro bolsas (`mn`, `usd`, `eur`, `transfer`) desde ventas, sesiones, gastos, devoluciones, compras e inyecciones. `server/routes_cash_ledger.js` reconstruye un historial de solo lectura y aún atribuye por negocio/inventario. `CashControlPage.jsx` mezcla selector de negocio con empresa activa. No existe hoy una custodia privada del dueño equivalente al objetivo ni bolsa MXN completa.

## Modelo propuesto

Agregar entidades aditivas, sin reutilizar tablas históricas como fuente mutable:

- `cash_accounts`: `id`, `company_id`, `custody` (`owner_treasury|admin_fund`), `currency` (`MN|USD|EUR|MXN|TRANSFER`), estado y timestamps. Unicidad por empresa/custodia/moneda.
- `cash_operations`: cabecera con tipo, estado, `company_id`, actor, fecha efectiva/captura, motivo, idempotency key y metadatos.
- `cash_entries`: líneas append-only con operación, cuenta, importe firmado y referencia a sesión/compra/operación relacionada.
- `fx_requests`: solicitud, monedas, importes/tasa manual, déficit, sesión, solicitante y estados.
- `cash_rollout`: modo por empresa (`legacy|shadow|active|paused`) y punto de corte.

El saldo se deriva de `SUM(cash_entries.amount)` por cuenta. Cada operación balanceada entre custodias/bolsas se escribe en una transacción SQLite. Índices únicos cubrirán idempotencia por empresa y pares operación-cuenta. Ninguna consulta aceptará un `company_id` no autorizado; company sin cuentas devuelve ceros propios, nunca consolidado.

## Servicios y API

Separar dominio del archivo monolítico mediante un servicio de ledger que resuelva scope, permisos, saldo, idempotencia y escritura atómica. Endpoints versionados expondrán:

- saldos e historial por empresa/custodia/bolsa;
- apertura/ajuste (solo owner mientras se define la corrección final);
- traspaso owner↔admin;
- solicitud, complemento atestiguado y aprobación de compra FX;
- estado y comparación de rollout.

Las respuestas no incluirán cuentas owner para admin/seller. La UI reemplazará el selector de negocio por el contexto de empresa validado y presentará tesorería solo al owner, fondo admin según rol y bolsas independientes. La solicitud por déficit mostrará importe faltante y el paso de atestación; no simulará detección física.

## Compra FX

1. Seller inicia desde sesión abierta; el servicio calcula efectivo líquido usando la regla vigente.
2. Si alcanza, crea operación pendiente de revisión sin duplicar el descuento existente.
3. Si falta, crea `fx_request` sin asiento de compra.
4. Admin, durante revisión/cierre, confirma entrega: una operación debita `admin_fund/MN` y acredita el efectivo de sesión mediante vínculo explícito.
5. Con cobertura suficiente se aprueba la compra: débito de moneda fuente y crédito de moneda destino, usando tasa manual cuando corresponda. Owner/admin siguen permisos confirmados; el seller nunca toma tesorería.

## Coexistencia, migración y rollback

Fase shadow: dual-write solo para operaciones nuevas expresamente adaptadas y comparar saldos, sin cambiar lecturas visibles. No importar historia ni inferir aperturas. Tras conciliación aprobada, registrar aperturas explícitas por empresa/bolsa y fijar corte; activar lectura nueva por empresa. Pausar el flag detiene nuevas escrituras y retorna al legado, preservando todo el ledger para auditoría. La retirada de tablas/rutas viejas queda fuera de este cambio.

## Decisiones bloqueantes/diferidas

No codificar supuestos sobre retroactividad/cierres, precisión o redondeo, negativos, inversión (reserva vs salida), migración histórica, reversos/edición, identidad de compradores, reset ni fórmulas de conciliación Excel. Antes de cada fase afectada se exige decisión registrada y escenarios actualizados.