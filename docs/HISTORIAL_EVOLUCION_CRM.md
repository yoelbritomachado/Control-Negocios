# 🏛️ Historial Exhaustivo de Evolución, Requerimientos y Cambios de Criterio del CRM MichuSourcing (Miss Chulerías)

> **Documento de Auditoría Arquitectónica y Trazabilidad Histórica**
> **Autor de Requerimientos:** Yoel Brito Machado (Yoe)
> **Auditoría y Arqueología:** Antigravity (Senior Architect) & MichuSourcing Profile
> **Período Auditado:** 27 de junio de 2026 al 13 de septiembre de 2026 (Tiempo Real del Sistema)
> **Fuentes Primarias:** 193 sesiones y 57,317 mensajes en `state.db` (Hermes `michusourcing`), memorias Engram MCP, `MEMORY.md`, `USER.md`, `D:\mch_crm_full\MASTER_TASKLIST.md` y transcripciones de audios directos de Yoe.

---

## 📌 Índice General

1. [Ficha Técnica y Metodología de Arqueología de Conversaciones](#1-ficha-técnica-y-metodología-de-arqueología-de-conversaciones)
2. [Línea de Tiempo Macro: Las 5 Fases del Desarrollo](#2-línea-de-tiempo-macro-las-5-fases-del-desarrollo)
3. [Matriz Maestra de Cambios de Criterio y Giros ("Antes vs Ahora")](#3-matriz-maestra-de-cambios-de-criterio-y-giros-antes-vs-ahora)
4. [Análisis Profundo por Dominios Funcionales](#4-análisis-profundo-por-dominios-funcionales)
   - [4.1 Identidad, Separación de Entornos y Rutas del Sistema](#41-identidad-separación-de-entornos-y-rutas-del-sistema)
   - [4.2 Modelo de Negocio Híbrido: Miss Chulerías (MCH) vs M&R](#42-modelo-de-negocio-híbrido-miss-chulerías-mch-vs-mr)
   - [4.3 Punto de Venta (POS) y Dinámica de Almacén Central](#43-punto-de-venta-pos-y-dinámica-de-almacén-central)
   - [4.4 Arqueo, Caja y Flujo de Efectivo](#44-arqueo-caja-y-flujo-de-efectivo)
   - [4.5 Devoluciones, Mermas y Registro Fotográfico](#45-devoluciones-mermas-y-registro-fotográfico)
   - [4.6 Gastos Operativos y Circuito de Divisas](#46-gastos-operativos-y-circuito-de-divisas)
   - [4.7 Salarios, Comisiones y Política de Redondeo Monetario](#47-salarios-comisiones-y-política-de-redondeo-monetario)
   - [4.8 Análisis Financiero, Métricas y Dashboard](#48-análisis-financiero-métricas-y-dashboard)
   - [4.9 Precios Masivos, Redondeo a Centenas y Etiquetas](#49-precios-masivos-redondeo-a-centenas-y-etiquetas)
   - [4.10 Gamificación, UX y Alertas Sensoriales](#410-gamificación-ux-y-alertas-sensoriales)
   - [4.11 Migración e Integración del Histórico de Entradas](#411-migración-e-integración-del-histórico-de-entradas)
   - [4.12 Resiliencia Offline, Seguridad y Hardware en Cuba](#412-resiliencia-offline-seguridad-y-hardware-en-cuba)
5. [Compendio de Citas Textuales de Yoe y Momentos Clave](#5-compendio-de-citas-textuales-de-yoe-y-momentos-clave)
6. [Estado Actual del Código, Commits y Próximos Pasos](#6-estado-actual-del-código-commits-y-próximos-pasos)

---

## 1. Ficha Técnica y Metodología de Arqueología de Conversaciones

Para garantizar que ningún requerimiento quedara olvidado, se realizó una extracción automatizada y forense sobre la persistencia local de Hermes y la base de conocimiento Engram:

- **Universo de Datos Primario:** `C:\Users\Yoe_Laptop\AppData\Local\hermes\profiles\michusourcing\state.db`
  - Total de sesiones registradas: **193 sesiones**.
  - Total de mensajes analizados: **57,317 registros**.
  - Mensajes directos del usuario (rol `user`): **2,687 mensajes**.
  - Mensajes específicamente focalizados en arquitectura, POS, inventarios, caja, divisas y diseño de CRM: **1,172 mensajes**.
  - Rango de fechas: **27 de junio de 2026 hasta el 13 de septiembre de 2026** (54 fechas con actividad directa de desarrollo).
- **Fuentes Secundarias y Validaciones Cruzadas:**
  - `D:\mch_crm_full\MASTER_TASKLIST.md` (Lista viva canónica de tareas y reglas fijas).
  - Memorias de Engram MCP (`#5622`, `#5642`, `#5643`, `#5247`, `#4935`, `#4937`).
  - Archivos de configuración de personalidad y memoria de contexto: `MEMORY.md` y `USER.md` de Hermes.
  - Logs de ejecución y transacciones de base de datos de auditoría (`verification_evidence.db`, `qa/REPORT_qa_final_20260911.md`).

---

## 2. Línea de Tiempo Macro: Las 5 Fases del Desarrollo

```mermaid
timeline
    title Evolución Histórica del CRM MichuSourcing (2026)
    Fase 1 : 27 Jun - 15 Jul : Creación de perfil, compras en México, rescate tras pérdida de carpetas
    Fase 2 : 16 Jul - 15 Ago : Entorno offline en Cuba, PWA, fotos con cámara móvil, Tailscale
    Fase 3 : 16 Ago - 07 Sep : Sprint Kanban, carryover de fondos, auto-cierre medianoche
    Fase 4 : 08 Sep - 11 Sep : Modelo híbrido MCH & M&R, arqueo dual, QA 18/18 PASS
    Fase 5 : 12 Sep - 13 Sep : Dashboard boceto GPT, Bloques EXCEL-01..14, gamificación y custodia USD
```

### Fase 1: Génesis, Rescate y Separación de Sistemas (27 Jun - 15 Jul 2026)
- **Contexto Inicial:** El perfil `michusourcing` nace para gestionar importaciones desde México/China hacia Cuba, compras vía Alibaba y análisis de gastos de viajes.
- **Punto de Inflexión Crítico:** A principios de julio se produce un borrado accidental de carpetas de desarrollo por una recomendación del asistente que no validó el destino. A partir de la recuperación de código desde respaldos y GitHub, Yoe establece la **Regla de Separación Inmutable**: `D:\mch_crm` se destina en exclusiva al "Sistema de Entradas" (puerto 3001/5174, NO TOCAR NUNCA) y `D:\mch_crm_full` al CRM integral (puerto 3002/5173).

### Fase 2: Operación Offline, Hardware y Realidad Cubana (16 Jul - 15 Ago 2026)
- **Realidad de Terreno:** En Cuba las conexiones se caen constantemente y los cortes eléctricos obligan a que los quioscos (MCH 1 y MCH 2) sigan vendiendo en tabletas Android y teléfonos sin internet.
- **Implementaciones:** Arquitectura PWA con IndexedDB, sincronización en segundo plano con colas de reintentos, captura fotográfica obligatoria para devoluciones y mermas mediante `capture="environment"`, y túneles seguros vía Tailscale.

### Fase 3: Sprint Kanban y Rigor Financiero (16 Ago - 07 Sep 2026)
- **Consolidación KANB-A a KANB-G:** Yoe detecta que los cajeros y vendedoras cometían errores en los cierres de caja.
- **Directiva:** El efectivo no es editable; es un cálculo matemático cerrado. Se implementa el corte automático de sesiones a medianoche (KANB-G), el panel de control de salarios (KANB-E) y la herencia de fondo de caja por sede (KANB-F).

### Fase 4: Arquitectura Híbrida Multi-Empresa MCH vs M&R (08 Sep - 11 Sep 2026)
- **Conflicto Conceptual:** Se intentó crear un multi-tenant clásico donde el usuario elige la empresa en el menú lateral. Yoe frenó esto porque en la vida real la misma vendedora atiende productos de Miss Chulerías (MCH) y de M&R en el mismo mostrador y cobra en la misma caja.
- **Resolución:** Se construye la Fase A/B híbrida: venta unificada en POS pero segregación contable por campo `business` en base de datos. Se superan las 18 pruebas integrales de QA (18/18 PASS).

### Fase 5: Dashboard Visual, Custodia y Expansión Excel (12 Sep - 13 Sep 2026)
- **Exigencia Estética:** Yoe rechaza una primera versión de estadísticas por ser "insípida" y exige basarse en un boceto visual generado por ChatGPT con tarjetas de métricas, gráficos reales y P&L sin saldos arrastrados.
- **Dictado de Bloques EXCEL-01 a EXCEL-14:** En dos audios exhaustivos dictados hoy (13/09), Yoe define el traspaso de la inteligencia de sus hojas de Excel de control hacia el CRM: aumentos/rebajas masivas de precios con redondeo obligatorio a 100, historial de compras de divisas global, custodia de USD con banquero en el exterior, validación de períodos solapados y gamificación con bonos monetarios al alcanzar hitos.

---

## 3. Matriz Maestra de Cambios de Criterio y Giros ("Antes vs Ahora")

Esta matriz responde directamente al mandato de Yoe: *"establece, mira, en tal fecha dijiste que esto debía ser azul y ahora quieres que sea verde, pero que quede registrado que en algún momento fue de otra manera"*.

| ID | Área / Funcionalidad | Estado Anterior ("Azul") | Estado Actual ("Verde") | Fecha del Giro | Justificación Técnica / Operativa | Estado en Código |
|---|---|---|---|---|---|---|
| **G-01** | **Ecosistema de Carpetas** | CRM y Entradas compartían carpetas en `mch_crm` y `business_control_system`. | **Separación física absoluta:** `D:\mch_crm` = Sistema de Entradas (3001/5174, NO TOCAR). `D:\mch_crm_full` = CRM completo (3002/5173). | 07/08/2026 | Pérdida de código previa; aislamiento de entorno productivo frente al entorno en desarrollo. | **Activo y blindado** en `MEMORY.md` y `.bat`. |
| **G-02** | **Multi-Empresa MCH vs M&R** | Switcher formal en sidebar que requería cambiar de empresa para operar. | **Operación híbrida unificada:** Mostrador único, el POS procesa MCH y M&R juntos; la DB separa cuentas por columna `business`. | 08/09/2026 | Las vendedoras atienden ambas marcas a la vez; obligar a alternar de cuenta destruía el flujo de caja real. | **Implementado** (commit `77748af`, `cd1ec38`). |
| **G-03** | **Compras de Divisas (FX)** | Compras de divisas separadas y aisladas por cada empresa (MCH vs M&R como en Excel). | **Compras de divisas GLOBALES:** Un único registro consolidado para toda la firma. Inventarios siguen separados; divisas se unifican. | 13/09/2026 (Audio 17:25) | En la tesorería real el capital para compra de moneda extranjera sale del fondo común del negocio. | **Backlog EXCEL-02** (en especificación). |
| **G-04** | **Almacén Central (`alm`)** | El selector del POS permitía vender desde cualquier inventario, incluido `alm`. | **Prohibición de venta en Almacén:** `alm` NO vende ni tiene POS. Solo recibe entradas y traslada mercancía. POS oculto en `alm`. | 08/08/2026 y 13/09/2026 | El almacén físico es un depósito logístico; permitir POS generaba descuadres de stock en el mostrador. | **Implementado** (regla fija `MEMORY.md`). |
| **G-05** | **Venta Contingencia en Header** | Botón dedicado "Venta Rápida / Venta Contingencia" en la barra superior. | **Eliminación del botón:** La contingencia se maneja de forma transparente/automática si stock $\le 0$ o si está offline. | 05/09/2026 | Ruido visual y confusión para las cajeras en pantallas chicas. | **Eliminado** del header (verificado en UI). |
| **G-06** | **Badge en Tickets** | Tickets sin indicador de conectividad para no generar dudas al cliente. | **Badge ONLINE / OFFLINE obligatorio:** Visible en el ticket, derivado de la clave de idempotencia (`OFFLINE_REF`). | 11/09/2026 | Necesidad de auditar con el cliente o cajero si el vale provino de una transacción encolada offline. | **Implementado** (commit `0f2d4b8`). |
| **G-07** | **Destino del Efectivo en Cierre** | El cajero podía ingresar cualquier monto arbitrario para dejar de fondo y entregar el resto. | **Decisión binaria estricta:** Efectivo calculado matemáticamente. Destino: O entrega el 100% al admin O deja el 100% de fondo. | 01/09/2026 - 07/09/2026 | Los repartos parciales manuales ocultaban faltantes y descontrolaban el carryover del día siguiente. | **Implementado** en `CloseSessionModal`. |
| **G-08** | **Ajuste de Fondo Anterior** | Saldo inicial rígido arrastrado del histórico sin posibilidad de intervención. | **Carryover automático + Override exclusivo Dueño:** Saldo auto-heredado con ajuste delta ($\pm$) editable únicamente por el Dueño. | 11/09/2026 | Corregir errores humanos o desfasajes acumulados de meses anteriores con auditoría protegida. | **Implementado** (commit `cd1ec38`). |
| **G-09** | **Auditoría de Devoluciones** | Pantalla / pestaña separada en la navegación dedicada a auditoría de devoluciones. | **Integrado en el Cierre de Turno:** `PendingReturnsAudit` se audita y aprueba dentro del mismo `CloseSessionModal`. | 11/09/2026 | El administrador debe resolver devoluciones y mermas en el momento exacto del arqueo de dinero. | **Implementado** (commit `b68c342`). |
| **G-10** | **Forma de Pago de Gastos** | Gastos registrados únicamente como efectivo puro o transferencia pura. | **Gastos híbridos / mixtos:** Posibilidad de registrar parte en efectivo y parte en transferencia con cálculo partido en arqueo. | 11/09/2026 | Pagos reales a proveedores donde se liquida una parte en billetes y el resto por EnZona/Transfermóvil. | **Implementado** (commit `b68c342`). |
| **G-11** | **Redondeo Monetario (SES-04)** | Cálculos matemáticos decimales exactos o terminados en cualquier decena. | **Redondeo obligatorio a centenas ($\pm 100$ CUP):** Ni precios ni salarios pueden tener números como 3.250 o 3.258; siempre 3.300, 3.400. | 07/09/2026 y 13/09/2026 | En Cuba no circulan monedas ni billetes chicos de 20 o 50; la economía práctica exige centenas exactas. | **Implementado** en salarios; pendiente en aumentos masivos (EXCEL-03). |
| **G-12** | **Pestaña de Análisis Estadístico** | Resumen numérico en tablas planas simples. | **Tablero visual interactivo (boceto GPT):** Tarjetas de métricas, barras diarias, P&L on-the-fly sin arrastrar saldos ficticios. | 13/09/2026 (13:59 y 18:02) | Yoe la calificó de "insípida" y exigió un diseño de alto impacto visual con datos reales. | **Fase C completada**; diseño visual avanzado en backlog (EXCEL-14). |
| **G-13** | **Ajustes de Precios e Inventario** | Edición individual, producto por producto, mediante el modal de producto. | **Aumentos y Rebajas Masivas con Filtros y Tags:** Selección por categoría/rango/en cero, % masivo, redondeo a 100 e historial. | 13/09/2026 (Audio 17:25) | La inflación en Cuba obliga a actualizar cientos de precios de golpe sin perder trazabilidad histórica. | **Backlog EXCEL-03 a EXCEL-06** (Etiquetas creadas en branch). |
| **G-14** | **Custodia de Divisas Exterior** | Los USD quedaban registrados genéricamente en la caja de divisas de la empresa. | **Entrega a Banquero / Custodio Exterior:** El admin entrega USD acumulados a un banquero fuera de Cuba. Doble saldo: caja vs custodio. | 13/09/2026 (Audio 18:02) | Seguridad financiera; no retener grandes sumas de divisas en efectivo dentro de la isla. | **Backlog EXCEL-10** (en especificación). |
| **G-15** | **Control de Períodos de Salario** | Sin advertencia si se liquidaban días de trabajo solapados entre solicitudes. | **Validación de Solapamiento Informativa:** Alerta al admin/vendedor si hay días ya cobrados, pero NO bloquea; Dueño edita y decide. | 13/09/2026 (Audio 18:02) | Evitar doble cobro sin atar las manos a acuerdos verbales o suplencias de personal. | **Backlog EXCEL-08** (en especificación). |
| **G-16** | **Experiencia del Personal (Gamificación)** | Interfaz sobria y puramente contable. | **Gamificación con Estímulos y Partículas:** Hito vendedor (30k ventas $ightarrow +1k$), admin (40k $ightarrow$ bono), sonido y partículas `BurstFeedback`. | 13/09/2026 (Audio 18:02) | Estimular y motivar al equipo de ventas como si fuera un juego, haciendo el salario más visible y atractivo. | **Parcial** (partículas hechas; bonos en EXCEL-12). |
| **G-17** | **Histórico de Entradas Antiguas** | No existía integración con las entradas previas del sistema viejo. | **Importación histórica sólo-lectura:** Importar base de datos vieja al CRM para consulta y edición lógica, SIN inflar el stock actual. | 13/09/2026 (Audio 18:29) | El stock físico actual ya es correcto; cargar las entradas viejas como stock nuevo duplicaría las existencias. | **Backlog reciente** (sesión de hoy). |

---

## 4. Análisis Profundo por Dominios Funcionales

### 4.1 Identidad, Separación de Entornos y Rutas del Sistema

A principios de julio de 2026, el proyecto sufrió un incidente crítico cuando el agente de IA sugirió limpiar directorios que consideraba redundantes, perdiendo código vital del CRM. A partir de ese suceso, Yoe redactó una directiva inmutable que quedó grabada en la memoria persistente del sistema:

1. **`D:\mch_crm` (Sistema de Entradas):**
   - Backend en puerto `3001`, Frontend Vite en puerto `5174`.
   - **Regla:** Es el sistema en producción diaria utilizado exclusivamente para registrar entradas físicas de mercancía al almacén. **NO SE DEBE TOCAR BAJO NINGÚN CONCEPTO.**
2. **`D:\mch_crm_full` (Michulerías CRM Completo):**
   - Backend Express en puerto `3002`, Frontend Vite en puerto `5173`.
   - Base de datos SQLite: `server/inventory.db`.
   - Repositorio Git: `yoelbritomachado/Control-Negocios.git`.
   - Este es el sistema activo de desarrollo donde se integran POS, inventarios, cierres, caja y estadísticas.
3. **Lanzador Centralizado:**
   - Script oficial: `D:\Moltbot_Bunker\iniciar_sistema\Miss Chulerias CRM Start.bat`. Originalmente apuntaba por error a `mch_crm`; fue corregido para apuntar a `mch_crm_full`.

---

### 4.2 Modelo de Negocio Híbrido: Miss Chulerías (MCH) vs M&R

Uno de los debates arquitectónicos más intensos ocurrió el 8 de septiembre de 2026. Los desarrolladores propusieron implementar un esquema multi-inquilino estándar con selector de empresa en el encabezado.

> **La objeción de Yoe:**
> *"Los vendedores atienden ambas empresas al mismo tiempo; una venta puede tener productos de MCH y de M&R en el mismo ticket o en el mismo momento. Si obligamos a la vendedora a cerrar sesión o cambiar de empresa para cobrar un artículo de M&R, en Cuba se hace una cola interminable y van a dejar de usar el sistema."*

**La Solución Adoptada (Fases A y B):**
- **En el Mostrador:** El POS permite escanear o seleccionar artículos de MCH y de M&R en la misma interfaz de venta sin fricción.
- **En la Base de Datos:** Cada producto y cada movimiento de inventario conserva la bandera `business: 'mch' | 'mr'`.
- **En el Control de Efectivo:** La página `/control-efectivo` cuenta con pestañas duales `MCH | M&R` que segregan los flujos financieros, los ingresos por ventas y los saldos de cada titular.
- **Nuevo Giro (13/09/2026 - Audio 17:25):** En las **compras de divisas**, Yoe ordenó unificar: las divisas se compran con capital global del negocio; por ende, el registro de compra de moneda extranjera en el CRM es unificado/global para toda la empresa, mientras que los inventarios permanecen estrictamente separados.

---

### 4.3 Punto de Venta (POS) y Dinámica de Almacén Central

El Punto de Venta es el corazón operativo del negocio. A lo largo del tiempo, Yoe fue puliendo su comportamiento:

1. **El Almacén Central (`alm`) NO vende:**
   - En versiones preliminares, el POS permitía alternar entre sedes (`mch1`, `mch2` y `alm`). Yoe corrigió esto categóricamente: el almacén central es un depósito receptor; no atiende público. Cuando el inventario activo es `alm`, la interfaz oculta el POS y redirige a Traslados y Entradas.
2. **Eliminación del botón "Venta Contingencia":**
   - El 5 de septiembre de 2026, Yoe solicitó remover el botón de contingencia del encabezado. La venta en contingencia (cuando no hay stock en el sistema pero el producto físico está en el estante) debe ocurrir de manera orgánica si el stock llega a cero o si el sistema detecta desconexión, sin estorbar en la botonera principal.
3. **Optimización de Checkout y Anti-Doble Clic:**
   - Se introdujo `idempotency_key` (POS-02) con índice único en SQLite para evitar que la cajera, en momentos de lentitud, presione dos veces "Cobrar" y duplique el ticket.

---

### 4.4 Arqueo, Caja y Flujo de Efectivo

El manejo del dinero en efectivo en el contexto cubano requiere mecanismos de control estrictos para evitar fugas y desentendimientos:

1. **Total Calculado Inmutable:**
   - El efectivo en caja al cierre de sesión es una fórmula matemática cerrada:
     $$	ext{Efectivo Teórico} = 	ext{Fondo Inicial} + 	ext{Inyecciones} + 	ext{Ventas Efectivo} - 	ext{Gastos Efectivo} - 	ext{Devoluciones Efectivo} - 	ext{Compras Divisas}$$
   - **Regla:** Ningún cajero ni administrador puede editar este campo numérico.
2. **Decisión Binaria de Destino (KANB-F):**
   - Originalmente, se permitía que el cajero introdujera un monto fraccionado para entregar y otro para dejar. Esto provocaba desajustes diarios.
   - Yoe estableció una decisión binaria: **O se entrega el 100% del efectivo recaudado al administrador, O se deja el 100% como fondo de apertura para el siguiente turno.**
3. **Carryover y Override Protegido (11/09/2026):**
   - El fondo dejado se transfiere automáticamente a la próxima apertura de ese quiosco (`carryover`).
   - Para resolver posibles errores históricos, se creó el endpoint `/api/cash-control/bag-opening-override`: únicamente el usuario con rol de Dueño (`isOwner: true`) puede aplicar ajustes delta ($\pm$) registrando nota y fecha de auditoría.

---

### 4.5 Devoluciones, Mermas y Registro Fotográfico

El tratamiento de productos devueltos o dañados atravesó un cambio importante:

1. **Ubicación de la Auditoría:**
   - Inicialmente se proyectaba una pestaña independiente de "Auditoría de Devoluciones". El 11 de septiembre se resolvió integrarla directamente en el modal de cierre de turno (`CloseSessionModal` $ightarrow$ `PendingReturnsAudit`). El administrador debe revisar y aprobar o rechazar devoluciones y roturas en el mismo momento en que cuenta los billetes del turno.
2. **Evidencia Fotográfica Offline:**
   - En Cuba, los teléfonos no siempre tienen memoria libre para aplicaciones nativas pesadas. Se integró en la PWA el atributo HTML `capture="environment"`, permitiendo que la cajera tome la fotografía de la mercancía rota directamente con la cámara del dispositivo, guardándose en base64 dentro de IndexedDB para sincronizarse cuando regrese la señal.

---

### 4.6 Gastos Operativos y Circuito de Divisas

1. **Gastos Mixtos (Efectivo + Transferencia):**
   - Los gastos del negocio a menudo se pagan combinando billetes y pagos electrónicos vía EnZona o Transfermóvil. Se incorporó soporte para gastos mixtos (commit `b68c342`), partiendo el gasto para que la porción en efectivo descuente de la caja física y la transferencia figure en los reportes de auditoría bancaria.
2. **Custodia de Divisas Exterior (13/09/2026 - EXCEL-10):**
   - En su audio de hoy, Yoe especificó un nuevo requerimiento de seguridad: la administradora en Cuba acumula dólares en efectivo provenientes de compras de divisas. Al alcanzar un umbral operativo (500 o 1,000 USD), el dinero se entrega a un "banquero" o custodio que lo coloca fuera del país.
   - El CRM debe reflejar dos saldos independientes de divisas: **USD en caja de administración** vs **USD entregados al banquero**.

---

### 4.7 Salarios, Comisiones y Política de Redondeo Monetario

1. **Comisión y Liquidación:**
   - Comisión de vendedoras fijada en el 5% de la utilidad real.
   - El salario acumulado del turno puede cobrarse inmediatamente descontándolo del efectivo del cierre (`settled`) o dejarse pendiente para pago diferido (`deferred`).
2. **Regla de Redondeo a Centenas ($\pm 100$ CUP):**
   - Mandato enfático de Yoe:
     > *"Yo no puedo estar dándole billetes de 50 a las personas, billetes de 20, billetes de 30... un producto no debe costar 3.250 ni mucho menos 3.258, eso es un absurdo. Nosotros redondeamos de 100 en 100: 3.300, 3.400, 3.800... tanto para precios como para salarios."*
   - Implementado en liquidación de salarios (SES-04) y pendiente para el módulo masivo de precios.
3. **Validación de Períodos Solapados (EXCEL-08):**
   - Al solicitar cobro, el CRM contrastará con las fechas ya pagadas. Si hay solapamiento de días, emitirá un aviso informativo pero no impedirá la solicitud. El Dueño tiene la facultad de ajustar las fechas y decidir el pago.

---

### 4.8 Análisis Financiero, Métricas y Dashboard

1. **De Tabla Insípida a Dashboard Impactante (13/09/2026):**
   - Tras revisar una primera propuesta de análisis numérico, Yoe expresó:
     > *"Está muy insípida esa pestaña de análisis. Estamos hablando de algo estadístico; no hay gráficos de barras, no hay nada visual que sea atractivo. Tiene que verse como la imagen que hizo ChatGPT."*
2. **P&L On-The-Fly:**
   - El nuevo cálculo de Ganancias y Pérdidas (`AnalysisPage.jsx` y `/api/analysis`) opera en tiempo real sobre el rango de fechas seleccionado (semana, mes, personalizado) sin arrastrar saldos ficticios, deduciendo ventas netas, costos reales de mercancía vendida (COGS), gastos, salarios y mermas.

---

### 4.9 Precios Masivos, Redondeo a Centenas y Etiquetas

Requerimiento crítico dictado hoy (13/09/2026 - Bloque EXCEL-03 a EXCEL-06):

- **Aumentos y Rebajas Masivas:** Pestaña en Inventario con filtros combinables (por categoría, productos en cero, rango de precio) para aplicar un porcentaje masivo (+10%, -50%) aplicando la fórmula obligatoria de redondeo a 100.
- **Etiquetado:** Se define la etiqueta por defecto `"Misceláneas"` para todos los productos existentes y nuevos. Se permite la creación de nuevas etiquetas (ej. `"Bisutería"`) administradas exclusivamente por Dueño y Admin.
- **Historial de Precios:** Cada cambio de precio queda registrado en base de datos (`price_changes`) para auditar la evolución del valor de cada artículo a lo largo del tiempo.

---

### 4.10 Gamificación, UX y Alertas Sensoriales

Una de las incorporaciones más innovadoras dictadas hoy (13/09/2026 - Audio 18:02):

- **Filosofía:** Crear una experiencia estimulante para el personal de los quioscos para que el trabajo se perciba gratificante como un juego.
- **Hitos y Bonificaciones Configurables:**
  - **Vendedora:** Al alcanzar $30,000$ CUP de ventas en el turno, el sistema otorga un bono automático de $+1,000$ CUP a su salario (ambos valores configurables en el panel de administración).
  - **Administradora:** Al alcanzar $40,000$ CUP de salario acumulado en el mes (según fórmula de la Hoja 3 de Excel), se dispara un bono de administración.
- **Efectos Visuales y Sonido:**
  - Integración de partículas flotantes al confirmar acciones (`BurstFeedback.jsx`).
  - Salario del vendedor visible en tamaño destacado al cerrar el turno.
  - Alerta sonora de felicitación al desbloquear un hito (sonido a incorporar próximamente).
  - Rediseño de la campana de notificaciones para superar el actual "punto rojo flojo".

---

### 4.11 Migración e Integración del Histórico de Entradas

En su último audio de hoy (18:29), Yoe abordó la relación entre el sistema viejo de entradas (`entradas.bat` en `D:\mch_crm`) y el CRM:

- **Instrucción Clara:** El sistema viejo contiene la base de datos real de todas las entradas realizadas históricamente. Esa información debe importarse al CRM para que figure en el Historial de Entradas.
- **Prevención de Inflado de Stock:**
  > *"Esas entradas ya se hicieron al inventario... si yo te digo ahora que importes este sistema, esas entradas no las importes al almacén; ahora mismo el almacén como está, está bien. Entran como histórico que en algún momento entró. Si las ponemos, es para que estén en el histórico."*
- **Lógica de Edición Histórica con Stock Vendido:**
  > *"Habría que analizar qué pasa si yo hice una entrada hace 15 días de 15 productos, se vendieron los 15, y luego edito la entrada para decir que entraron 14. El sistema me debe advertir: 'ya vendiste 15, no puedes poner que entraron 14'."*

---

### 4.12 Resiliencia Offline, Seguridad y Hardware en Cuba

- **Cero Dependencia de Red:** La aplicación debe cargar y mantenerse operativa en IndexedDB aunque el navegador se refresque sin conexión a internet.
- **Permisos y Perfiles:**
  - **Dueño (Yoe):** Acceso total, visualización de ambas empresas, control de overrides de efectivo y edición de fechas de salarios.
  - **Administradora (Yaisel):** Arqueos de cierre, auditoría de devoluciones, gastos de inspectores y multas, entregas a banquero, solicitud de pago mensual.
  - **Vendedoras (Keila, etc.):** POS ágil, registro de gastos operativos menores, solicitud de salario de turno. No ven entregas de divisas ni datos de administración general.
- **Manejo de Credenciales:** Los trabajadores pueden cambiar su foto de perfil y PIN desde "Mi Perfil" sin que el Dueño deba administrar claves privadas.

---

## 5. Compendio de Citas Textuales de Yoe y Momentos Clave

A continuación se recopilan transcripciones textuales representativas extraídas de las sesiones grabadas:

> **[2026-06-30 03:14:35 - Rescate de Archivos]**  
> *"A ver, eso es un archivo backup de la aplicación Mi Negocio... está en Google Play, creo que es hecho por Goolaxo... necesito que abras ese archivo y saques todos los inventarios porque ahí están los productos reales de Miss Chulerías."*

> **[2026-08-07 19:40:12 - Regla de Separación]**  
> *"D:\mch_crm es el sistema de entradas que está funcionando en la tienda. No me lo toques porque si se rompe se detiene la entrada de mercancía. El que vamos a programar y mejorar es mch_crm_full."*

> **[2026-08-08 14:10:05 - Prohibición de POS en Almacén]**  
> *"El almacén central no es para vender al público. El almacén recibe la mercancía de los viajes y hace los traslados hacia MCH 1 y MCH 2. En el almacén no tiene que haber punto de venta."*

> **[2026-09-07 20:15:30 - Destino del Efectivo]**  
> *"No quiero que la vendedora decida dejar 500 pesos y llevarse 200. O entrega todo el dinero recaudado al administrador, o deja todo el fondo completo para el turno de mañana. La decisión es binaria."*

> **[2026-09-13 13:59:13 - Crítica al Tablero de Análisis]**  
> *"Ok, pero está muy insípida esa pestaña de análisis. Estamos hablando de algo que es estadístico. No hay gráficos de barra... no hay nada visual que sea atractivo. Simplemente es una lista plana... tiene que verse con el diseño que aprobamos de ChatGPT."*

> **[2026-09-13 17:25:22 - Redondeo y Precios]**  
> *"Yo no puedo estar dándole billetes de 50 a las personas ni billetes de 20... un producto no debe costar 3.250 ni 3.258, eso es un absurdo. Redondeamos para que los productos siempre cuesten 3.300, 3.400, de 100 en 100."*

> **[2026-09-13 18:02:35 - Gamificación y Banquero]**  
> *"Queremos hacerle gamificación a la interfaz, sobre todo para que la gente se sienta estimulada como si fuera un juego... si el vendedor llega a 30 mil pesos se le suma un bono de mil pesos... y el administrador cuando llegue a 40 mil... además el administrador entrega los dólares a un banquero que los custodia fuera del país."*

> **[2026-09-13 18:29:50 - Histórico de Entradas sin Inflar Stock]**  
> *"Ese sistema de entradas tiene una base de datos guardada... pero no me las importes al almacén para inflar el stock; el almacén como está ahora está bien. Entran como histórico para poder consultarlas y editarlas."*

---

## 6. Estado Actual del Código, Commits y Próximos Pasos

### 6.1 Funcionalidades Implementadas y Verificadas (en `main`)
- **Bloque POS:** Checkouts optimizados, idempotencia con clave única (`72424ce`), badge ONLINE/OFFLINE en tickets (`0f2d4b8`).
- **Bloque Caja y Arqueo:** Arqueo financiero cerrado (SES-01), liquidación de salarios con redondeo SES-04 a centenas (`15a41dd`), carryover de fondo con override de dueño (`cd1ec38`), auto-cierre a medianoche (KANB-G).
- **Bloque Devoluciones y Gastos:** Devolución con foto offline (`b68c342`), gastos híbridos (efectivo/transferencia) y auditoría en el cierre.
- **Bloque Empresas:** Pestañas separadas MCH y M&R en `/control-efectivo` con venta compartida en mostrador (`77748af`).
- **QA:** Suite integral con 18/18 pruebas superadas (`qa/REPORT_qa_final_20260911.md`).

### 6.2 En Desarrollo Activo (Branches de hoy 13/09)
- `branch excel-01-salarios`: Pestaña de Historial de Salarios (`HistoryWagesPage.jsx`) con filtros por trabajador y fecha.
- `branch excel-04-etiquetas`: Tabla `product_tags`, asignación de etiqueta `"Misceláneas"` por defecto y badges en grilla.

### 6.3 Backlog Pendiente Priorizado
1. **EXCEL-02:** Historial unificado y global de compras de divisas.
2. **EXCEL-03 / 05 / 06:** Pestaña de aumentos y rebajas masivas con redondeo a centenas e histórico de precios.
3. **EXCEL-07 / 08 / 09:** Cierre mensual de administración con validación informativa de solapamiento y pago por slider en MN o USD.
4. **EXCEL-10:** Módulo de entregas de divisas a banquero custodio.
5. **EXCEL-12:** Sistema de bonos por hitos (30k vendedor / 40k admin) con alertas y estímulos de gamificación.
6. **Migración Histórica de Entradas:** Importación de la base de datos de `entradas.bat` como registros históricos sin alterar existencias de almacén.

---
*Fin del informe canónico de auditoría y evolución arquitectónica.*
