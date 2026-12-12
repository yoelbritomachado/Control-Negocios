# Requerimientos de Yoe (fuente: `docs/index.html`, hub documental oficial)

Extraído literal del hub documental del CRM. **Esta es la vara contra la que se audita**,
por encima de lo que diga el código o cualquier documento secundario.

## Principios de diseño (dictados por Yoe)

1. **Offline primero**: si hay internet se sincroniza "automáticamente sí o sí"; funciona
   en Android, iPhone, Windows y Mac.
2. **El almacén no vende**: recibe entradas/compras y traslada a los kioscos.
3. **Nada editable que deba ser calculado**: el Efectivo Total en Caja jamás se edita a mano.
4. **Celdas amarillas**: solo lo editable se toca; fórmulas y totales protegidos.

## Decisiones de negocio (reglas vigentes)

- Almacén no vende: recibe entradas/compras y traslada a kioscos; sin POS.
- **Efectivo disponible = fondo inicial + inyecciones + ventas + entradas − gastos − compras de divisas**;
  todo dentro de la sesión.
- Compra de divisas = ticket dentro de la sesión; **divisas con control global (no por negocio)**.
- **Sesiones de un día**: auto-cierre a medianoche, van a revisión del admin, no cierre completo.
- **Redondeo**: precios masivos y salarios a centenas (±$100), nunca 3.250.
- **Salarios**: por cortes/% de ventas (histórico 5%/3% en el Excel), con columna Diff como
  alerta (no restar de ganancia); el salario de apertura es dato operativo que muere con el reset.
- **Reset de fábrica**: borra todo lo operativo (incl. empresas y salarios), preserva settings
  generales y backups.
- **Offline primero**: sincronización automática al detectar internet, en cualquier plataforma;
  QR para traslados.
- **Permisos**: Dueño (borra todo, incluso tickets), Admin, Vendedor; cubrefranco si cubre ≥2
  puntos de venta; carnet de identidad obligatorio con foto.
- **Excel de control**: solo celdas amarillas editables; Rosita fuera; análisis por períodos
  seleccionados.

## Cómo se usa este archivo en el ciclo de auditoría

Cada módulo se audita contra estos puntos, no solo contra su código. Un módulo que hace lo que
su código dice pero contradice un principio de arriba **está defectuoso**.

Puntos que merecen verificación aritmética explícita, porque una fórmula mal compuesta produce
dinero perdido sin ningún error visible:

- La suma del efectivo disponible (¿resta devoluciones? ¿suma transferencias? ¿las inyecciones
  entran una sola vez?).
- El redondeo a centenas (¿se aplica antes o después de convertir divisas?).
- El % de salario sobre ventas del corte vs. sobre ganancia (el hub dice 5%/3% del Excel).
- El auto-cierre de medianoche (¿cierra sesiones de días anteriores? ¿crea ventas en cero?).
