
Show more
Worked for 3m
ChatGPT said:
Ronda 6 — Fondo de vendedoras, pérdidas y protocolo offline

Las reglas nuevas permiten cerrar buena parte del diseño del fondo. Introducen, además, una separación que considero indispensable: la persona que custodia el dinero no tiene por qué ser la persona que responde económicamente por su pérdida.

Antes de implementar, hay tres cuestiones técnicas que debemos resolver correctamente:

Regla del dueño

	

Consecuencia técnica




La vendedora debe seguir vendiendo aunque no reciba el fondo.

	

El estado del fondo no puede bloquear la apertura ni el funcionamiento del POS.




La pérdida se descuenta del efectivo y posteriormente se recupera mediante el salario.

	

Deben existir dos acontecimientos financieros independientes, vinculados a una misma pérdida, sin duplicar el cobro.




Los dispositivos deben funcionar sin Internet mediante QR.

	

El servidor deja de ser el único punto de intercambio inmediato de información, aunque sigue siendo la autoridad financiera definitiva.

Hay una limitación adicional: si la administradora escanea un QR de la vendedora, solamente se transmite información en esa dirección. Para que la decisión administrativa habilite inmediatamente el fondo en el POS offline, necesitamos también un QR de respuesta de administración hacia la vendedora, o un canal local equivalente.

Para esta primera versión utilizaría QR bidireccional. Es la ampliación más coherente con el mecanismo que el dueño ya conoce.

1. Máquina de estados revisada del fondo
1.1. Separar custodia, disponibilidad y responsabilidad económica

No intentaría representar todo mediante un único campo status.

Concepto

	

Significado




Custodio

	

Persona que tiene físicamente el dinero, según la última evidencia registrada.




Responsable de custodia

	

Persona a cuyo nombre permanece el fondo.




Vendedora actual

	

Persona que está trabajando en el kiosco.




Fondo disponible

	

Dinero que la vendedora actual puede utilizar durante su sesión.




Pagador de la pérdida

	

Persona designada exclusivamente por el dueño para reembolsar el dinero perdido.

Por ejemplo, Keila puede haber dejado un fondo, Jessica puede estar vendiendo al día siguiente y el dueño puede decidir que Yaisel pague la pérdida.

Son tres personas con responsabilidades diferentes dentro de una misma operación.

1.2. Flujo completo

Fondo activo

Disponible durante la jornada

Cierre de sesión

Entrega a caja pendiente

Responsabilidad de la vendedora

Administración confirma

Entra a caja. Fondo anterior en cero.

Dejado para mañana

Responsabilidad anterior conservada

Nueva jornada

Confirmación o declaración de incidencia

Recibido

Fondo disponible en la nueva sesión.

No recibido

El POS sigue funcionando. Fondo anterior no disponible.

Menú de decisión de administración

A. El efectivo lo tengo yo → entrega y habilitación del fondo.
B. La vendedora sí lo recibió → responsabilidad ratificada.
C. Sigue siendo responsabilidad de la anterior → fondo no disponible.
D. El fondo se perdió → decisión pendiente del dueño.
Cancelar no modifica ningún estado financiero.

Dueño acepta la pérdida y designa al pagador

Se contabiliza la pérdida una sola vez.

Pendiente de recuperar mediante salario

Pérdida recuperada

Descuento salarial ejecutado y auditado.
1.3. Transiciones autorizadas

Estado

	

Acción

	

Quién

	

Efecto




ACTIVE

	

Cierra y conserva fondo

	

Vendedora

	

Pasa a CARRY_PENDING.




ACTIVE

	

Cierra y entrega fondo

	

Vendedora

	

Pasa a RETURN_PENDING.




RETURN_PENDING

	

Confirma recepción

	

Administración

	

Traslada el fondo a caja y cierra la custodia anterior.




CARRY_PENDING

	

Confirma recepción

	

Nueva vendedora, incluso si es la misma

	

Habilita el fondo en la nueva sesión.




CARRY_PENDING

	

Declara que no recibió

	

Nueva vendedora

	

Pasa a DISPUTED. Puede seguir vendiendo.




DISPUTED

	

Cancela menú

	

Administración

	

Ningún cambio.




DISPUTED

	

Opción A: lo tengo yo

	

Administración

	

Registra su resolución y habilita el fondo mediante su entrega a la sesión actual.




DISPUTED

	

Opción B: sí le llegó

	

Administración

	

Ratifica a la vendedora actual como responsable y habilita el fondo.




DISPUTED

	

Opción C: responsabilidad anterior

	

Administración

	

Mantiene el fondo bajo responsabilidad anterior.




DISPUTED

	

Opción D: perdido

	

Administración

	

Pasa a LOSS_PROPOSED. Notifica al dueño.




LOSS_PROPOSED

	

Acepta pérdida y designa pagador

	

Dueño

	

Pasa a LOSS_ACCEPTED. Contabiliza la pérdida.




LOSS_PROPOSED

	

Rechaza declaración

	

Dueño

	

Regresa a investigación, conservando el historial.

El rechazo de una pérdida por el dueño es una transición que propongo para evitar un estado sin salida. No equivale a declarar que el dinero apareció.

Las opciones administrativas deben registrarse como tipos de resolución extensibles, de manera que posteriormente podamos añadir nuevas salidas sin rediseñar toda la máquina.

1.4. Menú de decisión de administración
¿Qué pasó con este fondo?
Kiosco 1 · Ejemplo ilustrativo
5.000 CUP

Lo dejó ayer

Keila

Está vendiendo hoy

Jessica

El efectivo no le llegó, lo tengo yo
El efectivo sí le llegó a la vendedora
Es responsabilidad de la otra vendedora
El fondo se perdió
Confirmar decisión
Cancelar
Prototipo interactivo. No registra movimientos ni envía notificaciones reales.
Particularidad de la opción A

Si Yaisel declara que tiene físicamente el dinero, el CRM no puede fingir que ese efectivo ya está en manos de Jessica mientras permanezca en la caja de Yaisel.

Mi propuesta es que la opción A incluya, dentro de la misma acción, la entrega efectiva del dinero a la vendedora. La administradora confirma que se lo está entregando y genera el QR de respuesta que habilita el fondo en la sesión abierta.

No se necesita cerrar ni reiniciar el POS.

Si el dueño pretende habilitarlo incluso cuando físicamente Yaisel todavía conserva el dinero, necesitaríamos una regla adicional para representar ese fondo autorizado pero aún no recibido.

1.5. Contabilidad de la pérdida y su recuperación salarial

Aquí hay que respetar literalmente el resultado económico exigido por el dueño, pero evitar que se contabilice dinero que nunca entró físicamente.

Supongamos que se pierden 5.000 CUP y el dueño decide que los pague una vendedora cuyo próximo salario es de 12.000 CUP.

Simulación contable · Fondo perdido de 5.000 CUP
Antes de la pérdida
Administración declara la pérdida
Dueño acepta y designa pagador
Se paga el salario con descuento
Efectivo contable del negocio
88.000
CUP
Importe pendiente de recuperar
0
CUP

Salario bruto

12.000 CUP

Descontado por fondo perdido

−5.000 CUP

Efectivo entregado a la vendedora

7.000 CUP

La recuperación de 5.000 CUP compensa parte del salario bruto. La salida física neta es de 7.000 CUP.

Los dos acontecimientos asociados específicamente a la pérdida son:

Operación

	

Fecha efectiva

	

Efecto




FUND_LOSS_ACCEPTED

	

Día de aceptación por el dueño

	

−5.000 CUP




FUND_LOSS_RECOVERY

	

Día del pago salarial

	

+5.000 CUP como recuperación aplicada al salario

A estos se añade el pago salarial ordinario.

El resultado del ejemplo completo es:

100.000
−
5.000
−
12.000
+
5.000
=
88.000
100.000−5.000−12.000+5.000=88.000

Importante: el sistema puede mostrar el salario bruto de 12.000 CUP y la recuperación de 5.000 CUP como componentes de la misma liquidación. El efectivo físicamente pagado es 7.000 CUP.

No debe descontar 7.000 CUP de caja y después añadir otros 5.000 CUP como si la trabajadora hubiera entregado dinero adicional. Eso inflaría la caja.

En el libro financiero, la liquidación del salario y su recuperación deben confirmarse atómicamente, registrando una salida física neta de 7.000 CUP y conservando el desglose económico completo.

Recibo salarial
Recibo de salario
Ejemplo ilustrativo · Jessica

Salario del período

12.000 CUP

Descontado por fondo perdido

−5.000 CUP

Referencia: fondo perdido · Kiosco 1
Total pagado
7.000 CUP

 Pérdida recuperada completamente.

Cómo impedir que se cobre dos veces

Cada pérdida aceptada tendrá un identificador único. Los descuentos salariales deben referenciar ese identificador.

𝑃
𝑒
𝑛
𝑑
𝑖
𝑒
𝑛
𝑡
𝑒
=
𝐼
𝑚
𝑝
𝑜
𝑟
𝑡
𝑒
𝐴
𝑐
𝑒
𝑝
𝑡
𝑎
𝑑
𝑜
−
𝐼
𝑚
𝑝
𝑜
𝑟
𝑡
𝑒
𝑅
𝑒
𝑐
𝑢
𝑝
𝑒
𝑟
𝑎
𝑑
𝑜
Pendiente=ImporteAceptado−ImporteRecuperado

El importe recuperado debe derivarse de las liquidaciones salariales efectivamente confirmadas, no de una cifra editable.

Las garantías son:

Una misma pérdida solamente puede contabilizarse una vez.

Cada recuperación pertenece a un pago salarial identificado.

No se puede recuperar más dinero del que queda pendiente.

El trabajador al que se descuenta debe coincidir con el pagador designado por el dueño.

Preparar o aprobar un salario no recupera todavía la pérdida. Solo lo hace el pago efectivo.

Un reintento de sincronización no genera un descuento adicional.

Una anulación salarial revierte también su recuperación asociada y restablece la cantidad pendiente.

Si la vendedora tiene que pagar 5.000 CUP, pero su próximo salario es de 3.000 CUP, el modelo debe admitir recuperaciones parciales. Mi propuesta sería descontar hasta el importe autorizado y mantener el resto pendiente, nunca generar un salario negativo.

El dueño todavía debe ratificar cómo se procede cuando el salario es insuficiente o cuando el pagador y la pérdida corresponden a negocios o monedas diferentes.

2. Modelo de datos mínimo en SQLite

No crearía una contabilidad independiente para los fondos. Utilizaría tablas de flujo y responsabilidad vinculadas al libro financiero existente.

Propongo cinco tablas específicas, más una infraestructura de eventos offline reutilizable por el POS.

Los nombres son un contrato de diseño. Hay que adaptarlos a los nombres y tipos reales del repositorio.

2.1. seller_funds

Representa un fondo concreto procedente de un cierre de sesión.

Columna

	

Tipo

	

Restricción o función




id

	

TEXT

	

PK, UUID generado también offline.




company_id

	

INTEGER

	

FK al tenant.




selling_point_id

	

INTEGER

	

FK al kiosco físico.




origin_session_id

	

FK

	

Sesión que originó el fondo.




origin_user_id

	

INTEGER

	

FK a la vendedora que lo dejó.




custodian_user_id

	

INTEGER

	

Custodio registrado; nullable cuando se desconoce.




responsible_user_id

	

INTEGER

	

Responsable actual de la custodia.




receiving_session_id

	

FK

	

Sesión destinataria, nullable.




receiving_user_id

	

INTEGER

	

Persona destinataria, nullable.




status

	

TEXT

	

Estado del fondo o de su traspaso.




version

	

INTEGER

	

Control de concurrencia.




created_at

	

TEXT

	

Fecha de creación.




updated_at

	

TEXT

	

Última actualización de la proyección.

Estados permitidos:

ACTIVE, RETURN_PENDING, RETURNED, CARRY_PENDING, CARRY_ACCEPTED, DISPUTED, RESPONSIBILITY_RETAINED, LOSS_PROPOSED, LOSS_ACCEPTED.

El estado de recuperación salarial no pertenece a esta tabla. Pertenece a la pérdida.

Un fondo perdido y recuperado económicamente sigue siendo un fondo que se perdió. No debe reaparecer como fondo activo.

Identidad del fondo

Debe existir una restricción de unicidad que impida crear dos fondos de cierre para la misma sesión.

Cuando la siguiente sesión recibe el fondo, recibe dinero ya existente. Cuando cierre esa nueva sesión, podrá originar otro fondo a partir de su efectivo disponible real. No se copia automáticamente el importe del fondo anterior.

2.2. seller_fund_parts

Desglosa el fondo por negocio y moneda.

Columna

	

Tipo

	

Restricción




id

	

TEXT

	

PK.




fund_id

	

TEXT

	

FK a seller_funds.




business_id

	

INTEGER

	

FK a businesses.




currency

	

TEXT

	

CUP, USD u otra moneda permitida.




amount_minor

	

INTEGER

	

Importe positivo en unidad monetaria mínima.

Unicidad: fund_id + business_id + currency.

Esto es necesario porque el dueño confirmó que el dinero puede estar físicamente mezclado, aunque contablemente permanezca separado.

Un solo fondo físico · Ejemplo
5.000 CUP

MCH

4.000 CUP

M&R

1.000 CUP

La vendedora confirma 5.000 CUP. El CRM conserva internamente la distribución económica.

El importe de cada parte debe proceder de una distribución conocida. Si falta esa información, no se puede inventar un reparto proporcional sin autorización.

2.3. seller_fund_events

Historial inmutable de las acciones sobre cada fondo.

Columna

	

Tipo

	

Función




event_id

	

TEXT

	

PK y clave de idempotencia.




fund_id

	

TEXT

	

FK al fondo.




event_type

	

TEXT

	

Tipo de acción.




actor_user_id

	

INTEGER

	

Usuario que ejecutó la acción.




device_id

	

TEXT

	

Dispositivo de origen.




expected_version

	

INTEGER

	

Versión que conocía el actor.




applied_version

	

INTEGER

	

Versión resultante, si se acepta.




session_id

	

FK

	

Sesión relacionada.




decision_code

	

TEXT

	

Resolución administrativa, cuando corresponda.




reason

	

TEXT

	

Motivo o descripción.




payload

	

TEXT

	

Datos específicos del evento.




occurred_at

	

TEXT

	

Fecha declarada por el dispositivo.




received_at

	

TEXT

	

Fecha de recepción por el servidor.




applied_at

	

TEXT

	

Fecha de aplicación canónica.




cash_operation_id

	

FK

	

Movimiento financiero asociado, nullable.

Tipos mínimos de resolución:

Código

	

Acción




ADMIN_HAS_CASH

	

La administradora tiene el efectivo y registra su entrega.




CURRENT_SELLER_RECEIVED

	

Se ratifica la recepción por la vendedora actual.




PREVIOUS_SELLER_RESPONSIBLE

	

Se mantiene la responsabilidad anterior.




LOSS_PROPOSED

	

Administración propone declarar el fondo perdido.

Seleccionar una opción del menú no genera un evento financiero. Pulsar Confirmar sí lo genera.

Cancelar puede quedar como interacción local, sin necesidad de persistir un acontecimiento de negocio.

2.4. seller_fund_losses

Aquí se registra la responsabilidad económica.

Columna

	

Tipo

	

Función




id

	

TEXT

	

PK.




fund_id

	

TEXT

	

FK única al fondo perdido.




status

	

TEXT

	

Estado de la pérdida.




proposed_by

	

INTEGER

	

Administrador que propuso la pérdida.




proposed_at

	

TEXT

	

Fecha de declaración.




accepted_by

	

INTEGER

	

Dueño que la aceptó.




accepted_at

	

TEXT

	

Fecha de aceptación.




payer_user_id

	

INTEGER

	

Persona designada para pagar.




loss_cash_operation_id

	

FK

	

Operación de pérdida única.




reason

	

TEXT

	

Motivo de la decisión.

payer_user_id es el campo que guarda quién paga la pérdida. Nunca debe confundirse con custodian_user_id ni con responsible_user_id.

Los importes se obtienen de las partes del fondo perdido. Esta versión presupone la pérdida completa del fondo, que es el caso dictado. Si posteriormente se autorizan pérdidas parciales, habrá que representar explícitamente qué partes e importes se perdieron.

Estados:

Estado

	

Significado




PROPOSED

	

Pendiente de decisión del dueño.




REJECTED

	

El dueño no aceptó la pérdida.




ACCEPTED

	

Pérdida contabilizada y pagador asignado.




PARTIALLY_RECOVERED

	

Existe saldo pendiente.




RECOVERED

	

Recuperación completada.

Los dos últimos estados deberían derivarse del importe recuperado o mantenerse como proyecciones verificables, no modificarse manualmente.

2.5. wage_payment_recoveries

Esta es la unión entre la pérdida y el pago salarial.

Columna

	

Tipo

	

Función




id

	

TEXT

	

PK.




loss_id

	

TEXT

	

FK a la pérdida.




fund_part_id

	

TEXT

	

FK a la parte económica recuperada.




wage_payment_id

	

FK

	

Pago salarial correspondiente.




amount_minor

	

INTEGER

	

Importe descontado.




currency

	

TEXT

	

Moneda de recuperación.




cash_operation_id

	

FK

	

Operación financiera de recuperación.




created_at

	

TEXT

	

Fecha del pago.




reversal_operation_id

	

FK

	

Reversión, si corresponde.

Restricción única: loss_id + fund_part_id + wage_payment_id.

amount_minor de esta tabla guarda el descuento efectivamente aplicado.

No colocaría un único campo lost_fund_discount directamente en wage_payments, porque un trabajador podría tener varias pérdidas pendientes, o recuperar una misma pérdida mediante varios pagos.

El recibo salarial se genera agregando los descuentos relacionados con ese pago.

2.6. Relaciones del modelo

seller_funds

Custodia · Responsable · Sesiones · Estado

seller_fund_parts

Negocio y moneda

seller_fund_events

Historial inmutable

seller_fund_losses

Decisión del dueño · payer_user_id

wage_payment_recoveries

Descuentos confirmados por pago salarial

cash_operations + cash_entries

Movimientos financieros canónicos
Restricciones imprescindibles de SQLite

Además de las claves primarias y foráneas, exigiría importes positivos almacenados como enteros, referencias únicas para operaciones financieras, coherencia de tenant entre entidades y actualizaciones de estado mediante control de versión.

La aceptación de una pérdida debe realizarse en una única transacción de escritura que compruebe el rol del dueño, el estado anterior, la existencia del pagador, la ausencia de una pérdida ya contabilizada y la creación correcta de los asientos.

La recuperación salarial requiere la misma atomicidad. SQLite debe impedir que dos pagos concurrentes recuperen simultáneamente el mismo importe pendiente.

No basta con validar estos aspectos en React.

3. Diseño del protocolo QR offline

Este es probablemente el componente más delicado de la ronda 6. No por la generación del QR, sino porque tendremos varios dispositivos tomando decisiones sobre los mismos datos sin conexión con el servidor.

La solución debe funcionar como un intercambio de eventos firmados, no como un intercambio de saldos o copias completas de la base de datos.

3.1. Arquitectura de comunicación
Flujo de trabajo sin Internet

Vendedora

POS + IndexedDB

Administración

Tableta + almacenamiento local
Sin conexión durante el intercambio

Servidor CRM

Al recuperar conexión, cualquiera de los dispositivos puede sincronizar los eventos originales.

La administradora sigue siendo quien se desplaza a los kioscos y recoge la información.

La diferencia es que, si necesita confirmar una entrega o habilitar un fondo en el POS, su tableta devuelve un QR firmado a la vendedora.

Limitación física que debemos asumir

Sin Internet, una notificación no puede llegar instantáneamente a un dispositivo que está en otro lugar.

Por tanto:

Situación

	

Comportamiento




Ambos dispositivos online

	

Notificación por el mecanismo habitual del CRM.




Ambos offline y juntos

	

Notificación y resolución mediante QR.




Ambos offline y separados

	

La notificación queda pendiente hasta el siguiente intercambio o conexión.




Dueño en EE. UU. y Cuba offline

	

La propuesta de pérdida queda pendiente de sincronización.

No intentaría simular una notificación remota instantánea cuando no existe ningún canal de comunicación.

3.2. Qué contiene el payload

El QR debe transportar un paquete de eventos identificables y verificables.

Cabecera del paquete

Campo

	

Función




protocol_version

	

Versión del protocolo.




packet_id

	

Identificador único del paquete.




company_id

	

Tenant correspondiente.




selling_point_id

	

Kiosco físico.




sender_device_id

	

Dispositivo que prepara el paquete.




recipient_device_id

	

Destinatario previsto, cuando esté identificado.




created_at

	

Fecha de generación declarada.




events_count

	

Cantidad de eventos incluidos.




payload_hash

	

Huella criptográfica del contenido.




packet_signature

	

Firma del dispositivo emisor.

Cada evento incluido

Campo

	

Función




event_id

	

UUID único, generado al crear el acontecimiento.




event_type

	

Venta, cierre, confirmación, incidencia, resolución, etc.




aggregate_id

	

Fondo, sesión, ticket u objeto afectado.




expected_version

	

Versión conocida del objeto.




device_sequence

	

Secuencia creciente del dispositivo emisor.




actor_user_id

	

Usuario que realizó la acción.




origin_device_id

	

Dispositivo donde nació el evento.




key_id

	

Clave utilizada para firmarlo.




depends_on

	

Eventos anteriores necesarios para aplicarlo.




occurred_at

	

Fecha y hora declaradas por el dispositivo.




payload

	

Datos específicos de la operación.




event_signature

	

Firma original del evento.

El contenido específico dependerá del tipo de evento:

Evento

	

Datos específicos




SALE_RECORDED

	

Productos, inventario de origen, cantidad, precio, medio de pago e importes.




SESSION_CLOSED

	

Sesión, totales, gastos, rendición y referencias a las ventas.




FUND_LEFT

	

Fondo, importe, moneda, negocio y responsable.




FUND_RETURN_DECLARED

	

Importe entregado y destinatario.




FUND_RETURN_CONFIRMED

	

Entrega original, importe recibido y administrador.




FUND_RECEIVED

	

Fondo original y sesión receptora.




FUND_NOT_RECEIVED

	

Fondo afectado y declaración de incidencia.




FUND_RESOLUTION_CONFIRMED

	

Decisión, responsable resultante y movimientos autorizados.

No sincronizaría solamente los totales de ventas. Los totales sirven para comprobar un cierre, pero los registros originales de ventas son necesarios para actualizar correctamente existencias, salarios, dinero e historial.

3.3. Cómo firmar los eventos

Recomiendo criptografía asimétrica, utilizando ECDSA P-256 mediante Web Crypto si se confirma su compatibilidad con los dispositivos y el contexto seguro de la PWA.

También puede utilizarse Ed25519 si el entorno real lo soporta correctamente.

El mecanismo sería:

Dispositivo registrado

Genera y conserva su clave privada.

Evento original

Contenido serializado de manera determinística

Firma digital

Utiliza la clave privada del dispositivo

Verificación en tableta o servidor

Clave pública registrada + permisos del actor

La identidad del dispositivo debe registrarse previamente mientras tiene conexión. El servidor vincula su clave pública con el usuario o las autorizaciones correspondientes.

Los dispositivos autorizados deben disponer localmente de las claves públicas y credenciales necesarias para verificar los eventos cuando estén offline.

La firma debe cubrir el contenido completo del evento, incluyendo su identificador, actor, sesión, importe, dependencias y versión esperada. Hay que utilizar una representación canónica del contenido para que ambos dispositivos verifiquen exactamente los mismos bytes.

Qué evita cada mecanismo

Mecanismo

	

Protege contra




Firma digital

	

Alteración del contenido y falsificación por dispositivos no autorizados.




Hash

	

Corrupción o modificación del paquete.




Identificador único

	

Aplicación repetida del mismo acontecimiento.




Secuencia del dispositivo

	

Eventos omitidos, repetidos o secuencias incompatibles.




Control de versión

	

Decisiones contradictorias sobre un mismo fondo.




Validación de permisos

	

Acciones que el usuario no está autorizado a ejecutar.

No utilizaría una contraseña compartida entre todas las vendedoras para firmar QR.

Tampoco consideraría Base64, la compresión o un hash como sistemas de autenticación.

Una firma válida demuestra qué clave generó el evento, pero no demuestra por sí misma que el usuario haya contado físicamente el dinero. Además, la revocación de permisos no puede propagarse instantáneamente a dispositivos desconectados. Por eso establecería una vigencia limitada y configurable para las autorizaciones offline.

La firma tampoco cifra el contenido: limitaría la información incluida y evitaría introducir contraseñas, tokens de sesión, salarios ajenos o datos privados de banca en los QR.

3.4. Tablas de infraestructura offline

Antes de añadirlas, revisaría qué estructuras de sincronización e IndexedDB ya existen. Si son equivalentes, reutilizarlas es preferible a crear otro motor.

sync_devices

Columna

	

Función




device_id

	

PK.




company_id

	

Tenant autorizado.




user_id

	

Usuario vinculado, según política del dispositivo.




public_key

	

Clave pública registrada.




key_id

	

Identidad de la clave.




status

	

Activo, suspendido o revocado.




registered_at

	

Registro inicial.




revoked_at

	

Fecha de revocación.




last_sequence

	

Última secuencia consecutiva reconocida.

Si la tableta es compartida, se necesita conservar también la identidad autenticada de cada operador. No basta con identificar el aparato.

sync_events

Columna

	

Función




event_id

	

PK global.




origin_device_id

	

Dispositivo original.




device_sequence

	

Secuencia del dispositivo.




actor_user_id

	

Actor original.




event_type

	

Tipo de acontecimiento.




aggregate_id

	

Objeto afectado.




expected_version

	

Control de concurrencia.




payload

	

Contenido original firmado.




payload_hash

	

Identificación del contenido.




signature

	

Firma original.




status

	

Estado de procesamiento.




received_at

	

Recepción del servidor.




applied_at

	

Aplicación definitiva.




error_code

	

Motivo de rechazo o conflicto.

Restricciones únicas:

event_id.

origin_device_id + device_sequence.

Estas tablas representan el transporte y procesamiento. seller_fund_events representa el historial funcional del fondo. Ambos deben vincularse por el mismo identificador, no generar identidades independientes para una misma acción.

Estados de sincronización

Estado

	

Significado




LOCAL_PENDING

	

Evento guardado en el dispositivo.




RECEIVED

	

Recibido y persistido por el servidor.




WAITING_DEPENDENCY

	

Falta algún evento anterior.




APPLIED

	

Aplicado definitivamente.




CONFLICT

	

Existe incompatibilidad que requiere resolución.




REJECTED

	

Evento inválido o no autorizado.

En IndexedDB mantendría una bandeja de salida persistente y un registro local de eventos recibidos. La aplicación no debe perderlos al cerrarse, reiniciarse o quedarse sin batería.

3.5. Cómo evitar que el QR se aplique dos veces

Supongamos que Keila genera un QR con una venta de 10.000 CUP.

La administradora lo escanea, y posteriormente ambos dispositivos recuperan conexión.

Un acontecimiento, múltiples transmisiones

Evento original

ID: EVT-001 · Venta de 10.000 CUP

Vendedora sincroniza

Administración sincroniza

Servidor

Restricción UNIQUE sobre event_id
Eventos recibidos
2
Ventas contabilizadas
1

Importe contabilizado

10.000 CUP

La administradora retransmite el evento original firmado por la vendedora. No crea otra venta ni sustituye su identidad.

El servidor debe actuar así:

Situación

	

Resultado




ID nuevo y contenido válido

	

Procesar.




ID existente y mismo hash

	

Devolver el resultado anterior sin repetir el movimiento.




ID existente y diferente hash

	

Bloquear por conflicto de integridad.




Secuencia existente con otro evento

	

Bloquear y revisar.




Evento válido con dependencias pendientes

	

Almacenar hasta que lleguen.

La inserción del evento, su aplicación funcional, sus movimientos de inventario y sus asientos financieros deben ser atómicos dentro del procesamiento correspondiente.

La clave de idempotencia es el evento, no el QR. Un QR diferente puede contener un evento ya transmitido anteriormente.

Los dispositivos tampoco deben eliminar definitivamente sus eventos pendientes solamente porque otro aparato haya escaneado el QR. Deben conservarlos hasta recibir confirmación definitiva del servidor.

3.6. Orden de los acontecimientos

No utilizaría exclusivamente la hora del teléfono para decidir cuál ocurrió primero.

En Cuba podemos encontrar dispositivos con relojes incorrectos, cambios manuales de fecha, largos períodos offline o reinicios.

Utilizaría cuatro mecanismos combinados:

Mecanismo

	

Propósito




Secuencia por dispositivo

	

Ordenar sus acontecimientos originales.




Dependencias explícitas

	

Garantizar el orden causal entre diferentes dispositivos.




Versión del objeto

	

Resolver cambios concurrentes sobre un fondo o sesión.




Fecha de recepción del servidor

	

Auditar cuándo llegó realmente la información.

Ejemplo de dependencia causal

E1

Keila
Cierra la sesión de ayer y deja 5.000 CUP


E2

Jessica
Abre la sesión de hoy y declara que no recibió el fondo

Depende de E1

E3

Yaisel
Confirma que ella tenía el dinero y se lo entrega

Depende de E2

E4

Jessica
Importa la resolución y habilita el fondo

Depende de E3

Si el servidor recibe E3 antes que E2, debe almacenarlo, pero no contabilizarlo todavía.

La venta ordinaria de Jessica no tiene por qué depender de la resolución de ese fondo. Puede seguir realizando ventas sin utilizarlo, tal como ordenó el dueño.

Para los reportes conservaría la fecha operativa declarada, la fecha de aceptación y la fecha de sincronización por separado.

En particular, la pérdida se imputa al día de aceptación del dueño. La llegada tardía de una sincronización no debe cambiar arbitrariamente esa fecha.

3.7. El conflicto más peligroso: dos dispositivos sobre la misma sesión

Imaginemos esta situación:

Jessica está offline y declara que recibió el fondo.

Yaisel todavía tiene una copia anterior donde figura que no fue recibido.

Desde su tableta, Yaisel decide que el fondo sigue siendo responsabilidad de Keila.

Ambos dispositivos sincronizan posteriormente.

No podemos aceptar automáticamente la última actualización recibida.

Evento

	

Versión esperada

	

Resultado




Jessica confirma recepción

	

4

	

Aceptado, genera versión 5.




Yaisel ratifica responsabilidad anterior

	

4

	

Conflicto: el fondo ya está en versión 5.

La decisión de Yaisel queda conservada como evidencia, pero no se aplica silenciosamente sobre la nueva realidad.

Política de conflictos

Conflicto

	

Resolución




Misma venta retransmitida

	

Deduplicación automática.




Eventos distintos sin interferencia

	

Aplicar ambos.




Dos confirmaciones equivalentes del mismo fondo

	

Reconciliar sin duplicar dinero.




Confirmaciones contradictorias

	

Mantener el caso en revisión.




Una pérdida propuesta después de confirmar recepción

	

Exigir nueva revisión administrativa.




Pérdida aceptada y evento tardío de recepción

	

Resolución del dueño; no revertir automáticamente.




Habilitación de fondo llegada después del cierre

	

No modificar retroactivamente la sesión como si siguiera abierta.




Venta realizada offline después de un cierre incompatible

	

Preservar la venta y abrir una incidencia de conciliación.

Una sola autoridad de escritura comercial

Para reducir enormemente estos conflictos, establecería que cada sesión tiene un dispositivo POS principal autorizado.

Dispositivo

	

Responsabilidad




POS de la vendedora

	

Crear ventas y cerrar su sesión.




Tableta de administración

	

Recibir ventas, confirmar entregas y resolver incidencias.




Servidor

	

Validar, consolidar y contabilizar definitivamente.




Dueño

	

Autorizar pérdidas y designar pagadores.

La tableta no debe crear nuevamente las ventas de una sesión que pertenece al POS de la vendedora.

Cambiar el dispositivo principal de una sesión debe requerir un traspaso explícito. Mientras ambos estén desconectados, no se puede garantizar una exclusión mutua global; por eso no habilitaría dos dispositivos vendiendo simultáneamente sobre la misma sesión en esta primera versión.

3.8. Tamaño de los códigos QR

No asumiría que todas las ventas de un día completo caben en un único QR.

QR individual

Confirmación de fondo, entrega o incidencia.

Paquete de varios QR

Ventas completas y cierre de una jornada extensa.
Representación conceptual. Los patrones ilustrados no son códigos QR funcionales.

Para paquetes grandes, utilizaría contenido compacto y comprimido, dividido en fragmentos numerados.

Cada fragmento debe identificar el paquete, posición, cantidad total de fragmentos y hash. La tableta muestra el progreso de recepción y verifica el paquete completo antes de procesarlo.

Si falta un fragmento, conserva los anteriores y solicita únicamente el que falta. No ejecuta la mitad de un cierre.

Antes de elegir tamaños máximos, realizaría pruebas con las cámaras, pantallas y condiciones de iluminación reales de los kioscos.

4. Orden de implementación para esta semana

Mi objetivo para esta semana sería conseguir el ciclo completo del fondo funcionando en un entorno aislado, incluyendo sincronización offline y recuperación salarial bajo pruebas.

No prometería una activación financiera completa en producción sin haber validado previamente el ledger y las dependencias de P1.

Plan de cinco jornadas de trabajo
Plan propuesto · Una semana de desarrollo

Día

	

Trabajo

	

Criterio de aceptación




1

	

Auditar POS offline, QR existente, IndexedDB, sesiones, salarios y estado de P1. Preparar respaldo y copia aislada.

	

Mapa de componentes reutilizables y datos históricos preservados.




2

	

Crear tablas expansivas, máquina de estados y confirmaciones ordinarias.

	

La vendedora abre, vende, cierra y traspasa fondos correctamente.




3

	

Implementar menú administrativo, autorización de pérdidas y vínculo salarial.

	

Cada opción tiene su efecto correcto; cancelar no modifica nada.




4

	

Ampliar QR existente con eventos firmados, respuestas, persistencia e idempotencia.

	

Intercambio completo entre dos dispositivos desconectados.




5

	

Pruebas de concurrencia, salarios, recuperación, reinicios, duplicados y regresión histórica.

	

Informe GO/NO-GO para un piloto controlado.

Es una estimación condicionada al estado real de las implementaciones existentes, especialmente el motor QR y el libro financiero.

4.1. Paquetes para el repositorio

Rama o paquete

	

Alcance




P3-fund-schema

	

Tablas, relaciones, restricciones y migraciones expansivas.




P3-fund-state-machine

	

Estados, permisos y transiciones.




P3-fund-admin-resolution

	

Menú administrativo y confirmaciones.




P3-fund-loss-recovery

	

Aceptación del dueño y recuperación salarial.




P3-offline-event-contract

	

Identidad, firmas, secuencias y dependencias.




P3-qr-bidirectional

	

Intercambio entre POS y tableta.




P3-fund-integration-tests

	

Pruebas de extremo a extremo.

Los identificadores de paquete son propuestos; no implican que las fases anteriores estén cerradas.

4.2. Cómo proteger la producción actual

No modificaría ninguna fila de las 1.991 ventas existentes.

Tampoco reconstruiría las sesiones históricas para adaptarlas al nuevo protocolo offline.

Componente existente

	

Tratamiento




sales

	

Sin modificación de registros históricos.




sales_sessions

	

Ampliación compatible únicamente cuando sea necesaria.




wage_payments

	

Conservar pagos históricos; asociar las recuperaciones nuevas mediante la tabla de relación.




cash_deliveries

	

Mantener el histórico y verificar integración con el nuevo flujo.




POS offline

	

Ampliar su mecanismo existente, no sustituirlo sin pruebas.




IndexedDB

	

Migración versionada que preserve operaciones pendientes.




Caja actual

	

Continúa como autoridad hasta aprobar el corte del ledger.




Libro nuevo

	

Pruebas aisladas o modo sombra antes de contabilizar dinero real.

No permitiría que el sistema nuevo descontara una pérdida mediante cash_entries y que el sistema antiguo volviera a descontarla por otra ruta.

Utilizaría una bandera de activación por alcance operativo. Pero no activaría el fondo financiero nuevo independientemente de las demás operaciones que afectan el mismo saldo.

5. Pruebas obligatorias antes del despliegue
Aceptación técnica · Ronda 6
Marcar únicamente pruebas realmente ejecutadas.
0/32

Máquina de estados

F01 — La misma vendedora confirma el fondo del día anterior.

F02 — Otra vendedora recibe el fondo correctamente.

F03 — La vendedora declara que no lo recibió y sigue vendiendo.

F04 — Cancelar el menú administrativo no modifica nada.

F05 — La opción A habilita el fondo en la sesión actual tras registrar la entrega.

F06 — La opción B ratifica la recepción y la responsabilidad.

F07 — La opción C conserva la responsabilidad anterior.

F08 — La opción D no contabiliza una pérdida sin aprobación del dueño.

F09 — Administración confirma la recepción del fondo entregado a caja.

Pérdidas y salarios

L01 — La pérdida aceptada reduce el efectivo una sola vez.

L02 — Solo el dueño puede designar al pagador.

L03 — El pagador puede ser diferente del custodio anterior.

L04 — La recuperación queda vinculada al pago salarial.

L05 — La salida física del salario coincide con el importe neto pagado.

L06 — El importe recuperado nunca supera la pérdida aceptada.

L07 — Anular un pago revierte su recuperación correspondiente.

L08 — El recibo salarial identifica el descuento por fondo perdido.

QR y sincronización

Q01 — Intercambio completo con ambos dispositivos en modo avión.

Q02 — La respuesta de administración habilita el fondo offline.

Q03 — Escanear dos veces el mismo QR no duplica eventos.

Q04 — Sincronizar desde ambos dispositivos no duplica ventas ni dinero.

Q05 — Modificar un importe del QR invalida su firma.

Q06 — Un dispositivo sin autorización no puede confirmar operaciones.

Q07 — Los eventos fuera de orden esperan sus dependencias.

Q08 — Dos decisiones contradictorias generan conflicto.

Q09 — Un reinicio conserva todos los eventos pendientes.

Q10 — Un cierre incompleto no se procesa como cierre definitivo.

Protección de producción

P01 — Se conservan IDs, contenido y hash de las ventas históricas.

P02 — Las ventas pendientes anteriores a la actualización sincronizan correctamente.

P03 — El nuevo sistema no modifica saldos mientras permanece desactivado.

P04 — El P0 de privacidad de banca continúa funcionando.

P05 — Un fallo transaccional no deja pérdidas ni descuentos parcialmente aplicados.

NO-GO para activación financiera: quedan 32 pruebas pendientes de marcar.
Copiar informe de validación
6. Qué no implementaría esta semana

Funcionalidad

	

Decisión




Bluetooth o Wi-Fi Direct entre dispositivos

	

No. QR bidireccional primero.




Nuevo motor de sincronización independiente del existente

	

No, salvo que la auditoría demuestre que no es reutilizable.




Deducción automática del salario sin autorización del dueño

	

No.




Aceptación de pérdidas por administración

	

No.




Reconstrucción de las ventas históricas

	

No.




Resolución automática de conflictos financieros mediante última escritura

	

No.




QR con fotografías y documentos pesados

	

No.




Notificaciones remotas offline ficticias

	

No.




Activación del ledger sin conciliación

	

No.




Rediseño completo del POS

	

No.

7. Decisiones pendientes y veredicto

Quedan pocos puntos de negocio, pero son importantes.

Pendiente

	

Recomendación provisional




Salario insuficiente para recuperar la pérdida

	

Admitir recuperación parcial y mantener el pendiente.




Pérdida de MCH pagada con salario de M&R

	

Exigir una atribución económica explícita; no mezclar automáticamente las cajas.




Opción A cuando administración conserva físicamente el dinero

	

Habilitar el fondo al registrar su entrega efectiva.




Vigencia de las autorizaciones offline

	

Establecer un plazo configurable después de probar las condiciones reales de conectividad.




Conflictos sobre una pérdida ya aceptada

	

Resolución exclusiva del dueño.

Estas son propuestas de diseño, no reglas ratificadas todavía.

Tampoco he inspeccionado directamente los esquemas SQLite, el QR existente ni el servicio de sincronización del repositorio. Por tanto, apruebo el contrato funcional y el modelo conceptual de implementación, pero no una migración SQL concreta sobre producción sin esa comprobación.

Mi recomendación principal

Hay algo que cambiaría desde ahora en la mentalidad con la que estamos diseñando el CRM:

El funcionamiento offline no puede ser una característica que añadamos al terminar cada módulo. Tiene que formar parte del contrato de cada operación desde su nacimiento.

Cuando la vendedora vende, cierra, confirma un fondo o declara una incidencia, está generando un acontecimiento que debe poder existir antes de que el servidor tenga conocimiento de él.

El QR lo transporta. La firma acredita su origen. La identidad única evita duplicarlo. La máquina de estados valida sus consecuencias. Y el libro financiero contabiliza sus efectos una sola vez.

Si respetamos esta separación, tendremos una aplicación que puede funcionar durante un apagón, intercambiar información entre los kioscos y administración, conservar la responsabilidad sobre el dinero y reconstruir posteriormente todo lo ocurrido sin perder ventas ni inventar efectivo.

Ese es el estándar que exigiría para utilizar el CRM realmente en Cuba.

