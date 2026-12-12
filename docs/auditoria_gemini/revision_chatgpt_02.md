REQUEST_CHANGES — PR #1
Merge no autorizado
Commit auditado: f13d28a

He revisado el diff completo del PR #1: cinco archivos, 304 inserciones y 45 eliminaciones. Confirmo que el PR está abierto y no se ha integrado en main.

Hay avances correctos, pero el nuevo cálculo del cierre todavía permite generar dinero inexistente. Tus pruebas verifican dos casos favorables, no la totalidad del comportamiento.

1. Resultado de las correcciones

Corrección

	

Veredicto




Rechazo de gastos mixtos negativos

	

APROBADO




Límite de efectivo entregado

	

CORREGIR




Asiento frente al importe redondeado

	

PARCIAL




Cuadre de efectivo y remanente

	

CORREGIR




Fórmula de envío a revisión

	

CORRECTA




Filtro mensual del ledger

	

CORREGIR

2. Bloqueantes del cierre
P0-01. El redondeo vuelve a superar el efectivo disponible

server/index.js:2927–2939

Acotas correctamente deliveredBase, pero después aplicas:

JavaScript
const roundedCash = Math.round(deliveredCash / 100) * 100;

Contraejemplo calculado directamente a partir de esa lógica:

Sesión con 60 CUP disponibles y sin salario liquidado

Efectivo calculado
60 CUP

Entrega solicitada
60 CUP

Entrega redondeada
100 CUP

Remanente
0 CUP

Dinero sin respaldo

+40 CUP

El sistema registraría un asiento de 100 teniendo solamente 60. El límite aplicado antes del redondeo queda invalidado después.

P0-02. El remanente explícito rompe el cuadre

server/index.js:2917–2940

Solo recalculas leftoverFinal cuando declaredLeftover <= 0. Si el usuario declara un remanente positivo, el redondeo puede romper el equilibrio.

Sesión con 240 CUP y remanente solicitado de 100 CUP

Efectivo calculado
240 CUP

Entrega antes del redondeo
140 CUP

Entrega redondeada
100 CUP

Remanente conservado
100 CUP

Dinero sin contabilizar

40 CUP
P0-03. Salario y remanente pueden consumir el mismo efectivo

server/index.js:2793–2798 y 2914–2940.

Con 2.000 disponibles, 500 de salario liquidado y 1.900 de remanente solicitado, el resultado sería:

0 entregado + 500 salario + 1900 remanente = 2400

Descuadre: 400 CUP.

P1-04. Persistencia inconsistente

server/index.js:2993–2998.

La columna cash_delivered sigue guardando deliveredCash sin redondear, mientras que el asiento y la respuesta utilizan roundedCash.

Tu prueba de 40 CUP puede pasar aunque la sesión almacene cash_delivered = 40 y la respuesta indique cero. Debes definir un importe efectivamente entregado inequívoco en el contrato y en la persistencia.

3. Bloqueantes anteriores sin resolver

- P0 — Salarios: index.js:3352. Sigue aceptando amount || session.wage_amount. Había solicitado bloquearlo en esta entrega