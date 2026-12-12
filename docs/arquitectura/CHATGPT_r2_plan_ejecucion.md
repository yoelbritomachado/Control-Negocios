
Show more
ChatGPT said:
Ronda 2 — Plan de ejecución y migración del CRM

Con la auditoría que acabas de hacer, el diagnóstico cambia de manera importante: no estamos construyendo un sistema financiero desde cero; estamos terminando una arquitectura que ya existe, pero que nunca llegó a gobernar la operación real.

Eso permite aprovechar bastante trabajo anterior. También confirma que el mayor peligro ahora sería desarrollar nuevas funcionalidades sobre las tablas planas actuales y aumentar la deuda técnica.

Mi propuesta es una migración incremental, sin detener la operación comercial, con activación controlada por módulos y sin una reescritura general del CRM.

Hay cuatro decisiones arquitectónicas que establecería desde este momento:

Aprovechar cash_accounts, cash_operations, cash_entries y sus servicios existentes, previa revisión de sus garantías.

Introducir la separación por empresa antes de activar el libro financiero en producción.

Corregir inmediatamente la exposición del saldo de banca al administrador, sin esperar a terminar la migración.

Respetar la decisión del dueño sobre México: registrar la salida de banca, los gastos del viaje y la entrada de mercancía, sin crear un sistema de custodia o rendición de cuentas del comprador.

La última decisión corrige expresamente mi propuesta de la primera ronda.

1. Hoja de ruta general

Estimación orientativa para un ejecutor dedicado, suponiendo que los servicios existentes sean aprovechables y que no aparezcan defectos estructurales adicionales.

Calendario propuesto · 4–6 semanas

Primera entrega de seguridad

Protección del saldo de banca y respaldos verificados.

Semana 1

Primer uso financiero real

Caja, divisas y banca, sujeto a arqueo y conciliación.

Semanas 3–4

Sustitución operativa del Excel

Después de superar un cierre mensual completo.

Por validación

No utilizaría el calendario como autorización para activar funcionalidades. Cada fase debe superar sus criterios de aceptación antes de pasar a producción.

2. Fase 0 — Protección inmediata de producción

Prioridad: P0. Antes de cualquier migración.

La exposición del saldo de banca no es una funcionalidad pendiente: es una violación activa de las reglas del negocio. Debe corregirse primero.

Tarea

	

Acción




GET /api/banker/summary

	

Restringir exclusivamente al dueño.




GET /api/banker/deliveries

	

Revisar que no permita reconstruir el saldo total de banca.




Seguridad indirecta

	

Revisar Dashboard, exportaciones, logs, notificaciones y respuestas de otros endpoints.




Respaldo SQLite

	

Generar una copia consistente de producción mediante el mecanismo de respaldo de SQLite.




Restauración

	

Restaurar la copia en un entorno aislado y verificar que funciona.




Inventario de datos

	

Registrar cantidades de filas, totales monetarios, relaciones y registros huérfanos.




POS offline

	

Preservar las ventas pendientes de sincronización en IndexedDB y los mecanismos QR.




Versionado

	

Identificar la versión exacta del servidor, frontend y esquema de base de datos.

No basta con copiar inventory.db mientras SQLite está escribiendo. Si se utiliza WAL, una copia aislada del archivo principal puede no contener las últimas transacciones confirmadas.

Punto de restauración R0

Antes de comenzar, conservaría una línea base de:

Las 1.991 ventas verificadas, más las que se incorporen hasta la fecha efectiva de migración.

Importes de ventas, gastos, salarios, divisas y entregas por período.

Inventario por nodo y producto.

Sesiones abiertas, cerradas y pendientes de sincronización.

Usuarios, roles, precios y configuración.

Criterio de aceptación: el respaldo puede restaurarse y reproduce los datos de producción correspondientes al instante de captura.

No modificaría todavía la lógica financiera.

3. Fase 1 — Migración de company_id

Esta es la dependencia fundamental. El libro financiero no puede garantizar la separación económica de dos empresas si las operaciones que lo alimentan no identifican a qué empresa pertenecen.

3.1. Orden de migración de las tablas

Orden

	

Tablas o entidades

	

Trabajo




1

	

companies

	

Verificar estructura, conservar ID de MCH y preparar M&R como empresa inicialmente inactiva.




2

	

Nodos Nexus, kioscos y almacenes

	

Establecer la empresa propietaria de cada ubicación.




3

	

Usuarios y permisos

	

Establecer a qué empresas y nodos puede acceder cada usuario.




4

	

products

	

Asignar propiedad empresarial y revisar relaciones con precios e inventario.




5

	

sales_sessions

	

Asociar cada sesión a su empresa mediante el nodo correspondiente.




6

	

sales

	

Heredar la empresa de su sesión o de su punto de venta verificable.




7

	

expenses

	

Heredar la empresa de la sesión, nodo u operación correspondiente.




8

	

transfers

	

Determinar empresa a partir de origen y destino; detectar cruces entre empresas.




9

	

inventory_counts

	

Heredar empresa del inventario o nodo auditado.




10

	

currency_purchases

	

Determinar empresa propietaria de las divisas adquiridas.




11

	

cash_deliveries

	

Convertir el campo business existente a una relación empresarial verificable.




12

	

wage_payments

	

Identificar la empresa o distribución empresarial de cada pago.




13

	

banker_deliveries

	

Clasificar los históricos por empresa y moneda cuando exista evidencia suficiente.




14

	

entry_docs

	

Conservar el company_id existente y verificar su coherencia con nodos y productos.




15

	

Tablas dependientes

	

Revisar devoluciones, mermas, bonos, solicitudes salariales, períodos, históricos y demás relaciones.

El orden exacto de ejecución SQL debe ajustarse al grafo real de claves foráneas. La tabla anterior establece el orden lógico de resolución de dependencias.

3.2. El backfill no debe consistir en asignar MCH a todo

Que companies tenga una sola fila no demuestra necesariamente que cada registro histórico pertenezca a MCH. Sabemos que M&R existe operativamente y que determinadas tablas contienen identificadores comerciales fuera de company_id.

Utilizaría tres niveles de clasificación:

Clasificación

	

Ejemplo

	

Acción




Determinística

	

Venta vinculada a una sesión de MCH1

	

Asignación automática.




Inferida con evidencia

	

Entrega con campo business = MCH

	

Asignación mediante correspondencia verificada.




Ambigua

	

Pago salarial sin sesión ni desglose empresarial

	

Revisión manual.

Los registros ambiguos no se borran, no se duplican y no se asignan arbitrariamente a MCH. Permanecen identificados como pendientes de clasificación durante la migración y quedan fuera de los nuevos cálculos empresariales hasta resolverse.

3.3. Migración expansiva: primero añadir, después exigir

1

Expandir

Añadir company_id y relaciones sin eliminar campos existentes.

2

Backfill

Clasificar registros mediante evidencia y generar un informe de excepciones.

3

Verificar

Comprobar importes, cantidades, relaciones y coherencia empresarial.

4

Cambiar escrituras y lecturas

El backend asigna y valida la empresa de cada operación nueva.

5

Restringir

Aplicar NOT NULL, claves foráneas e índices cuando todos los datos estén resueltos.

6

Activar M&R

Habilitar la segunda empresa después de las pruebas de aislamiento.

No añadiría DEFAULT 1 permanentemente a las tablas transaccionales. Eso ocultaría errores de programación futuros, asignando silenciosamente operaciones de M&R a MCH.

El servidor debe resolver la empresa utilizando la sesión, el nodo y los permisos autenticados. No debe confiar ciegamente en un company_id enviado por React.

3.4. Casos especiales que requieren atención

Productos. No introduciría ahora un catálogo maestro compartido entre las empresas. Primero mantendría la propiedad empresarial de los productos e inventarios. Si posteriormente se necesita compartir referencias comerciales, puede añadirse esa capa sin mezclar existencias ni costos.

Salarios. Una administradora puede recibir un único pago físico correspondiente a dos empresas. No obligaría a que el pago completo pertenezca ficticiamente a una sola. Si existen pagos combinados, se necesitará un pago con sus correspondientes asignaciones por empresa.

Gastos comunes. La empresa que paga físicamente no es necesariamente la única que soporta económicamente el gasto. Debemos conservar ambas dimensiones.

Traslados. Un traslado entre MCH y M&R no puede tratarse automáticamente como un traslado interno entre dos kioscos. Mientras no exista una regla de negocio para operaciones entre empresas, bloquearía esos movimientos en el CRM.

POS offline. Una venta capturada sin conexión debe conservar la empresa y el nodo que tenía asignados en el momento de la venta. No se debe utilizar la empresa que el usuario tenga seleccionada posteriormente, cuando sincronice.

3.5. Pruebas obligatorias de aceptación

Prueba

	

Resultado exigido




Cantidad de ventas históricas

	

Exactamente conservada.




Total monetario antes/después

	

Sin modificaciones inexplicadas.




Inventario antes/después

	

Mismas cantidades por producto y nodo.




Registros huérfanos nuevos

	

Cero.




Empresa incoherente entre venta y sesión

	

Cero.




Usuario de MCH accede a datos de M&R sin permiso

	

Denegado.




Sincronización repetida de venta offline

	

No duplica la venta.




Operaciones ambiguas

	

Identificadas y documentadas.

Probaría tanto los listados como los endpoints que reciben un ID específico. Filtrar correctamente un listado no sirve si después es posible consultar o modificar un registro de otra empresa directamente por su identificador.

4. Fase 2 — Adopción del libro financiero existente
4.1. ¿Terminarlo o reescribirlo?

Terminarlo. No reescribirlo por ahora.

La estructura existente encaja razonablemente bien con el modelo que diseñamos en la primera ronda.

Componente existente

	

Decisión




cash_accounts

	

Conservar y ampliar.




cash_operations

	

Convertir en cabecera de cada operación financiera.




cash_entries

	

Convertir en fuente canónica de los movimientos confirmados.




cash_physical_counts

	

Conservar para arqueos físicos.




cash_reconciliations

	

Conservar para investigar y resolver diferencias.




cash_rollout

	

Evaluar su reutilización para activar el nuevo libro por empresa y alcance operativo.




cash_company_ledger_service.js

	

Auditar y convertir en servicio central de contabilización.




cash_fx_service.js

	

Integrar con el mismo mecanismo de contabilización.




cash_deliveries

	

Conservar como registro operativo e histórico durante la transición.




banker_deliveries

	

Conservar como histórico; dejar de utilizarlo como fuente independiente del saldo tras el corte.

Que cash_entries y cash_operations estén vacías es una ventaja. Podemos corregir el contrato del libro antes de introducir movimientos financieros reales.

No obstante, no aprobaría automáticamente los servicios actuales sin revisar su atomicidad, restricciones, tratamiento de divisas e idempotencia.

4.2. Corregir el modelo de cuentas

Las diez cuentas existentes corresponden a dos custodias y cinco denominaciones. Eso no cubre todavía todas las ubicaciones del dinero.

Dimensión

	

Valores




Empresa

	

MCH, M&R




Custodia

	

Punto de venta, administración, banca, cuenta bancaria, fondos externos o en tránsito




Moneda

	

CUP, USD, EUR, MXN




Medio

	

Efectivo, transferencia bancaria




Ubicación

	

Kiosco, almacén, caja u otra cuenta concreta

Antes de ampliar las cuentas existentes, hay dos aspectos que verificar:

Si owner_treasury significa realmente la banca física del Banquero o representa un concepto más amplio de tesorería del dueño.

Si TRANSFER está almacenado como una moneda, una cuenta o un tipo de saldo.

Si MN representa CUP, establecería CUP como denominación canónica, conservando la correspondencia con los registros antiguos.

La transferencia debe convertirse en una característica del medio o de la cuenta, no en una moneda.

4.3. Contrato del libro financiero

POS

Caja

Banca

Divisas

Salarios

Gastos

Servicio financiero central

Permisos · Validación · Idempotencia · Disponibilidad
Una única transacción SQLite

cash_operations

Identidad y contexto de la operación

cash_entries

Salida de cuenta origen

cash_entries

Entrada en cuenta destino

Registro operativo y auditoría

Saldos y reportes derivados

Cada operación contabilizada necesita, como mínimo:

Campo conceptual

	

Función




Identificador único

	

Evitar duplicidades.




Empresa

	

Identificar al propietario económico.




Tipo de operación

	

Venta, gasto, entrega, extracción, divisas, etc.




Referencia de origen

	

Vincular la operación a la venta, sesión, gasto o solicitud original.




Fecha efectiva

	

Cuándo ocurrió físicamente.




Fecha de registro

	

Cuándo fue incorporada al sistema.




Actor

	

Quién la registró.




Asientos

	

Cuentas afectadas, moneda e importe exacto.




Referencia de reversión

	

Identificar una eventual corrección.

Para los movimientos internos, la suma de las entradas y salidas debe cuadrar por moneda. Para ingresos y gastos externos se requieren contrapartidas contables o cuentas de control que no se confundan con efectivo disponible.

Una conversión de CUP a USD necesita registrar ambos lados de la operación, la tasa pactada y las contrapartidas correspondientes. No se pueden sumar CUP y USD directamente para comprobar que el asiento cuadra.

El libro central debe controlar el dinero, pero no necesita convertirse ahora en un ERP contable completo.

4.4. Escrituras atómicas e idempotencia

Ejemplo: la administradora entrega 500 USD al Banquero.

El CRM debe crear la operación, descontar los 500 USD de administración, incorporarlos a banca cuando corresponda, actualizar el registro operativo y guardar la auditoría dentro de la misma transacción de base de datos.

Si una parte falla, toda esa transacción se revierte.

No aceptaría esta situación:

cash_deliveries registra correctamente la entrega.

cash_entries falla al registrar la salida.

El frontend informa que todo se completó.

Tampoco permitiría que un doble clic, un reintento de red o una sincronización repetida descontara los 500 USD dos veces.

La identificación única de la operación debe tener una restricción real en SQLite, no solamente una protección temporal del botón en React.

5. Cómo migrar al libro sin duplicar el dinero histórico

Esta es, después de multiempresa, la parte más delicada.

Hay dos estrategias posibles:

Estrategia

	

Ventaja

	

Riesgo




Reconstruir todo el historial financiero

	

Permite consultar saldos de fechas antiguas.

	

Los históricos pueden estar incompletos y generar saldos ficticios.




Comenzar desde un saldo de apertura conciliado

	

Permite empezar con datos físicos comprobados.

	

El libro nuevo no reconstruye automáticamente el pasado.

Recomiendo comenzar con saldos de apertura conciliados y conservar íntegro el historial anterior.

Tenemos 1.991 ventas, pero eso no significa que tengamos evidencia completa de todos los fondos iniciales, gastos, devoluciones, divisas, entregas y arqueos que precedieron a esas ventas.

5.1. Ejemplo del error que debemos evitar
Ejemplo ilustrativo · Caja MCH

Saldo físico al momento del corte

450.000 CUP

Ventas anteriores al corte

320.000 CUP

 Migración incorrecta

770.000
Suma saldo inicial y ventas históricas ya incluidas en ese dinero.

 Migración correcta

450.000
Saldo de apertura. Las ventas antiguas permanecen en el historial.
5.2. Procedimiento de corte

Activar el libro en modo de prueba o sombra, sin autoridad sobre los saldos visibles.

Comparar las operaciones nuevas con los movimientos que produciría el libro.

Resolver inconsistencias detectadas.

Acordar con el dueño una fecha y hora de corte.

Identificar sesiones abiertas, fondos de vendedores, transferencias pendientes, divisas en tránsito y operaciones offline.

Realizar arqueos por empresa, moneda y ubicación.

Registrar los saldos de apertura como operaciones auditadas.

Activar el libro como única autoridad de saldos para el alcance aprobado.

Mantener las tablas anteriores para historial, referencias y compatibilidad controlada.

Conciliar diariamente las primeras jornadas.

Es imprescindible resolver qué hacer con las ventas offline realizadas antes del corte pero sincronizadas después. Si ya están representadas en el arqueo inicial, no pueden volver a incrementar el saldo al sincronizarse.

La regla de migración debe distinguir explícitamente la fecha efectiva de la venta de su fecha de recepción en el servidor.

5.3. Modos de transición

Modo conceptual

	

Quién gobierna el saldo




LEGACY

	

Sistema actual.




SHADOW

	

Sistema actual; el libro genera datos de comparación.




LEDGER

	

Libro financiero central.

Estos nombres son propuestos; todavía habría que verificar cómo está diseñado cash_rollout.

En modo LEDGER, una operación no puede actualizar el saldo por el mecanismo antiguo si falla el libro. Eso produciría dos fuentes de verdad.

Podemos mantener escrituras de compatibilidad en las tablas antiguas, siempre que se realicen dentro de la misma transacción y no se utilicen para calcular nuevamente los saldos.

5.4. Política de rollback

Antes de activar el libro, es razonable revertir cambios de aplicación manteniendo el esquema ampliado.

Después de incorporar nuevas operaciones reales al libro, no se puede restaurar sencillamente el respaldo anterior a la migración, porque desaparecerían todas las ventas y operaciones posteriores.

Si surge un defecto después del corte, se congela el módulo afectado, se preservan las operaciones nuevas y se ejecuta una corrección controlada. Cualquier regreso al modo anterior requeriría demostrar que todos los movimientos posteriores pueden reproducirse sin pérdida ni duplicación.

6. Fase 3 — Máquina de estados de la banca

No intentaría resolver este problema añadiendo un campo status a banker_deliveries.

Las entregas, solicitudes, aprobaciones y ejecuciones son acontecimientos diferentes. Recomiendo introducir una entidad de solicitud de banca vinculada a la operación financiera correspondiente.

6.1. Tipos de operación

Tipo propuesto

	

Origen

	

Destino




DEPOSIT

	

Caja de administración

	

Banca




RETURN_TO_ADMIN

	

Banca

	

Caja de administración




INVESTMENT_WITHDRAWAL

	

Banca

	

Salida para inversión




TRAVEL_WITHDRAWAL

	

Banca

	

Salida para viaje




REVERSAL

	

Según operación original

	

Contrapartida correspondiente

No introduciría una cuenta operativa de Leo ni de otros compradores. Eso contradice el alcance expresamente definido por el dueño.

Las salidas para inversión y viaje deben conservar su clasificación financiera, sin incorporarse automáticamente a la lista de gastos que reduce el salario mensual.

6.2. Estados de una solicitud de extracción
El dueño puede registrar directamente una extracción real, dejando constancia de su autorización y ejecución.

No añadiría un estado separado de «Pendiente de entrega». Una solicitud APPROVED ya significa que fue autorizada y todavía no se ha ejecutado.

Tampoco introduciría ahora caducidades automáticas, aprobaciones múltiples ni entregas parciales como flujo ordinario. No están ratificadas.

6.3. Efecto financiero de cada estado
Simulador de una solicitud de 5.000 USD
Ejemplo con saldo inicial de banca de 12.500 USD.
Solicitada
Aprobada
Rechazada
Ejecutada
Cancelada antes de ejecutar
Saldo físico
$12,500
Reservado
$0
Disponible
$12,500
No existe una salida contabilizada ni una reserva activa.

La reserva debe derivarse de solicitudes aprobadas pendientes de ejecutar. No representa una segunda cuenta de efectivo ni un gasto.

La aprobación tiene que comprobar la disponibilidad y establecer la reserva dentro de una transacción atómica. Dos solicitudes concurrentes no pueden reservar simultáneamente los mismos dólares.

6.4. Endpoints propuestos

Conservaría el prefijo /api/banker y ampliaría el módulo existente.

Método

	

Ruta

	

Permiso




GET

	

/summary

	

Dueño




GET

	

/deliveries

	

Dueño




GET

	

/my-deliveries

	

Admin, restringido a sus entregas y empresas autorizadas




POST

	

/deliveries

	

Admin o dueño




GET

	

/requests

	

Dueño: todas; admin: las propias autorizadas por alcance




GET

	

/requests/:id

	

Según propietario y permisos




POST

	

/requests

	

Admin o dueño




POST

	

/requests/:id/approve

	

Dueño




POST

	

/requests/:id/reject

	

Dueño




POST

	

/requests/:id/cancel

	

Solicitante antes de aprobación; dueño antes de ejecución




POST

	

/requests/:id/execute

	

Actor autorizado según destino




POST

	

/direct-withdrawals

	

Dueño




POST

	

/operations/:id/reverse

	

Dueño




GET

	

/operations/:id/audit

	

Dueño

Los nombres son un contrato funcional propuesto, no instrucciones para implementar rutas literalmente sin revisar las convenciones del repositorio.

6.5. Qué hacer con los endpoints antiguos

El actual POST /deliveries tiene una restricción incorrecta para la operación habitual: exige dueño, mientras que la regla del negocio establece que la administración registra el dinero que entrega.

Hay que modificarlo, pero únicamente cuando su nueva implementación pase por el servicio financiero central.

Respecto a POST /returns, no puede quedar como una vía alternativa para ejecutar devoluciones saltándose la máquina de estados.

Tras el corte, solo admitiría devoluciones asociadas a una solicitud aprobada o un registro directo explícitamente autorizado por el dueño. La ruta antigua puede adaptarse al nuevo servicio por compatibilidad o retirarse después de actualizar todos sus consumidores.

6.6. Confirmación física del movimiento

Aquí mantengo abierta la decisión que todavía no ha ratificado el dueño.

Para una primera versión, propongo:

Operación

	

Quién registra el hecho físico




Administración entrega dinero a banca

	

Administradora que realizó la entrega.




Banca devuelve dinero a administración

	

Administradora que confirma haberlo recibido, después de la aprobación del dueño.




Banca entrega dinero para viaje o inversión

	

Dueño, o administrador expresamente autorizado, con la correspondiente aprobación.




Dueño registra una extracción directa

	

Dueño.

La fotografía del saldo del Banquero quedaría como evidencia adjunta, no como requisito obligatorio de doble confirmación, mientras no se apruebe esa política.

Si se registra una entrega efectivamente realizada, la operación puede contabilizarse directamente. Solo será necesario utilizar una cuenta de dinero en tránsito cuando exista un intervalo real entre la salida y la recepción.

Si aparece una entrega parcial o una ejecución cuyo importe difiere de lo aprobado, se bloquea el flujo ordinario y se solicita una resolución del dueño. No se debe registrar como ejecutado el importe completo ni ocultar que físicamente salió una cantidad diferente.

6.7. Auditoría de banca

Cada transición debe conservar el actor, fecha, estado anterior y nuevo, empresa, moneda, importe solicitado, autorizado y ejecutado, motivo, destinatario, evidencia disponible y referencia al asiento financiero.

Los estados no deben modificarse mediante un endpoint genérico de edición.

Una solicitud aprobada no puede cambiar silenciosamente de 500 a 5.000 USD. Se cancela y se crea otra, conservando ambas en el historial.

El administrador tampoco debería recibir respuestas que revelen indirectamente el saldo total o disponible de la banca. El sistema puede informar que una autorización no se ha concedido, sin devolver información reservada al dueño.

7. Fase 4 — Caja, divisas y operaciones ordinarias

Una vez que el libro existe y la banca funciona correctamente, conectaría el resto de módulos en el siguiente orden:

Prioridad

	

Operación

	

Motivo




1

	

Fondos de vendedores y rendiciones

	

Determinan cómo llega el dinero de las ventas a administración.




2

	

Ventas en efectivo y transferencia

	

Son el origen ordinario de los ingresos.




3

	

Gastos por origen de pago

	

Evita descontar el mismo gasto de dos ubicaciones.




4

	

Compra de divisas

	

Transforma dinero entre monedas y custodias.




5

	

Extracciones del cajero

	

Traslada dinero bancario a efectivo sin crear ingresos ficticios.




6

	

Entregas y devoluciones de banca

	

Integra las operaciones con la caja administrativa.




7

	

Pagos salariales

	

Contabiliza las salidas reales de dinero sin cambiar aún las fórmulas salariales.




8

	

Arqueos y conciliaciones

	

Permite detectar diferencias y documentar su resolución.

Este es el orden lógico de integración. La activación financiera de estos movimientos debe realizarse conjuntamente cuando compartan las mismas cuentas y saldos.

No activaría una caja donde ya se descuentan entregas de banca, pero todavía no se incorporan las ventas o los gastos que alimentan esa caja.

7.1. Tratamiento provisional de la V

La regla operativa está suficientemente clara para diseñar la funcionalidad: el CUP utilizado en la compra sale del origen real y el USD no entra en caja cubana ni en banca cubana.

Lo que no está decidido es quién conserva la propiedad económica del dinero enviado.

Propongo registrar estas operaciones en una clasificación separada de Envíos a EE. UU. — pendientes de clasificación patrimonial.

Eso permite conocer el importe enviado sin presentarlo prematuramente como dinero disponible del negocio ni como retirada personal del dueño.

La clasificación patrimonial puede resolverse después mediante una reclasificación auditada, sin volver a descontar los CUP de la caja.

7.2. Gastos compartidos

El sistema necesita conservar un único pago físico y su distribución económica entre empresas.

Ejemplo de gasto común · Importes ilustrativos
10.000 CUP
Pagado íntegramente desde la caja de MCH

Gasto atribuido a MCH

8.000

Gasto atribuido a M&R

2.000

Salida física de caja MCH

−10.000

Salida física de caja M&R

0

La distribución proporcional a las ventas está confirmada. La política de compensación financiera entre las empresas, en cambio, todavía debe definirse.

No mezclaría ambas operaciones ni generaría automáticamente una salida física de una caja que no realizó ningún pago.

7.3. Salarios: separar pago de cálculo

No necesitamos terminar toda la política salarial para digitalizar la salida de dinero correspondiente a un salario.

El CRM puede registrar cuánto se pagó, a quién, desde qué cuenta, por qué empresa y qué período se está liquidando.

Posteriormente se incorpora la fórmula definitiva:

Parámetro

	

MCH

	

M&R




Porcentaje administrador

	

5,2%

	

3%




Porcentaje vendedor

	

5%

	

3%




Margen según referencia del Excel

	

69,7% aprox.

	

39,4% aprox.

Conservaría los factores de margen configurables y versionados por empresa y período. No los convertiría en constantes permanentes del código.

La base salarial definitiva, los efectos de una ganancia negativa y la ratificación de las fórmulas pendientes siguen siendo decisiones del dueño. Hasta entonces, no permitiría que una nueva fórmula genere automáticamente pagos distintos de los autorizados.

8. Orden de entrega: qué puede empezar a utilizar el dueño

No esperaría a terminar toda la arquitectura para entregar mejoras útiles. Dividiría el desarrollo en seis entregas funcionales, cada una desplegable y verificable.

ENTREGA 01 · Semana 1

Seguridad y preservación de datos

Protección del saldo de banca, respaldos restaurables, auditoría de permisos y pruebas de regresión del POS actual.

Beneficio: elimina una vulneración activa de las reglas del dueño.

ENTREGA 02 · Semanas 1–2

CRM multiempresa

MCH y M&R como empresas independientes. Separación de nodos, ventas, productos, usuarios, inventarios y permisos.

Beneficio: M&R puede comenzar a incorporarse al CRM cuando sus datos operativos estén preparados.

ENTREGA 03 · Semanas 2–3

Libro financiero central en modo sombra

Cuentas, movimientos, reservas, trazabilidad, idempotencia y comparación con el sistema actual.

Beneficio: permite detectar errores financieros antes de afectar saldos reales.

ENTREGA 04 · Semanas 3–4

Banca, caja y divisas

Solicitudes, aprobaciones, entregas, extracciones, compras de moneda y arqueos. Activación financiera después del corte conciliado.

Beneficio: el dueño puede controlar digitalmente la reserva y la administración comienza a utilizar la caja del CRM.

ENTREGA 05 · Semanas 4–5

Rendiciones y conciliación diaria

Cierres de sesión, gastos por origen, evidencia fotográfica básica y seguimiento de diferencias.

Beneficio: disminuye la dependencia de los cierres manuales en Telegram y Excel.

ENTREGA 06 · Semanas 5–6 y validación mensual

Reportes y cierre económico

Registros Diarios, Control de Efectivo y Resumen y Análisis generados desde el CRM, con las políticas salariales aprobadas.

Beneficio: el Excel deja de ser una herramienta de captura y se convierte en un reporte de salida.

La entrega 04 necesita que estén integrados todos los movimientos que afectan las cuentas activadas. La entrega 05 puede mejorar su interfaz y conciliación, pero no completar tardíamente movimientos financieros imprescindibles para cuadrar la caja.

El calendario es una estimación de planificación, no una garantía de ejecución. No he inspeccionado las implementaciones de los servicios ni las dependencias reales de sus 165 endpoints.

9. Pruebas de negocio que bloquearían un despliegue

Estas pruebas las considero más importantes que comprobar simplemente si una pantalla carga o un endpoint devuelve HTTP 200.

Checklist de aceptación financiera
Marca únicamente pruebas realmente ejecutadas y aprobadas.
0/20

T01 — Preservación histórica

Las ventas, inventarios, gastos y salarios anteriores a la migración permanecen íntegros.

T02 — Aislamiento empresarial

Una venta de MCH no modifica inventario, caja ni salarios de M&R.

T03 — Aislamiento de permisos

Un usuario sin acceso a M&R no puede consultar o modificar sus registros mediante IDs directos.

T04 — Entrega interna

Entregar 500 USD a banca reduce administración y aumenta banca en 500 USD, sin generar un gasto.

T05 — Solicitud rechazada

Rechazar una extracción no modifica ningún saldo.

T06 — Reserva

Aprobar una extracción reduce el disponible, pero no el saldo físico.

T07 — Concurrencia

Dos aprobaciones simultáneas no pueden reservar más dinero del disponible.

T08 — Ejecución duplicada

Reintentar una extracción no vuelve a descontar el dinero.

T09 — Privacidad de banca

El administrador no puede obtener ni reconstruir el saldo total mediante endpoints o reportes.

T10 — Compra V

El dinero enviado a EE. UU. no incrementa ninguna cuenta USD cubana.

T11 — Gasto desde venta

El gasto reduce el efectivo que la vendedora debe rendir.

T12 — Gasto desde administración

El mismo gasto reduce únicamente la caja administrativa.

T13 — Gasto compartido

Existe un solo pago físico, aunque se distribuya económicamente entre empresas.

T14 — Inversión grande

La extracción de banca no reduce directamente la base salarial del mes.

T15 — Auditoría salarial

Descontar un faltante del salario no crea efectivo ficticio.

T16 — Arqueo

Registrar una diferencia física no modifica automáticamente el saldo teórico.

T17 — Fallo transaccional

Si falla un asiento, no queda una operación financiera parcialmente registrada.

T18 — POS offline

Repetir una sincronización no duplica ventas ni movimientos monetarios.

T19 — Corte temporal

Una venta anterior al saldo de apertura no vuelve a incrementar el dinero ya contabilizado.

T20 — Correcciones

Revertir una operación conserva el registro original y su trazabilidad.
Quedan 20 pruebas por marcar.
Copiar informe de validación

Este conjunto es una propuesta de pruebas funcionales; ninguna se considera ejecutada por el hecho de estar definida aquí.

10. Qué decisiones bloquean realmente el desarrollo

No todos los pendientes del dueño tienen la misma urgencia. Algunos permiten avanzar con el diseño técnico, mientras otros impiden activar el sistema financiero.

Decisión pendiente

	

¿Bloquea el desarrollo?

	

¿Qué bloquea?




P1. Separación física MCH/M&R

	

Parcialmente

	

Arqueos y saldos iniciales por custodio y empresa.




P8. Fondo de vendedores entre jornadas

	

Parcialmente

	

Activación definitiva de las rendiciones y cierres de caja.




P9. Base salarial y ganancias negativas

	

No para el libro

	

Cálculo y aprobación automática del salario definitivo.




P10. Fecha de corte y arqueo inicial

	

Sí para producción financiera

	

Activación del libro como autoridad de saldos.




Propiedad patrimonial de la V

	

No para la captura

	

Clasificación económica definitiva del dinero enviado.




Confirmación física del Banquero

	

Parcialmente

	

Política definitiva de confirmaciones y evidencias.




Compensación de gastos comunes

	

No para registrar el gasto

	

Liquidación de obligaciones entre empresas.

Especial atención a P1

Si el Banquero tiene físicamente una sola reserva de 10.000 USD, pero 8.000 pertenecen a MCH y 2.000 a M&R, el CRM necesita representar dos propietarios económicos sobre una custodia física compartida.

Dos escenarios posibles · Ejemplo ilustrativo

Dinero separado físicamente

MCH

$8.000

M&R

$2.000

Dos arqueos físicos independientes.

Dinero mezclado físicamente

Custodia compartida
$10.000
MCH $8.000 · M&R $2.000
Un arqueo físico y dos saldos de propiedad económica.

En ambos casos se mantienen las empresas independientes. Lo que cambia es la forma de realizar el arqueo.

El modelo debería admitir ambas configuraciones, sin activar ninguna hasta saber cuál corresponde a la realidad.

11. Qué NO haría ahora

Funcionalidad

	

Decisión

	

Motivo




Reescribir el CRM

	

No

	

Pondría en riesgo la operación existente y las ventas históricas.




Crear otro libro financiero desde cero

	

No

	

Ya existe una estructura aprovechable que todavía no se ha utilizado.




Migrar de SQLite a PostgreSQL

	

No

	

No tenemos evidencia de que SQLite sea el problema actual.




Reconstruir todos los movimientos financieros históricos

	

No

	

No está demostrada la integridad de todas las operaciones anteriores.




Rediseñar las 25 pantallas

	

No

	

La prioridad es la integridad de los datos, no la apariencia.




Introducir microservicios

	

No

	

Añadiría complejidad transaccional y operativa innecesaria.




Automatizar Telegram mediante IA

	

No

	

Primero hay que definir el destino y la autoridad de los datos capturados.




Jubilar la app Entradas

	

No

	

Su funcionamiento offline en Cuba está probado; el sustituto todavía no.




Crear custodia financiera del comprador en México

	

No

	

Contradice la decisión expresa del dueño.




Implementar pagos salariales automáticos definitivos

	

No

	

La política salarial todavía tiene decisiones pendientes.




Gamificación y animaciones salariales

	

No ahora

	

No resuelven riesgos financieros estructurales.




Eliminar tablas legacy

	

No

	

Deben conservarse durante la migración, conciliación e investigación histórica.




Crear una contabilidad empresarial completa

	

No

	

Excede las necesidades inmediatas del negocio.

Tampoco abriría una fase para optimizar los 165 endpoints indiscriminadamente. Revisaría primero los que escriben, consultan o agregan información financiera y los que deben respetar el aislamiento empresarial.

12. Primer paquete de trabajo para el ejecutor

Mi recomendación es dividir el trabajo en ramas o entregas independientes, con revisiones y puntos de restauración verificables.

Paquete

	

Alcance

	

Dependencia




P0-banker-security

	

Permisos de banca y pruebas de exposición

	

Ninguna




P0-production-baseline

	

Backup, restauración e inventario de datos

	

Ninguna




P1-company-audit

	

Relaciones, dependencias y reglas de backfill

	

Baseline




P1-company-migration

	

Migración expansiva multiempresa

	

Auditoría




P1-company-isolation

	

Permisos y aislamiento en API y POS offline

	

Migración




P2-ledger-contract

	

Auditoría y corrección del libro existente

	

Modelo multiempresa




P2-ledger-shadow

	

Contabilización de prueba y conciliación

	

Contrato del libro




P3-banker-workflow

	

Solicitudes, reservas, aprobaciones y ejecución

	

Libro financiero




P4-cash-integration

	

Integración de ventas, caja, gastos y divisas

	

Libro financiero




P5-financial-cutover

	

Arqueos, apertura y activación real

	

Integraciones y decisiones del dueño




P6-reports

	

Sustitución de reportes del Excel

	

Libro activo y reglas económicas

Lo que necesito de ti para la ronda 3

Antes de aprobar el contrato definitivo del libro financiero, necesito una segunda auditoría técnica de solo lectura, mucho más focalizada que la anterior.

Concretamente:

Archivo o componente

	

Qué necesito conocer




Esquema de cash_accounts

	

Columnas, índices, restricciones y significado de custody.




Esquema de cash_operations

	

Tipos de operación, estados, identificadores y referencias.




Esquema de cash_entries

	

Representación de débitos, créditos, importes y monedas.




cash_company_ledger_service.js

	

Funciones disponibles, transacciones SQLite y validaciones.




cash_fx_service.js

	

Cómo representa una conversión y cómo garantiza su atomicidad.




cash_rollout

	

Qué controla, a qué nivel y cómo cambia el comportamiento del sistema.




cash_physical_counts

	

Cómo representa un arqueo físico.




cash_reconciliations

	

Cómo registra y resuelve diferencias.




Dependencias de cash-company y cash-control

	

Qué endpoints y pantallas consultan los saldos actuales.

Con esos elementos podremos decidir exactamente qué conservar, qué ampliar y qué corregir del esquema financiero existente, sin introducir componentes redundantes.

13. Decisión arquitectónica final de esta ronda
Dependencias principales

Seguridad y preservación

Proteger producción

Multiempresa

Definir a quién pertenece cada operación

Libro financiero central

Definir dónde está el dinero

Banca, caja y divisas

Controlar cómo se mueve

Rendición y conciliación

Demostrar que el dinero registrado existe

Salarios y rentabilidad

Determinar qué produce económicamente cada empresa

Retirada operativa del Excel

Una única fuente de verdad

Lo más valioso que encontramos en esta segunda ronda es que la arquitectura financiera ya fue anticipada por alguien en el CRM. Existen las cuentas, operaciones, asientos, arqueos, conciliaciones y mecanismos de despliegue. El problema es que ninguno ha asumido todavía el control de la operación real.

Por tanto, no vamos a construir un segundo CRM dentro del primero. Vamos a terminar su núcleo, conectar los módulos existentes y retirar progresivamente los mecanismos antiguos de cálculo.

Mi prioridad inmediata sería aprobar y ejecutar los dos paquetes P0 y comenzar la auditoría multiempresa. No autorizaría todavía modificaciones profundas en el libro financiero hasta revisar sus esquemas y servicios reales.

El objetivo no es tener más endpoints ni más pantallas. Es conseguir que, cuando el dueño pregunte cuánto dinero tiene, de qué empresa es, dónde está y por qué se movió, el CRM pueda responder con una cifra demostrable, sin depender de reconstruir manualmente lo ocurrido en Excel, Telegram o un cuaderno.

