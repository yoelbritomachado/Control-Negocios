
Show more
ChatGPT said:
Ronda 3 — Especificación de la Fase 1: empresa y negocio

Las dos correcciones cambian considerablemente el alcance de esta fase. La migración es menos invasiva de lo que planteamos inicialmente.

M&R no está ausente del CRM. Está representada como negocio operativo, pero carece de identidad financiera independiente dentro del modelo de datos.

Esto significa que ya tenemos una parte importante del trabajo resuelta: seis sedes clasificadas, filtros por negocio, reportes separados y porcentajes salariales diferenciados.

Respecto al P0, doy por aprobada la corrección de seguridad en los endpoints y la interfaz que has probado. Quedaría como prueba de regresión permanente verificar que otros reportes o futuras funcionalidades tampoco expongan la reserva del Banquero.

1. Decisión arquitectónica: ¿business + sede o company_id en todo?

Mi recomendación es mantener la arquitectura basada en sedes, formalizar la identidad de cada negocio y materializar company_id únicamente donde sea necesario.

No añadiría company_id indiscriminadamente a todas las tablas. Tener el mismo dato repetido en cinco niveles de una relación no hace que el sistema sea más seguro. Puede generar inconsistencias.

Sin embargo, tampoco dejaría business como un texto libre que cada módulo interpreta por su cuenta.

Aprovecharía companies como registro canónico de los negocios financieramente independientes, siempre que la auditoría de sus dependencias confirme que no representa una organización matriz con otro propósito.

Modelo actual

companies

ID 1

MCH

business

M&R

business

MIS CH. 1

MIS CH. 2

MIS CH. ALMACÉN

MR KIOSCO 1

MR KIOSCO 2

MR ALMACÉN

Separación operativa, pero una sola identidad empresarial.

Modelo propuesto

MCH

company_id: 1*

M&R

Nuevo ID

MIS CH. 1

MIS CH. 2

MIS CH. ALMACÉN

MR KIOSCO 1

MR KIOSCO 2

MR ALMACÉN

Ventas e inventarios existentes

Heredan empresa desde su sede.
Separación operativa y financiera sin duplicar datos transaccionales.

*Conservar el ID 1 para MCH es una propuesta condicionada a verificar todas sus referencias actuales.

Las tres reglas fundamentales

Empresa: identifica a quién pertenece económicamente el dinero o la mercancía.

Sede: identifica dónde ocurre una operación.

business: se conserva inicialmente como código comercial compatible con el software existente, pero deja de ser una autoridad independiente de company_id.

El dueño puede seguir viendo MCH, M&R y Consolidado. No necesita conocer los detalles de esta migración.

2. Especificación de cambios por tabla

Dividiría las tablas en tres categorías. Esta distinción evita que la migración sea mucho más grande de lo necesario.

A. Tablas que ya conocen su negocio a través de la sede

Tabla

	

Añadir company_id

	

Resolución de empresa




sales

	

No

	

inventory_id → inventories.company_id




products

	

No

	

inventory_id → inventories.company_id




sales_sessions

	

No

	

inventory_id → inventories.company_id




inventory_counts

	

No

	

inventory_id → inventories.company_id




transfers

	

No, inicialmente

	

Sedes de origen y destino




inventories

	

Ya existe

	

Relación directa con companies

No modificaría ninguna de las 1.991 ventas existentes. Tampoco sus identificadores, fechas, cantidades ni relaciones con las sesiones.

El cambio se produce en la sede propietaria de esas ventas.

Existe, sin embargo, una condición arquitectónica indispensable: una sede que ya tiene actividad histórica no puede cambiar de empresa libremente.

Si en el futuro un kiosco pasa de MCH a M&R, se deberá cerrar o archivar la sede anterior y crear una nueva identidad operativa. El historial permanecerá asociado a su empresa original.

Esto encaja además con las reglas existentes sobre el ciclo de vida de los nodos Nexus.

B. Tablas financieras que necesitan identidad empresarial explícita

Tabla

	

Columna que añadiría

	

Significado




expenses

	

company_id

	

Empresa que realiza el pago, cuando está determinado.




wage_payments

	

company_id

	

Empresa desde la que se efectúa el pago.




currency_purchases

	

company_id

	

Empresa propietaria de los fondos utilizados y de las divisas adquiridas, salvo excepción explícita.




cash_deliveries

	

company_id

	

Empresa propietaria del dinero entregado.




banker_deliveries

	

company_id

	

Empresa propietaria del dinero bajo custodia.

En estas tablas sí materializaría la empresa, aunque algunas operaciones puedan relacionarse indirectamente con una sesión.

La razón es que la empresa a la que pertenece una sesión no siempre es la empresa que paga un gasto. Las operaciones financieras necesitan conservar explícitamente esa decisión.

El futuro libro central incorporará también esa identidad de manera obligatoria.

C. Tablas y estructuras que requieren revisión adicional

Componente

	

Acción




companies

	

Incorporar M&R y establecer un código empresarial único y estable.




entry_docs

	

Conservar la columna existente; verificar que cada entrada apunta a la empresa correcta.




cash_accounts

	

Crear o clasificar las cuentas correspondientes a cada empresa.




cash_operations

	

Verificar que toda operación financiera tenga identidad empresarial.




cash_entries

	

Derivar la empresa de la cuenta afectada y validar su coherencia con la operación.




cash_physical_counts

	

Revisar si el arqueo representa una cuenta individual o una custodia compartida.




cash_reconciliations

	

Vincular cada conciliación al alcance financiero correspondiente.




cash_rollout

	

Confirmar que admite activaciones independientes por empresa.




Usuarios y permisos

	

Permitir que un mismo usuario opere en una o ambas empresas, según autorización.




Solicitudes salariales y períodos

	

Verificar cómo se delimita cada negocio.




Devoluciones, mermas y bonos

	

Heredar la empresa de la operación original, siempre que exista una relación inequívoca.

No añadiría columnas a estos últimos componentes hasta comprobar sus esquemas reales.

Una discrepancia que debes verificar

En la ronda 2 indicaste que cash_deliveries tenía un campo business. En esta ronda indicas que no tiene ni company_id ni business.

No es un detalle menor: cambia el procedimiento de backfill de esa tabla.

Si realmente existe business, será una fuente de clasificación histórica. Si no existe, tendremos que utilizar la sesión y otras evidencias disponibles. El contrato de migración debe establecerlo mediante una inspección directa del esquema, no mediante memoria o suposiciones.

3. Cómo quedaría el modelo de relaciones

companies

Identidad canónica · MCH / M&R

inventories

company_id

Empresa heredada

sales

products

sales_sessions

inventory_counts

transfers*

Operaciones financieras

company_id explícito

Empresa materializada

expenses

wage_payments

currency_purchases

cash_deliveries

banker_deliveries

Libro financiero central

cash_accounts · cash_operations · cash_entries
* Los traslados requieren verificar las dos sedes, no solamente la sede de origen.

La ventaja es que las ventas e inventarios mantienen su estructura actual, mientras que las operaciones financieras adquieren la precisión que necesita el futuro libro.

4. Backfill de las operaciones sin inventory_id

Este es el verdadero núcleo de la Fase 1.

El sistema debe establecer la empresa utilizando evidencia histórica, no simplemente utilizando al usuario que registró la operación.

4.1. Jerarquía de resolución

Prioridad

	

Evidencia

	

Tratamiento




1

	

Empresa explícita en un registro original fiable

	

Asignación directa.




2

	

Campo business histórico, cuando exista

	

Conversión mediante correspondencia verificada.




3

	

Sesión vinculada a una sede

	

Asignación si la naturaleza de la operación permite heredarla.




4

	

Operación relacionada con una cuenta, venta o entrega identificada

	

Herencia de la empresa correspondiente.




5

	

Vale, comprobante o registro original en Excel

	

Clasificación manual documentada.




6

	

Usuario que registró la operación

	

Evidencia auxiliar, nunca suficiente por sí sola.




7

	

Sin evidencia suficiente o evidencia contradictoria

	

Pendiente de clasificación.

Si dos fuentes identifican empresas distintas, el registro debe ir a revisión. La jerarquía no autoriza a ignorar contradicciones.

Ejemplo concreto
Clasificación de registros históricos · Ejemplos ilustrativos

Compra de USD vinculada a MIS CH. 1

La sesión y el comprobante identifican fondos de MCH.

Asignar MCH

Pago de una vendedora de MR KIOSCO 2

El período salarial y el origen del pago identifican M&R.

Asignar M&R

Compra de USD registrada por Yaisel sin sesión

Yaisel administra ambas empresas. Su identidad no demuestra la propiedad del dinero.

Revisión necesaria

Gasto registrado desde M&R, pagado por MCH

La empresa de la sesión no coincide con la empresa que paga.

Separar origen físico y atribución económica

4.2. Especificación particular por tabla

Tabla

	

Backfill automático permitido

	

Caso que requiere revisión




expenses

	

Sesión y origen del pago coherentes

	

Gastos comunes, pagos desde otra empresa, ausencia de origen.




wage_payments

	

Pago identificado con un negocio y fuente de fondos

	

Salario administrativo conjunto o pago desde otra empresa.




currency_purchases

	

Compra con origen de fondos empresarial identificado

	

Compra registrada únicamente por usuario.




cash_deliveries

	

Negocio histórico o sesión que identifique los fondos entregados

	

Entrega conjunta o sin referencia empresarial.




banker_deliveries

	

Comprobante que identifique la empresa

	

Historial de banca sin desglose MCH/M&R.




entry_docs

	

Sede receptora con empresa inequívoca

	

Entrada centralizada sin destino empresarial identificado.

4.3. Registros ambiguos

Durante la migración permitiría temporalmente valores nulos en las columnas nuevas para los registros históricos que no puedan clasificarse.

Pero establecería una regla estricta:

Una operación nueva no puede registrarse sin identificar el negocio correspondiente.

Los datos antiguos pendientes de clasificación deben aparecer en un informe de excepciones con sus importes. No pueden desaparecer silenciosamente de los reportes.

No crearía una empresa ficticia llamada «Otros» o «Sin clasificar». Eso convertiría un problema de calidad de datos en una entidad económica inexistente.

4.4. Informe de backfill

El ejecutor debería producir un informe con esta estructura antes de aplicar los cambios:

Tabla

	

ID original

	

Empresa propuesta

	

Evidencia

	

Resultado




expenses

	

ID del gasto

	

MCH

	

Sesión y origen

	

Automático




wage_payments

	

ID del pago

	

M&R

	

Período y origen

	

Automático




currency_purchases

	

ID de compra

	

—

	

Solo usuario

	

Pendiente

Los ejemplos son ilustrativos. Todavía no tenemos los registros reales para completar el informe.

La migración debe ser reproducible: ejecutarla nuevamente sobre la misma información debe generar las mismas asignaciones.

5. El caso especial de los gastos y salarios compartidos

Aquí sería especialmente cuidadoso. Un único company_id no basta para representar todos los gastos y pagos salariales que conocemos del negocio.

Hay que distinguir dos preguntas:

¿De qué empresa salió físicamente el dinero?

¿A qué empresas corresponde económicamente el gasto?

En el Excel ya existe una distribución proporcional a las ventas. Por tanto, esto no es una funcionalidad hipotética: forma parte de la operación real.

Simulación de gasto compartido
Importe del Excel real y porcentaje redondeado para ilustrar el modelo.
Gasto total en CUP
Empresa que realiza el pago
MCH
M&R
Distribución económica de MCH

99.43%

MCH

133.882,50 CUP

M&R

767,50 CUP

Movimiento físico del dinero

Caja MCH

−134.650,00

Caja M&R

0,00

Estructura mínima propuesta

Entidad

	

Función




expenses

	

Conserva el gasto original y la empresa que realiza el pago.




expense_allocations

	

Distribuye el importe económico entre una o varias empresas.




wage_payments

	

Conserva el pago físico realizado al trabajador.




wage_payment_allocations

	

Identifica qué importe del salario se liquida por cada empresa.

Los nombres de las dos nuevas tablas son propuestas. Antes de crearlas hay que comprobar que el CRM no tenga ya estructuras equivalentes para estos desgloses.

En un gasto ordinario de MCH, el pago y su atribución económica corresponderán normalmente a MCH. En uno compartido, las asignaciones podrán distribuirse entre ambas empresas.

La suma de las asignaciones debe coincidir exactamente con el importe distribuido. Los porcentajes se calculan utilizando los datos originales, no porcentajes previamente redondeados.

No automatizaría todavía compensaciones monetarias entre MCH y M&R: esa política continúa pendiente del dueño.

6. Migración de las seis sedes sin tocar las 1.991 ventas

Esta debería ser una de las operaciones más sencillas de la fase, siempre que las relaciones históricas sean correctas.

Estado anterior

Sede

	

business

	

company_id




MIS CH. 1

	

MCH

	

1




MIS CH. 2

	

MCH

	

1




MIS CH. ALMACÉN

	

MCH

	

1




MR KIOSCO 1

	

M&R

	

1




MR KIOSCO 2

	

M&R

	

1




MR ALMACÉN

	

M&R

	

1

Estado propuesto

Sede

	

business

	

company_id




MIS CH. 1

	

MCH

	

1




MIS CH. 2

	

MCH

	

1




MIS CH. ALMACÉN

	

MCH

	

1




MR KIOSCO 1

	

M&R

	

2*




MR KIOSCO 2

	

M&R

	

2*




MR ALMACÉN

	

M&R

	

2*

*El ID 2 es ilustrativo. Debe utilizarse el identificador realmente generado por SQLite.

En principio, solamente habría que cambiar la asociación empresarial de las tres sedes de M&R y crear la nueva empresa. Las relaciones con las ventas permanecen intactas.

Alcance esperado de esta parte de la migración
Empresas
1 → 2
Sedes modificadas
3 de 6
Ventas modificadas
0
Ventas preservadas
1.991
Objetivos de aceptación, no resultados de una migración ya ejecutada. El número de ventas deberá actualizarse al momento del corte.
Advertencia crítica

Aunque no se modifique ninguna fila de sales, sí cambiará la empresa que determinadas consultas derivan de esas ventas.

Eso es precisamente lo que buscamos. Pero antes hay que comprobar que todas las ventas históricas vinculadas a las tres sedes de M&R realmente correspondían a M&R y que esas sedes no fueron reutilizadas anteriormente para otro negocio.

Si se confirma esa condición, no existe ninguna necesidad de actualizar físicamente las ventas.

7. Qué hacer con /api/cash-control

Aquí tenemos una ventaja importante: el código ya genera bloques por negocio y utiliza porcentajes diferenciados.

No reescribiría ese módulo en esta fase.

Cambiaría progresivamente la forma en la que resuelve la identidad de cada negocio, conservando sus resultados actuales.

Componente

	

Ahora

	

Después de la migración




Identificación del negocio

	

Texto business

	

Identidad empresarial canónica




Selección de sedes

	

Filtro por business

	

Relación por company_id




Bloque MCH

	

Existe

	

Se conserva




Bloque M&R

	

Existe

	

Se conserva




Salario admin MCH

	

5,2%

	

Sin cambios




Salario admin M&R

	

3%

	

Sin cambios




Reporte consolidado

	

Existe lógica por negocio

	

Se conserva y valida




Privacidad de banca

	

P0 corregido

	

Se conserva y prueba nuevamente

Durante la transición, la API puede seguir devolviendo business: "MCH" y business: "M&R" para que las pantallas existentes funcionen sin modificaciones innecesarias.

Sin embargo, para las nuevas escrituras, el backend utilizará la identidad empresarial canónica.

No permitiría que un cliente enviara un company_id correspondiente a MCH y simultáneamente un business correspondiente a M&R.

Regla de compatibilidad

El campo business podrá mantenerse físicamente durante toda esta fase. No hace falta eliminarlo.

Lo que cambia es su autoridad: debe corresponder siempre a la empresa de la sede. A largo plazo puede convertirse en un valor derivado o mantenerse como código compatible, pero no como una segunda clasificación empresarial editable.

8. Procedimiento de ejecución por paquetes

Dividiría la Fase 1 en siete paquetes pequeños, con pruebas independientes.

P1.0

Auditoría de dependencias

Inspeccionar todas las referencias a companies, business, inventory_id y company_id. Confirmar si companies representa realmente cada negocio o una organización matriz.

Aceptación: Mapa completo de relaciones y fuentes de clasificación.

P1.1

Línea base de producción

Respaldo restaurable, conteos, totales, inventarios y huella digital de las filas de ventas. Conservar resultados actuales de cash-control.

Aceptación: Estado anterior reproducible.

P1.2

Expansión del esquema

Preparar M&R y añadir company_id nullable a las tablas financieras identificadas. Sin eliminar columnas antiguas.

Aceptación: La aplicación anterior continúa funcionando.

P1.3

Backfill en seco

Generar todas las asignaciones propuestas, detectar contradicciones y clasificar registros ambiguos. No escribir en producción.

Aceptación: Informe de clasificación revisado y aprobado.

P1.4

Migración empresarial

Asignar las sedes de M&R, actualizar referencias empresariales verificadas y aplicar el backfill aprobado.

Aceptación: Ventas intactas y totales históricos conservados.

P1.5

Integración de API y permisos

Validar identidad empresarial en nuevas operaciones, consultas, sesiones, POS offline y permisos por sede.

Aceptación: Ningún cruce empresarial accidental.

P1.6

Validación y liberación

Comparar los reportes antiguos con los nuevos, resolver excepciones críticas y preparar la separación de cuentas financieras.

Aceptación: Fase 1 aprobada; preparada para recibir el ledger.

La migración definitiva debe ejecutarse bajo una versión del backend compatible con el esquema nuevo. No dejaría que una versión antigua continuara escribiendo operaciones financieras sin empresa después de activar las nuevas validaciones.

El POS offline podrá seguir capturando ventas, pero la sincronización debe preservar la sede original de cada operación y gestionar correctamente los registros que lleguen durante o después de la migración.

Estrategia de reversión

Antes de aceptar nuevas operaciones con el modelo empresarial definitivo, se puede revertir la migración mediante una transacción compensatoria o restaurando un respaldo si no se han producido nuevas escrituras.

Después de aceptar operaciones reales de ambas empresas, no permitiría volver simplemente a asignar todas las sedes a la empresa 1. Eso destruiría la separación empresarial de los registros nuevos.

En ese escenario corresponde corregir hacia adelante, preservando los movimientos posteriores al cambio.

9. Pruebas de aceptación de la Fase 1

Estas son las pruebas que exigiría antes de dar por terminado el trabajo.

Validación de Fase 1
Marcar únicamente pruebas ejecutadas.
0/16

P1-T01 — Integridad de ventas

Las 1.991 ventas de referencia conservan exactamente sus valores, IDs y relaciones.

P1-T02 — Integridad de inventario

Las cantidades por producto y sede coinciden antes y después.

P1-T03 — Integridad de sesiones

No se eliminan ni se duplican sesiones históricas.

P1-T04 — Identidad empresarial

Las tres sedes MCH y las tres M&R corresponden a sus respectivas empresas.

P1-T05 — Coherencia histórica

Ninguna sede ha sido reclasificada incorrectamente respecto a sus operaciones anteriores.

P1-T06 — Backfill financiero

Cada asignación histórica conserva la evidencia utilizada.

P1-T07 — Registros ambiguos

Todas las excepciones se identifican sin asignaciones inventadas ni pérdidas en reportes.

P1-T08 — Control de efectivo

Los resultados anteriores se reproducen, salvo diferencias expresamente justificadas.

P1-T09 — Salarios

MCH conserva el 5,2% y M&R el 3% para administración.

P1-T10 — Aislamiento empresarial

Una operación nueva de MCH no modifica datos de M&R.

P1-T11 — Traslados

Se validan ambas sedes y se impiden cruces empresariales no autorizados.

P1-T12 — POS offline

La sincronización conserva sede y empresa originales sin duplicar ventas.

P1-T13 — Privacidad de banca

Se mantienen todas las garantías verificadas durante el P0.

P1-T14 — Entradas de mercancía

entry_docs mantiene coherencia entre sede y empresa.

P1-T15 — Consolidación

Los totales de MCH y M&R, más importes pendientes de clasificación, conservan los totales históricos correspondientes.

P1-T16 — Recuperación

El respaldo y el procedimiento de reversión se han probado en un entorno aislado.
Copiar informe de aceptación

Para comprobar que las ventas no han sido alteradas, no me conformaría con contar las filas. Generaría una huella digital de su contenido ordenado por identificador antes y después de la migración, comparando exactamente el mismo conjunto histórico.

Así se pueden detectar modificaciones que no cambian el número de ventas ni su importe total.

10. Qué hacer con las diez cuentas del libro financiero

Dado que cash_entries y cash_operations están vacías, tenemos una oportunidad para preparar correctamente su separación empresarial.

Componente

	

Decisión en Fase 1




Cuentas financieras de MCH

	

Conservar las existentes si se confirma su significado y propiedad.




Cuentas financieras de M&R

	

Preparar las correspondientes, después de validar el catálogo.




Saldos iniciales

	

No introducir todavía.




Movimientos históricos

	

No reconstruir todavía.




Activación de cash_rollout

	

Mantener el libro inactivo financieramente.




Custodia física compartida

	

Pendiente de decisión del dueño.




TRANSFER como denominación

	

Resolver durante la revisión del contrato del ledger.

No duplicaría mecánicamente las diez cuentas existentes para obtener veinte. Primero hay que saber si cada combinación de custodia y moneda representa una cuenta válida y si existen arqueos u otras referencias previas asociadas a ellas.

Especialmente porque el modelo actual todavía no contempla explícitamente todas las ubicaciones que definimos en las rondas anteriores.

11. Qué NO incluiría en esta fase

Tarea

	

Decisión




Añadir company_id a las 1.991 ventas

	

No




Añadir company_id a todas las tablas indiscriminadamente

	

No




Eliminar el campo business

	

No




Renombrar las seis sedes

	

No




Cambiar los identificadores de productos o inventarios

	

No




Reescribir /api/cash-control completamente

	

No




Modificar los porcentajes salariales existentes

	

No




Reconstruir el historial de banca

	

No




Activar el libro financiero central

	

No




Cambiar el funcionamiento ordinario del POS

	

No




Rediseñar pantallas

	

No




Automatizar compensaciones entre MCH y M&R

	

No

Esta fase debe ser fundamentalmente una mejora de integridad y arquitectura de datos. La experiencia cotidiana de las vendedoras debería permanecer prácticamente igual.

12. Una última verificación antes de ejecutar

Hay un dato que necesito confirmar del modelo real, porque puede modificar la decisión sobre companies.

¿La tabla companies representa negocios financieramente independientes o representa organizaciones completas que pueden contener varios negocios?

Hay dos interpretaciones posibles:

Interpretación

	

Decisión




Cada fila de companies representa un negocio independiente

	

Utilizar MCH y M&R como dos filas de companies. Es mi opción preferida.




Cada fila representa una organización matriz, cliente o tenant del CRM

	

Conservar la empresa 1 y normalizar MCH/M&R mediante una entidad businesses, relacionándola también con las cuentas financieras.

No debemos utilizar ambas arquitecturas simultáneamente.

Mi recomendación provisional es la primera, porque el libro financiero ya utiliza company_id y necesitamos que cada negocio tenga sus propios saldos. Pero no reasignaría el ID 1 ni sus dependencias sin comprobar primero qué semántica tiene realmente dentro del CRM.

13. Veredicto final
Arquitectura que aprobaría

Conservar las seis sedes existentes.

Formalizar MCH y M&R como entidades económicas independientes.

Derivar la empresa en ventas, productos, sesiones e inventarios.

Materializar la empresa en operaciones financieras autónomas.

Separar pagos físicos y distribuciones económicas.

Mantener íntegro el historial de producción.

Con franqueza, añadir company_id a todas las tablas, como planteamos inicialmente, sería ahora una migración innecesariamente agresiva. Esa recomendación partía de información incompleta sobre el modelo de sedes.

El esquema real permite una solución más elegante: normalizar la identidad del negocio donde nace, conservar las relaciones existentes y materializarla únicamente donde no pueda deducirse de manera inequívoca o donde represente una decisión financiera propia.

Esta especificación se basa en tu auditoría técnica, no en una inspección directa del código o de la base SQLite por mi parte. Quedan por verificar el significado de companies, la discrepancia de cash_deliveries y las dependencias empresariales indirectas.

Resueltos esos puntos, aprobaría la ejecución de la Fase 1. El siguiente paso será auditar el contrato del libro financiero existente, no construir otro.

