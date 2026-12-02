# FIX NEXUS DUP REAL — Nodo empresa duplicado y métricas falsas

**Fecha de aplicación:** 2026-10-14
**Última actualización:** 2026-10-14 (confirmación final del `sedes` con backend real)

---

## Resumen

Se eliminó de forma definitiva el nodo empresa duplicado **Miss Chulerías** en Nexus
Node y se corrigió el contador falso `sedes: 3`. La causa raíz **no era solo la base de
datos**: era código del backend (`syncNexusFromCRM`) que escribía `sedes: 3` de forma
fija en cada sincronización, más un endpoint de creación que generaba nodos empresa con IDs
aleatorios sin verificar si la empresa ya tenía uno.

## Causa raíz (3 fuentes)

1. **`server/index.js` (syncNexusFromCRM)** — Al inicializar/actualizar el nodo empresa usaba:
   `JSON.stringify({ sedes: 3 })` (hardcodeado). Aunque la BD se corrigiera, el siguiente
   sync volvía a escribir 3. Ahora calcula: `SELECT COUNT(*) FROM inventories WHERE company_id = 1`
   → **0** cuando no existen sedes.
2. **`POST /api/nexus/nodes`** — Permitía crear un nodo `empresa` con ID aleatorio
   (`node_${Date.now()}_...`) sin comprobar si la empresa ya tenía nodo activo. Ahora
   resuelve la empresa real (`ensureCompanyForNode`), usa un ID canónico determinista y, si
   ya existe un nodo activo para esa empresa, **lo reutiliza** (`reuse_company_node`) en vez
   de crear otra tarjeta.
3. **Selector de creación en la UI (`create_from_selector`)** — Generaba nodos empresa con
   ID aleatorio. Ahora usa el mismo ID canónico determinista y no duplica si ya existe.

> **Nota clave:** el backend se encontraba **en ejecución con el código viejo en memoria**
> (PID 50324). Por eso el valor persistía en 3 aunque se actualizara la BD: el sync del
> proceso viejo lo sobrescribía. Fue necesario reiniciar el backend con el código corregido.

## Cambios aplicados

### 1. Código — `server/index.js`
- **Métricas reales de sedes:** se reemplazó `sedes: 3` por un conteo real de `inventories`
  de la empresa (0 en este estado).
- **Consolidación en el sync:** al inicio de `syncNexusFromCRM` se agrupan los nodos
  `empresa` por `company_id`, se elige/renombra un nodo canónico determinista
  (`nexus_company_miss_chulerias` para la empresa 1, o `nexus_company_<slug>` para otras) y
  **se archivan** los alias activos extra (nunca se borran físicamente). Se registra la
  acción `archive_duplicate_fix` en `nexus_audit_log`. Es idempotente y respeta nodos
  archivados (no los resucita).
- **POST `/api/nexus/nodes`:** para `empresa`, resuelve el nodo canónico existente y, si
  existe, devuelve el existente (200, `reuse_company_node`) en lugar de insertar uno nuevo.
- **Selector `create_from_selector`:** usa ID canónico determinista; si la empresa ya está
  representada, hace `reuse_company_node`.

### 2. Base de datos de producción — `server/inventory.db`
- **Respaldo previo (byte a byte):**
  `server/backups/pre-fix-nexus-dup-20261014-170553.db`
- **Soft-delete** del duplicado `node_1791307843064_pd93oo`
  (`archived_at = '2026-10-14 17:05:53'`, `status = online` conservado) — no se borró
  físicamente, es recuperable.
- Auditoría `archive_duplicate_fix` registrada en `nexus_audit_log`.

## Evidencia de verificación (backend real + BD)

**Nodo empresa activo (único):**
| id | sedes | archived_at | is_manual |
|---|---|---|---|
| `nexus_company_miss_chulerias` | **0** | NULL | 0 |

**Nodo empresa archivado (duplicado):**
| id | archived_at | metrics |
|---|---|---|
| `node_1791307843064_pd93oo` | 2026-10-14 17:05:53 | `{"sedes":0,"empleados":0,"ingresos":0}` |

**Inventarios reales:** `COUNT(*) inventories WHERE company_id=1` → `0`.
**Nodos activos totales tras el fix (tabla completa de `type` no-archivados):**
`nexus_user_4` (dueño) y `nexus_company_miss_chulerias` (empresa). Sin nodos almacén/POS
(no existen sedes). Un único nodo de empresa activo.

**Validación con el sync real (no simulado):**
1. Se reinició el backend con el código corregido (puerto 3002, proceso `index.js`,
   Node v24.16.0).
2. Login de dueño (deviceId confiado) → JWT.
3. `GET /api/nexus/nodes` (dispara `syncNexusFromCRM`) → respuesta real:
   `EMPRESA -> nexus_company_miss_chulerias | metrics: {'sedes': 0}` y **1 solo nodo empresa**.

## Archivos modificados

- `D:\mch_crm_full\server\index.js`
- `D:\mch_crm_full\server\inventory.db` (soft-delete + auditoría)
- `D:\mch_crm_full\server\backups\pre-fix-nexus-dup-20261014-170553.db` (respaldo, no se toca)

## Reversibilidad

- El duplicado **no fue borrado**: `UPDATE` de `archived_at`. Para restaurarlo, basta
  `UPDATE nexus_nodes SET archived_at=NULL WHERE id='node_1791307843064_pd93oo'`.
- El respaldo `pre-fix-nexus-dup-20261014-170553.db` permite volver al estado exacto previo.
- El código es idempotente: si hubiera más alias en el futuro, se archivan en el próximo sync
  sin duplicar. La tabla `nexus_audit_log` guarda cada acción `archive_duplicate_fix`.
