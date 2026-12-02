// =====================================================================
// PUENTE NEXUS → EMPRESA REAL (A determinista — Yoe 14/09/2026)
// Regla: crear un nodo "empresa" en el Nexus DEBE crear la empresa real
// en `companies` + su negocio propio (nombre normalizado a mayúsculas)
// en BUSINESS_VALUES, para que el selector la muestre y sus datos
// (ventas, salarios, cierres) queden separados por empresa.
// Idempotente y retrocompatible: MCH y M&R siguen funcionando igual.
// =====================================================================
const path = require('path');
const Database = require('better-sqlite3');

// FASE 4 (2026-09-26): resolver la DB igual que index.js (DB_PATH primero).
// Antes la ruta era fija a inventory.db junto al codigo: el laboratorio
// escribia en PRODUCCION al crear nodos empresa (incidente D1, fase3c).
const dbPath = process.env.DB_PATH
    ? process.env.DB_PATH
    : process.env.RAILWAY_VOLUME_MOUNT_PATH
    ? path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'inventory.db')
    : path.join(__dirname, 'inventory.db');
const db = new Database(dbPath);

// --- 1. BUSINESS_VALUES dinámico: se alimenta de companies + MCH base ---
// Negocio base histórico (las estadísticas viejas de "empresa sin definir")
const BASE_BUSINESS = 'MCH';
// Códigos heredados del Excel que NO se derivan de empresas nuevas
const LEGACY_BUSINESS = ['M&R'];

function normalizeBusinessCode(name) {
    // "Leo" → LEO; "Miss Chulerías" → MISS_CHULERIAS; sin acentos, alfanum + _
    return String(name || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
        .slice(0, 24) || 'EMPRESA';
}

function getAllowedBusinesses() {
    // MCH (base) + códigos legacy + un código por empresa real no-default
    const rows = db.prepare("SELECT id, name, is_default FROM companies ORDER BY is_default DESC, id ASC").all();
    const codes = new Set([BASE_BUSINESS, ...LEGACY_BUSINESS]);
    for (const c of rows) {
        if (!c.is_default) codes.add(normalizeBusinessCode(c.name));
    }
    return [...codes];
}

// --- 2. businessOfInventory: deriva negocio de la empresa dueña del inventario ---
// Antes: mapa hardcodeado {'mr1':'M&R',...}. Ahora: el inventario sabe su company_id;
// la empresa no-default obtiene su código y la default queda en MCH.
function businessOfInventoryDynamic(invId) {
    if (!invId) return BASE_BUSINESS;
    const key = String(invId);
    // Herencia histórica: sedes viejas antes de la era empresas
    const LEGACY_MAP = { 'mr1': 'M&R', 'mr2': 'M&R', 'alm_mr': 'M&R' };
    if (LEGACY_MAP[key]) return LEGACY_MAP[key];
    if (key === 'alm' || key === '1.0') return BASE_BUSINESS;
    const inv = db.prepare('SELECT company_id, business FROM inventories WHERE id = ?').get(key);
    if (inv && inv.business) return inv.business; // ya viene etiquetado
    if (inv && inv.company_id) {
        const comp = db.prepare('SELECT id, name, is_default FROM companies WHERE id = ?').get(inv.company_id);
        if (comp && !comp.is_default) return normalizeBusinessCode(comp.name);
    }
    return BASE_BUSINESS;
}

// --- 3. Hook determinista: POST nodo empresa → empresa real ---
function ensureCompanyForNode(nodeRow) {
    if (!nodeRow || nodeRow.type !== 'empresa') return null;
    // ¿Ya existe empresa real con ese nombre?
    const existing = db.prepare('SELECT * FROM companies WHERE LOWER(name) = LOWER(?)').get(nodeRow.name);
    if (existing) return existing;
    const info = db.prepare(`INSERT INTO companies (name, logo, is_default, created_at)
                             VALUES (?, NULL, 0, datetime('now'))`).run(nodeRow.name);
    return db.prepare('SELECT * FROM companies WHERE id = ?').get(info.lastInsertRowid);
}

// --- 4. Reparo retroactivo: empresas del Nexus sin fila en companies ---
function repairBacklog() {
    const orphan = db.prepare(`
        SELECT n.* FROM nexus_nodes n
        WHERE n.type = 'empresa' AND n.archived_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM companies c WHERE LOWER(c.name) = LOWER(n.name))
    `).all();
    for (const n of orphan) {
        const created = ensureCompanyForNode(n);
        // Vincular nodos hijos (almacenes/POS) a la empresa nueva vía company_id
        if (created) {
            db.prepare('UPDATE nexus_nodes SET company_id = ?, updated_at = datetime(\'now\') WHERE id = ?').run(created.id, n.id);
            db.prepare(`UPDATE nexus_nodes SET company_id = ?, updated_at = datetime('now')
                        WHERE parent_id = ? OR parent_ids LIKE ?`).run(created.id, n.id, `%"${n.id}"%`);
            console.log(`[PUENTE] Empresa "${n.name}" creada desde Nexus (nodo ${n.id}) → company_id=${created.id}`);
        }
    }
    return orphan.length;
}

// --- Ejecución directa (migración retroactiva) ---
if (require.main === module) {
    const fixed = repairBacklog();
    console.log(`[PUENTE] Retroactivo: ${fixed} empresa(s) del Nexus sin registro real → reparadas.`);
    console.log('[PUENTE] Negocios permitidos ahora:', JSON.stringify(getAllowedBusinesses()));
}

module.exports = { ensureCompanyForNode, repairBacklog, getAllowedBusinesses, normalizeBusinessCode, businessOfInventoryDynamic, BASE_BUSINESS };
