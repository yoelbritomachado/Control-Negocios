/**
 * DIVISAS — bitácora de auditoría (regla: las divisas son un ticket de auditoría).
 *
 * Cada compra de divisas descuenta efectivo del kiosco y suma a la bolsa global de la banca.
 * Borrar una fila de `currency_purchases` sin dejar rastro permite alterar caja y banca de un
 * día ya cerrado. Esta bitácora guarda el ticket completo antes de aplicar el cambio y bloquea
 * el borrado de compras pertenecientes a sesiones cerradas.
 */
const SCHEMA_VERSION = 'P1_DIVISAS_AUDIT_001';

function ensureDivisasAuditSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS divisas_audit_log (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            action          TEXT NOT NULL,
            purchase_id     INTEGER,
            session_id      INTEGER,
            session_status  TEXT,
            payload         TEXT NOT NULL,
            actor_user_id   INTEGER,
            actor_role      TEXT,
            reason          TEXT,
            created_at      TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_divisas_audit_created ON divisas_audit_log(created_at);
        CREATE INDEX IF NOT EXISTS idx_divisas_audit_purchase ON divisas_audit_log(purchase_id);
    `);
    return SCHEMA_VERSION;
}

/** Guarda el ticket completo de la compra antes de cualquier cambio destructivo. */
function recordDivisasAudit(db, { action, purchase, sessionStatus, actor, reason }) {
    try {
        const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
            .toISOString().replace('T', ' ').slice(0, 19);
        db.prepare(`
            INSERT INTO divisas_audit_log
                (action, purchase_id, session_id, session_status, payload, actor_user_id, actor_role, reason, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            String(action || 'unknown'),
            purchase?.id ?? null,
            purchase?.session_id ?? null,
            sessionStatus || null,
            JSON.stringify(purchase || {}),
            actor?.id ?? null,
            actor?.role ?? null,
            (reason && String(reason).trim()) || null,
            now
        );
        return true;
    } catch (e) {
        console.warn('recordDivisasAudit:', e.message);
        return false;
    }
}

module.exports = { ensureDivisasAuditSchema, recordDivisasAudit, SCHEMA_VERSION };
