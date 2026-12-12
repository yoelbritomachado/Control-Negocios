/**
 * Espejo del salario del vendedor en el cliente (debe coincidir con server/wage_rules.js).
 * salario = ventas del corte × margen × (5% MCH / 3% M&R), redondeado a centenas.
 */
export const WAGE_DEFAULTS = {
    MCH: { rate: 0.05, factor: 0.696969697 },
    'M&R': { rate: 0.03, factor: 0.39 }
};

export const normalizeWageBusiness = (business) => {
    const key = String(business || '').toUpperCase().replace(/[^A-Z]/g, '');
    return key === 'MR' || key === 'MYR' ? 'M&R' : 'MCH';
};

export const roundToHundreds = (value) => Math.round((Number(value) || 0) / 100) * 100;

/** Empresa de una sede, igual que businessOfInventory en el servidor. */
export const businessOfInventoryClient = (inventoryId) => {
    const key = String(inventoryId || '').toLowerCase();
    return key.startsWith('mr') ? 'M&R' : 'MCH';
};

export function computeWageLocal({ business, inventoryId, salesTotal }) {
    const biz = normalizeWageBusiness(business || businessOfInventoryClient(inventoryId));
    const cfg = WAGE_DEFAULTS[biz];
    const sales = Number(salesTotal) || 0;
    if (sales <= 0) return 0;
    return roundToHundreds(sales * cfg.factor * cfg.rate);
}
