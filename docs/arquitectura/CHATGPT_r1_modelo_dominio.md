Modelo de dominio del dinero
1.1. Una sola fuente de verdad: el libro de movimientos

Propongo un libro mayor financiero por movimientos, con partida doble por moneda, compartido por todas las empresas.

El saldo no es un dato que alguien modifica. Es el resultado de todos los movimientos confirmados que afectaron a una cuenta.

Empresa propietaria del dinero

MCH
M&R

Libro central de movimientos

Empresa · Origen · Destino · Moneda · Importe · Responsable

Puntos de venta

Ventas, fondos y rendiciones

Caja de administración

Dinero disponible para operar

Banca

Reserva privada del dueño

Cuentas externas

Transferencias, EE. UU. y dinero en tránsito

Reportes derivados

Saldos · Arqueos · Salarios · Rentabilidad · Inversiones · Historial

Las tres ubicaciones operativas definidas por el dueño se mantienen. Las cuentas externas son una extensión técnica necesaria para representar dinero que no está físicamente en ninguna de esas tres ubicaciones.

1.2. Entidades fundamentales

Estos son nombres conceptuales, no una propuesta definitiva de tablas SQL.

Entidad

	

Responsabilidad

Empresa

	

Propietaria económica del dinero y la mercancía.

Punto operativo

	

Kiosco, almacén u otro nodo del negocio.

Custodio

	

Persona o sujeto que tiene físicamente el dinero.

Cuenta financiera

	

Ubicación financiera, empresa, moneda y medio de pago.

Operación

	

Evento de negocio: venta, gasto, entrega, compra de divisa, etc.

Asiento financiero

	

Movimiento confirmado que afecta las cuentas correspondientes.

Autorización

	

Solicitud, aprobación o rechazo de una operación.

Arqueo

	

Comparación entre el saldo calculado y el dinero contado.

Evidencia

	

Vale, fotografía, comprobante o documento asociado.

Período

	

Intervalo operativo o contable que puede cerrarse.

Una persona puede administrar dinero de las dos empresas sin que eso convierta sus fondos en dinero de una sola empresa.

El custodio y el propietario del dinero son conceptos diferentes.

1.3. Estructura de cuentas

Cuenta lógica

	

Moneda

	

Visibilidad

MCH / Kiosco 1 / Efectivo

	

CUP

	

Vendedora asignada, admin y dueño

MCH / Kiosco 2 / Efectivo

	

CUP

	

Vendedora asignada, admin y dueño

MCH / Caja administración

	

CUP, USD, EUR

	

Admin y dueño

MCH / Transferencias bancarias

	

CUP

	

Según permisos

MCH / Banca

	

CUP, USD, EUR

	

Saldo exclusivo del dueño

MCH / Fondos en tránsito

	

Según operación

	

Admin y dueño, según alcance

MCH / Fondos en EE. UU.

	

USD

	

Dueño

MCH / Anticipos para compras

	

Según operación

	

Dueño y admin autorizado

M&R / Todas las anteriores que correspondan

	

Según cuenta

	

Según permisos

No existirían tablas distintas para MCH y M&R. Existirían registros distintos identificados por empresa dentro de la misma estructura.

Otra decisión importante: Transferencia no es una moneda. Es un medio de pago o una forma de custodia bancaria. Tanto los pesos en efectivo como los pesos depositados en una cuenta cubana siguen siendo CUP, pero no están disponibles en el mismo lugar.

1.4. Cómo se mueve el dinero
Ejemplo de funcionamiento
Simulación ilustrativa de una jornada de MCH.
Fondo inicial
Ventas en efectivo
Gasto del día
Entrega a la banca
¿Desde dónde se paga el gasto?
Desde la venta de la vendedora
Desde la caja de administración

Efectivo rendido por la vendedora

52.000 CUP

Dinero entregado a la banca

40.000 CUP

Caja final de administración

12.000 CUP

Dinero total conservado
52.000 CUP
Gasto real del negocio
3000 CUP
Se supone que la caja del administrador comienza en cero y que la vendedora rinde todo su efectivo, incluido el fondo.

El punto esencial es que entregar dinero al banquero cambia su ubicación, pero no constituye un gasto ni reduce la ganancia del negocio.

Operación

	

Origen

	

Destino

	

¿Afecta la ganancia?

Venta

	

Cliente

	

Punto de venta o cuenta bancaria

	

Sí

Entrega de fondo

	

Administración

	

Vendedora

	

No

Rendición

	

Vendedora

	

Administración

	

No

Pago de limpieza

	

Venta o caja

	

Beneficiario externo

	

Sí

Entrega al banquero

	

Administración

	

Banca

	

No

Devolución del banquero

	

Banca

	

Administración

	

No

Extracción de cajero

	

Cuenta bancaria

	

Caja física

	

No

Compra de USD

	

Cuenta CUP

	

Cuenta USD

	

No por el principal

Pago de salario

	

Cuenta financiera

	

Trabajador

	

Liquida el salario correspondiente

Anticipo para México

	

Banca

	

Comprador

	

No inmediatamente

Recepción de mercancía

	

Anticipo o proveedor

	

Inventario

	

No como gasto inmediato

Cobro de faltante

	

Trabajador

	

Caja

	

Recuperación, no venta

En el caso de ventas por transferencia, si el dinero ya llegó a la cuenta bancaria del negocio, el cierre de sesión debe conciliarlo, no ingresarlo nuevamente como si fuera una segunda entrada.

1.5. Invariantes del sistema

Estas deberían convertirse posteriormente en pruebas obligatorias del backend.

Ningún movimiento financiero puede existir sin empresa propietaria.

Todo movimiento interno debe tener origen y destino.

Ninguna pantalla puede incrementar o disminuir saldos directamente.

Una aprobación no equivale a un pago ejecutado.

Un movimiento confirmado no se elimina: se revierte mediante otro movimiento.

No se permiten saldos disponibles negativos por operaciones ordinarias.

Los movimientos entre empresas requieren una operación explícita y autorizada.

Cada compra de divisas registra ambos importes, las monedas y la tasa aplicada.

Cada operación sincronizada desde un dispositivo offline debe tener un identificador único que impida registrarla dos veces.

Los importes monetarios se almacenan con precisión decimal exacta, evitando errores de coma flotante.

El saldo se deriva así:

𝑆
𝑎
𝑙
𝑑
𝑜
=
𝑆
𝑎
𝑙
𝑑
𝑜
𝐼
𝑛
𝑖
𝑐
𝑖
𝑎
𝑙
+
𝐸
𝑛
𝑡
𝑟
𝑎
𝑑
𝑎
𝑠
−
𝑆
𝑎
𝑙
𝑖
𝑑
𝑎
𝑠
Saldo=SaldoInicial+Entradas−Salidas

El saldo inicial también se registra como una operación auditada. No se deja como una variable editable sin historial.

2. Máquina de estados de la custodia del banquero

Aquí hay una distinción fundamental: el Banquero debe existir en el dominio como sujeto custodio, no necesariamente como usuario del sistema.

La regla expresa que no opera software, que el administrador solicita las devoluciones y que solamente el dueño las aprueba. Además, el dueño puede registrar directamente determinadas extracciones. 
CONTEXTO_OPERATIVO_2026-12-12.md
REGLAS_DE_NEGOCIO.md

2.1. Entrega de administración a banca

Orden verbal del dueño

Fuera del CRM, según la regla actual

Entrega registrada

Administración indica empresa, moneda e importe

Pendiente de confirmar recepción

El dinero está en tránsito si ya salió de caja

Entrega confirmada

El importe queda incorporado a la banca

Propongo que el administrador pueda registrar la entrega sin solicitar una segunda aprobación digital, porque la autorización verbal ya forma parte de la operación definida por el dueño.

La confirmación de recepción por el dueño, apoyada en el comprobante del Banquero, es una mejora que propongo y que todavía necesita ratificación.

2.2. Solicitud de extracción de banca

Solicitud del administrador

Importe, moneda, empresa, motivo y destinatario

Pendiente de aprobación del dueño

Rechazada

Sin movimiento de dinero

Aprobada

Importe autorizado

Pendiente de entrega

Ejecutada

Salida real de banca
Destinos posibles de una extracción ejecutada:

Devolución

Caja del administrador

Inversión

Comprador o tercero autorizado
2.3. Transiciones y efectos financieros

Estado o acción

	

Responsable

	

Efecto financiero

Borrador

	

Administrador o dueño

	

Ninguno

Solicitada

	

Administrador

	

Ninguno

Aprobada

	

Dueño

	

Reserva el importe autorizado, sin descontarlo todavía del saldo real

Rechazada

	

Dueño

	

Ninguno

Cancelada antes de ejecutar

	

Solicitante o dueño, según estado

	

Libera cualquier importe reservado

Entrega física

	

Banquero

	

Se registra la salida real

Ejecutada

	

Usuario autorizado que confirma la entrega

	

Disminuye banca y aumenta la cuenta de destino, o registra el pago externo

Registro directo

	

Dueño

	

Omite la solicitud previa, pero no la identificación del movimiento real

Anulada después de ejecutar

	

Dueño

	

Reversión auditada, únicamente si corresponde a una corrección real

Un retiro aprobado de 5.000 USD que todavía no se ha realizado debe seguir formando parte del saldo físico de la banca.

El dueño podría ver:

Banca MCH · Ejemplo ilustrativo
Saldo físico confirmado
$12.500 USD
Disponible
Reservado

$7.500

$5.000

Compra de mercancía en México

Aprobada · Pendiente de entrega

$5.000

Así se evita aprobar varias extracciones que, en conjunto, superen el dinero disponible.

2.4. Matriz de permisos

Acción

	

Vendedora

	

Administradora

	

Dueño

	

Banquero

Consultar saldo total de banca

	

No

	

No

	

Sí

	

Sin acceso

Registrar entrega a banca

	

No

	

Sí

	

Sí

	

Sin acceso

Solicitar devolución

	

No

	

Sí

	

Sí

	

Sin acceso

Solicitar inversión

	

No

	

Sí

	

Sí

	

Sin acceso

Aprobar extracción

	

No

	

No

	

Sí

	

Sin acceso

Rechazar extracción

	

No

	

No

	

Sí

	

Sin acceso

Entregar físicamente el dinero

	

No

	

No

	

—

	

Sí

Registrar recepción propia

	

No

	

Sí

	

Sí

	

Sin acceso

Consultar historial completo de banca

	

No

	

No

	

Sí

	

Sin acceso

Revertir movimiento confirmado

	

No

	

No

	

Sí

	

Sin acceso

El administrador podrá consultar sus propias solicitudes y entregas, pero no el saldo acumulado de la reserva.

Esta restricción debe aplicarse en el servidor, incluyendo endpoints, exportaciones, notificaciones, logs y respuestas de error. Ocultar un número en React no protege ese número.

2.5. Auditoría obligatoria

Cada operación debe conservar quién la solicitó, quién la aprobó, quién registró la ejecución, el custodio físico, el beneficiario, las fechas de cada evento, empresa, moneda, importe, concepto, comprobante y motivo de cualquier corrección.

Si el dueño autorizó 5.000 USD y solamente se entregaron 4.000 USD, el sistema no puede registrar automáticamente los 5.000 USD como ejecutados.

Anular un registro tampoco significa recuperar físicamente el dinero. Si el dinero efectivamente salió, debe existir una devolución real o una reclasificación justificada.

3. Matriz de cobertura del CRM actual

Utilizo los siguientes estados:

 Cubierta

 A medias

 Fuera

Limitación: he revisado el inventario documental de los 165 endpoints y las 25 pantallas, pero no el código fuente del CRM. Por tanto, cubierta significa que existe el módulo correspondiente, no que su implementación haya superado una prueba funcional. 
CONTEXTO_OPERATIVO_2026-12-12.md

Excel: Registros Diarios

Operación

	

Cobertura

	

Pantalla dueña del dato

Ventas MCH por kiosco

	

Cubierta

	

POS

Ventas M&R

	

Fuera

	

POS, contextualizado por empresa

Fondo de la vendedora

	

A medias

	

POS / Sesiones

Cierre y rendición diaria

	

A medias

	

POS / Cierre de sesión

Salarios por cortes

	

A medias

	

Salarios

Pago real frente al calculado

	

A medias

	

Salarios

Gastos comunes

	

A medias

	

Gastos de sesión

Distribución de gastos MCH/M&R

	

Fuera

	

Control de Caja

Gastos específicos por empresa

	

A medias

	

Gastos

Restricción de gastos por rol

	

A medias

	

Configuración de gastos

Origen individual de cada gasto

	

A medias

	

Confirmación de sesión

Compra de USD/EUR

	

A medias

	

Divisas

Divisas enviadas directamente a EE. UU.

	

A medias; no acreditada

	

Divisas

Extracción de cajero

	

A medias

	

Control de Caja

Entrega al banquero

	

A medias

	

Custodia del Banquero

Devolución desde banca

	

A medias

	

Custodia del Banquero

Rebajas y aumentos de precios

	

Cubierta

	

Precios

Impacto monetario de cambios de precio

	

A medias

	

Precios / Inventario valorado

Entradas de mercancía MCH

	

A medias

	

Entradas

Entradas de mercancía M&R

	

Fuera

	

Entradas

Mermas

	

Cubierta

	

Mermas

Factor de margen y rentabilidad salarial

	

A medias

	

Configuración salarial

Excel: Control de Efectivo

Operación

	

Cobertura

	

Pantalla dueña

Saldo anterior

	

A medias

	

Control de Caja

Ingresos y egresos CUP

	

A medias

	

Control de Caja

Saldos USD y EUR

	

A medias

	

Control de Caja

Saldo de transferencias

	

A medias

	

Control de Caja

Efectivo real contado

	

A medias

	

Arqueo de Caja

Diferencia teórico/real

	

A medias

	

Arqueo de Caja

Saldo acumulado de banca

	

A medias

	

Custodia del Banquero

Fondos entregados en EE. UU.

	

A medias; no acreditada

	

Tesorería / Divisas

Totales separados y consolidados

	

Fuera

	

Dashboard del dueño

Salario administrativo del mes anterior

	

A medias

	

Salarios / Cierre de períodos

Excel: Resumen y Análisis

Operación

	

Cobertura

	

Pantalla dueña

Ventas mensuales

	

Cubierta

	

Análisis

Gastos mensuales

	

A medias

	

Análisis

Salarios mensuales

	

A medias

	

Salarios

Costo de mercancía vendida

	

A medias

	

Análisis / Inventario

Ganancia parcial y definitiva

	

A medias

	

Análisis

Rentabilidad por empresa

	

A medias

	

Análisis

Pago administrativo por empresa

	

A medias

	

Salarios

Salario administrativo combinado

	

Fuera

	

Salarios

Ventas posibles por punto

	

A medias

	

Inventario valorado

Comparación inventario esperado/real

	

A medias

	

Auditoría de inventario

Pasajes, transporte, comida, hospedaje

	

Fuera

	

Inversiones y viajes

Aplicaciones Mi Negocio, Entradas y Telegram

Operación

	

Cobertura

	

Pantalla dueña

Mi Negocio: Dashboard

	

Cubierta

	

Dashboard

Mi Negocio: POS

	

Cubierta

	

POS

Mi Negocio: Historial de ventas

	

Cubierta

	

Historial de Ventas

Mi Negocio: Inventario

	

Cubierta

	

Inventario

Mi Negocio: Traslados

	

Cubierta

	

Traslados

Mi Negocio: Mermas

	

Cubierta

	

Mermas

Mi Negocio: Abastecer kioscos

	

A medias

	

Traslados / Abastecimiento

Mi Negocio: Reportes

	

A medias

	

Análisis

Mi Negocio: Configuración

	

Cubierta

	

Configuración

Mi Negocio: Logs

	

Cubierta

	

Logs de eventos

Entradas: Recepción de mercancía

	

A medias

	

Entradas

Entradas: Fotografías

	

A medias

	

Entradas / Evidencias

Entradas: Operación offline

	

A medias; no verificada

	

Entradas

Entradas: Sincronización

	

A medias; no verificada

	

Entradas

Telegram: Hilo VENTAS

	

A medias

	

Cierre diario

Telegram: Hilo FOTOS

	

Fuera

	

Bandeja de vales

Telegram: Rendición por audio

	

Fuera

	

Bandeja de vales

Telegram: Avisos administrativos

	

A medias

	

Notificaciones

Decisión sobre la propiedad del dato

El CRM debe terminar siendo la fuente oficial de información. Mi Negocio, Entradas y Telegram pueden actuar temporalmente como interfaces o canales de captura, pero no deben seguir siendo fuentes independientes que calculan sus propios saldos.

Especialmente en Entradas, recomiendo conservar su capacidad offline hasta comprobar que el CRM la sustituye sin pérdida funcional. No jubilaría una aplicación que funciona en Cuba simplemente porque existe una pantalla equivalente en React.

4. Plan de digitalización del Excel
4.1. Qué migrar y qué jubilar

Migrar al CRM

Ventas históricas no existentes, gastos, salarios pagados, compras de divisas, entregas, saldos iniciales, entradas de mercancía, mermas, precios y evidencias.

Jubilar como herramienta operativa

Saldos escritos manualmente, subtotales manuales, fórmulas duplicadas entre empresas, códigos especiales como V y consolidaciones que dependen de rangos de celdas.

Conservar como reporte de salida

Registros Diarios, Control de Efectivo y Resumen y Análisis, generados automáticamente desde el CRM y exportables a Excel.

No eliminaría los Excel históricos. Los conservaría como evidencia original de la operación anterior a la migración.

4.2. La regla de la V

En el archivo real encontré tres compras marcadas como V o v:

Fila

	

CUP utilizados

	

USD enviados

7

	

90.420

	

132

9

	

68.500

	

100

25

	

36.000

	

50

Total

	

194.920

	

282

El Excel compra un total de 1.942 USD, de los cuales 282 USD corresponden a estas operaciones.

Destino de las divisas compradas por MCH
$1.942 USD

Divisas recibidas en Cuba

$1.660

Enviadas directamente a EE. UU.

$282

Conciliación de USD en caja cubana

Saldo anterior

$260

Compras recibidas en Cuba

+$1.660

Entregas registradas a banca

−$1.720

Saldo final esperado

$200

Efectivo real registrado

$200

Esta conciliación reproduce correctamente el saldo USD del archivo.

En el CRM eliminaría el código V como mecanismo de cálculo y lo sustituiría por un campo obligatorio: Destino de la divisa.

Registrar compra de divisas
Propuesta de interfaz, no conectada al CRM.
Empresa
Miss Chulerías
USD comprados
Tasa CUP/USD
Destino de la divisa
Recibida en caja de Cuba
Entregada directamente al Banquero
Enviada directamente a EE. UU. (V)
Pendiente de recepción
Salida de CUP
−90.420
Destino EE. UU.
+$132

 Esta operación no incrementa el saldo USD de Cuba. La recepción en EE. UU. deberá confirmarse.

Queda pendiente determinar si el dinero enviado a EE. UU. sigue siendo propiedad del negocio o se considera una retirada del dueño. En ambos casos queda fuera de la caja cubana, pero la clasificación patrimonial es diferente.

4.3. Inversión grande frente al costo de la mercancía vendida

Este es uno de los aspectos más importantes para no romper la lógica salarial.

El dueño establece que las grandes extracciones no deben cargarse todavía como gastos mensuales del administrador o de las vendedoras, y que el costo de los productos vendidos ya reduce la ganancia sobre la que cobra el administrador. 
REGLAS_DE_NEGOCIO.md

Propongo distinguir cuatro conceptos:

Concepto

	

Qué representa

Extracción para inversión

	

Dinero que sale de la banca.

Anticipo al comprador

	

Dinero entregado a alguien para comprar mercancía.

Entrada de mercancía

	

Conversión de recursos monetarios en inventario.

Costo de mercancía vendida

	

Costo correspondiente a los productos efectivamente vendidos.

Ejemplo hipotético de inversión

Banca

Extracción autorizada
−$7.000

Anticipo al comprador

Dinero bajo responsabilidad del comprador

$7.000

Mercancía recibida
$6.000
Inventario
Gastos del viaje
$1.000
Separados de la base salarial según la regla actual

La extracción de $7.000 no se descuenta directamente del salario mensual.

El costo de la mercancía se reconoce en el resultado correspondiente a medida que se vende. Los gastos del viaje mantienen su clasificación separada.

Por ejemplo, si durante ese mes se vende solamente el 20% de la mercancía comprada, el costo asociado sería 1.200 USD, no los 6.000 USD completos, suponiendo un costo proporcional.

El resultado económico del negocio y la base salarial del administrador deben ser indicadores diferentes cuando las reglas salariales excluyen determinadas partidas.

4.4. Gastos compartidos entre empresas

Encontré una operación importante que no está suficientemente desarrollada en el contexto: el reparto de gastos comunes.

En Registros Diarios, celdas B84 y D84, el Excel distribuye los gastos compartidos proporcionalmente a las ventas de MCH y M&R.

Distribución de gastos comunes en el Excel real
134.650 CUP

MCH · 99,43%

133.888,68 CUP

M&R · 0,57%

761,32 CUP

El CRM debe separar quién pagó físicamente el gasto de a qué empresa corresponde económicamente.

Si MCH paga un gasto común de 10.000 CUP, pero 2.000 CUP corresponden a M&R, eso no significa que hayan salido automáticamente 2.000 CUP de la caja física de M&R.

Debe existir una distribución económica del gasto y, si corresponde, una obligación de compensación entre empresas.

4.5. Arqueos y diferencias

El Excel contiene diferencias de caja que no se deben perder ni corregir artificialmente durante la migración.

Cuenta

	

Saldo calculado

	

Real

	

Diferencia

MCH CUP

	

701.111,32

	

706.450

	

+5.338,68

MCH USD

	

200

	

200

	

0

MCH transferencias CUP

	

138.791

	

144.146

	

+5.355

M&R CUP

	

12.336,68

	

10.605

	

−1.731,68

Un arqueo no modifica automáticamente el saldo. Registra la observación y abre una diferencia pendiente de investigar.

Una vez identificada la causa, el dueño autoriza el ajuste correspondiente.

Lo mismo debe ocurrir con el inventario valorado:

Diferencia de inventario MCH
−315.900
CUP a precio de venta
Diferencia de inventario M&R
+10.200
CUP a precio de venta

Son las diferencias registradas en L8 y L18 de Resumen y Análisis. No constituyen necesariamente dinero perdido o mercancía robada: pueden existir traslados, cambios de precio, errores de captura u otras causas.

4.6. Secuencia de migración

Fase

	

Trabajo

	

Condición de aceptación

0

	

Copia de seguridad del CRM y Excel original

	

Datos recuperables

1

	

Crear M&R y delimitar empresas

	

Ningún cruce accidental de registros

2

	

Incorporar el libro financiero central

	

Movimientos internos conservan el dinero

3

	

Inventariar cuentas y saldos de apertura

	

Arqueos conciliados o diferencias documentadas

4

	

Importar históricos

	

Sin duplicar las 1.991 ventas existentes

5

	

Incorporar banca, divisas y gastos

	

Todos los movimientos trazables

6

	

Validar salarios e inventario

	

Fórmulas ratificadas por el dueño

7

	

Operación paralela CRM/Excel

	

Conciliación diaria y al menos un cierre mensual

8

	

Jubilar la edición operativa del Excel

	

CRM como fuente oficial

La cifra de ventas existentes procede del contexto operativo; no he inspeccionado directamente la base SQLite. 
CONTEXTO_OPERATIVO_2026-12-12.md

5. Los cinco huecos más caros del CRM actual

Ordenados por riesgo financiero, alcance arquitectónico y costo potencial de corregirlos tarde.

1

M&R no existe como empresa en producción

P0 crítico

Es un problema estructural. Afecta ventas, inventario, caja, salarios, precios, gastos comunes, banca y rentabilidad. Crear M&R como otro kiosco de MCH sería incorrecto.

Acción: auditar el alcance de company_id en las entidades, endpoints, permisos y datos offline existentes.
2

Ausencia de un libro financiero central demostrado

Existen módulos de ventas, caja, banca, divisas y salarios, pero la documentación no demuestra que compartan una única lógica de contabilización. Si cada módulo calcula su saldo, existe riesgo de descuentos duplicados, ingresos ficticios y diferencias imposibles de rastrear.

Acción: identificar todos los lugares del backend que actualmente escriben o calculan saldos.
3

Custodia de banca sin autorización y ejecución verificadas

Es donde se conserva la mayor reserva del negocio. Una extracción no autorizada, una entrega duplicada o una filtración del saldo puede tener consecuencias económicas y de seguridad física.

Acción: auditar /api/banker, permisos del servidor y transiciones de solicitudes.
4

Fórmulas económicas y salariales sin cerrar

El salario depende de márgenes, gastos, costos, bonos, redondeos y períodos. Los porcentajes difieren entre empresas y las grandes inversiones necesitan un tratamiento independiente. Un error se repite cada mes y afecta directamente a los trabajadores.

Acción: ratificar una política salarial versionada por empresa, con ejemplos verificables.
5

Falta de conciliación integral y evidencia operativa

El negocio sigue dependiendo de fotos, audios, Excel y aplicaciones independientes. Una venta puede estar registrada sin que el dinero haya llegado a administración, o una entrada aparecer dos veces por sincronización.

Acción: unificar rendiciones, evidencias, arqueos e inventario con identificadores únicos y conciliación explícita.

El primer hueco está confirmado. Los restantes combinan deficiencias documentadas y garantías técnicas todavía no verificadas en el código.

6. Cómo organizaría la interfaz financiera

No crearía veinte pantallas nuevas. Reorganizaría las existentes alrededor de las responsabilidades reales.

Control financiero
Vista del dueño · Prototipo con datos ilustrativos
MCH
M&R
Consolidado

Puntos de venta

2 kioscos
CUP
65.000
USD
$100

Caja de administración

Fondos de trabajo
CUP
450.000
USD
$200

Banca

Reserva privada
CUP
800.000
USD
$12.500

Cuentas y fondos externos

Transferencias y EE. UU.
CUP
140.000
USD
$282
No se suman monedas distintas sin aplicar una tasa de conversión explícita.

La administradora tendría una interfaz mucho más sencilla: su caja, rendiciones pendientes, gastos, compra de divisas, entregar efectivo, solicitar dinero y realizar arqueo.

La vendedora solamente necesita trabajar con su sesión, ventas, fondo, gastos permitidos, cierre y salario acumulado.

Telegram seguiría siendo útil para comunicación y notificaciones, pero las fotos y los vales deberían terminar vinculados a una operación identificable dentro del CRM.

7. Preguntas que necesito resolver contigo antes de cerrar el diseño

No asumiría las respuestas a estas preguntas porque modifican la arquitectura y las reglas financieras.

1. Separación física de MCH y M&R

¿Yaisel y el Banquero mantienen físicamente separado el dinero de cada negocio, o lo mezclan y solamente se separa en el Excel?

2. Salario del administrador

¿Confirmas 5,2% para MCH y 3% para M&R, o ambos deben utilizar el 5,2%?

3. Salario de las vendedoras

¿Confirmas 5% para MCH y 3% para M&R sobre la ganancia estimada de las ventas? ¿Debemos conservar el margen promedio del Excel o calcularlo usando el costo real de cada producto vendido?

4. Gastos comunes

¿La distribución proporcional a las ventas de cada empresa es una regla oficial? ¿Qué tratamiento tienen los gastos de casa y cómo se compensa a la empresa que paga físicamente el gasto compartido?

5. Dinero enviado a EE. UU.

Cuando aparece V, ¿el dinero sigue perteneciendo a MCH/M&R o pasa a ser dinero personal del dueño? ¿Puede permanecer pendiente de recepción? El Excel también lo identifica como entregado en México.

6. Confirmación del Banquero

¿Quién confirma en el CRM que el Banquero recibió o entregó realmente el dinero? ¿El dueño siempre, la administradora con una foto, o ambos según el movimiento? ¿Se permiten entregas parciales de una extracción aprobada?

7. Inversiones en México

¿Quieres controlar el dinero entregado a Leo u otro comprador hasta que se justifique con mercancía, gastos y dinero sobrante, o solamente registrar la salida de banca y la entrada de mercancía?

8. Fondo de las vendedoras

Cuando termina la sesión, ¿la vendedora conserva un fondo para el siguiente día o entrega todo y recibe un fondo nuevo?

9. Base salarial definitiva

¿Qué gastos reducen exactamente la base salarial del administrador? ¿Qué ocurre cuando la ganancia parcial resulta negativa: salario cero, saldo negativo acumulable u otra regla?

10. Saldos de apertura

¿Cuál será la fecha oficial de corte para iniciar el nuevo sistema y disponemos de un arqueo actualizado de la banca, separado por empresa y moneda?

Enviar respuestas para la segunda ronda
Puedes responder parcialmente. Las decisiones restantes continuarán marcadas como pendientes.
8. Qué le pediría ahora al ejecutor

Antes de modificar código, solicitaría una auditoría técnica de solo lectura sobre estas áreas:

Módulo

	

Información necesaria

companies

	

Esquema, relaciones