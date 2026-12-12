## Tablas de server/inventory.db (PRAGMA read-only, con filas actuales)

### Núcleo POS/Ventas
- **products** (1592) — catálogo (POS, inventario, offline cache). **product_images** (0) — galería. **product_inventory** (620) — stock por sede. **inventories** (6: mch1, mch2, alm, mr1, mr2, alm_mr) — sedes con columna business.
- **sales** (2171, con idempotency_key) + **sale_items** (28232) — POS/ventas. **sales_sessions** (1) — sesiones de caja. **cash_injections** — fondo inicial/inyecciones de sesión.

### Compras/Traslados/Devoluciones/Mermas
- **purchases** (648) + **purchase_items** (5270) — compras de mercancía. **transfers** (1) + **transfer_items** (2) — traslados entre sedes. **returns** (0) — devoluciones con evidencia (DEV-04/06). **losses** (459) — mermas.

### Entradas (almacén)
- **entry_docs** (4) + **entry_doc_items** (246) — documentos de entrada, columna source DEFAULT 'legacy' + legacy_ref idempotente.

### Dinero / Cash-control
- **cash_physical_counts** (columna business) — conteos físicos por bolsa/negocio/moneda. **cash_deliveries** — entregas de efectivo al admin. **external_income** — ingresos externos. **currency_purchases** — compras de divisas (descuentan caja). **expenses** (payment_method, amount_cash, amount_transfer) + **expense_types** (4, seed) — gastos.

### Salarios / Períodos / Banquero / Bonus
- **wage_payments** (source: 'session_close' | 'admin_period') — pagos de salarios. **wage_requests** — solicitudes de pago del vendedor/admin. **admin_periods** — períodos cerrados del admin (EXCEL-07). **banker_deliveries** — entregas de USD al custodio (EXCEL-10). **bonuses** — bonos gamificados (EXCEL-12).

### Precios / Tags
- **price_changes** — historial por producto (EXCEL-05). **price_batches** — lotes de aumentos/rebajas masivos (EXCEL-06). **product_tags** (1: 'Misceláneas' seed) + **product_tag_map** — etiquetas (EXCEL-04).

### Sistema / Multi-empresa / Nexus
- **settings** (7) — RATE_USD_MN, thresholds de bonus, BANKER_THRESHOLD, admin salary, flags (incl. flag once-only que factory-reset no borra). **system_config** (4) — config interna. **companies** (1) — multi-empresa (sin DELETE). **users** (2) — usuarios y roles. **blacklisted_emails** — bloqueo de registros. **notifications** (2) — campanita. **inventory_counts** — conteos de inventario.
- **nexus_nodes** (12) + **nexus_audit_log** (3861) — canvas Nexus y su auditoría.

Nota: **sales_sessions** guarda sesión activa/histórica; los saldos de bolsas del Control de Efectivo NO tienen tabla propia de saldo — son calculados (ledger routes_cash_ledger.js) con conteos físicos + override auditado.