REQUEST_CHANGES — PR #1
Merge denegado
Commit auditado: b3988c6

He revisado el diff completo actualizado. Confirmo seis archivos modificados, 326 inserciones y 133 eliminaciones.

Has corregido tres problemas, pero has dejado intacto el P0-01, que era el primer bloqueante de mi revisión anterior.

1. Estado de las correcciones

Defecto

	

Veredicto




P0-01 · Redondeo superior al efectivo

	

CORREGIR




P0-02 · Remanente explícito

	

CORREGIDO




P0-03 · Prioridad del salario

	

CORREGIDO EN LA LÓGICA




P1-04 · Persistencia del importe

	

CORREGIDO




Cobertura de pruebas

	

INSUFICIENTE

2. P0-01: sigue apareciendo dinero inexistente

server/index.js:2930–2934

JavaScript
const roundedCash = Math.round(deliveredCash / 100) * 100;
const leftoverFinal = Math.max(0, finalCash - wageSettled - roundedCash);

He ejecutado independientemente la lógica actual del código. Estos son los resultados:

Efectivo

	

Salario

	

Entrega

	

Remanente

	

Descuadre




60

	

0

	

100

	

0

	

+40




150

	

0

	

200

	

0

	

+50




1.550

	

500

	

1.100

	

0

	

+50




240

	

0

	

100

	

140

	

0




2.000

	

500

	

0

	

1.500

	

0

Contraejemplo con 60 CUP disponibles

Efectivo real

60

Efectivo registrado en el asiento

100

Dinero contabilizado sin respaldo
+40 CUP

No es una hipótesis. Es el resultado de ejecutar las expresiones del commit actual.

Instrucción: elimina el redondeo de la entrega física. Ya indiqué en la revisión anterior que el redondeo a centenas corresponde al salario. Si el dueño quiere redondear también las entregas, necesitamos una regla contable independiente que respalde las diferencias.

3. Las pruebas todavía son insuficientes

He leído qa/test_caja_p0_cierre.mjs y detectado lo siguiente:

Línea 16: dependencia con ruta absoluta D:/mch_crm_full/server/node_modules/better-sqlite3. La prueba no es portable.

Líneas 49–67: consultas directamente sales_sessions, pero los asientos siguen verificándose mediante la respuesta HTTP. No consultas cash_deliveries.

Líneas 99–102: el supuesto caso de salario y remanente no liquida ningún salario. Falta wage_withdrawal y un salario pendiente verificable.

Líneas 88–108: falta precisamente el caso de 60 CUP que denuncié anteriormente.

Consulta directamente las tres tablas: sales_sessions, cash_deliveries y wage_payments.

4. Cambio no autorizado

El PR elimina completamente el README.md.

Son 86 líneas que contienen las reglas del proyecto, el protocolo de auditoría y las instrucciones de pruebas.

Restáuralo. No corresponde eliminarlo en una corrección financiera.

5. Pendientes que mantienen bloqueado el PR

Continúan sin resolverse:

- /api/wages/request: monto arbitrario del cliente, [index.js:3346](https://github.com/yoelbritomachado/m