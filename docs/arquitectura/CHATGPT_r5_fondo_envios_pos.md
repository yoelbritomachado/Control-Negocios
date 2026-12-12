
Show more
ChatGPT said:
Ronda 5 — Diseño de caja, custodia y POS unificado

Las reglas nuevas resuelven varias de las decisiones que teníamos pendientes desde la primera ronda. También introducen un cambio importante en el concepto de kiosco: el punto de venta físico, el inventario, el negocio propietario y la persona responsable del dinero son cuatro cosas distintas.

El CRM debe poder separarlas internamente sin trasladar esa complejidad a la vendedora.

0. Decisiones arquitectónicas que cambian

Decisión anterior

	

Nueva regla




Fondo de vendedora pendiente de definir

	

Puede entregarse o conservarse, pero requiere confirmación de recepción en la siguiente jornada.




Propiedad del dinero enviado a EE. UU. pendiente

	

El dueño confirma su recepción y el dinero recibido queda fuera del patrimonio monetario controlado por el CRM.




Separación física MCH/M&R pendiente

	

Custodia física compartida, contabilidad separada.




Una sede de inventario por sesión de venta

	

Una sesión por kiosco físico, con acceso a los inventarios autorizados de ambos negocios.




Continuidad de M&R

	

Se cerrará. Su historial se conserva; una futura reapertura será una nueva empresa en Nexus.




Custodia del administrador

	

El dueño establece el fondo de trabajo y el excedente se entrega a banca.

Mantengo la arquitectura de la ronda 4: companies → businesses → inventories. M&R conserva su identidad histórica aunque cierre. No debemos eliminarla ni reutilizarla cuando aparezca una nueva empresa en Nexus.

Hay además una distinción que debe respetar todo el diseño:

Registrar que el dinero salió, confirmar quién lo recibió y determinar a quién pertenece son acontecimientos diferentes.

Confundirlos produciría dinero ficticio, faltantes duplicados o responsabilidades asignadas a personas equivocadas.

Trabajaré sobre las reglas A–E que acabas de transmitir. No he leído todavía las nuevas secciones 18–24 del documento canónico, por lo que las decisiones complementarias que proponga quedarán identificadas como tales.

1. Orden de ejecución recomendado

No desarrollaría las cinco piezas como módulos independientes. Todas comparten cuentas, responsables, estados y movimientos financieros.

Orden

	

Paquete

	

Prioridad




1

	

Identidad de negocio, kiosco físico y libro financiero

	

P0 — Dependencia estructural




2

	

Entregas y devoluciones de banca

	

P0 — Seguridad financiera




3

	

Envíos de dinero a EE. UU.

	

P0 — Control de dinero pendiente de recepción




4

	

Fondo de vendedoras y cierre de sesión

	

P0 — Responsabilidad diaria




5

	

POS con inventarios conjuntos

	

P0 si M&R continúa vendiendo




6

	

Reporte diario para el grupo

	

P0 en su versión básica




7

	

Automatizaciones, estadísticas y mejoras visuales

	

P1 — Después del inicio

Las piezas pueden desarrollarse y probarse progresivamente, pero el libro financiero solo debe asumir autoridad sobre una cuenta cuando estén integradas todas las operaciones que afectan su saldo.

No activaría, por ejemplo, las entregas de banca descontando dinero de una caja que todavía no contabiliza correctamente las rendiciones de las vendedoras.

2. Fondo de la vendedora
2.1. Qué representa realmente el fondo

El fondo no es una venta, un ingreso nuevo ni un gasto. Es dinero del negocio que permanece bajo responsabilidad de una persona para facilitar la siguiente jornada comercial.

Debe tener tres identidades:

Dimensión

	

Ejemplo




Ubicación física

	

Kiosco 1




Propiedad económica

	

MCH y/o M&R




Responsable

	

Keila

Cuando una vendedora termina su jornada, puede desaparecer su sesión activa, pero su responsabilidad sobre el fondo no desaparece automáticamente.

2.2. Máquina de estados

Fondo en poder de la vendedora

Sesión activa

Cierre de sesión

¿Qué vas a hacer con el fondo?

Entregar a caja

Administración confirma recepción

Entregado

Fondo de la vendedora: 0

Dejar para mañana

Continúa a nombre de quien lo dejó

Pendiente de recepción

La siguiente vendedora debe confirmar
Resolución del fondo dejado para la siguiente jornada

Confirmado

Cambia el responsable o se ratifica el mismo.

Sin confirmar

Alerta a administración. Se mantiene el responsable anterior.

Resolución de administración

Transferido

Perdido

Directo a caja

2.3. Estados y responsabilidades

Estado técnico propuesto

	

Responsable del dinero

	

Acción




ACTIVE

	

Vendedora actual

	

Fondo disponible durante la sesión.




RETURN_PENDING

	

Vendedora que declara la entrega

	

Administración debe confirmar que lo recibió.




RETURNED

	

Administración

	

Se cierra la custodia anterior; fondo de vendedora en cero.




CARRY_PENDING

	

Vendedora que dejó el fondo

	

Espera confirmación de la siguiente persona.




CARRY_ACCEPTED

	

Vendedora receptora

	

Se transfiere o ratifica la responsabilidad.




EXCEPTION_PENDING

	

Responsable anterior

	

Administración recibe aviso y debe resolverlo.




RESOLVED_TRANSFER

	

Persona identificada en la resolución

	

Administración documenta el traspaso.




RESOLVED_LOST

	

Responsable histórico identificado

	

Se declara el faltante y se registra su resolución financiera.




RESOLVED_TO_ADMIN

	

Administración

	

Se registra la recepción real en caja.

Estos estados pertenecen al traspaso o cierre de custodia. La recepción aceptada deja el fondo disponible para un nuevo ciclo, sin crear otro dinero.

La confirmación administrativa de una entrega ordinaria a caja es una garantía adicional que propongo. El dueño ha definido que, una vez entregado, el fondo queda en cero; el sistema debe poder distinguir una entrega real de una simple declaración de intención.

2.4. Reglas que no pueden romperse

Si la misma vendedora trabaja al día siguiente, también debe confirmar el fondo.

Si cambia la vendedora, la responsabilidad no cambia hasta que exista confirmación o resolución administrativa.

Si se registra fondo perdido, no puede seguir apareciendo como efectivo disponible.

Si administración confirma que lo recibió anteriormente, se contabiliza una sola entrada a su caja.

Una declaración de faltante no implica automáticamente un descuento salarial. Esa es otra operación y debe respetar las reglas aplicables.

Si aparece posteriormente un fondo declarado perdido, se registra su recuperación; no se borra la declaración original.

No puede haber dos traspasos pendientes que reclamen el mismo dinero.

2.5. Cómo se verá al comenzar la jornada

No convertiría el inicio del POS en un formulario contable. Bastaría con una confirmación breve antes de habilitar el uso del fondo.

Kiosco 1

Inicio de jornada · Prototipo ilustrativo

Ayer Keila dejó este fondo:

5.000 CUP

¿Recibiste todo este dinero?

Sí, recibí los 5.000 CUP
No recibí el fondo completo
Demostración local de interfaz. No registra movimientos ni envía notificaciones reales.

Mi propuesta para no paralizar el negocio es permitir que la vendedora comience a vender después de confirmar el fondo o declarar expresamente una incidencia. En el segundo caso, no podrá disponer del fondo anterior como si lo hubiera recibido.

Administración resolverá la incidencia por separado.

Esto necesita ratificación: el dueño estableció que la confirmación es obligatoria, pero no especificó si una incidencia debe bloquear completamente las ventas.

2.6. Notificación administrativa

Fondo pendiente · Kiosco 1

Keila dejó 5.000 CUP para la siguiente jornada. Todavía no se ha confirmado quién recibió ese dinero.

¿Qué pasó con este fondo?

Fondo transferido a otra persona

Fondo perdido

Fondo entregado directamente a caja

Ejemplo de notificación y acciones disponibles.

La alerta debe generarse al detectar una nueva jornada con fondo anterior sin confirmar. También propongo un aviso si el kiosco debía abrir y nadie confirma el fondo, aunque no exista una sesión nueva.

El horario o plazo concreto de esa segunda alerta está pendiente de definir.

2.7. Qué queda auditado

Cada ciclo de fondo debe conservar la sesión de origen, el kiosco, la persona que lo dejó, importe y moneda, distribución por negocio, persona receptora, fecha de recepción, diferencias declaradas, resolución administrativa y referencias a los movimientos del libro financiero.

Si el dinero está físicamente mezclado, la vendedora confirma el total recibido. El CRM mantiene internamente la distribución MCH/M&R que corresponda.

No le pediría a la vendedora que haga una separación contable del dinero en cada cambio de turno. Esa distribución debe proceder de los movimientos registrados y de las separaciones autorizadas por el dueño.

3. Envíos de dinero a EE. UU.

Esta funcionalidad merece una operación propia. No debe continuar siendo una variante escondida dentro de una compra de divisas mediante la letra V.

La llamaría sencillamente Envíos de dinero a EE. UU.

3.1. Una sola operación, dos posibles orígenes

Modalidad

	

Dinero que sale en Cuba

	

Dinero recibido por el dueño




Desde administración

	

CUP efectivo, CUP transferencia o divisa efectivamente entregada

	

USD u otra moneda acordada




Desde banca

	

USD u otra moneda autorizada bajo custodia

	

USD u otra moneda acordada

En ambos casos se declara el negocio propietario de los fondos de origen.

La compra de una divisa entregada directamente al dueño en EE. UU. no genera una entrada de USD en Cuba, porque Yaisel nunca tuvo ese dinero.

3.2. Máquina de estados

Envío registrado

Origen, dinero entregado e importe esperado en EE. UU.

Pendiente de recepción

El dinero ya salió de la custodia de origen.

Dueño confirma

Recibió el dinero acordado.

Completado

Retirada del dueño. Fuera de la caja del negocio.

Sin confirmar o discrepancia

Dinero pendiente de justificar.

Incidencia de recepción

Reclamación, faltante o devolución documentada.

Cuando el origen sea banca, antes de la salida física se aplica la máquina de autorización definida en las rondas anteriores. El dueño también puede ordenar y registrar directamente el movimiento.

La autorización para extraer dinero de banca y la confirmación de haberlo recibido en EE. UU. son dos actos diferentes, aunque los realice la misma persona.

3.3. Ejemplo realista desde administración
Simulador · Compra con entrega directa en EE. UU.
USD a recibir
Tasa CUP/USD
Estado de recepción
Pendiente de confirmación
Dueño confirmó la recepción
Faltante declarado

Salida de caja CUP

−487.500

Entrada USD en Cuba

$0

USD recibidos por el dueño

$0

Dinero pendiente de justificar: $500 USD esperados.

Ejemplo sin comisiones. Cambiar el estado de recepción no vuelve a descontar los CUP.

La salida de caja sucede una sola vez, cuando la administradora entrega los CUP.

Hasta que el dueño confirme, existe un envío pendiente de justificar. Ese importe puede representarse mediante una cuenta de control o compensación dentro del libro, pero nunca como efectivo disponible ni como USD físicamente presentes en Cuba.

Una vez confirmado, se clasifica como retirada del dueño. No es un gasto operativo que deba reducir automáticamente la ganancia salarial.

3.4. Ejemplo desde banca

Supongamos que el dueño ordena enviar 3.000 USD desde la banca.

Evento

	

Saldo físico de banca

	

Envío pendiente

	

Recibido por el dueño




Saldo inicial

	

$12.500

	

$0

	

$0




Orden aprobada

	

$12.500

	

$0

	

$0




Entrega ejecutada

	

$9.500

	

$3.000

	

$0




Recepción confirmada

	

$9.500

	

$0

	

$3.000

Durante la aprobación existiría además una reserva de 3.000 USD, que desaparece al ejecutarse la salida.

La confirmación final no vuelve a descontar los 3.000 USD de banca. Solo cierra el envío pendiente.

3.5. Control antifraude y faltantes

Esta es la regla más delicada de esta pieza.

El dueño establece que, si no confirma la recepción de un envío de administración, el importe se exige a la administradora como faltante.

Estoy de acuerdo con el control, pero hay que distinguir:

Situación

	

Tratamiento




Envío recientemente ejecutado

	

Pendiente de confirmación; dinero no disponible en caja.




Dueño indica que no recibió el dinero

	

Incidencia de recepción.




Vence el plazo autorizado sin confirmación

	

Faltante pendiente de resolución según la regla del dueño.




Dinero devuelto en Cuba

	

Movimiento de devolución real a su cuenta de origen.




Dueño recibe el dinero posteriormente

	

Cierre o resolución auditada de la incidencia.

No se debe descontar dos veces el mismo importe: una al efectuar el envío y otra al declarar el faltante.

El faltante representa dinero que ya salió y cuya justificación no se ha demostrado. Su eventual cobro será un movimiento nuevo cuando efectivamente se recupere el dinero.

En los envíos desde banca no asignaría automáticamente la responsabilidad personal a Yaisel si ella nunca recibió ni entregó ese dinero. La responsabilidad debe corresponder al participante realmente encargado de la operación.

Quedan pendientes tres detalles que afectan esta regla: el plazo máximo de confirmación, la moneda en la que se reclama el faltante y quién responde por un envío fallido originado en banca.

3.6. Datos mínimos de un envío

Campo

	

Obligatorio




Negocio propietario

	

Sí




Origen: administración o banca

	

Sí




Medio de origen: efectivo o transferencia

	

Sí, cuando corresponda




Importe y moneda entregados en Cuba

	

Sí




Importe y moneda esperados en EE. UU.

	

Sí




Tasa aplicada

	

Si hay conversión




Comisiones

	

Si existen




Fecha efectiva de entrega

	

Sí




Persona responsable de la entrega

	

Sí




Intermediario o referencia identificable

	

Según operación




Comprobante

	

Adjuntar cuando exista




Confirmación del dueño

	

Para completar




Importe realmente recibido

	

Para completar




Motivo de incidencia o corrección

	

Si existe

El historial anual debe conservar cuántos envíos se realizaron, cuánto salió por moneda de origen, cuánto recibió el dueño y cuánto permanece pendiente o fue declarado faltante.

No debe incluir esos fondos confirmados en la riqueza disponible del negocio.

4. Administración ↔ Banquero

No crearía otro módulo. El CRM ya tiene Custodia del Banquero, y debemos terminarlo en lugar de duplicarlo.

La modificación principal consiste en ofrecer dos vistas del mismo sistema: una operativa para administración y otra financiera para el dueño.

4.1. Vista de administración
Mi caja
Vista de administración · Datos ilustrativos
Efectivo CUP
450.000
Efectivo USD
$850
Transferencias CUP
138.791
Efectivo EUR
€0
Fondo de trabajo autorizado en USD

$500

Excedente para entregar
$350

Entregar dinero al Banquero

Registrar dinero que salió de mi caja.

Solicitar dinero al dueño

Pedir una devolución desde banca.

Confirmar dinero recibido

Devoluciones previamente autorizadas.
Esta vista no revela cuánto dinero tiene el Banquero.

La administradora debe saber cuánto dinero tiene, cuánto debería conservar y cuánto debe entregar. No necesita conocer el saldo de la reserva.

La señal de excedente no constituye una entrega automática ni modifica el saldo. Sigue siendo necesario registrar el movimiento real, conforme a la orden del dueño.

4.2. Fondo de trabajo configurable

El dueño debe poder establecer el importe de trabajo que mantiene administración.

Configuración ilustrativa · Fondo de trabajo USD
Saldo actual

$850

Fondo establecido por el dueño

$500

Excedente
$350
Por debajo del fondo
$0
Corresponde informar del excedente para su entrega autorizada a banca.

Este fondo debe ser configurable por moneda. Queda por determinar si el dueño quiere un límite global para ambos negocios o límites individuales para MCH y M&R.

4.3. Campos mínimos de las operaciones

Dato

	

Entrega a banca

	

Devolución desde banca




Negocio propietario

	

Obligatorio

	

Obligatorio




Moneda

	

Obligatoria

	

Obligatoria




Importe

	

Obligatorio

	

Obligatorio




Motivo

	

Concepto de entrega

	

Motivo de solicitud




Persona que registra

	

Administración o dueño

	

Administración o dueño




Aprobación del dueño

	

Orden previa según regla

	

Obligatoria antes de entregar




Fecha de movimiento real

	

Obligatoria

	

Obligatoria




Confirmación de recepción

	

Según política aprobada

	

Receptor autorizado




Evidencia

	

Foto o comprobante si existe

	

Foto o comprobante si existe

Si una entrega física contiene dinero de ambos negocios, se registra como una sola entrega física con un desglose económico.

Por ejemplo, entregar 1.000 USD al Banquero, de los cuales 800 pertenecen a MCH y 200 a M&R, genera un movimiento conjunto con dos asignaciones financieras. No obliga a realizar físicamente dos entregas.

4.4. Endpoints y reutilización

Mantendría el trabajo realizado durante P0.

Endpoint o servicio

	

Tratamiento




/api/banker/summary

	

Exclusivo del dueño.




/api/banker/deliveries GET

	

Historial completo exclusivo del dueño.




/api/banker/my-summary

	

Mantener la vista restringida de administración.




/api/banker/deliveries POST

	

Adaptar a entregas realizadas por administración o dueño, utilizando el libro central.




/api/banker/returns

	

Adaptar o retirar como escritura independiente.




/api/banker/requests

	

Solicitudes de devolución y extracción.




/api/banker/requests/:id/approve

	

Aprobación exclusiva del dueño.




/api/banker/requests/:id/reject

	

Rechazo exclusivo del dueño.




/api/banker/requests/:id/execute

	

Confirmación autorizada de movimiento físico.




cash_company_ledger_service.js

	

Servicio único de contabilización, sujeto a la auditoría pendiente.

Los endpoints nuevos son nombres propuestos.

La pantalla de administración y la pantalla de banca deben consultar la misma operación, con permisos distintos. Nunca deben crear dos movimientos independientes para representar una misma entrega.

5. POS con inventarios conjuntos

Esta es la modificación técnicamente más importante de las cinco nuevas reglas, porque afecta al funcionamiento diario de las vendedoras, al POS offline, al inventario y a los salarios.

Mi recomendación es unificar la experiencia comercial sin fusionar los inventarios.

5.1. Introducir el concepto de kiosco físico

Kiosco físico 1

Un POS · Una sesión

MCH1

Inventario independiente

MR1

Inventario independiente

Kiosco físico 2

Un POS · Una sesión

MCH2

Inventario independiente

MR2

Inventario independiente

Almacenes MCH y M&R

Conservan su independencia. No forman parte del inventario comercial del POS salvo autorización explícita.

Hasta ahora, inventories estaba actuando como sede física y como inventario económico. La regla nueva demuestra que ya no son necesariamente equivalentes.

Introduciría una entidad ligera de punto de venta físico, por ejemplo selling_points, con una relación hacia los inventarios autorizados.

Antes de crearla, comprobaría si Nexus ya dispone de una entidad adecuada para representar ese punto físico. Si existe, la reutilizaría.

5.2. Cambios conceptuales en el modelo

Entidad

	

Modificación




inventories

	

Conservar IDs, existencias y negocio propietario.




selling_points

	

Representar los dos kioscos físicos, si Nexus no ofrece un equivalente.




Relación punto de venta/inventarios

	

Asociar MCH1+MR1 y MCH2+MR2.




sales_sessions

	

Incorporar referencia al punto de venta físico para las sesiones nuevas.




Líneas de venta

	

Identificar el producto y su inventario de origen exacto.




Fondo

	

Asociarlo al kiosco físico y al responsable, manteniendo su distribución por negocio.




Salarios

	

Calcular por negocio sobre las líneas vendidas por la misma persona.

No impondría todavía una modificación concreta a sales sin inspeccionar si actualmente representa tickets, líneas individuales o ambas cosas.

Si cada registro de sales ya conserva el producto y el inventario de origen, reutilizaría esos campos. Si representa una cabecera de ticket, necesitará líneas con origen independiente.

5.3. Así debería funcionar la búsqueda
Punto de venta · Kiosco 1
Una única sesión de venta

Abanico

2 resultados

Abanico estampado

MCH1 · Disponibles: 12

1500 CUP

Añadir

Abanico estampado

MR1 · Disponibles: 7

1200 CUP

Añadir

Venta actual

Selecciona el producto del inventario correspondiente.

Total MCH1

0 CUP

Total MR1

0 CUP

Total de la venta

0 CUP
Prototipo interactivo con productos, precios y existencias ilustrativos. No afecta inventarios reales.

El nombre del negocio debe aparecer discretamente en cada resultado y línea del carrito. No hace falta un selector permanente que obligue a cambiar entre MCH y M&R.

La vendedora busca, elige, añade y cobra. El CRM hace la separación.

5.4. Efecto de una venta mixta

Supongamos que un cliente compra dos productos en Kiosco 1.

Producto

	

Origen

	

Importe




Abanico

	

MCH1

	

1.500 CUP




Cosmético

	

MR1

	

2.000 CUP




Total cobrado

		

3.500 CUP

El cliente realiza un único pago. La vendedora recibe físicamente 3.500 CUP. Sin embargo, el sistema reconoce 1.500 CUP pertenecientes a MCH y 2.000 CUP pertenecientes a M&R.

Dinero cobrado físicamente
3.500 CUP

Propiedad MCH

1.500 CUP

Propiedad M&R

2.000 CUP

Una custodia física, dos saldos económicos. No se contabiliza el importe total nuevamente por cada negocio.

También hay que resolver los pagos mixtos: un cliente puede pagar parte en efectivo y parte por transferencia.

Si el ticket contiene productos de ambos negocios, necesitamos determinar cuánto efectivo y cuánta transferencia corresponden a cada uno. Propongo una distribución proporcional al importe neto de las líneas, con redondeo controlado, salvo que el pago esté explícitamente identificado por negocio.

Esta política necesita aprobación del dueño. No la convertiría silenciosamente en una regla financiera.

5.5. Salario de la vendedora

Se calcula separadamente la remuneración de cada negocio y después se presenta el total a la trabajadora.

Utilizando la fórmula existente del Excel y los márgenes de referencia que verificaste:

Mi salario acumulado · Kiosco 1
Ejemplo basado en la fórmula del Excel, antes de bonos, descuentos y redondeo.
Ventas MCH1 (CUP)
Ventas MR1 (CUP)

Miss Chulerías

Margen 69,70% × comisión 5%

1742,42 CUP

M&R

Margen 39,39% × comisión 3%

177,27 CUP

Total acumulado por fórmula
1919,70 CUP

La vendedora ve un solo salario acumulado con su desglose.

Internamente, el CRM conserva dos obligaciones salariales económicas. Si posteriormente se realiza un único pago, ese pago liquida los importes correspondientes a ambos negocios.

El redondeo a centenas sigue vigente. Lo que necesitamos confirmar es si se aplica a cada subtotal empresarial o al total que cobra la trabajadora. Ambos métodos pueden producir resultados diferentes.

5.6. Cómo proteger las 1.991 ventas históricas

La migración debe ser expansiva, no reconstructiva.

Histórico

	

Nuevas operaciones




Conserva su sesión original.

	

Se vinculan al kiosco físico.




Conserva su inventory_id.

	

Cada línea identifica su inventario real.




Conserva precios y cantidades.

	

Utiliza los precios del inventario seleccionado.




Sigue apareciendo en los reportes.

	

Se agrega por negocio e inventario de origen.




No requiere convertirse en ticket mixto.

	

Puede contener líneas de distintos negocios.

En las sesiones nuevas, el negocio de una línea ya no puede heredarse ciegamente de una única sede de la sesión.

Este es un cambio respecto al diseño de la ronda anterior y afecta a todos los reportes que utilizan la sesión como fuente exclusiva de clasificación empresarial.

Pruebas críticas del POS

Prueba

	

Resultado exigido




Venta de producto MCH1

	

Solo disminuye stock MCH1.




Venta de producto MR1

	

Solo disminuye stock MR1.




Ticket mixto

	

Un cobro físico y atribuciones económicas correctas.




Cancelación de una línea

	

Se restaura únicamente su inventario de origen.




Devolución posterior

	

Recupera el producto en su inventario original, no en el inventario seleccionado actualmente.




Venta offline

	

Conserva producto, origen, precio, negocio y sesión.




Sincronización repetida

	

No duplica stock, dinero ni salario.




Stock insuficiente

	

No descuenta del inventario alternativo automáticamente.




Fallo en una línea

	

No deja el ticket parcialmente contabilizado sin resolución explícita.




Histórico

	

Las ventas anteriores permanecen idénticas.

El último punto especialmente delicado es el POS offline. Si dos dispositivos venden simultáneamente las últimas unidades de un mismo producto sin conexión, el servidor necesita detectar el conflicto al sincronizar.

No confiaría únicamente en las cantidades almacenadas en IndexedDB. Tampoco descartaría una venta física real para cuadrar el inventario: debe entrar en un flujo de conciliación que conserve la evidencia y permita resolver la diferencia.

5.7. Qué ocurre cuando cierre M&R

M&R debe tener un cierre formal, no desaparecer mediante la eliminación de sus sedes.

El procedimiento debe conservar inventarios, ventas, salarios pendientes, caja, banca, envíos pendientes e historial.

Después del cierre:

M&R deja de aparecer como origen disponible para nuevas ventas.

Sus operaciones históricas siguen siendo consultables.

Los inventarios y saldos restantes reciben un destino expresamente autorizado.

Una futura empresa creada en Nexus tendrá una identidad nueva, sin reutilizar las referencias históricas de M&R.

No realizaría automáticamente un traslado de todas sus existencias y fondos hacia MCH. Ese destino no ha sido definido por el dueño.

6. Reporte diario para el grupo de Administración

El reporte debe salir de los datos confirmados en el CRM. No debe ser otra superficie donde alguien vuelva a introducir las ventas manualmente.

Recomiendo un reporte principal para el grupo y un anexo privado para el dueño.

6.1. Formato exacto del reporte operativo
Ejemplo de mensaje para Telegram · Cifras ficticias
📋 CIERRE DEL DÍA

12 de diciembre de 2026

Administración: Yaisel

KIOSCO 1 — Keila

Concepto

	

CUP




MCH1 efectivo

	

45.000




MCH1 transferencia

	

10.000




MR1 efectivo

	

8.000




MR1 transferencia

	

2.000




Total vendido

	

65.000

Fondo recibido: 5.000 CUP

Gastos pagados desde la venta: 2.000 CUP

Fondo dejado: 5.000 CUP

Efectivo entregado: 51.000 CUP

Fondo bajo responsabilidad de: Keila

Recepción del fondo: pendiente para mañana.

KIOSCO 2 — Vendedora 2

Concepto

	

CUP




MCH2 efectivo

	

32.000




MCH2 transferencia

	

6.000




MR2 efectivo

	

4.000




MR2 transferencia

	

1.000




Total vendido

	

43.000

Fondo recibido: 3.000 CUP

Gastos pagados desde la venta: 1.000 CUP

Fondo dejado: 0 CUP

Efectivo entregado: 38.000 CUP

Fondo entregado a administración.

RESUMEN DE VENTAS

Negocio

	

CUP




MCH

	

93.000




M&R

	

15.000




Total

	

108.000

Efectivo vendido

89.000 CUP

Transferencias

19.000 CUP

Efectivo recibido de kioscos

89.000 CUP

GASTOS DEL DÍA

Custodio: 1.000 CUP — venta Kiosco 1.

Limpieza: 1.000 CUP — venta Kiosco 1.

Área: 1.000 CUP — venta Kiosco 2.

Mantenimiento: 2.000 CUP — caja administración.

Total gastos: 5.000 CUP

FONDOS PARA MAÑANA

Kiosco 1: 5.000 CUP — Keila.

Kiosco 2: 0 CUP — entregado a caja.

CONTROL DEL CIERRE

 Rendiciones de ambos kioscos confirmadas.

 Sin diferencias de efectivo en las rendiciones.

 Un fondo pendiente de confirmar mañana.

Cierre registrado por Yaisel · Versión 1

El ejemplo cuadra porque:

89.000 CUP vendidos en efectivo + 8.000 CUP de fondos iniciales − 3.000 CUP de gastos pagados desde las ventas − 5.000 CUP de fondo conservado = 89.000 CUP entregados a administración.

Los 2.000 CUP de mantenimiento pagados desde caja se descuentan de administración, no de las rendiciones.

6.2. Campos obligatorios del reporte

Bloque

	

Campos




Identificación

	

Fecha operativa, responsable del cierre, hora y versión.




Por kiosco

	

Vendedoras participantes, ventas por negocio y medio de pago.




Fondo inicial

	

Importe, moneda, responsable anterior y recepción confirmada.




Gastos

	

Concepto, importe, moneda y origen del pago.




Divisas compradas

	

Moneda, cantidad, costo y destino; según permisos del grupo.




Otros movimientos

	

Devoluciones de ventas, salarios pagados y demás salidas autorizadas que afecten a la rendición.




Rendición

	

Importe esperado, importe entregado, recepción confirmada y diferencia.




Fondo final

	

Importe, moneda, kiosco, persona responsable y estado.




Resumen

	

Ventas MCH, ventas M&R, total y desglose por medio de pago.




Incidencias

	

Fondos sin confirmar, faltantes y sesiones pendientes.




Evidencias

	

Referencias a vales y comprobantes disponibles.

El reporte debe mostrar claramente qué operaciones están confirmadas y cuáles siguen pendientes. No debe declarar un cierre totalmente conciliado cuando quedan operaciones offline sin sincronizar.

También debe permitir generar una nueva versión si llega posteriormente una venta o una corrección. El reporte anterior se conserva como histórico, marcado como sustituido.

6.3. Qué recibe exclusivamente el dueño

Anexo financiero privado

Ejemplo ilustrativo

Caja administración CUP

450.000

Caja administración USD

$500

Banca USD

$12.500

Extracciones aprobadas pendientes

$3.000

Envíos a EE. UU. pendientes

$500

El dueño puede consultar estos datos por negocio, custodia, moneda y responsable, incluyendo diferencias de arqueo.

No enviaría el saldo acumulado de banca al grupo general, aunque el mensaje se genere desde una cuenta del dueño. Eso desharía fuera del CRM la protección que ya implementaste en P0.

Tampoco incluiría automáticamente salarios individuales, patrimonio del dueño ni detalles de sus envíos a EE. UU. en un grupo donde puedan participar personas que no necesitan conocerlos.

Los reportes públicos y privados deben generarse con los mismos controles de autorización que los endpoints.

Primera versión de Telegram

Para el día 1, basta con que el CRM genere el reporte en texto y permita copiarlo para enviarlo al grupo.

La integración con un bot de Telegram, publicación automática en el hilo VENTAS y asociación automática de fotografías pueden esperar.

Primero necesitamos que los datos del mensaje sean correctos. Automatizar un reporte incorrecto solo consigue distribuir el error más rápidamente.

7. Modelo de datos consolidado

Estas son las entidades que ahora considero necesarias. No significa que debamos crear una tabla nueva para cada una.

Entidad conceptual

	

Función

	

Implementación recomendada




Negocio

	

Propiedad económica

	

businesses, según ronda 4.




Kiosco físico

	

Punto de venta compartido

	

Reutilizar Nexus o crear selling_points.




Inventario

	

Existencias independientes

	

inventories.




Sesión comercial

	

Jornada de una vendedora

	

Ampliar sales_sessions.




Línea de venta

	

Producto e inventario de origen

	

Reutilizar estructura existente si es suficiente.




Fondo

	

Dinero asignado a un kiosco

	

Cuentas del libro financiero.




Traspaso de fondo

	

Cambio de responsable y confirmación

	

Entidad de flujo vinculada al libro.




Cuenta financiera

	

Ubicación y propiedad monetaria

	

cash_accounts.




Operación financiera

	

Identidad del movimiento

	

cash_operations.




Asientos

	

Entradas y salidas

	

cash_entries.




Solicitud de banca

	

Autorización y ejecución

	

Ampliación del módulo banker.




Envío a EE. UU.

	

Entrega y recepción confirmada

	

Entidad de flujo vinculada al libro.




Arqueo

	

Dinero físico observado

	

cash_physical_counts.




Conciliación

	

Resolución de diferencias

	

cash_reconciliations.




Reporte diario

	

Vista derivada de operaciones

	

Generación automática; sin saldo independiente.

La regla arquitectónica permanece:

Las entidades de flujo explican qué ocurrió; el libro financiero determina cómo afectó al dinero.

Por ejemplo, un envío a EE. UU. tiene su propia identidad y estados, pero no mantiene un saldo financiero paralelo al de cash_entries.

8. Qué es imprescindible para el día 1

Distinguiría entre comenzar a utilizar el CRM como herramienta operativa y sustituir completamente el Excel. Son dos momentos diferentes.

Día 1 de operación financiera real

Funcionalidad

	

Prioridad

	

Motivo




Identidad de negocio validada

	

Imprescindible

	

Evita mezclar dinero de MCH y M&R.




Saldos de apertura conciliados

	

Imprescindible

	

Establece el punto de partida real.




Libro financiero central

	

Imprescindible

	

Evita duplicar movimientos y saldos.




Rendición de efectivo y gastos por origen

	

Imprescindible

	

Determina cuánto llega a administración.




Entregas y devoluciones de banca

	

Imprescindible

	

Controla la reserva del negocio.




Privacidad del Banquero

	

Imprescindible

	

Regla de seguridad ya implementada.




Envíos a EE. UU. y confirmación

	

Imprescindible si se realizan

	

Evita dinero salido sin justificar.




Fondo y confirmación de recepción

	

Imprescindible

	

Define quién responde por el efectivo.




POS conjunto

	

Imprescindible mientras M&R venda

	

Permite operar ambos inventarios sin separar la jornada.




Reporte diario básico

	

Imprescindible

	

Sustituye la rendición manual progresivamente.




Resolución de faltantes

	

Imprescindible

	

Evita ocultar diferencias financieras.

Lo que puede esperar

Funcionalidad

	

Momento recomendado




Publicación automática en Telegram

	

Después del piloto.




Gráficos anuales de envíos a EE. UU.

	

Segunda entrega.




OCR de vales y comprobantes

	

Después de estabilizar los registros.




Estadísticas avanzadas de vendedoras

	

Después del cierre mensual.




Conciliación bancaria automática

	

Fase posterior.




Alertas sofisticadas y escalamiento

	

Después del flujo básico de notificaciones.




Reconstrucción completa del historial financiero

	

Solo si existe una necesidad demostrable.




Rediseño visual completo

	

No es prioritario.




Automatización del cierre de M&R

	

Cuando el dueño defina el destino de sus activos.

8.1. Calendario propuesto
Estimación de planificación desde el cierre de P1
* Depende de si M&R continúa vendiendo cuando se realice el despliegue.

Primer objetivo

Caja, banca y envíos funcionando bajo pruebas integradas.

S2–3

Segundo objetivo

Kioscos, fondos y rendiciones conciliados.

S3–4

Inicio operativo

Piloto real con arqueo y criterios de aceptación.

S4–5

Es una estimación condicionada a la complejidad real del POS, los servicios financieros existentes y el cierre de P1. No es una garantía de plazo. El abandono definitivo del Excel seguirá condicionado a superar un cierre mensual.

9. Pruebas de aceptación de las cinco piezas

Validación de Ronda 5

Marcar únicamente pruebas realmente ejecutadas.
0/23

F01 — La misma vendedora confirma el fondo que dejó ayer.

F02 — Otra vendedora recibe el fondo sin duplicar el efectivo.

F03 — Un fondo sin confirmar conserva al responsable anterior.

F04 — Las tres resoluciones administrativas quedan auditadas.

F05 — Declarar un fondo perdido no genera un segundo descuento de efectivo.

USA01 — Una compra con entrega directa en EE. UU. no incrementa USD en Cuba.

USA02 — Confirmar la recepción no vuelve a descontar el importe.

USA03 — Un envío sin confirmar permanece pendiente de justificar.

USA04 — Un envío desde banca no afecta la caja administrativa.

B01 — Entregas y devoluciones conservan el total del dinero interno.

B02 — No se ejecutan devoluciones sin autorización válida.

B03 — El excedente del fondo de trabajo no genera movimientos automáticos.

B04 — La administración no puede consultar el saldo de banca.

POS01 — Un kiosco abre una única sesión con acceso a dos inventarios.

POS02 — Cada línea afecta exclusivamente su inventario de origen.

POS03 — Una venta mixta conserva correctamente la propiedad del dinero.

POS04 — El salario acumulado mantiene su desglose MCH/M&R.

POS05 — Sincronizar nuevamente una venta offline no la duplica.

POS06 — Las ventas históricas permanecen íntegramente conservadas.

R01 — El reporte diario reproduce los movimientos confirmados.

R02 — El reporte identifica fondos, personas y rendiciones pendientes.

R03 — El reporte del grupo no revela información privada de banca.

R04 — Los saldos físicos y económicos pueden conciliarse sin contar el mismo dinero dos veces.

Copiar informe de pruebas

Estas pruebas deben sumarse a las de preservación de datos, aislamiento de tenant, atomicidad, respaldo y recuperación que definimos en las rondas anteriores.

10. Decisiones que todavía necesito del dueño

No repetiré las preguntas que ya resolvió. Solamente quedan estos aspectos nuevos o parcialmente definidos.

