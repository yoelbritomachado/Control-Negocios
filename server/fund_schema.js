'use strict';
/**
 * Esquema del ciclo de FONDO DE VENDEDORA (reglas §18, §25 de REGLAS_DE_NEGOCIO.md).
 * Idempotente: se puede ejecutar en cada arranque.
 *
 * Modelo: el fondo NO es un saldo que se escribe; es una posición con cuatro datos
 * separados (custodia física, disponibilidad, responsabilidad, responsabilidad económica)
 * y una bitácora de eventos que es la única fuente de verdad.
 */

const SCHEMA_VERSION = 'P1_FUND_001';

const DDL = `
CREATE TABLE IF NOT EXISTS seller_funds (
    id                  TEXT PRIMARY KEY,
    company_id          INTEGER,
    inventory_id        TEXT NOT NULL,
    business            TEXT,
    origin_session_id   INTEGER,
    origin_user_id      INTEGER NOT NULL,
    amount_total        REAL NOT NULL DEFAULT 0,
    currency            TEXT NOT NULL DEFAULT 'CUP',
    -- Custodia física: quién tiene el dinero en la mano
    custodian_user_id   INTEGER,
    -- Disponibilidad: la vendedora actual puede o no usar el fondo
    available            INTEGER NOT NULL DEFAULT 0,
    -- Responsabilidad: quién responde si falta
    responsible_user_id INTEGER,
    -- Responsabilidad económica: quién lo paga si se declara perdido
    payer_user_id       INTEGER,
    payer_role          TEXT,
    receiving_session_id INTEGER,
    receiving_user_id   INTEGER,
    status              TEXT NOT NULL,
    version             INTEGER NOT NULL DEFAULT 1,
    note                TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_seller_funds_inv_status ON seller_funds(inventory_id, status);
CREATE INDEX IF NOT EXISTS idx_seller_funds_origin ON seller_funds(origin_session_id);

-- Desglose por negocio (MCH / M&R): la caja va junta, la contabilidad separada (§23)
CREATE TABLE IF NOT EXISTS seller_fund_parts (
    id          TEXT PRIMARY KEY,
    fund_id     TEXT NOT NULL,
    business    TEXT NOT NULL,
    currency    TEXT NOT NULL DEFAULT 'CUP',
    amount      REAL NOT NULL DEFAULT 0,
    UNIQUE(fund_id, business, currency)
);

-- Bitácora: única fuente de verdad. Cada evento es idempotente por event_id.
CREATE TABLE IF NOT EXISTS seller_fund_events (
    event_id        TEXT PRIMARY KEY,
    fund_id         TEXT NOT NULL,
    event_type      TEXT NOT NULL,
    from_status     TEXT,
    to_status       TEXT,
    actor_user_id   INTEGER,
    actor_role      TEXT,
    device_id       TEXT,
    session_id      INTEGER,
    decision_code   TEXT,
    reason          TEXT,
    payload         TEXT,
    occurred_at     TEXT,
    received_at     TEXT NOT NULL,
    applied_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_fund_events_fund ON seller_fund_events(fund_id, received_at);

-- Declaración de pérdida: la propone la administradora, la acepta el DUEÑO (§25.1/25.2)
CREATE TABLE IF NOT EXISTS seller_fund_losses (
    id              TEXT PRIMARY KEY,
    fund_id         TEXT NOT NULL UNIQUE,
    amount_total    REAL NOT NULL DEFAULT 0,
    currency        TEXT NOT NULL DEFAULT 'CUP',
    status          TEXT NOT NULL,              -- PROPOSED | ACCEPTED | REJECTED | REPLACED
    reason          TEXT,
    proposed_by     INTEGER,
    proposed_at     TEXT,
    accepted_by     INTEGER,
    accepted_at     TEXT,
    rejected_by     INTEGER,
    rejected_at     TEXT,
    payer_user_id   INTEGER,
    payer_role      TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- Reposición: el descuento del salario que devuelve el dinero al efectivo del negocio
CREATE TABLE IF NOT EXISTS seller_fund_recoveries (
    id              TEXT PRIMARY KEY,
    loss_id         TEXT NOT NULL,
    wage_payment_id INTEGER,
    user_id         INTEGER NOT NULL,
    amount          REAL NOT NULL DEFAULT 0,
    currency        TEXT NOT NULL DEFAULT 'CUP',
    created_at      TEXT NOT NULL,
    UNIQUE(loss_id, wage_payment_id)
);
`;

function ensureFundSchema(db) {
    db.exec(DDL);
    return { schema: SCHEMA_VERSION };
}

module.exports = { ensureFundSchema, SCHEMA_VERSION };
