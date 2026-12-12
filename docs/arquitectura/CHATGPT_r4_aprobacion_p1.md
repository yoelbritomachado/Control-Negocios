qué pruebas exigirías antes de tocar la base de producción, que ya tiene 1.991 ventas reales.
Show more
ChatGPT said:
Ronda 4 — Revisión y aprobación de la migración P1

Veredicto: apruebo el objetivo de la Fase 1, pero no aprobaría ejecutar la secuencia propuesta tal como está. Hay una corrección estructural importante en los apartados (a), (b) y (c).

Tu auditoría de company_bridge.js resuelve la última duda arquitectónica de la ronda anterior: companies representa empresas o tenants del ecosistema, no necesariamente negocios con contabilidad independiente.

Por tanto, crear M&R como una nueva fila de companies sería mezclar dos niveles diferentes del dominio.

La detección de normalizeBusinessCode es especialmente importante. No estamos ante un simple problema de nomenclatura: existen diez tablas que dependen de una identidad comercial que actualmente se representa mediante texto, constantes y reglas heredadas.

1. Revisión de tu propuesta

Propuesta

	

Veredicto

	

Corrección




(a) Añadir business_code a companies y crear M&R

	

No aprobada

	

Crear un catálogo businesses dependiente de companies.




(b) Reasignar company_id de las tres sedes MR

	

No aprobada

	

Asignarles su business_id, conservando company_id=1.




(c) Añadir company_id a las tres tablas financieras

	

Corregir

	

Añadir identidad de negocio, no solamente de tenant.




(d) Resolver históricos mediante informe de excepciones

	

Aprobada

	

Conservar valores originales y distinguir los verificados de los inciertos.




(e) Dejar las cuentas del libro para la fase financiera

	

Aprobada

	

Mantener el ledger inactivo y no duplicar cuentas.

El P0 de seguridad queda aprobado dentro del alcance de las pruebas que has ejecutado. P1.0 queda igualmente aceptado como auditoría de solo lectura, basándome en los resultados que has comunicado.

2. Arquitectura definitiva recomendada: empresa → negocio → sede

Con el descubrimiento de esta ronda, abandono mi recomendación provisional de representar MCH y M&R como dos filas de companies.

La estructura correcta para el modelo que describes es esta:

Empresa / Tenant
Miss Chulerías · ID 1

companies

Negocio MCH

businesses

Código: MCH

Empresa: 1

Sedes

 MIS CH. 1

 MIS CH. 2

 MIS CH. ALMACÉN

Negocio M&R

businesses

Código: M&R

Empresa: 1

Sedes

 MR KIOSCO 1

 MR KIOSCO 2

 MR ALMACÉN

Ventas, productos, sesiones e inventarios

Conservan sus referencias originales a cada sede.

Cada nivel tiene una responsabilidad distinta:

Nivel

	

Responsabilidad




companies

	

Aislamiento de empresas y tenants dentro del ecosistema.




businesses

	

Separación económica, financiera y operativa de los negocios de una empresa.




inventories

	

Ubicación física y operativa: kioscos y almacenes.

Esto permite que MCH y M&R tengan cajas, inventarios, salarios, reservas y resultados separados sin crear artificialmente un nuevo tenant.

También preserva el funcionamiento de Nexus y company_bridge.js respecto a otras empresas, como LEO, sin imponerles una nueva estructura empresarial que todavía no hemos estudiado.

3. La nueva tabla businesses

No hace falta construir un sistema complejo de gestión de negocios. En esta fase basta con un catálogo pequeño, estable y relacionado con el tenant.

3.1. Esquema conceptual mínimo

Columna

	

Restricción

	

Función




id

	

Clave primaria

	

Identificador interno estable.




company_id

	

FK obligatoria

	

Empresa o tenant propietario.




business_code

	

Obligatorio

	

Código comercial explícito.




name

	

Obligatorio

	

Nombre visible del negocio.




is_active

	

Obligatorio

	

Disponibilidad operativa.




created_at

	

Obligatorio

	

Fecha de creación.

Restricción de unicidad: la combinación de company_id y business_code debe ser única.

Los registros iniciales serían:

id ilustrativo

	

company_id

	

business_code

	

name




1

	

1

	

MCH

	

Miss Chulerías




2

	

1

	

M&R

	

M&R

Los identificadores internos no deben codificarse como constantes. Deben resolverse desde la base de datos.

3.2. Regla sagrada de identidad

El nombre visible de un negocio puede cambiar. Su código comercial y su identidad interna no deben cambiar automáticamente.

Operación

	

Resultado




Renombrar Miss Chulerías

	

Conserva MCH




Renombrar M&R

	

Conserva M&R




Normalizar caracteres especiales

	

No modifica códigos existentes




Crear una sede nueva

	

Se vincula explícitamente a un negocio




Archivar una sede

	

Conserva su relación histórica

normalizeBusinessCode no debe intervenir en la resolución de identidades existentes.

Tu propuesta de un código explícito es correcta; mi corrección consiste en colocarlo en businesses, donde pertenece, en lugar de colocarlo en companies, que representa otro nivel.

3.3. Qué hacer con las constantes existentes

Elemento

	

Durante la migración

	

Destino final




BASE_BUSINESS

	

Conservar por compatibilidad

	

Resolver desde configuración o catálogo cuando corresponda.




LEGACY_BUSINESS

	

Conservar temporalmente

	

Retirar cuando M&R sea un negocio registrado.




LEGACY_MAP

	

Utilizar para verificar datos existentes

	

Dejar de utilizarlo para resolver nuevas operaciones.




BUSINESS_VALUES

	

Mantener durante la expansión

	

Sustituir por negocios activos del tenant.




normalizeBusinessCode

	

Conservar sus otros usos legítimos

	

Excluirlo de la resolución de códigos comerciales existentes.

No eliminaría estas constantes en la misma migración SQL. Primero deben cambiarse sus consumidores, probarse las nuevas rutas de resolución y posteriormente retirarse las reglas heredadas.

4. Qué columnas añadir exactamente
4.1. Tablas prioritarias de la Fase 1

Esta es la propuesta de modificación del esquema que aprobaría.

Tabla

	

Columna nueva

	

Nullable inicialmente

	

Decisión




businesses

	

Tabla nueva

	

—

	

Catálogo canónico.




inventories

	

business_id

	

Sí, durante migración

	

Completar las seis sedes y posteriormente exigirlo para sedes operativas dentro del alcance migrado.




expenses

	

business_id

	

Sí

	

Identidad del negocio que realiza el pago.




currency_purchases

	

business_id

	

Sí

	

Identidad del negocio propietario de los fondos utilizados.




banker_deliveries

	

business_id

	

Sí

	

Identidad del negocio propietario del dinero.




wage_payments

	

business_id

	

Sí

	

Identidad del negocio que financia el pago.




cash_deliveries

	

business_id

	

Sí

	

Identidad del negocio propietario del dinero entregado.

Añadiría business_id también a wage_payments y cash_deliveries, aunque ya tengan el campo business.

Si solamente añadimos la nueva relación a las tres tablas que carecen de clasificación, terminaremos con dos mecanismos financieros diferentes: unas operaciones identificadas mediante claves foráneas y otras mediante texto libre.

Los cinco módulos financieros deben utilizar el mismo contrato de identidad.

El campo business existente se mantiene para compatibilidad e historial. No es necesario eliminarlo.

¿Hace falta añadir también company_id?

Solamente cuando una operación autónoma necesite identificar su tenant independientemente del negocio o no exista una relación fiable que permita deducirlo.

Para una operación con business_id válido, el tenant ya puede obtenerse mediante businesses.company_id.

Sin embargo, para registros históricos ambiguos cuyo business_id sea nulo, debe existir una forma segura de determinar su tenant antes de exponerlos mediante una API. Si no existe, deberán quedar restringidos a un informe de migración autorizado o incorporar una relación explícita de tenant.

No utilizaría company_id como sustituto de business_id.

4.2. Tablas que no modificaría

Tabla

	

Resolución de negocio




sales

	

Mediante su sede.




products

	

Mediante su sede.




sales_sessions

	

Mediante su sede.




transfers

	

Mediante las sedes de origen y destino.




inventory_counts

	

Mediante la sede auditada.

En inventory_counts, el campo business existente debe contrastarse con el negocio de la sede. Una discrepancia no puede corregirse silenciosamente.

La ventaja principal permanece: cero modificaciones en las 1.991 ventas existentes.

4.3. El resto de las tablas con business

No todas necesitan materializar business_id inmediatamente, pero todas necesitan una regla explícita de resolución.

Tabla

	

Tratamiento en P1




price_changes

	

Verificar coherencia con el producto y la sede original.




product_tags

	

Determinar si las etiquetas son globales, de tenant o de negocio antes de cambiar relaciones.




admin_periods

	

Resolver el negocio desde el catálogo, manteniendo los períodos y porcentajes actuales.




entry_docs

	

Validar el negocio de la sede receptora y su tenant. Actualmente sin filas, según tu auditoría.




inventory_counts

	

Utilizar la sede como autoridad y detectar discrepancias con business.




cash_physical_counts

	

Conservar para la fase de arqueos y custodia.




external_income

	

Auditar su naturaleza financiera y origen. Si genera ingresos autónomos, también necesita business_id explícito.

Este último punto es importante: no cerraría P1 afirmando que todas las escrituras financieras están clasificadas si external_income continúa admitiendo ingresos sin identificar su negocio.

No disponemos todavía de suficientes detalles de esa tabla para aprobar una modificación concreta.

5. Backfill: preservar los históricos sin inventar información
5.1. Sedes

Este es el backfill determinístico, sujeto a confirmar que las sedes no fueron reutilizadas históricamente para otro negocio.

Sede

	

business original

	

company_id

	

business_id propuesto




MIS CH. 1

	

MCH

	

1

	

MCH




MIS CH. 2

	

MCH

	

1

	

MCH




MIS CH. ALMACÉN

	

MCH

	

1

	

MCH




MR KIOSCO 1

	

M&R

	

1

	

M&R




MR KIOSCO 2

	

M&R

	

1

	

M&R




MR ALMACÉN

	

M&R

	

1

	

M&R

La última columna muestra el negocio que debe resolver la migración, no el valor literal que se almacenará en business_id.

No se cambia ningún inventory_id, ningún company_id de estas sedes y ningún registro de venta.

5.2. Históricos financieros conocidos
cash_deliveries
7 registros

7 etiquetados MCH

La etiqueta existe, pero su exactitud histórica no está demostrada para todos los movimientos.
wage_payments
4 registros

4 con business NULL

No existe una clasificación empresarial demostrada en la columna actual.

Aquí aplicaría una distinción entre dato registrado y dato verificado.

Tabla

	

Qué conservar

	

Qué completar




cash_deliveries

	

Los siete valores originales MCH.

	

Asignar business_id cuando el origen histórico permita verificarlo.




wage_payments

	

Los cuatro valores originales NULL.

	

Clasificar únicamente mediante períodos, sesiones, comprobantes u otra evidencia suficiente.




expenses

	

Registros originales completos.

	

Identificar el negocio pagador; no confundirlo con el negocio de la sesión.




currency_purchases

	

Importes, monedas, tasas y referencias originales.

	

Identificar de qué negocio procedía el dinero utilizado.




banker_deliveries

	

Histórico íntegro.

	

Clasificar el negocio solamente cuando exista evidencia fiable.

No cambiaría las siete entregas a M&R por sospecha. Tampoco las consideraría definitivamente verificadas como MCH por el simple hecho de que la columna contiene ese valor.

5.3. Registro de excepciones

Propongo generar un informe persistente y auditable con tres estados de clasificación:

Estado

	

Significado




VERIFIED

	

La identidad está respaldada por evidencia suficiente.




LEGACY_UNVERIFIED

	

Existe una etiqueta histórica cuya fiabilidad no está confirmada.




UNRESOLVED

	

No existe evidencia suficiente o las fuentes se contradicen.

Cada excepción debe registrar tabla, ID original, valor histórico, importe, negocio propuesto si existe, evidencia disponible, estado y resolución posterior.

No es necesario añadir un campo de estado a todas las tablas operativas. Puede utilizarse un registro central de excepciones de migración.

5.4. Qué hacer con los reportes históricos

Los reportes existentes deben continuar funcionando con sus criterios anteriores durante la transición.

Pero los nuevos reportes financieros deben distinguir las operaciones verificadas de las no clasificadas.

No aceptaría que los cuatro salarios desaparecieran del total porque ahora tienen business_id=NULL. Tampoco aceptaría que se asignaran automáticamente a MCH para cuadrar artificialmente el reporte.

La reconciliación debe permitir comprobar:

𝑇
𝑜
𝑡
𝑎
𝑙
 
ℎ
𝑖
𝑠
𝑡
𝑜
ˊ
𝑟
𝑖
𝑐
𝑜
=
𝑀
𝐶
𝐻
+
𝑀
&
𝑅
+
𝐼
𝑚
𝑝
𝑜
𝑟
𝑡
𝑒
𝑠
 
𝑠
𝑖
𝑛
 
𝑐
𝑙
𝑎
𝑠
𝑖
𝑓
𝑖
𝑐
𝑎
𝑟
Total hist
o
ˊ
rico=MCH+M&R+Importes sin clasificar

Los importes atribuidos a un negocio por criterios legacy pero no verificados deben identificarse como tales y no sumarse nuevamente al bloque de excepciones.

5.5. Gastos y salarios compartidos

Mantengo la distinción de la ronda anterior: el negocio pagador no siempre coincide con el negocio que soporta económicamente el gasto.

El nuevo business_id debe representar al negocio pagador cuando existe un único origen financiero. Las asignaciones económicas deben mantenerse separadas.

Si un pago utiliza dinero de ambos negocios, no debe forzarse su clasificación en uno solo. Habrá que conservar el desglose existente, si lo hay, o diseñar posteriormente una estructura de asignaciones.

No crearía todavía tablas adicionales de reparto sin revisar cómo cash-control calcula actualmente los gastos comunes y los pagos del administrador. Tampoco bloquearía la operación ordinaria hasta disponer de ese diseño: las escrituras nuevas compartidas deberán conservar un desglose explícito y verificable, o utilizar un flujo controlado que no invente un pagador único.

6. Orden exacto de las migraciones SQL

No ejecutaría toda la Fase 1 como una migración monolítica. La dividiría en seis migraciones versionadas, con una finalidad independiente para cada una.

Migración

	

Alcance

	

Riesgo




P1_001_business_catalog

	

Crear catálogo businesses.

	

Bajo




P1_002_business_seed

	

Registrar MCH y M&R bajo el tenant existente.

	

Bajo




P1_003_business_columns

	

Añadir las nuevas relaciones nullable.

	

Bajo




P1_004_inventory_backfill

	

Clasificar las seis sedes.

	

Medio




P1_005_financial_backfill

	

Clasificar históricos verificables y registrar excepciones.

	

Medio




P1_006_business_constraints

	

Aplicar restricciones, índices y garantías de integridad.

	

Alto

P1_001 — Catálogo de negocios

Crear businesses, su relación con companies y la restricción de unicidad de código por tenant.

No modificar Nexus, las empresas existentes ni las tablas operativas.

P1_002 — Datos iniciales

Registrar MCH y M&R utilizando la identidad real de la empresa base.

La migración debe ser idempotente: ejecutarla dos veces no puede crear cuatro negocios.

Debe detenerse ante un conflicto entre una identidad existente y los datos esperados, no sobrescribirlo automáticamente.

P1_003 — Expansión del esquema

Añadir business_id nullable a:

inventories

expenses

currency_purchases

banker_deliveries

wage_payments

cash_deliveries

No establecer ningún valor predeterminado global. Especialmente, no utilizar MCH como negocio por defecto para operaciones financieras ambiguas.

P1_004 — Backfill de sedes

Resolver business_id desde los códigos existentes en las seis sedes.

Comprobar inmediatamente que las seis mantienen sus identificadores originales, que ninguna cambia de tenant y que todas las operaciones dependientes siguen encontrando sus correspondientes sedes.

P1_005 — Backfill financiero

Primero ejecutar un ensayo en seco que produzca el informe de clasificación y excepciones.

Después aplicar únicamente las asignaciones verificadas.

La migración debe modificar exclusivamente las columnas nuevas y los registros de auditoría correspondientes. No debe alterar importes, monedas, fechas, usuarios, descripciones ni referencias originales.

P1_006 — Restricciones definitivas

Aplicar las garantías que puedan exigirse sin destruir datos históricos:

Restricción

	

Aplicación




Claves foráneas

	

Toda referencia no nula debe apuntar a un negocio existente.




Coherencia de tenant

	

Una sede no puede pertenecer a un negocio de otro tenant.




Identidad de sedes

	

Las seis sedes migradas deben tener negocio válido.




Nuevas operaciones financieras

	

Negocio explícito y autorizado, con desglose cuando corresponda.




Códigos comerciales

	

Únicos dentro de cada tenant.




Históricos ambiguos

	

Se mantienen nullable hasta su resolución documentada.




Índices

	

Relaciones utilizadas frecuentemente en filtros y agregaciones.

No aplicaría NOT NULL globalmente a las cinco tablas financieras mientras existan históricos sin clasificación demostrable.

En SQLite, algunas modificaciones de restricciones requieren reconstruir tablas. Si fuera necesario, habría que preservar sus índices, triggers, claves foráneas y comportamiento original, y realizar esa reconstrucción dentro de una migración controlada.

Preferiría evitar cualquier reconstrucción innecesaria en esta fase.

7. Cambios obligatorios en el backend

La migración SQL por sí sola no resuelve el problema. Tu descubrimiento de que solamente un endpoint lee req.body.business demuestra que la clasificación financiera necesita una política común de escritura.

7.1. Resolver el negocio según el origen

Nueva operación

¿Tiene una sede que determina inequívocamente su negocio?

Resolver desde la sede

Venta, sesión, conteo, producto.

Identificar explícitamente el negocio financiero

Divisas, entregas, salarios, gastos autónomos.

Validación central

Tenant · Negocio · Sede · Permisos · Coherencia financiera

Registrar

Identidad válida

Rechazar

Identidad inválida o ambigua

Crearía un único mecanismo de resolución empresarial reutilizable por los módulos. No cinco implementaciones independientes que resuelvan MCH y M&R de maneras diferentes.

7.2. Compatibilidad con la API existente

Solicitud recibida

	

Comportamiento




Contiene una sede válida que determina el negocio

	

Resolver desde la sede.




Contiene business: "M&R"

	

Resolver el código exacto dentro del tenant autorizado.




Contiene business_id válido

	

Validar relación y permisos.




Contiene código e ID contradictorios

	

Rechazar.




Contiene un negocio de otro tenant

	

Rechazar.




No contiene identidad suficiente para una operación financiera

	

Rechazar o solicitar que se seleccione el negocio.




Contiene business: "M_R"

	

No convertir silenciosamente a M&R.

El frontend puede seguir utilizando MCH y M&R como hasta ahora. El backend debe convertirlos en identidades canónicas.

7.3. Orden de despliegue

La expansión del esquema y el nuevo backend deben ser compatibles durante la transición.

No permitiría que, después de activar las nuevas restricciones, una versión antigua del servidor siguiera insertando operaciones financieras sin business_id.

La validación debe cubrir todas las rutas de escritura, incluidas sincronizaciones, importaciones y operaciones administrativas. Cuando sea posible, añadiría garantías en la propia base de datos para impedir que una ruta olvidada introduzca nuevas operaciones sin clasificar.

Los registros históricos nulos permanecen como excepciones; las operaciones nuevas no deben heredar ese permiso.

8. Qué hacer con cash_accounts

Estoy completamente de acuerdo contigo en dejar las cuentas del libro financiero para la siguiente fase.

Pero hay una consecuencia arquitectónica que debemos documentar desde ahora.

Actualmente, el libro identifica sus cuentas mediante company_id, custodia y moneda. Como MCH y M&R pertenecen al mismo tenant, esa combinación no será suficiente para mantener sus saldos separados.

Modelo conceptual del futuro ledger · No ejecutar en P1

MCH

Tenant 1 · Negocio MCH

 Caja CUP

 Caja USD

 Banca USD

 Transferencias

M&R

Tenant 1 · Negocio M&R

 Caja CUP

 Caja USD

 Banca USD

 Transferencias

Las cuentas ilustradas no constituyen el catálogo definitivo.

La separación futura deberá incorporar la identidad del negocio, además del tenant, la custodia, la moneda y la ubicación cuando corresponda.

Por ahora:

Componente

	

Acción




Las diez cuentas existentes

	

Conservar sin cambios.




cash_entries

	

Mantener sin movimientos reales nuevos.




cash_operations

	

Mantener sin movimientos reales nuevos.




cash_rollout

	

No activar el ledger.




Saldos iniciales

	

No registrar.




Nuevas cuentas M&R

	

No crear todavía.

No asumiría que las diez cuentas actuales pertenecen económicamente a MCH simplemente porque todas tienen company_id=1.

Antes de clasificarlas, habrá que revisar también si existen arqueos, conciliaciones u otras referencias asociadas, aunque las tablas principales de movimientos estén vacías.

9. Pruebas exigidas antes de tocar producción

Ejecutaría la migración completa sobre una copia restaurada y aislada de la base de producción, utilizando exactamente el mismo paquete SQL y la misma versión del backend que después se desplegarán.

Estas son las pruebas que considero bloqueantes.

Control de aceptación P1
Pruebas obligatorias sobre la copia de producción
0/21

Integridad histórica

P1-T01 — Respaldo restaurable

La copia de SQLite reproduce los datos y la aplicación puede utilizarla.

P1-T02 — Ventas intactas

Coinciden los IDs y el hash de todas las columnas de las 1.991 ventas de referencia.

P1-T03 — Inventarios intactos

Mismas cantidades, productos, precios y referencias por sede.

P1-T04 — Sesiones intactas

Mismos registros, estados y relaciones históricas.

P1-T05 — Integridad SQLite

integrity_check y foreign_key_check sin errores pendientes incompatibles con el despliegue.

Modelo empresarial

P1-T06 — Tenant preservado

Las seis sedes conservan company_id=1.

P1-T07 — Negocios correctos

Tres sedes MCH y tres M&R, vinculadas al catálogo.

P1-T08 — Código exacto

M&R permanece M&R; no se crea ni utiliza M_R automáticamente.

P1-T09 — Nexus y company_bridge

La creación y resolución de empresas ajenas a esta migración siguen funcionando.

P1-T10 — Aislamiento

No se aceptan referencias a negocios de otro tenant ni negocios no autorizados.

Integridad financiera

P1-T11 — Entregas históricas

Se conservan las siete entregas y sus valores originales.

P1-T12 — Salarios históricos

Se conservan los cuatro pagos y sus importes; no se inventan clasificaciones.

P1-T13 — Excepciones

Cada registro ambiguo aparece en el informe y en la conciliación de totales.

P1-T14 — Cash-control

Los resultados anteriores se reproducen salvo diferencias justificadas y aprobadas.

P1-T15 — Porcentajes administrativos

MCH mantiene 5,2% y M&R 3%.

P1-T16 — Nuevas escrituras

Los cinco módulos financieros validan el negocio y los casos compartidos no se clasifican arbitrariamente.

Regresión y despliegue

P1-T17 — Privacidad de banca

El P0 continúa superando todas las pruebas de autorización.

P1-T18 — POS offline

Ventas antiguas pendientes y nuevas sincronizan sin duplicarse ni cambiar de negocio.

P1-T19 — Idempotencia

Reejecutar la migración no duplica datos ni altera asignaciones.

P1-T20 — Fallo y recuperación

Una migración interrumpida no deja una base parcialmente clasificada sin posibilidad de recuperación.

P1-T21 — Ledger intacto

Las diez cuentas se conservan y no se activa el libro financiero.

NO-GO: faltan 21 pruebas por marcar como superadas.

Copiar informe de aceptación
La prueba más importante: demostrar que no tocaste las ventas

No basta con verificar que antes había 1.991 ventas y después también.

Exigiría comparar:

Métrica

	

Resultado esperado




Número de ventas del conjunto histórico

	

Sin cambios




Conjunto de IDs originales

	

Idéntico




Hash del contenido ordenado por ID

	

Idéntico




Total de ventas por sede

	

Idéntico




Total por forma de pago

	

Idéntico




Distribución por fecha

	

Idéntica




Referencias a sesiones

	

Idénticas




Ventas eliminadas

	

0




Ventas modificadas

	

0

La línea base debe capturarse nuevamente en el momento efectivo de la migración, porque el CRM continúa en producción y podría tener más de 1.991 ventas para entonces.

10. Protocolo de despliegue en producción

Una vez superadas las pruebas anteriores:

Paso

	

Acción




1

	

Identificar la versión exacta aprobada del código y las migraciones.




2

	

Generar respaldo consistente de producción.




3

	

Capturar conteos, totales y hashes actualizados.




4

	

Suspender brevemente las escrituras del servidor, conservando la captura offline.




5

	

Ejecutar las migraciones SQL aprobadas en orden.




6

	

Desplegar el backend compatible con el nuevo catálogo.




7

	

Verificar integridad, permisos y reportes antes de reabrir escrituras.




8

	

Reanudar la sincronización de operaciones pendientes.




9

	

Ejecutar una segunda conciliación y revisar los logs.




10

	

Documentar el resultado y cerrar formalmente P1.

La suspensión temporal de escrituras evita que una operación financiera entre precisamente mientras estamos clasificando los registros o cambiando el contrato de identidad.

No requiere cerrar los kioscos si el POS offline sigue funcionando y su cola de sincronización está protegida.

Política de reversión

Antes de reanudar escrituras, puede utilizarse el respaldo previo si la migración falla.

Después de aceptar operaciones nuevas, queda prohibido restaurar directamente el respaldo anterior sin preservar y reconciliar esas operaciones. En ese punto se debe aplicar una corrección controlada o un procedimiento de recuperación que demuestre que no habrá pérdida de datos.

11. Estado actual del proyecto

P0 — Seguridad de banca

Ejecutado en producción y verificado por el ejecutor.

Cerrado

P1.0 — Auditoría de dependencias

Completada en modo de solo lectura.

Cerrado

P1.1 — Normalización de negocios

Arquitectura aprobada con las correcciones de esta ronda.

Siguiente

P1.2 — Backfill y validaciones

Pendiente de ejecución sobre una copia aislada.

P2 — Libro financiero

No activar hasta cerrar P1 y aprobar el contrato financiero.
12. Visto bueno definitivo para el ejecutor

GO para preparar la migración y ejecutarla sobre una copia aislada. NO-GO todavía para modificar la base de producción.

El contrato de esta fase queda resumido así:

Elemento

	

Decisión




Nuevas filas en companies

	

0




Nueva tabla principal

	

businesses




Nuevos negocios

	

MCH y M&R




Sedes que reciben business_id

	

6




Sedes que cambian de company_id

	

0




Ventas históricas que se modifican

	

0




Tablas financieras prioritarias que reciben business_id

	

5




Clasificaciones históricas inventadas

	

0




Nuevas cuentas financieras

	

0




Activación del ledger

	

No

Alcance y limitaciones de mi aprobación

Me baso en los resultados de la auditoría que has comunicado. No he inspeccionado directamente company_bridge.js, el archivo P1.0_auditoria_dependencias.md ni la base SQLite.

Los puntos que todavía necesitan comprobación técnica son las dependencias exactas de Nexus, la naturaleza de external_income, los pagos compartidos, la identificación de tenant en registros históricos ambiguos y las restricciones reales del esquema.

Ninguna de esas incertidumbres justifica crear M&R como otro tenant.

Conclusión

Tu auditoría ha evitado un error arquitectónico considerable. Si hubiéramos seguido la especificación original, habríamos creado una nueva empresa para resolver un problema que realmente pertenece al nivel de negocio.

Eso habría podido afectar Nexus, permisos, cuentas financieras, entradas de mercancía y la resolución de códigos comerciales.

La solución más limpia es mantener tres identidades distintas:

company_id → a qué organización pertenece.

business_id → a qué negocio pertenece económicamente.

inventory_id → en qué sede ocurre.

El código business permanece como representación comercial compatible con el sistema anterior, pero deja progresivamente de actuar como fuente independiente de identidad.

Esta arquitectura conserva el trabajo existente, protege las ventas de producción y prepara correctamente el terreno para la separación financiera de MCH y M&R.

No necesitamos inventar otra empresa. Necesitamos formalizar los dos negocios que el CRM ya conoce.

