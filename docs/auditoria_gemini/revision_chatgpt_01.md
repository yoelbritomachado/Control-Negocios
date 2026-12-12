V01: CORREGIR — Fórmula correcta, pero persisten defectos de integridad monetaria.
V02: CORREGIR — El filtro mejora, pero el ledger todavía presenta inconsistencias contables y temporales.

Acceso a GitHub confirmado. He leído los siete archivos solicitados directamente del repositorio. La revisión corresponde al commit 583426af.

V01 — Arqueo de caja

Correcto Las líneas 3100–3119 de server/index.js implementan correctamente la fórmula. El COALESCE también distingue correctamente entre NULL y cero.

Sin embargo, encontré estos defectos adicionales:

Archivo y líneas

	

Severidad

	

Defecto




index.js:4035–4043

	

P0

	

Permite componentes negativos en gastos mixtos.




index.js:2910–2911

	

P0

	

Confía en cash_delivered y leftover_cash enviados por el cliente.




index.js:2936–2941

	

P0

	

El asiento puede contradecir el importe redondeado.




index.js:10643–10648

	

P1

	

El auto-cierre conserva el cálculo antiguo de gastos mixtos, aunque esos totales no se usan en el cierre mostrado.




test_caja_arqueo_review.mjs:30–84

	

P1

	

No prueba /close, ventas mixtas ni devoluciones.

Tres contraejemplos concretos:

Gasto mixto de 300, con efectivo −100 y transferencia 400: pasa la validación y aumenta artificialmente el efectivo disponible en 100.

Caja disponible de 1.650 y solicitud de cierre con cash_delivered: 10000: el cálculo no impone el límite del efectivo disponible.

Entrega de 40: roundedCash = 0, pero settledDeliveryCash = 40. El asiento registra 40 mientras la respuesta declara cero.

Centraliza el arqueo y realiza el cierre, los pagos y los asientos dentro de una única transacción SQLite. No debe ser posible persistir parcialmente un cierre.

V02 — Ledger mensual

En server/routes_cash_ledger.js encontré más problemas de los inicialmente reportados.

Líneas

	

Severidad

	

Defecto




25–41

	

P1

	

Acepta meses inválidos y excluye timestamps ISO-T del último día.




65–68

	

P1

	

Omite ventas mixtas del saldo inicial.




86–92

	

P1

	

Resta devoluciones históricas sin exigir estado approved.




108–111

	

P1

	

El fondo inicial puede proceder de una sesión posterior al período consultado.




225–235

	

P0

	

Los pagos salariales no se filtran por empresa.




106–118

	

P1

	

El saldo inicial no descuenta salarios pagados en períodos anteriores.

El problema más grave es la contaminación entre empresas. Un salario pagado de 1.000 puede aparecer como egreso tanto en MCH como en M&R. Al consolidar ambos reportes, se contabilizarían 2.000.

También existe una contradicción entre las devoluciones históricas y las del mes: las primeras incluyen cualquier estado; las segundas solamente las aprobadas.

El test del ledger verifica correctamente el total de ventas reportado, pero no demuestra la conciliación de la bolsa completa.

Usa intervalos semiabiertos, normalización temporal coherente y una fuente contable compartida con computeBags.

Respecto a la zona horaria, rectifico una decisión de mi auditoría anterior: el código establece actualmente America/New_York como referencia histórica. No autorizo cambiarla a America/Havana sin confirmar primero el criterio comercial y evaluar la migración de los datos existentes.

Método de trabajo con GitHub

ACEPTADO. Mantendremos esta división de responsabilidades:

1. Ejecutor

Rama entrega/NN-tema · implementación

2. Sandbox

Pruebas automatizadas · evidencia numérica

3. Pull Request

Diff · resultados · commit identificable

4. Auditor

Revisión directa · APPROVE o REQUEST_CHANGES

5. Integración

Merge exclusivamente después de aprobación

Existe, sin embargo, un problema administrativo: main no tiene protección de rama activa, las dos entregas ya están incorporadas al commit inicial y no encontré ningún PR abierto.

Recomiendo proteger main, exigir revisión y pruebas automatizadas, invalidar aprobaciones cuando cambie el código y deshabilitar los pushes directos. Si ambos operamos bajo la misma identidad de GitHub, necesitaremos resolver también la limitación de autoaprobación.

Orden de ejecución autorizado

P0: bloquear importes negativos, entregas superiores al efectivo y solicitudes salariales arbitrarias.

Centralizar el arqueo y garantizar atomicidad del cierre.

Resolver custodia, revisión y auto-cierre.

Unificar el ledger con los cálculos de las bolsas.

Ampliar las pruebas con fixtures sintéticos deterministas.

Presentar los PR para revisión.

No avances al módulo 2 ni modifiques todavía la política de cálculo salarial.

Estado oficial de auditoría

Acceso al repositorio

Confirmado

V01

CORREGIR

V02

CORREGIR

Método rama + PR

APROBADO

Módulo 1

ABIERTO

Autorización de merge

DENEGADA

Alcance de la verificación: lectura directa del código, pruebas y documentos de evidencia. No he ejecutado independientemente el sandbox, modificado archivos, creado commits ni alterado la configuración del repositorio. Los defectos señalados se desprenden del código fuente real, no solamente de los informes del ejecutor.