# Replanteamiento funcional — Control de Efectivo

**Estado:** propuesta funcional para revisión del dueño. No aprobada para implementación.  
**Fecha de registro:** 16/10/2026  
**Alcance de este documento:** ordenar los requisitos dictados, dejar explícito el estado actual respaldado por el repositorio y proponer fases verificables. No autoriza cambios de código, base de datos ni migraciones.

## 1. Objetivo y principio contable

Separar y hacer conciliables los saldos de efectivo operativo del negocio y la tesorería/custodia del dueño, con movimientos fechados, moneda explícita, origen y destino, responsable e historial auditable. El sistema debe distinguir efectivo real de inventario: **el valor de la mercancía no es efectivo ni integra el saldo de caja**.

Cada saldo corresponde a una ubicación/bolsa y una moneda determinada. No sumar ni compensar montos entre monedas sin una conversión registrada. MN, USD, EUR y MXN son unidades monetarias separadas; **Transferencias es una bolsa/saldo operativo independiente**, conservada tal como en el Excel y separada del efectivo MN, USD y EUR. No se define conversión implícita entre bolsas.

## 2. Requisitos funcionales ordenados

### RF-01 — Saldos de apertura reales

Al iniciar el control, registrar el saldo físico real por bolsa de custodia y moneda, con monto, fecha efectiva, fecha de captura, responsable y nota/motivo. Debe poder cargarse MN, EUR, transferencias y las demás monedas que se confirmen, sin inventario/mercancía como efectivo. La apertura inicial debe distinguirse de los movimientos posteriores y no presentarse como una venta o ingreso operativo.

### RF-02 — Correcciones posteriores auditables

Toda corrección debe ser un movimiento nuevo de ajuste con monto/delta, signo (suma o resta), moneda, bolsa afectada, fecha efectiva, fecha de registro, autor y explicación obligatoria. Conservar valor anterior, evento y autoría en el historial; no borrar ni sobrescribir silenciosamente el registro original. Validar permisos y evitar saldos negativos, salvo que el dueño apruebe expresamente una excepción por definir.

### RF-03 — Caja operativa del administrador

El sistema debe mostrar una cuenta/bolsa operativa del admin, acotada al dinero que tiene bajo custodia para la operación, con bolsas MN, USD, EUR, Transferencias y MXN (MXN como quinta bolsa eventual, aunque sea poco frecuente). Cada company tiene su propia administración y control de efectivo. El admin puede ver la bolsa operativa de su compañía; el dueño puede verla y controlarla. No exponerle al admin la tesorería del dueño.

### RF-04 — Transferencias entre dueño y administración

El dueño puede entregar/importar fondos a la bolsa del admin y registrar devoluciones del admin al dueño. Cada transferencia registra importe y moneda, origen, destino, fecha efectiva y captura, responsable, descripción y vínculo entre los dos lados del movimiento. Antes de confirmar, validar saldo disponible en origen; el movimiento debe ser atómico para evitar débito/crédito parcial. No confundir estos traslados con ventas, ingresos, gastos ni cambio de moneda.

### RF-05 — Fondos asignados a inversión

El dueño puede asignar una cantidad limitada desde su tesorería para una inversión concreta (ejemplo dictado: asignar USD 5.000 de USD 15.000 disponibles), con propósito/etiqueta —p. ej., vuelo, viaje o inventario—, responsable, origen, moneda y fecha. Registrar usos contra ese fondo, saldo disponible, devolución de sobrantes y cierre/resultado de la asignación. Validar disponibilidad al asignar y al registrar egresos. Mantener trazabilidad entre asignación, usos y devolución; el gasto/compra subyacente no debe contarse dos veces como salida de tesorería.

### RF-06 — Compra/cambio de divisas con origen y destino

El dueño puede realizar cualquier operación y el admin puede realizar compras de divisas. MXN debe existir como bolsa en el fondo operativo del admin y en la tesorería del dueño; la tasa/costo de adquisición de MXN se captura manualmente en cada compra, ya que varía. No se fija una tasa de referencia ni se inventa conversión entre monedas. El vendedor solo puede iniciar una compra si el efectivo líquido de su sesión (ventas, fondo inicial asignado y entradas de caja ya registradas) cubre el importe. Si el saldo no alcanza, la operación queda como solicitud pendiente de complemento, mostrando el déficit, y no se aprueba ni contabiliza todavía. El efectivo adicional entregado físicamente por el admin debe registrarse primero como entrada/abono a la sesión del vendedor y como débito enlazado de la bolsa operativa del admin. La entrega física no se detecta automáticamente: al cerrar/revisar la sesión enviada por el vendedor, el admin debe confirmar explícitamente el importe efectivamente entregado. Solo tras esa atestación, que habilita fondos suficientes, podrá aprobarse/registrarse la compra. No usar la tesorería del dueño directamente para pagar una compra del vendedor: los fondos deben pasar por la administración. La solicitud y el detalle de interfaz siguen pendientes de diseño.

### RF-07 — Historial y estadísticas

Ofrecer una cronología filtrable por período, bolsa, moneda, operación, responsable y estado, además de saldos y estadísticas consistentes con los registros del Excel que Yoe señale como referencia. Diferenciar fecha efectiva de fecha de captura y hacer visibles los ajustes, transferencias, asignaciones, usos, devoluciones y compras de divisas. El historial existente de caja seguirá siendo una fuente de evidencia/datos a reconciliar, pero no define por sí solo el nuevo modelo.

## 3. Evidencia del comportamiento actual (no confundir con objetivo)

- `MASTER_TASKLIST.md` marca EXCEL-10 (custodia del banquero) y EXCEL-11 (ledger de caja de solo lectura) como hechos; el punto 121 registra saldo de apertura heredado y ajuste delta exclusivo del Dueño, con `set_by`, `set_at` y `note`.
- `docs/_mat_reglas_negocio.md` resume reglas históricas verificadas: total de caja calculado, fondo/inyecciones, sesiones abiertas como circulante y compra de divisas descontada al momento. Son descripción del comportamiento acordado/implementado hasta hoy; este replanteamiento no las cambia por sí solo.
- En `server/index.js:4121-4161`, `POST /api/currency-purchase` exige sesión abierta, calcula el costo en MN desde importe adquirido × costo unitario y registra la compra como `pending_review`; usa el saldo de la sesión para validar fondos. En `server/index.js:4887-4913` se agregan compras por moneda; la atribución sigue la sesión. Esto no acredita una bolsa de tesorería separada del dueño.
- `server/index.js:4915-4937` calcula circulante de sesiones abiertas. `GET /api/cash-control` arma saldos a partir de flujos de sesiones/caja y bolsas de moneda; no equivale al flujo objetivo de custodias separadas.
- `client/src/pages/CashControlPage.jsx` contempla bolsas `mn`, `usd`, `eur` y `transfers`; `server/index.js` tiene conteo físico con esas cuatro columnas. La decisión confirmada para el modelo funcional es mantener Transferencias como bolsa independiente y sumar MXN como quinta bolsa eventual; esto no implica que el código actual ya lo soporte.
- `client/src/pages/BankerCustodyPage.jsx`, `server/routes_banker.js` y `server/routes_cash_ledger.js` son áreas existentes a inspeccionar y reconciliar en diseño futuro; no asumir equivalencia entre custodio/banquero y la tesorería privada del dueño.

## 4. Plan por fases (propuesto; requiere revisión antes de ejecutar)

### Fase 0 — Decisiones de negocio y conciliación de Excel

Confirmar definiciones de monedas y medios de pago, límites de las bolsas, roles, fechas, excepciones y reportes. Mapear las columnas/fórmulas exactas del Excel y clasificar los registros actuales que puedan migrarse o conciliarse. No cambiar código ni datos.

**Salida/aceptación:** glosario aprobado; matriz de rol × operación × visibilidad; reglas de saldo/conciliación por moneda; ejemplos de apertura, corrección, transferencia, inversión y cambio de divisa resueltos; inventario de datos históricos y discrepancias documentado.

### Fase 1 — Modelo funcional, permisos y auditoría

Diseñar cuentas/bolsas, catálogo de monedas, eventos inmutables, vínculo débito-crédito, reglas de saldo, estados y autorizaciones. Especificar consistencia transaccional, idempotencia, redondeo/precisión, períodos y tratamiento de correcciones. Definir cómo conviven el saldo inicial heredado/override existente y el nuevo saldo físico de apertura, sin modificar datos todavía.

**Salida/aceptación:** modelo y transiciones revisados por el dueño; reglas de visibilidad del admin verificables en UI y API; operaciones financieras sin borrado silencioso ni doble contabilización; decisiones de migración y reversión documentadas.

### Fase 2 — Apertura, ajustes e historial

Implementar solo después de aprobación explícita: captura de saldos de apertura reales; asientos de ajuste compensatorios; historial, permisos, controles de saldo y presentación por moneda/bolsa. Preparar importación/conversión del estado anterior únicamente con conciliación y respaldo aprobados.

**Aceptación:** aperturas de varias monedas sin neteo; ajuste con motivo y autor recuperable; corrección visible como evento; importes y saldos conciliados con casos de prueba antes/después; admin no puede consultar tesorería del dueño.

### Fase 3 — Transferencias de custodia y fondos de inversión

Agregar transferencias bidireccionales dueño↔admin y asignaciones de inversión con egresos, saldo restante, devoluciones y cierre. Aplicar validación de fondos y atomicidad al par de asientos.

**Aceptación:** insuficiencia bloquea sin escrituras parciales; devolución queda enlazada a asignación; cambios no alteran ventas ni duplican gastos; eventos e informes reconcilian por moneda y fecha efectiva.

### Fase 4 — Compra de divisas desde POS o formulario

Permitir captura desde las superficies aprobadas y financiar desde admin o dueño, con destino explícito y validación de fuente. Mantener vendedor/comprador, fechas efectiva y capturada, tasa, valores y descripción.

**Aceptación:** ambos orígenes y destinos probados; fuente disminuye y destino aumenta en sus respectivas monedas una sola vez; el flujo independiente no exige sesión abierta si la Fase 0 lo confirma; permisos para seller/admin/owner aplicados en servidor; revisión/estado coherentes con el flujo acordado.

### Fase 5 — Reportes, Excel y despliegue controlado

Completar filtros/estadísticas, comparar contra Excel y preparar pruebas de regresión, migración ensayada, backup y reversión. Ejecutar despliegue solo con aprobación separada del dueño.

**Aceptación:** conciliación reproducible por moneda/bolsa/período; cero compensaciones implícitas entre divisas; auditoría completa de acciones; plan de restauración validado y discrepancias explicadas antes de activar.

## 5. Decisiones pendientes para revisión (no asumir)

1. ¿Fecha efectiva admite retroactividad? Definir zona horaria, precisión decimal/redondeo por moneda y reglas para cierres de período.
2. ¿Se permiten saldos negativos/excepciones urgentes? ¿Qué rol puede aprobar excepción y qué evidencia exige?
3. ¿Una asignación de inversión representa reserva/reclasificación interna o salida real de tesorería? Definir diferencia entre asignación, compra/gasto y dinero en tránsito para evitar doble conteo.
4. Identificar exactamente las hojas, columnas, fórmulas y ejemplos del Excel que deben reflejar historial y estadísticas; definir objetivo de comparación y período de transición.
5. Definir tratamiento histórico: desde qué fecha registrar saldo inicial real, si cargar eventos pasados, y cómo reconciliar `bag-opening-override`, `cash_injections`, `currency_purchases`, `banker_deliveries` y ledger previo sin reescribir el pasado.
6. Definir si compradores/vendedores capturados en la operación son usuarios CRM, texto libre o ambos, y qué datos identificatorios deben quedar en auditoría.
7. Confirmar si todo movimiento confirmado será inmutable y se corregirá mediante reverso/contraasiento, o si se permitirán ediciones/borrados controlados; especificar aprobador y rastro de auditoría.
8. Definir permisos para cargar fechas retroactivas: roles autorizados, límites temporales, aprobación y cómo se distingue siempre fecha efectiva de fecha de captura.
9. Definir qué significa reiniciar el control (por período, inventario, negocio o empresa), qué saldos se conservan y cómo impedir que un reset borre el historial contable.
10. Acordar las dimensiones exactas de historial/estadísticas del Excel y las tasas de conversión permitidas para reportes; nunca sumar monedas distintas sin mostrar tasa, origen y conversión explícita.
11. Definir qué resultados de inversión se registran (devolución de capital, rendimiento/ganancia, pérdida, gasto o mercancía adquirida), su moneda, evidencia y tratamiento contable sin doble conteo.

## Decisiones confirmadas por el dueño — 16/10/2026

- Transferencias permanece como bolsa/saldo independiente exactamente como en el Excel, separada de MN, USD y EUR; es un saldo operativo propio, aunque pueda representar un canal de pago.
- MXN se incorpora como quinta bolsa eventual tanto en el fondo operativo de administración como en la tesorería del dueño. Cada compra de moneda que adquiera MXN registra manualmente su costo/tasa, que puede variar. No se presume una tasa fija ni se introduce conversión cruzada no confirmada.
- La tesorería del dueño es por company, no global. Cada compañía tiene también su propio fondo/control de efectivo de administración.
- El dueño puede realizar cualquier operación; admin puede comprar divisas. Seller solo inicia una compra si su efectivo líquido de sesión (ventas + fondo asignado al abrir + entradas de caja registradas) alcanza. Si no alcanza, se muestra el déficit y queda una solicitud pendiente de complemento.
- El efectivo físico adicional debe fluir desde el fondo operativo del admin: al revisar/cerrar la sesión enviada por el vendedor, el admin confirma explícitamente cuánto entregó. Esa confirmación genera el débito enlazado del fondo admin y la entrada/abono en la sesión. El sistema no puede verificar la entrega física por sí mismo; la confirmación del admin es una atestación explícita. La compra solo puede aprobarse/registrarse una vez reconocido el complemento. No se paga directamente desde la tesorería del dueño.
- La presentación/UI concreta de la solicitud y otros detalles técnicos siguen pendientes. Estas decisiones afinan la propuesta funcional; no aprueban implementación.

## 6. Límites y controles de este documento

- No se modificó ni se solicita modificar código, esquema/base de datos, permisos efectivos ni datos existentes.
- No se ejecutó ni se solicita un build.
- Las fases 2–5 quedan condicionadas a revisión y aprobación explícita del dueño; el orden puede ajustarse luego de resolver Fase 0.
- Las referencias a archivos/líneas describen evidencia del checkout revisado, no certifican que el comportamiento esté completo o vigente en producción.
