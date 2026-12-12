# Auditoría Módulo 4 — Stock, kioscos y banquero

Fecha: 2026-12-12 · Rama `wip/qa-dic01` · Evidencia: `qa/test_modulo4_stock.js` (23/23).

## Hallazgos corregidos

### 1. El almacén podía abrir sesión y vender (P1)

No había ninguna barrera en la API: un POST con `inventory_id: 'almacen'` abría sesión de venta y otro vendía desde el almacén, aunque la regla del negocio es que **el almacén no lleva POS** (solo entradas, compras y traslados). Se agregó un guard único reutilizable:

- `isWarehouseInventory()` reconoce `almacen`, `alm`, `mr_almacen` y cualquier inventario con `type='warehouse'`.
- `POST /api/sessions/open` → 400 con mensaje que remite a Traslados.
- `POST /api/sales` → 400 si el inventario es almacén.

### 2. Merma con tipo inválido: pérdida fantasma (P1)

`POST /api/mermas` aceptaba cualquier `type`. Si no coincidía con `rotura_interna`, `devolucion_nuevo` o `devolucion_danado`, la merma se guardaba en `losses` **sin tocar el stock**: el registro existía y el inventario no bajaba. Ahora el tipo se valida contra la lista y la cantidad debe ser mayor que cero.

## Verificado sin cambios

| Comprobación | Resultado |
| --- | --- |
| Traslado almacén → kiosco mueve cantidades exactas | Almacén 10 → 6, kiosco 2 → 6, suma 12 constante |
| Venta en kiosco descuenta stock | 6 → 5 |
| Devolución con evidencia obligatoria | Registra, aprueba y devuelve stock (5 → 6) |
| Efecto en caja de la devolución en efectivo | −100 MN sobre el disponible del turno |
| Merma `rotura_interna` | Registra y descuenta stock (6 → 5) |
| Privacidad del banquero | Dueño 200; administradora 403 en `/api/banker/summary` y 200 sin saldo en `/api/banker/my-summary` |
