/**
 * SALARIO DEL VENDEDOR — fórmula oficial del Excel "Control Septiembre 2026" (§15).
 *
 *   salario = ventas del corte × margen de ganancia × (5% MCH / 3% M&R)
 *
 * - "Ventas del corte" = efectivo + transferencias del punto de venta (no solo la ganancia).
 * - "Margen" (columna E403 MCH / R415 M&R) = (Rentabilidad − 1) / Rentabilidad:
 *   MCH 1 − 1/3.3 = 0.696969697 · M&R 1 − 1/1.65 = 0.39.
 * - Redondeo a centenas: el salario persistido se lleva a la centena más cercana.
 *
 * Antes el CRM pagaba 5% de la GANANCIA (ventas − costo) en ambas empresas: ni la base ni
 * la tasa eran las del Excel, y M&R cobraba como MCH. Las tasas y el margen se pueden
 * ajustar por configuración (`WAGE_RATE_*`, `WAGE_FACTOR_*`) sin tocar código.
 */
const SCHEMA_VERSION = 'P1_WAGE_RULES_001';

const DEFAULTS = {
    MCH: { rate: 0.05, factor: 0.696969697 },
    'M&R': { rate: 0.03, factor: 0.39 }
};

const normalizeBusiness = (business) => {
    const key = String(business || '')
        .toUpperCase()
        .replace(/[^A-Z]/g, '');
    return key === 'MR' || key === 'MYR' ? 'M&R' : 'MCH';
};

const roundToHundreds = (value) => {
    const n = Number(value) || 0;
    return Math.round(n / 100) * 100;
};

function readSetting(db, key) {
    try {
        const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
        if (!row) return null;
        const n = Number(row.value);
        return Number.isFinite(n) && n > 0 ? n : null;
    } catch (_) {
        return null;
    }
}

function wageConfig(db, business) {
    const b = normalizeBusiness(business);
    const defaults = DEFAULTS[b];
    const rateKey = b === 'MCH' ? 'WAGE_RATE_MCH' : 'WAGE_RATE_MR';
    const factorKey = b === 'MCH' ? 'WAGE_FACTOR_MCH' : 'WAGE_FACTOR_MR';
    return {
        business: b,
        rate: readSetting(db, rateKey) ?? defaults.rate,
        factor: readSetting(db, factorKey) ?? defaults.factor
    };
}

/**
 * @returns {{ business:string, rate:number, factor:number, salesTotal:number, raw:number, wage:number }}
 */
function computeWage(db, { business, salesTotal }) {
    const cfg = wageConfig(db, business);
    const sales = Number(salesTotal) || 0;
    const raw = Math.round(sales * cfg.factor * cfg.rate * 100) / 100;
    return {
        business: cfg.business,
        rate: cfg.rate,
        factor: cfg.factor,
        salesTotal: sales,
        raw,
        wage: sales > 0 ? roundToHundreds(raw) : 0
    };
}

module.exports = { computeWage, wageConfig, roundToHundreds, normalizeBusiness, SCHEMA_VERSION };
