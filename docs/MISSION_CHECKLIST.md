# MISIÓN AUTÓNOMA — CRM Miss Chulerías (auditoría, corrección y verificación E2E)

Última actualización: 2026-12-12 (sesión continua)
Ejecutor: MichuSourcing (local, Windows). Auditor externo: ChatGPT (hilo EgoLite `6b102d1f-fed8-83e9-86e1-3b5b4846164c`, acceso al repo GitHub `yoelbritomachado/miss-chulerias-crm`).
Vara de medición: `docs/auditoria_gemini/requerimientos_yoe.md` (prioridad sobre el código).

## Reglas duras de la misión

- Producción `D:\mch_crm_full\server\inventory.db` INTACTA: todas las pruebas contra copia sandbox (`MCH_QA_SANDBOX=1`, puerto 3102/3103, Node v24.16.0).
- Rama por módulo + PR. Nada entra a `main` sin aprobación escrita de ChatGPT.
- Espejo limpio para push: `C:\LumenRouter\scratch\tmp_mch_repo` (sin .db, .env, backups).
- Marcar `[x]` solo con evidencia fresca (test real + conteos de producción antes/después).

## Estado de producción (verificado al inicio)

- ventas 1991 · sesiones 8 · gastos 2 · divisas 1 · usuarios 1

## Módulo 1 — Caja y Sesiones (PR #1, rama `entrega/01-caja-p0`)

- [x] Auditoría inicial de caja con datos reales (`hallazgos_cash_verificados.md`)
- [x] P0 gasto mixto con porciones negativas (rechazo 400)
- [x] P0 remanente explícito y cuadre (salario + entrega + remanente = efectivo)
- [x] P1 persistencia `cash_delivered` = `rounded_cash`
- [x] P0-01 acotar redondeo al efectivo real (commit 7b7532d, caso 60)
- [x] Leer veredicto de ChatGPT sobre 7b7532d en EgoLite (P0-01 aprobado; merge NO autorizado; 8 condiciones)
- [x] Restaurar `README.md` (el PR lo eliminó; ChatGPT lo exige)
- [x] Regla de redondeo en entrega física: ChatGPT aceptó conservarlo acotado al efectivo; decisión final del dueño anotada abajo
- [x] Bloquear monto arbitrario en `POST /api/wages/request` (tope = wage_amount, redondeo a centenas, 400 si excede)
- [x] Validación monetaria en cierre y compra de divisas (no finitos, negativos, malformados → 400 antes de escribir)
- [x] Efectivo negativo: el cierre ordinario responde 409; con `register_deficit: true` queda el déficit en notas y arqueo
- [x] Atomicidad: liquidación de salario + asiento de entrega + UPDATE de sesión en una sola transacción
- [x] Arqueo centralizado: `computeSessionCash()` usado por available-cash, metrics, close, send-for-review y currency-purchase
- [x] Ledger: mes 1-12 validado, etiquetas `all`/`last_month`, `closing_balance` resta compras de divisas
- [x] Caso de prueba con salario liquidado real (venta por API + `wage_withdrawal` + `wage_payments` verificado)
- [x] Test directo de `sales_sessions` + `cash_deliveries` + `wage_payments` (portable, sin rutas absolutas)
- [x] Sandbox reproducible: `qa/sandbox_bootstrap.mjs` + `qa/run_sandbox_tests.sh` (batería verde, producción intacta)
- [x] Revisión 4 del auditor (commit f328db0): REQUEST_CHANGES 7/13 — veredicto completo guardado y troceado en tareas
- [x] P0 duplicación de deuda salarial: cada sesión impaga conserva su propio `wage_payments` pendiente y queda ligada (`wage_payment_id`), y `/api/wages/request` rechaza un segundo reclamo (caso 12)
- [x] P1 redondeo de salario: se retiró el redondeo del parche de seguridad; se usa el importe pendiente exacto (la política se decide en el módulo 3)
- [x] P0 atomicidad probada de verdad: trigger `qa_forced_rollback` fuerza el fallo y se verifica que no queda salario, ni asiento, ni cierre (caso 11)
- [x] Ledger: intervalo semiabierto (no se pierden fechas ISO del último día), ventas mixtas en el saldo inicial, devoluciones solo `approved`, fondo inicial solo de sesiones previas al período, pagos de salario filtrados por empresa, `closing_is_estimate` + `opening_anchor`
- [x] Sandbox aislado de verdad: copia con la API de backup de better-sqlite3 (WAL consistente), `/api/health` declara `sandbox`/`db_path`/`run_id`, el runner exige ese run_id y puerto libre, `--check-only` compara contra línea base persistida, sin rutas absolutas de Node
- [x] `.gitignore`: restauradas las exclusiones de `main` (respaldos/uploads/datos auxiliares) y solo se agregó `.qa_sandbox/`
- [x] Centralización total del arqueo: `circulating_cash` y el auto-cierre de medianoche ahora usan `computeSessionCash()`
- [ ] Push a rama + aprobación escrita de ChatGPT + merge de PR #1

## Módulo 2 — Divisas globales (PR #2, pendiente abrir)

- [x] Auditar `historial_divisas`, tickets de cambio ligados a sesión, saldo global único (`docs/AUDITORIA_MODULO2_DIVISAS.md`)
- [x] Verificar tasas aplicadas y efecto exacto en caja (5 USD × 400 = 2.000 MN menos de efectivo, `qa/test_divisas_auditoria.js` 14/14)
- [x] P1 corregido: borrado de compra deja ticket (`divisas_audit_log`) y se bloquea en sesión cerrada
- [ ] PR #2 + aprobación ChatGPT

## Módulo 3 — Salarios y redondeo (PR #3, pendiente)

- [x] Auditar `historial_salarios`, cortes 5%/3%, columna Diff como alerta (`docs/AUDITORIA_MODULO3_SALARIOS.md`: P0 corregido, la base era la ganancia y M&R cobraba 5%)
- [x] Redondeo estricto a centenas en cálculo persistido (servidor `wage_rules.js` + espejo `client/src/lib/wageFormula.js`, verificado 17/17)
- [x] Descuento real en caja al pagar (`source='central'` verificado en `qa/test_salario_formula.js`)
- [ ] PR #3 + aprobación ChatGPT

## Módulo 4 — Stock, Almacén, Traslados, Mermas, Devoluciones, Banquero (PR #4, pendiente)

- [x] POS bloqueado en `alm` (guard `isWarehouseInventory` en `/sessions/open` y `/api/sales`, test 23/23) y `alm_mr`
- [x] Entradas, compras, traslados `alm`→kiosco (suma/resta exacta, 26/26)
- [x] Mermas descuentan y revierten al borrar (6→5 al crear, 5→6 al borrar)
- [x] Devoluciones restauran stock y disminuyen caja (evidencia obligatoria)
- [x] Flujo banquero/custodio (fondo, entregas, devoluciones): privacidad y ciclo del fondo en `qa/test_fondo_ciclo.js` 20/20
- [ ] PR #4 + aprobación ChatGPT

## Módulo 5 — Permisos, Usuarios y Reset de Fábrica (PR #5, pendiente)

- [x] Roles Dueño/Admin/Vendedor sin escalada (23/23: vendedor bloqueado en 7 rutas, no se asciende; cubrefranco sigue como etiqueta de Nexus con 2+ sedes)
- [x] Carnet obligatorio con foto (número y foto exigidos en API y en UsersPage; no se puede borrar la foto)
- [x] Reset de fábrica en sandbox (P0 corregido: abortaba siempre por FK; ahora borra operación y fondos, preserva settings, usuarios y respaldos — 9/9)
- [ ] PR #5 + aprobación ChatGPT

## Módulo 6 — Offline multiplataforma + revisión visual E2E (PR #6, pendiente)

- [ ] PWA, Service Worker, colas offline sin duplicados
- [ ] Recorrido visual de todas las páginas y botones (Dueño/Admin/Vendedor) con capturas
- [ ] PR #6 + aprobación ChatGPT

## Dudas de negocio abiertas (no bloqueantes)

- Redondeo en entrega física kiosco→caja: Yoe pidió centenas (±100) en precios masivos y salarios; ChatGPT sostiene que la entrega física no debe redondearse (genera descuadre si el efectivo no alcanza). Supuesto seguro aplicado hasta acuerdo: el redondeo se acota al efectivo disponible y el remanente absorbe la diferencia; el redondeo "duro" queda solo en salarios.
