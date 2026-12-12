# CONTEXTO OPERATIVO REAL — Miss Chulerías (MCH) y M&R
### Documento de trabajo para diseño del CRM · 12 de diciembre de 2026
> Fuente: reglas dictadas por el dueño (Yoe), Excel real de control, apps en uso y código del CRM. Cada afirmación indica si está **verificada en disco** o **pendiente de verificar**.

---

## 1. Quién es quién

- **Dueño:** Yoe (vive en EE.UU., opera a distancia). Decide precios, aprueba extracciones de la banca y revisa números.
- **Administradora/caja (Cuba):** Yaisel. Cierra el día, recibe el efectivo de las vendedoras, paga gastos, entrega dinero al banquero.
- **Vendedora jefa kiosco 1:** Keila (K1). Vende, abre y cierra sesión, rinde vale por foto.
- **Vendedoras kiosco 2 y demás:** venden con el mismo POS.
- **Banquero:** la mamá del dueño ("Chichi"). **No opera software.** Custodia la reserva grande de dinero del negocio en Cuba y manda foto del saldo cuando lo actualiza. En el CRM debe aparecer como rol/sujeto **"Banquero"**, nunca por su nombre.
- **Gestora:** hermana del dueño (My Love), compras y coordinación.
- **Comprador México:** Leo.
- **Otros:** Ari (esposa, admin), Jessica, Noris, Yelena, Diana.

**Dos negocios con cuentas separadas, mismo dueño:** MCH (Miss Chulerías, kioscos 1 y 2 + almacén) y **M&R** (kioscos propios + almacén). El Excel los lleva **en paralelo y separados**. *Verificado.*

## 2. Los tres lugares donde vive el dinero (regla dura del dueño)

1. **Venta del día** (efectivo y transferencia) + **fondo** de la vendedora.
2. **Control de efectivo de la administradora** (dinero de trabajo: paga gastos, salarios, compras de divisas).
3. **Banca del banquero** (reserva; el administrador no debe tener cifras grandes encima por seguridad).

Movimientos permitidos:
- Vendedora → Administradora (cierre de sesión / rendición).
- Administradora → Banquero (**entrega de efectivo**, por orden verbal del dueño; hoy el Excel **solo registra la salida**, no el saldo total de la banca).
- Banquero → Administrador (**devolución**): el administrador **solicita** al dueño, el dueño **aprueba**, y el banquero entrega. Si el dueño no aprueba, no hay entrega.
- Extracciones grandes (pasajes a México, compra de mercancía de 5.000–7.000 USD): salen **de la banca**, no del control del administrador; se registran como salida de banca. **Decisión explícita del dueño: por ahora NO se cargan como gasto del mes** del administrador ni de la vendedora, porque el monto es demasiado grande.

*Verificado en `REGLAS_DE_NEGOCIO.md` §13.*

## 3. Los cuatro artefactos que hoy sostienen la operación

### 3.1 Excel "Control Septiembre 2026" (Google Sheets, 3 hojas) — *verificado*
- **Registros Diarios** (430 filas):
  - *Ventas Diarias* por día y por punto, con columnas por forma de pago.
  - *Entradas a MCH* (inventario que entra, con fecha).
  - Salarios por corte con fórmula.
  - Gastos del día.
  - **Compra de divisas** (USD/EUR, costo, cantidad; una "V" en la descripción = dinero enviado directo a EE.UU., que **no** se suma a las divisas de Cuba ni se ubica en caja).
  - **Extracciones del cajero** (salidas de transferencia).
  - **Entrega de efectivo** (administradora → banquero, solo la salida).
  - **Efectivo entregado en USA**.
- **Control de Efectivo** (mensual, por moneda): columnas `Moneda | Saldo Anterior | Ingresos | Egresos | Saldo | efectivo real` para **USD, EUR, Transferencias** (efectivo real vs saldo = arqueo). Incluye bloque **"TOTALES MCH/R y M&R"** y **salario del admin del mes anterior** por negocio.
- **Resumen y Análisis** (mensual, dos bloques MCH y M&R): `Ventas | Gastos | Salarios | Inversión | Ganancias Parciales | Pago de Admin | Ganancias | Rentabilidad`, y al lado **"Ventas Posibles / Reporte de Inventario"** por punto (MCH1, MCH2, Almacén) con **Total** y **Diferencia** contra el saldo real (saldo anterior + ventas + entradas − mermas). Abajo: **Salario Total Admin**, y desglose del viaje a México: **Pasaje, Transporte, Comida, Hospedaje**.

### 3.2 App "Mi Negocio" / Business Control System (local, HTML+JS, `D:\J work\Inventarios\Control de negocios APP`) — *verificado*
Módulos: Dashboard, Punto de Venta, Ventas, Inventario, Transferencias, Mermas, Reportes, Configuración, Logs, y "Abastecer Kioscos". Es el antecesor directo del CRM.

### 3.3 App "Entradas" (Express :3001 + SQLite + PWA offline) — *verificado*
Registro de entradas de mercancía **con fotos**, precios, inventarios y traslados; funciona **offline** en Cuba y sincroniza. Es la fuente real de "Entradas a MCH".

### 3.4 Telegram — *verificado*
Grupo de Administración en formato foro con: **hilo VENTAS** (cierres escritos por la administradora), **hilo FOTOS** (vales de venta y comprobantes fotografiados por las vendedoras), **hilo General**. Hoy es el canal donde se rinde y se audita; algunos cierres se mandan por audio.

## 4. Qué tiene hoy el CRM (`D:\mch_crm_full`) — *verificado*

- Stack: Node/Express :3002 + SQLite `server/inventory.db`; React/Vite/Tailwind :5173; acceso por Tailscale.
- **165 endpoints** REST y **25 pantallas**: Login, Dashboard, Análisis, POS, Inventario, Precios, Traslados, Mermas, Compras, Historial de Ventas/Compras/Devoluciones/Mermas/Salarios/Divisas, Control de Caja, Custodia del Banquero, Cierre de períodos (Admin), Usuarios, Configuración, Logs de eventos, Entradas (+ historial), Nexus (organigrama), Inventario valorado, Historial legacy.
- Módulos de servidor: `sessions, entry-docs, cash-company, admin, transfers, nexus, products, history, cash-control, users, backup, auth, admin-periods, wages, prices, purchases, wage-requests, returns, product-tags, expense-types, companies, bonuses, banker, sales, notifications, mermas, logs, time-source, settings, inventory-counts`.
- Roles: Dueño, Administrador, Vendedor. POS **100% offline** (IndexedDB + QR). Base de producción con **1.991 ventas** y una sola empresa registrada (`Miss Chulerias`).

## 5. Huecos ya identificados (lo que el CRM todavía no refleja del negocio real)

| # | Operación real | Dónde se hace hoy | CRM actual | Estado |
|---|---|---|---|---|
| 1 | Doble negocio MCH y M&R con saldos, resumen y rentabilidad separados | Excel (3 hojas, dos bloques) | `companies` con **una sola empresa**; M&R no existe en datos | **Hueco confirmado** |
| 2 | Solicitud del administrador → aprobación del dueño → entrega del banquero | Papel + foto por WhatsApp/Telegram | `BankerCustodyPage` + `/api/banker` con "Entrega" y "Devolución" | **Por verificar si exige aprobación** |
| 3 | Saldo total de la banca (no solo la salida) y visible **solo al dueño** | Hoja de papel + foto | Existe pantalla; falta el saldo acumulado y el permiso fino | **Hueco probable** |
| 4 | "Efectivo real vs saldo" por moneda (MN, USD, EUR, Transferencias) | Hoja Control de Efectivo | Arqueo/caja y divisas existen | **Por verificar por moneda y por empresa** |
| 5 | Ventas posibles por punto vs saldo real, con "Diferencia" (rebajas/aumentos de precio, mermas) | Hoja Resumen y Análisis | Precios + Mermas + conteos de inventario | **Por verificar el cálculo de Diferencia** |
| 6 | Gasto pagado desde un origen concreto (venta efectivo, venta transferencia, caja del admin, banca) y lista cerrada de gastos por rol | Excel + regla verbal | `expense-types` + gastos | **Por verificar origen de pago y lista por rol** |
| 7 | Salario por cortes con redondeo a centenas, por negocio, y "Pago de Admin" | Excel con fórmulas | `wages`, `admin-periods`, `bonuses`, `wage-requests` | **Por verificar fórmula y redondeo** |
| 8 | Entradas con fotos y traslados desde Cuba offline | App Entradas | Módulo entradas + traslados propios | **Duplicidad: decidir cuál manda** |
| 9 | Rendición diaria por foto (vales) y cierre por texto | Telegram | POS + historial | **No hay bandeja de vales** |
| 10 | Viaje a México (pasaje, transporte, comida, hospedaje) como inversión del negocio | Excel | Nada específico | **Hueco** |

## 6. Lo que necesito de ti (ChatGPT), en este orden

1. **Modelo de dominio del dinero**: una sola representación canónica de "dónde está cada peso/dólar" (vendedora, administradora, banquero, banca por moneda, banco/EE.UU.), que sirva para MCH y M&R sin duplicar tablas, y que explique cómo se derivan saldos sin recalcular a mano.
2. **Máquina de estados** de la custodia del banquero: entrega, solicitud, aprobación del dueño, rechazo, devolución, extracción para inversión, corrección/anulación. Con quién puede hacer qué y qué queda auditado.
3. **Matriz de cobertura**: para cada operación del Excel y de las apps Mi Negocio/Entradas/Telegram, decir si el CRM la cubre, la cubre a medias o la deja fuera, y qué pantalla debería ser la dueña del dato.
4. **Plan de digitalización del Excel** sin perder control: qué se migra, qué se jubila, qué se conserva como reporte de salida. Incluye el caso "V = enviado a EE.UU." y la regla de no cargar la inversión grande como gasto del mes.
5. **UX del dinero**: cómo mostrar tres ubicaciones de efectivo, arqueos por moneda y la banca sin abrumar a una administradora que hoy usa un Excel y un cuaderno. Pantallas, jerarquía y nombres en español cubano real ("caja", "banca", "vale", "jaba").
6. **Qué automatizar de Telegram**: qué flujo conviene absorber al CRM (vales por foto, cierre diario, avisos al dueño) y qué conviene dejar en Telegram como canal de captura.

**Criterio:** no quiero código todavía. Quiero pensamiento de arquitectura de negocio, con las reglas del dueño como ley. Si algo del contexto te parece contradictorio o mal modelado, dímelo y lo discutimos: el dueño conoce el negocio, yo conozco el código, y de ese diálogo salen las decisiones.
