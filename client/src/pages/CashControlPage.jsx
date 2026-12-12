import React, { useState, useEffect, useCallback, useRef } from 'react';
import api from '../api';
import { LineChart, Line, ResponsiveContainer } from 'recharts';
import { useRole } from '../hooks/useRole';
import {
    Wallet, TrendingUp, TrendingDown, RefreshCw, Loader2, Calendar,
    ArrowDownToLine, ArrowUpFromLine, Repeat, CircleDollarSign,
    Info, Scale, BadgeCheck, AlertTriangle, Coins, Landmark, Receipt,
    Banknote, Send, Upload, Users, PiggyBank
} from 'lucide-react';
import CashLedger from '../components/CashLedger'; // EXCEL-11

const BUSINESS_LABELS = { MCH: 'MCH', 'M&R': 'M&R' };

// Mismo default que Sidebar (DEFAULT_COMPANY): si nunca se eligió empresa, el
// Sidebar muestra Miss Chulerías (id 1) sin persistirla en localStorage.
// Sin este fallback la página mostraba "Sin empresa válida" aunque el backend
// devolviera la empresa. El backend sigue validando el scope en cada petición.
const DEFAULT_CASH_COMPANY = { id: 1, name: 'Miss Chulerías', code: 'MCH' };
const getActiveCompany = () => {
    try {
        const raw = localStorage.getItem('mch_active_company');
        if (!raw) return { ...DEFAULT_CASH_COMPANY, id: String(DEFAULT_CASH_COMPANY.id) };
        const saved = JSON.parse(raw);
        const id = Number(saved?.id);
        return Number.isSafeInteger(id) && id > 0 ? { ...saved, id: String(id) } : null;
    } catch (_) { return null; }
};

const getCompanyBusiness = (company) => {
    const metadata = `${company?.code || ''} ${company?.name || ''}`.toUpperCase();
    if (/\bMCH\b/.test(metadata)) return 'MCH';
    if (/M\s*&\s*R|\bMR\b/.test(metadata)) return 'M&R';
    return null;
};

// Feature flag de rollout (cash-control-company-ledger, decisión Yoe 17/10/2026):
// mientras NO haya reglas de apertura/conciliación aprobadas, se ocultan los
// controles legacy de ESCRITURA (conteo físico, entregas, ingresos externos,
// salario admin, ajuste de saldo, auditoría salarios). Solo queda visible el
// ledger nuevo read-only. NO se borra código — para reactivar, flip a `true`.
const LEGACY_CASH_UI_ENABLED = false;

const fmtMoney = (v) => {
    // Redondeo a centenas (decisión Yoe 17/10/2026, consistente con su Excel).
    const n = Number(v ?? 0);
    if (Number.isNaN(n)) return '0';
    const rounded = Math.sign(n) * Math.round(Math.abs(n) / 100) * 100; // Excel: mitades alejándose de cero, también para negativos.
    return rounded.toLocaleString('es-CU', { maximumFractionDigits: 0, useGrouping: false });
};

const num = (v) => {
    const n = Number(v);
    return Number.isNaN(n) ? 0 : n;
};

const currentMonth = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};



const BAG_META = [
    { key: 'mn', label: 'MN', symbol: '$', color: 'text-emerald-400', header: 'bg-emerald-500/10', icon: Wallet },
    { key: 'usd', label: 'USD', symbol: 'USD', color: 'text-cyan-400', header: 'bg-cyan-500/10', icon: Coins },
    { key: 'eur', label: 'EUR', symbol: 'EUR', color: 'text-amber-400', header: 'bg-amber-500/10', icon: CircleDollarSign },
    { key: 'transfers', label: 'Transferencias', symbol: '$', color: 'text-blue-400', header: 'bg-blue-500/10', icon: Landmark },
];

// Defensivo: normaliza cualquier forma de bags (contrato nuevo opening/income/expenses/balance
// o legado saldo_anterior/ingresos/egresos/saldo; key 'transfers' o 'transfer') a una forma única.
const firstDef = (...vals) => vals.find(v => v !== undefined && v !== null);
const normalizeBags = (raw) => {
    const bags = raw || {};
    const out = {};
    BAG_META.forEach(({ key }) => {
        const b = bags[key] || (key === 'transfers' ? bags.transfer : null) || {};
        out[key] = {
            opening: num(firstDef(b.opening, b.saldo_anterior, 0)),
            income: num(firstDef(b.income, b.ingresos, 0)),
            expenses: num(firstDef(b.expenses, b.egresos, 0)),
            balance: num(firstDef(b.balance, b.saldo, 0)),
            detalle: b.detalle || null,
        };
    });
    return out;
};

const CURRENCY_SYMBOL = { MN: '$', USD: 'USD', EUR: 'EUR' };
const currencyFmt = (currency, amount) => `${CURRENCY_SYMBOL[currency] || '$'} ${fmtMoney(amount)}`;

export default function CashControlPage() {
    const { isAdmin, isOwner, isSeller } = useRole();
    const [company, setCompany] = useState(getActiveCompany);
    const [companyTick, setCompanyTick] = useState(0);
    const companyId = company?.id || null;
    const business = getCompanyBusiness(company);
    const [period, setPeriod] = useState(currentMonth());
    const [periodMode, setPeriodMode] = useState('month');
    const todayISO = new Date().toISOString().slice(0, 10);
    const [dateRange, setDateRange] = useState({ startDate: `${currentMonth()}-01`, endDate: todayISO });
    const applyPeriodMode = (mode) => {
        setPeriodMode(mode);
        const now = new Date(), end = new Date(now), start = new Date(now);
        if (mode === 'month') start.setDate(1);
        else if (mode === 'week') { const day = (now.getDay() + 6) % 7; start.setDate(now.getDate() - day); }
        else if (mode === 'year') { start.setMonth(0, 1); }
        setDateRange({ startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) });
    };
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [newApi, setNewApi] = useState(true);

    // Guardias de carrera al alternar mch_active_company: cada fetch captura un
    // ticket (reqSeqRef) y un AbortController; al conmutar empresa se aborta el
    // fetch previo y cualquier respuesta que llegue tarde se descarta porque su
    // ticket quedó detrás del último emitido. Sin esto, la petición ledger de la
    // empresa anterior podía resolverse después y sobrescribir los datos nuevos.
    const reqSeqRef = useRef(0);
    const controllerRef = useRef(null);
    // Ref con los parámetros vigentes (period/business) para descartar respuestas
    // de parametrizaciones que ya no son las actuales.
    const currentParamsRef = useRef({ period, business });
    const [legacyUnavailable, setLegacyUnavailable] = useState(false);

    const load = useCallback(async (silent = false) => {
        const mySeq = ++reqSeqRef.current;
        controllerRef.current?.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        const paramsSnapshot = { period, business };

        const activeCompany = getActiveCompany();
        setCompany(activeCompany);
        const targetId = activeCompany?.id || null;
        if (!targetId) {
            setData(null);
            setError(null);
            setLegacyUnavailable(false);
            setLoading(false);
            return;
        }
        if (!silent) setLoading(true);
        setError(null);
        const derivedBusiness = getCompanyBusiness(activeCompany);
        if (!derivedBusiness) {
            setLoading(false);
            setLegacyUnavailable(true);
            setData(null);
            return;
        }
        setLegacyUnavailable(false);
        if (!LEGACY_CASH_UI_ENABLED) {
            // El rollout mantiene oculta y sin consultar la ruta legacy: evita
            // traer datos antiguos cuando la pantalla solo muestra el ledger nuevo.
            setData(null);
            setLoading(false);
            return;
        }
        try {
            const params = new URLSearchParams({ period, business: derivedBusiness });
            // company_id explícito: sin metadata MCH/M&R no se corre el endpoint
            // legacy sin filtro (riesgo consolidado); con metadata se filtra igual.
            params.set('company_id', targetId);
            const res = await api.get(`/cash-control?${params.toString()}`, { timeout: 8000, signal: controller.signal });
            // Descartar si cambió la empresa o la parametrización mientras volvía.
            if (reqSeqRef.current !== mySeq || paramsSnapshot.period !== currentParamsRef.current.period
                || paramsSnapshot.business !== currentParamsRef.current.business) return;
            const hasNewContract = Array.isArray(res.data?.deliveries) || res.data?.admin_salary_opening != null;
            setData({
                ...res.data,
                period: res.data?.period ?? period,
                bags: normalizeBags(res.data?.bags),
                deliveries: Array.isArray(res.data?.deliveries) ? res.data.deliveries : [],
                external_income: Array.isArray(res.data?.external_income) ? res.data.external_income : [],
                admin_salary_opening: { amount: num(res.data?.admin_salary_opening?.amount) },
                physical_counts: Array.isArray(res.data?.physical_counts) ? res.data.physical_counts : [],
            });
            setNewApi(hasNewContract);
        } catch (e) {
            if (e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') return; // superseded, no tocar estado
            if (reqSeqRef.current !== mySeq) return;
            if (e.response?.status === 404) {
                // Endpoint nuevo aún no desplegado (backend en paralelo): UI con vacíos, sin crash
                setNewApi(false);
                setData({
                    bags: normalizeBags(null),
                    deliveries: [],
                    external_income: [],
                    admin_salary_opening: { amount: 0 },
                    physical_counts: [],
                });
            } else {
                setError(e.response?.data?.error || e.message);
            }
        } finally {
            if (reqSeqRef.current === mySeq) setLoading(false);
        }
    }, [period, business, companyId]);

    useEffect(() => { load(); }, [load]);

    // Mantener vigentes los parámetros para descartar respuestas obsoletas.
    useEffect(() => { currentParamsRef.current = { period, business }; }, [period, business]);

    // --- Salario Admin ---
    const [salaryInput, setSalaryInput] = useState('');
    const [salaryMsg, setSalaryMsg] = useState(null);
    const salaryAmount = data?.admin_salary_opening?.amount || 0;

    useEffect(() => {
        // Reflejar el valor del backend cuando cambia el bloque (sin pisar lo que está tipeando)
        setSalaryInput(num(salaryAmount) ? String(num(salaryAmount)) : '');
        setSalaryMsg(null);
    }, [salaryAmount]);

    const saveSalary = async () => {
        setSalaryMsg(null);
        try {
            if (!companyId || !business) return;
            const res = await api.put('/cash-control/admin-salary', {
                period,
                business,
                amount: num(salaryInput),
                company_id: companyId,
            });
            const rounded = num(res.data?.amount) || num(res.data?.admin_salary_opening?.amount);
            setSalaryMsg({
                ok: true,
                text: `Guardado · redondeado a centenas: $ ${fmtMoney(rounded)}`,
            });
            load(true);
        } catch (e) {
            setSalaryMsg({ ok: false, text: e.response?.data?.error || 'Error al guardar el salario admin' });
        }
    };

    // --- Entregas de efectivo (Kiosco → Caja) ---
    const [delivery, setDelivery] = useState({ currency: 'MN', amount: '', note: '' });
    const [deliveryMsg, setDeliveryMsg] = useState(null);
    const [deliverySaving, setDeliverySaving] = useState(false);

    const saveDelivery = async () => {
        if (!companyId || !business) return;
        const amount = num(delivery.amount);
        if (amount <= 0) { setDeliveryMsg({ ok: false, text: 'Ingresá un monto mayor a cero' }); return; }
        setDeliverySaving(true);
        setDeliveryMsg(null);
        try {
            await api.post('/cash-deliveries', {
                business,
                currency: delivery.currency,
                amount,
                note: delivery.note.trim(),
                company_id: companyId,
            });
            setDeliveryMsg({ ok: true, text: 'Entrega registrada' });
            setDelivery({ currency: 'MN', amount: '', note: '' });
            load(true);
        } catch (e) {
            setDeliveryMsg({ ok: false, text: e.response?.data?.error || 'Error al registrar la entrega' });
        } finally {
            setDeliverySaving(false);
        }
    };

    // --- Efectivo entregado en USA (ingreso externo) ---
    const [external, setExternal] = useState({ currency: 'USD', amount: '', description: '' });
    const [externalMsg, setExternalMsg] = useState(null);
    const [externalSaving, setExternalSaving] = useState(false);

    const saveExternal = async () => {
        if (!companyId || !business) return;
        const amount = num(external.amount);
        if (amount <= 0) { setExternalMsg({ ok: false, text: 'Ingresá un monto mayor a cero' }); return; }
        setExternalSaving(true);
        setExternalMsg(null);
        try {
            await api.post('/external-income', {
                business,
                currency: external.currency,
                amount,
                description: external.description.trim(),
                company_id: companyId,
            });
            setExternalMsg({ ok: true, text: 'Ingreso registrado' });
            setExternal({ currency: 'USD', amount: '', description: '' });
            load(true);
        } catch (e) {
            setExternalMsg({ ok: false, text: e.response?.data?.error || 'Error al registrar el ingreso' });
        } finally {
            setExternalSaving(false);
        }
    };

    // --- Auditoría de salarios (wages/diff) ---
        const [wages, setWages] = useState([]);
        const [wagesUnavailable, setWagesUnavailable] = useState(false);
        // Mismo ticket que load(): una respuesta de la empresa anterior no debe pisar
        // la de la selección actual al alternar mch_active_company.
        const wagesSeqRef = useRef(0);
        const wagesControllerRef = useRef(null);
        const loadWages = useCallback(async () => {
            const activeCompany = getActiveCompany();
            if (!activeCompany) { setWages([]); setWagesUnavailable(false); return; }
            const mySeq = ++wagesSeqRef.current;
            wagesControllerRef.current?.abort();
            const controller = new AbortController();
            wagesControllerRef.current = controller;
            try {
                const params = new URLSearchParams({ period });
                params.set('company_id', activeCompany.id);
                const res = await api.get(`/wages/diff?${params.toString()}`, { timeout: 8000, signal: controller.signal });
                if (wagesSeqRef.current !== mySeq) return;
                const rows = Array.isArray(res.data) ? res.data : (Array.isArray(res.data?.items) ? res.data.items : []);
                setWages(rows);
                setWagesUnavailable(false);
            } catch (e) {
                if (wagesSeqRef.current !== mySeq) return;
                if (e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') return;
                if (e.response?.status === 404) setWages([]);
                setWagesUnavailable(true);
            }
        }, [period, companyId]);

    useEffect(() => { loadWages(); }, [loadWages]);

    // Los eventos del Sidebar y storage refrescan también el panel de ledger.
    useEffect(() => {
        const reloadAll = (event) => {
            const next = getActiveCompany();
            setCompany(next);
            setCompanyTick(t => t + 1);
        };
        const onStorage = (event) => { if (event.key === 'mch_active_company') reloadAll(); };
        window.addEventListener('mch_company_changed', reloadAll);
        window.addEventListener('storage', onStorage);
        return () => {
            window.removeEventListener('mch_company_changed', reloadAll);
            window.removeEventListener('storage', onStorage);
        };
    }, []);

    const bags = data?.bags || normalizeBags(null);
    const mnBag = bags.mn || { opening: 0, income: 0, expenses: 0, balance: 0 };
    const scopeTitle = company?.name || 'Empresa';
    const singleBusiness = Boolean(business);

    useEffect(() => {
        if (!newApi && data) {
            setError(null);
        }
    }, [newApi, data]);

    return (
        <div className="max-w-7xl mx-auto space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold flex items-center gap-2">
                        <Wallet className="w-6 h-6 text-cyan-400" /> Control de Efectivo
                    </h1>
                    <p className="text-sm text-slate-400 mt-1">
                        {scopeTitle} · período {period}
                        {newApi ? ' · contrato híbrido' : ' · backend híbrido aún no disponible (vista con vacíos)'}
                    </p>
                </div>
                <button
                    onClick={() => load()}
                    className="btn-secondary flex items-center gap-2 self-start"
                    title="Actualizar"
                >
                    <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Actualizar
                </button>
            </div>

            {/* Contexto único: empresa activa del Sidebar */}
            <div className="glass-card p-4 space-y-3">
                <p className="text-sm text-slate-300">Empresa activa: <b>{company?.name || 'Sin empresa válida'}</b></p>
                <div className="flex flex-wrap items-center gap-3">
                    <div>
                        <label className="text-xs text-slate-400 block mb-1">Período</label>
                        <select value={periodMode} onChange={e => applyPeriodMode(e.target.value)} className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                            <option value="month">Mensual</option><option value="week">Semanal</option><option value="year">Anual</option><option value="custom">Personalizado</option>
                        </select>
                    </div>
                    <div>
                        <label className="text-xs text-slate-400 block mb-1">Fecha inicial</label>
                        <input type="date" value={dateRange.startDate} onChange={e => { setPeriodMode('custom'); setDateRange(r => ({ ...r, startDate: e.target.value })); }} className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div>
                        <label className="text-xs text-slate-400 block mb-1">Fecha final</label>
                        <input type="date" value={dateRange.endDate} onChange={e => { setPeriodMode('custom'); setDateRange(r => ({ ...r, endDate: e.target.value })); }} className="bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                    </div>
                    {!companyId && <p className="text-sm text-amber-300">Seleccioná una empresa válida</p>}
                    {!newApi && (
                        <p className="text-xs text-amber-400/90 mt-4">
                            ⚠ Los endpoints híbridos no responden aún (404). Esta vista muestra vacíos; refrescá cuando el backend termine.
                        </p>
                    )}
                </div>
            </div>

            {(!companyId || isSeller) && (
                <div className="glass-card p-5 text-amber-300">
                    {!companyId ? 'Seleccioná una empresa válida' : isSeller ? 'Solo podés iniciar una solicitud desde tu sesión.' : 'El ledger nuevo aún no está habilitado para usuarios vendedores.'}
                </div>
            )}
            {legacyUnavailable && companyId && (
                <div className="glass-card p-5 text-amber-300" role="status">
                    El flujo legacy no está disponible para esta empresa. El <b>ledger nuevo por empresa</b> se muestra arriba.
                </div>
            )}
            {companyId && !isSeller && <CashCompanyLedger companyId={companyId} isOwner={isOwner} isAdmin={isAdmin} period={period} dateRange={dateRange} companyTick={companyTick} />}

            {loading && !data ? (
                <div className="flex items-center justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-cyan-400" /></div>
            ) : error ? (
                <div className="glass-card p-8 text-center text-rose-400"><Info className="w-8 h-8 mx-auto mb-2" /> {error}</div>
            ) : legacyUnavailable ? (
                <div className="text-sm text-slate-500">{LEGACY_CASH_UI_ENABLED
                    ? 'El resto del control de efectivo (bolsas legacy, entregas e ingresos) requiere que la empresa tenga metadata MCH o M&R.'
                    : 'El control de efectivo legacy está oculto durante el rollout. Solo se muestra el ledger nuevo por empresa.'}</div>
            ) : !LEGACY_CASH_UI_ENABLED ? (
                <div className="text-sm text-slate-500">El resumen, el historial y los formularios del sistema anterior están ocultos durante el rollout. Solo se muestra el ledger nuevo por empresa.</div>
            ) : data && business ? (
                <>

                    {/* EXCEL-11: historial cronológico del período (solo lectura) */}
                    <CashLedger scope={business} period={period} companyTick={companyTick} />
                    {/* Resumen: bolsa MN (la columna principal del bloque) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <SummaryCard title="Saldo Mes Anterior" value={`$ ${fmtMoney(mnBag.opening)}`}
                            sub="Apertura heredada del mes previo" icon={ArrowDownToLine} color="text-slate-300"
                            bg="from-slate-500/10 to-slate-600/5 border-slate-500/20" />
                        <SummaryCard title="+ Ingresos" value={`$ ${fmtMoney(mnBag.income)}`}
                            sub="Bolsa MN: ventas + inyecciones + ingresos externos" icon={TrendingUp} color="text-emerald-400"
                            bg="from-emerald-500/10 to-emerald-600/5 border-emerald-500/20" />
                        <SummaryCard title="− Egresos" value={`$ ${fmtMoney(mnBag.expenses)}`}
                            sub="Bolsa MN: gastos · incluye salario admin" icon={TrendingDown} color="text-rose-400"
                            bg="from-rose-500/10 to-rose-600/5 border-rose-500/20" />
                        <SummaryCard title="= Saldo del Mes" value={`$ ${fmtMoney(mnBag.balance)}`}
                            sub="Saldo final bolsa MN" icon={Wallet} color="text-cyan-400"
                            bg="from-cyan-500/10 to-cyan-600/5 border-cyan-500/20" />
                    </div>

                    {LEGACY_CASH_UI_ENABLED && (<>
                    {/* Control definitivo: 4 bolsas + conteo físico */}
                    <DefinitiveControl data={data} bags={bags} scope={business} period={period} companyId={companyId}
                        isAdmin={isAdmin} onCountSaved={load} salaryAmount={salaryAmount} companyTick={companyTick} />

                    {/* Entregas de efectivo + Efectivo en USA (lado a lado en pantallas anchas) */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <DeliveriesCard scope={business} singleBusiness={singleBusiness}
                            delivery={delivery} setDelivery={setDelivery}
                            deliverySaving={deliverySaving} deliveryMsg={deliveryMsg}
                            onSave={saveDelivery} deliveries={data.deliveries} />

                        <ExternalIncomeCard scope={business} singleBusiness={singleBusiness}
                            external={external} setExternal={setExternal}
                            externalSaving={externalSaving} externalMsg={externalMsg}
                            onSave={saveExternal} items={data.external_income} />
                    </div>

                    {/* Salario admin + Auditoría salarios */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <AdminSalaryCard scopeTitle={scopeTitle} isAdmin={isAdmin}
                            value={salaryInput} setValue={setSalaryInput}
                            salaryMsg={salaryMsg} savingMsg={false}
                            onSave={saveSalary} salaryAmount={salaryAmount} />

                        <WagesAuditCard wages={wages} period={period} wagesUnavailable={wagesUnavailable} />
                    </div>
                    </>)}
                </>
            ) : null}
        </div>
    );
}

function CashCompanyLedger({ companyId, isOwner, isAdmin, period, dateRange, companyTick }) {
    // Los dos fondos se consultan siempre, en orden operativo. Administración
    // conserva permisos de escritura únicamente sobre su propio fondo.
    const custodias = ['admin_fund', 'owner_treasury'];
    const operableCustodias = isOwner ? custodias : ['admin_fund'];
    const labels = { owner_treasury: 'Tesorería del dueño', admin_fund: 'Fondo administración' };
    const currencies = ['MN', 'USD', 'EUR', 'MXN', 'TRANSFER'];
    const [trendCurrencies, setTrendCurrencies] = useState({ owner_treasury: 'MN', admin_fund: 'MN' });
    const [state, setState] = useState({ loading: true, error: null, summaries: {} });
    const [form, setForm] = useState({ kind: 'income', custody: 'admin_fund', currency: 'MN', amount: '', reason: '', sourceOwner: '', sourceAdmin: '', sourceCurrency: 'MN', targetCustody: 'admin_fund', targetCurrency: 'USD', targetAmount: '', manualRate: '' });
    const [counts, setCounts] = useState({ owner_treasury: {}, admin_fund: {} });
    const [message, setMessage] = useState(null);
    const [saving, setSaving] = useState(false);
    const [adjustmentOpen, setAdjustmentOpen] = useState(false);
    const [adjustment, setAdjustment] = useState({ custody: 'owner_treasury', currency: 'USD', amount: '', date: new Date().toISOString().slice(0,10), reason: '' });
    const reqRef = useRef(0);
    const inputClass = 'mt-1 w-full bg-secondary/50 border border-border rounded px-2 py-2 text-sm';

    const load = useCallback(async () => {
        const ticket = ++reqRef.current;
        setState(prev => ({ ...prev, loading: true, error: null }));
        try {
            const results = await Promise.all(custodias.map(custody => api.get('/cash-company/v1/period-summary', { params: { companyId, custody, startDate: dateRange.startDate, endDate: dateRange.endDate, trendCurrency: trendCurrencies[custody] || 'MN' } }).then(r => [custody, r.data])));
            if (ticket === reqRef.current) setState({ loading: false, error: null, summaries: Object.fromEntries(results) });
        } catch (error) {
            if (ticket === reqRef.current) setState({ loading: false, summaries: {}, error: error.response?.data?.error || 'No se pudo cargar el control de efectivo.' });
        }
    }, [companyId, dateRange.startDate, dateRange.endDate, isOwner, trendCurrencies]);
    useEffect(() => { load(); }, [load, companyTick]);
    const movementKey = () => `cash-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const effectiveAt = () => `${dateRange.endDate}T12:00:00.000Z`;
    const money = value => Number(value || 0).toLocaleString('es-419', { maximumFractionDigits: 2, useGrouping: false });

    const saveOperation = async () => {
        if (!form.reason.trim()) return setMessage({ ok: false, text: 'Escribí el concepto del movimiento.' });
        let body;
        if (form.kind === 'income') {
            const amount = Number(form.amount);
            if (!Number.isFinite(amount) || amount <= 0) return setMessage({ ok: false, text: 'El ingreso debe ser mayor que cero.' });
            body = { companyId, kind: 'income', custody: form.custody, currency: form.currency, amount, category: 'income_extra', reason: form.reason.trim(), effectiveAt: effectiveAt(), idempotencyKey: movementKey() };
        } else {
            const sources = [];
            const owner = Number(form.sourceOwner), admin = Number(form.sourceAdmin);
            if (Number.isFinite(owner) && owner > 0) sources.push({ custody: 'owner_treasury', currency: form.sourceCurrency, amount: owner });
            if (Number.isFinite(admin) && admin > 0) sources.push({ custody: 'admin_fund', currency: form.sourceCurrency, amount: admin });
            if (!sources.length) return setMessage({ ok: false, text: 'Indica cuánto sale de cada fondo.' });
            body = { companyId, kind: form.kind, sources, category: form.kind === 'expense' ? 'expense' : 'fx_purchase', reason: form.reason.trim(), effectiveAt: effectiveAt(), idempotencyKey: movementKey() };
            if (form.kind === 'fx_purchase') Object.assign(body, { targetCustody: form.targetCustody, targetCurrency: form.targetCurrency, targetAmount: Number(form.targetAmount), manualRate: Number(form.manualRate) || null });
        }
        setSaving(true); setMessage(null);
        try {
            await api.post('/cash-company/v1/operations', body);
            setMessage({ ok: true, text: 'Movimiento registrado.' });
            setForm(prev => ({ ...prev, amount: '', reason: '', sourceOwner: '', sourceAdmin: '', targetAmount: '', manualRate: '' }));
            await load();
        } catch (error) { setMessage({ ok: false, text: error.response?.data?.error || 'No se pudo guardar el movimiento.' }); }
        finally { setSaving(false); }
    };
    const submitAdjustment = async () => {
        if (!adjustment.amount || Number(adjustment.amount) < 0 || !adjustment.reason.trim()) return setMessage({ ok: false, text: 'Indica saldo real y motivo del ajuste.' });
        setSaving(true); setMessage(null);
        try {
            await api.post('/cash-company/v1/adjustments', { companyId, custody: adjustment.custody, currency: adjustment.currency, amount: Number(adjustment.amount), effectiveAt: `${adjustment.date}T23:59:59.000Z`, reason: adjustment.reason.trim(), idempotencyKey: movementKey() });
            setMessage({ ok: true, text: 'Ajuste registrado en el historial.' }); setAdjustmentOpen(false); await load();
        } catch (error) { setMessage({ ok: false, text: error.response?.data?.error || 'No se pudo registrar el ajuste.' }); }
        finally { setSaving(false); }
    };
    const saveCount = async (custody) => {
        const summary = state.summaries[custody], current = counts[custody] || {}, payload = {};
        for (const row of summary?.balances || []) {
            const value = Number(current[row.currency]);
            if (!Number.isFinite(value) || value < 0) return setMessage({ ok: false, text: `Escribe el conteo real de ${row.currency}.` });
            payload[row.currency] = value;
        }
        setSaving(true); setMessage(null);
        try { await api.post('/cash-company/v1/reconciliations', { companyId, custody, startDate: dateRange.startDate, endDate: dateRange.endDate, counts: payload }); setMessage({ ok: true, text: `Conteo de ${labels[custody]} guardado.` }); await load(); }
        catch (error) { setMessage({ ok: false, text: error.response?.data?.error || 'No se pudo guardar el conteo.' }); }
        finally { setSaving(false); }
    };
    const sourceFields = <>
        <label className="text-xs text-slate-400">Sale de tesorería<input type="number" min="0" value={form.sourceOwner} disabled={!isOwner} onChange={e => setForm(p => ({ ...p, sourceOwner: e.target.value }))} className={`${inputClass} disabled:opacity-40`} /></label>
        <label className="text-xs text-slate-400">Sale de administración<input type="number" min="0" value={form.sourceAdmin} onChange={e => setForm(p => ({ ...p, sourceAdmin: e.target.value }))} className={inputClass} /></label>
        <label className="text-xs text-slate-400">Moneda que sale<select value={form.sourceCurrency} onChange={e => setForm(p => ({ ...p, sourceCurrency: e.target.value }))} className={inputClass}>{currencies.map(c => <option key={c}>{c}</option>)}</select></label>
    </>;
    return <section className="glass-card p-5 space-y-5">
        <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Control de efectivo por período</h2><p className="text-xs text-slate-400 mt-1">{dateRange.startDate} — {dateRange.endDate} · Saldo inicial + ingresos − egresos = saldo esperado.</p></div>{isOwner && <button onClick={() => setAdjustmentOpen(true)} className="shrink-0 rounded border border-amber-500/50 px-3 py-2 text-sm">Ajustar saldo</button>}</div>
        <div className="space-y-4">{custodias.map(custody => {
            const summary = state.summaries[custody];
            return <div key={custody} className="rounded-xl border border-white/10 p-4 space-y-3"><div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold">{labels[custody]}</h3><span className="text-[10px] text-slate-500">Actividad reciente</span></div><div className="w-40 h-12 shrink-0" aria-label={`Actividad reciente ${labels[custody]}`}><select aria-label={`Moneda del gráfico ${labels[custody]}`} value={trendCurrencies[custody] || 'MN'} onChange={e=>setTrendCurrencies(prev=>({...prev,[custody]:e.target.value}))} className="mb-1 w-full rounded border border-border bg-secondary px-1 py-0.5 text-[10px]">{currencies.map(c=><option key={c}>{c}</option>)}</select><ResponsiveContainer width="100%" height="72%"><LineChart data={summary?.trend || []}><Line type="monotone" dataKey="balance" stroke="#38bdf8" strokeWidth={2} dot={false} isAnimationActive={false}/></LineChart></ResponsiveContainer></div></div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="text-xs text-slate-400 border-b border-white/10"><tr><th className="text-left py-2">Bolsa</th><th className="text-right">Saldo inicial</th><th className="text-right text-emerald-300">Ingresos</th><th className="text-right text-rose-300">Egresos</th><th className="text-right">Debe tener</th><th className="text-right">Conteo real</th><th className="text-right">Diferencia</th></tr></thead><tbody>{(summary?.balances || []).map(row => {
                const rec = row.reconciliation, draft = counts[custody]?.[row.currency], actual = draft === undefined || draft === '' ? rec?.countedAmount : Number(draft), diff = Number.isFinite(actual) ? actual - row.expectedBalance : rec?.difference;
                return <tr key={row.currency} className="border-b border-white/5"><td className="py-3 font-semibold">{row.currency}</td><td className="text-right font-mono">{money(row.openingBalance)}</td><td className="text-right font-mono text-emerald-300">+{money(row.income)}</td><td className="text-right font-mono text-rose-300">−{money(row.expenses)}</td><td className="text-right font-mono font-bold">{money(row.expectedBalance)}</td><td className="text-right"><input aria-label={`Conteo real ${labels[custody]} ${row.currency}`} type="number" min="0" step="0.01" disabled={!isOwner && custody === 'owner_treasury'} value={draft ?? rec?.countedAmount ?? ''} onChange={e => setCounts(prev => ({ ...prev, [custody]: { ...(prev[custody] || {}), [row.currency]: e.target.value } }))} className="w-28 bg-secondary/50 border border-border rounded px-2 py-1 text-right font-mono disabled:opacity-50" /></td><td className={`text-right font-mono ${Number(diff) === 0 ? 'text-emerald-300' : Number(diff) > 0 ? 'text-cyan-300' : 'text-rose-300'}`}>{Number.isFinite(diff) ? `${diff > 0 ? '+' : ''}${money(diff)}` : '—'}</td></tr>;
            })}</tbody></table></div>
            {(summary?.recentTransactions || []).length === 0 ? <p className="text-xs text-slate-500">Todavía no hay transacciones registradas.</p> : <div className="space-y-1.5">{summary.recentTransactions.slice(0, 8).map((tx, i) => <div key={`${tx.id}-${tx.currency}-${i}`} className="flex items-center justify-between gap-3 border-b border-white/5 py-1.5"><div className="min-w-0"><div className="truncate text-xs">{tx.reason || 'Movimiento'}{tx.type === 'custody_transfer' && <span className="ml-1 text-slate-500">· transferencia</span>}</div><div className="text-[10px] text-slate-500">{tx.effectiveAt?.slice(0,10)} · {tx.currency}</div></div><span className={`shrink-0 font-mono text-xs font-semibold ${Number(tx.amount) < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>{Number(tx.amount) < 0 ? '−' : '+'}{money(Math.abs(Number(tx.amount)))}</span></div>)}</div>}
            {(summary?.operations || []).length > 0 && <details className="text-xs"><summary className="cursor-pointer text-slate-300">Ver historial del período ({summary.operations.length})</summary><div className="mt-2 space-y-1">{summary.operations.map((op, i) => <div key={`${op.id || i}-${op.currency}`} className="flex justify-between gap-3 border-t border-white/5 py-1"><span>{op.effectiveAt?.slice(0, 10)} · {op.reason}</span><span className={Number(op.amount) < 0 ? 'text-rose-300' : 'text-emerald-300'}>{op.currency} {Number(op.amount) < 0 ? '−' : '+'}{money(Math.abs(op.amount))}</span></div>)}</div></details>}
            </div>;
        })}</div>
        {adjustmentOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"><div className="w-full max-w-lg rounded-xl border border-border bg-card p-5"><h3 className="text-lg font-semibold">Ajustar saldo (solo dueño)</h3><p className="mt-1 text-sm text-muted-foreground">Se guardará el saldo real y el motivo en el historial; las fechas posteriores partirán de este valor.</p><div className="mt-4 grid grid-cols-2 gap-3"><label className="text-sm">Fondo<select value={adjustment.custody} onChange={e=>setAdjustment(v=>({...v,custody:e.target.value}))} className={inputClass}><option value="owner_treasury">Tesorería del dueño</option><option value="admin_fund">Fondo administración</option></select></label><label className="text-sm">Moneda<select value={adjustment.currency} onChange={e=>setAdjustment(v=>({...v,currency:e.target.value}))} className={inputClass}>{currencies.map(c=><option key={c}>{c}</option>)}</select></label><label className="text-sm">Saldo real<input type="number" min="0" value={adjustment.amount} onChange={e=>setAdjustment(v=>({...v,amount:e.target.value}))} className={inputClass}/></label><label className="text-sm">Fecha efectiva<input type="date" value={adjustment.date} onChange={e=>setAdjustment(v=>({...v,date:e.target.value}))} className={inputClass}/></label></div><label className="mt-3 block text-sm">Motivo<textarea value={adjustment.reason} onChange={e=>setAdjustment(v=>({...v,reason:e.target.value}))} className={inputClass}/></label><div className="mt-4 flex justify-end gap-2"><button onClick={()=>setAdjustmentOpen(false)} className="btn-secondary">Cancelar</button><button onClick={submitAdjustment} disabled={saving} className="rounded bg-amber-600 px-3 py-2 text-white">{saving?'Guardando…':'Registrar ajuste'}</button></div></div></div>}
        <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-4 space-y-3"><h3 className="font-semibold">Registrar movimiento</h3><div className="grid grid-cols-1 md:grid-cols-4 gap-3"><label className="text-xs text-slate-400">Tipo<select value={form.kind} onChange={e => setForm(p => ({ ...p, kind: e.target.value }))} className={inputClass}><option value="income">Ingreso / inyección de capital</option><option value="expense">Egreso / gasto / inversión</option><option value="fx_purchase">Compra de divisa</option></select></label>{form.kind === 'income' ? <><label className="text-xs text-slate-400">Fondo<select value={form.custody} onChange={e => setForm(p => ({ ...p, custody: e.target.value }))} className={inputClass}>{operableCustodias.map(c => <option key={c} value={c}>{labels[c]}</option>)}</select></label><label className="text-xs text-slate-400">Moneda<select value={form.currency} onChange={e => setForm(p => ({ ...p, currency: e.target.value }))} className={inputClass}>{currencies.map(c => <option key={c}>{c}</option>)}</select></label><label className="text-xs text-slate-400">Monto<input type="number" min="0" value={form.amount} onChange={e => setForm(p => ({ ...p, amount: e.target.value }))} className={inputClass} /></label></> : <>{sourceFields}{form.kind === 'fx_purchase' && <><label className="text-xs text-slate-400">Entra en<select value={form.targetCustody} onChange={e => setForm(p => ({ ...p, targetCustody: e.target.value }))} className={inputClass}>{operableCustodias.map(c => <option key={c} value={c}>{labels[c]}</option>)}</select></label><label className="text-xs text-slate-400">Divisa recibida<select value={form.targetCurrency} onChange={e => setForm(p => ({ ...p, targetCurrency: e.target.value }))} className={inputClass}>{currencies.map(c => <option key={c}>{c}</option>)}</select></label><label className="text-xs text-slate-400">Cantidad recibida<input type="number" min="0" value={form.targetAmount} onChange={e => setForm(p => ({ ...p, targetAmount: e.target.value }))} className={inputClass} /></label><label className="text-xs text-slate-400">Tasa manual<input type="number" min="0" value={form.manualRate} onChange={e => setForm(p => ({ ...p, manualRate: e.target.value }))} className={inputClass} /></label></>}</>}</div><label className="text-xs text-slate-400 block">Concepto<input value={form.reason} onChange={e => setForm(p => ({ ...p, reason: e.target.value }))} placeholder="Ej.: Capital aportado / Compra USD" className={inputClass} /></label><button onClick={saveOperation} disabled={saving} className="btn-primary disabled:opacity-50">{saving ? 'Guardando…' : 'Registrar movimiento'}</button>{message && <p className={`text-xs ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</p>}</div>
    </section>;
}

function SummaryCard({ title, value, sub, icon: Icon, color, bg }) {
    return (
        <div className={`p-4 rounded-xl bg-gradient-to-br ${bg}`}>
            <div className="flex items-center justify-between mb-2">
                <span className="text-xs uppercase tracking-wider text-slate-400 font-semibold">{title}</span>
                <Icon className={`w-5 h-5 ${color}`} />
            </div>
            <div className={`text-2xl font-black font-mono ${color}`}>{value}</div>
            <p className="text-[11px] text-slate-500 mt-1">{sub}</p>
        </div>
    );
}

// --- CONTROL DEFINITIVO: bolsas MN / USD / EUR / Transferencias + efectivo real ---
function DefinitiveControl({ data, bags, scope, period, companyId, isAdmin, onCountSaved, salaryAmount, isReadOnly = false }) {
    const { isOwner } = useRole();
    const [counts, setCounts] = useState({ mn: '', usd: '', eur: '', transfers: '' });
    const [saving, setSaving] = useState(false);
    const [countMsg, setCountMsg] = useState(null);

    // --- Ajuste del saldo anterior (SOLO Dueño) ---
    const BAG_KEY_MAP = { mn: 'mn', usd: 'usd', eur: 'eur', transfers: 'transfer' };
    const [overrides, setOverrides] = useState({ mn: 0, transfer: 0, usd: 0, eur: 0 });
    const [ovrInputs, setOvrInputs] = useState({});
    const [ovrSaving, setOvrSaving] = useState(null);
    const [ovrMsg, setOvrMsg] = useState(null);

    const loadOverrides = useCallback(async () => {
        try {
            const params = new URLSearchParams({ period });
            if (!companyId) { setOverrides({ mn: 0, usd: 0, eur: 0, transfer: 0 }); return; }
            if (scope) params.set('business', scope);
            params.set('company_id', companyId);
            const res = await api.get(`/cash-control/bag-opening-override?${params.toString()}`, { timeout: 8000 });
            setOverrides({
                mn: num(res.data?.overrides?.mn),
                transfer: num(res.data?.overrides?.transfer),
                usd: num(res.data?.overrides?.usd),
                eur: num(res.data?.overrides?.eur),
            });
        } catch (_) { /* endpoint opcional: si falla, quedan en 0 */ }
    }, [period, scope, companyId]);

    useEffect(() => { loadOverrides(); }, [loadOverrides]);

    const saveOverride = async (bag) => {
        if (!companyId || !scope) return;
        const raw = ovrInputs[bag];
        if (raw === undefined || String(raw).trim() === '') { setOvrMsg({ ok: false, text: 'Ingresá el ajuste (puede ser negativo)' }); return; }
        const delta = num(raw);
        if (!Number.isFinite(delta)) { setOvrMsg({ ok: false, text: 'Valor numérico inválido' }); return; }
        setOvrSaving(bag);
        setOvrMsg(null);
        try {
            const res = await api.put('/cash-control/bag-opening-override', {
                period, business: scope || null, bag: BAG_KEY_MAP[bag], delta,
                company_id: companyId,
            });
            setOverrides(prev => ({ ...prev, [BAG_KEY_MAP[bag]]: num(res.data?.delta) }));
            setOvrMsg({ ok: true, text: `Ajuste guardado para ${bag.toUpperCase()}: ${delta > 0 ? '+' : ''}${fmtMoney(delta)}` });
            setOvrInputs(prev => ({ ...prev, [bag]: '' }));
            if (onCountSaved) onCountSaved();
        } catch (e) {
            const status = e.response?.status;
            setOvrMsg({ ok: false, text: e.response?.data?.error || (status === 403 ? 'Solo el Dueño puede ajustar el saldo anterior' : 'Error al guardar el ajuste') });
        } finally {
            setOvrSaving(null);
        }
    };

    const diffFor = (key) => {
        const c = num(counts[key]);
        if (counts[key] === '' || counts[key] === null) return null;
        const saldo = bags[key]?.balance || 0;
        return Math.round((c - saldo) * 100) / 100;
    };

    const diffs = ['mn', 'usd', 'eur', 'transfers'].map(diffFor);
    const allCounted = diffs.every(d => d !== null) && counts.mn !== '' && counts.usd !== '' && counts.eur !== '' && counts.transfers !== '';
    const balanced = allCounted && diffs.every(d => Math.abs(d) < 0.01);

    const saveCount = async () => {
        if (!companyId || !scope) return;
        setSaving(true);
        setCountMsg(null);
        try {
            const res = await api.post('/cash-control/physical-count', {
                period_month: period,
                business: scope || null,
                inventory_id: null,
                company_id: companyId,
                counted_mn: num(counts.mn),
                counted_usd: num(counts.usd),
                counted_eur: num(counts.eur),
                counted_transfer: num(counts.transfers),
            });
            setCountMsg({
                ok: true,
                text: `Conteo guardado. Diff MN: $${fmtMoney(res.data?.diff?.mn)} · USD: ${fmtMoney(res.data?.diff?.usd)} · EUR: ${fmtMoney(res.data?.diff?.eur)} · Transf: $${fmtMoney(res.data?.diff?.transfer || res.data?.diff?.transfers)}`
            });
            if (onCountSaved) onCountSaved(true);
        } catch (e) {
            setCountMsg({ ok: false, text: e.response?.data?.error || 'Error al guardar el conteo' });
        } finally {
            setSaving(false);
        }
    };

    const mnDetalle = bags.mn?.detalle;

    return (
        <div className="glass-card p-5 space-y-4">
            <div>
                <h3 className="text-sm font-bold uppercase tracking-wider text-violet-400 flex items-center gap-2">
                    <Scale className="w-4 h-4" /> Control Definitivo · Bolsas de Moneda
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                            Saldo anterior auto-heredado del cierre del mes anterior (calculado) · período: {period}
                            {scope ? ` · negocio ${BUSINESS_LABELS[scope]}` : ''}
                            {isOwner && ' · Como Dueño podés ajustarlo (celda +/-)'}
                        </p>
            </div>

            {/* Tabla estilo Excel: saldo anterior + ingresos − egresos = saldo */}
            <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[640px]">
                    <thead>
                        <tr className="text-left text-xs uppercase tracking-wider text-slate-400 border-b border-border">
                            <th className="py-2 px-2">Bolsa</th>
                            <th className="py-2 px-2 text-right">Saldo Mes Anterior</th>
                            <th className="py-2 px-2 text-right text-emerald-400">+ Ingresos</th>
                            <th className="py-2 px-2 text-right text-rose-400">− Egresos</th>
                            <th className="py-2 px-2 text-right">= Saldo del Mes</th>
                        </tr>
                    </thead>
                    <tbody>
                        {BAG_META.map(({ key, label, symbol, color, header, icon: BagIcon }) => {
                            const bag = bags[key] || {};
                            return (
                                <tr key={key} className="border-b border-border/50 hover:bg-white/[0.02]">
                                    <td className={`py-3 px-2 font-semibold ${color}`}>
                                        <span className={`inline-flex items-center gap-2 px-2 py-1 rounded-lg ${header}`}>
                                            <BagIcon className="w-4 h-4" /> {label}
                                        </span>
                                    </td>
                                    <td className="py-3 px-2 text-right font-mono text-slate-300">
                                        {symbol} {fmtMoney(bag.opening)}
                                        {overrides[BAG_KEY_MAP[key]] !== 0 && (
                                            <span className={`ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full font-bold ${overrides[BAG_KEY_MAP[key]] > 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                                                ajuste {overrides[BAG_KEY_MAP[key]] > 0 ? '+' : ''}{fmtMoney(overrides[BAG_KEY_MAP[key]])}
                                            </span>
                                        )}
                                        {isOwner && (
                                            <div className="flex items-center justify-end gap-1 mt-1">
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    placeholder="+/- ajuste"
                                                    value={ovrInputs[key] ?? ''}
                                                    onChange={e => setOvrInputs(prev => ({ ...prev, [key]: e.target.value }))}
                                                    className="w-24 bg-secondary/50 border border-border rounded px-2 py-0.5 text-xs font-mono"
                                                />
                                                <button
                                                    onClick={() => saveOverride(key)}
                                                    disabled={ovrSaving === key}
                                                    className="px-2 py-0.5 rounded bg-amber-600/70 hover:bg-amber-600 text-white text-[10px] font-bold disabled:opacity-50"
                                                >{ovrSaving === key ? '…' : 'Ajustar'}</button>
                                            </div>
                                        )}
                                    </td>
                                    <td className="py-3 px-2 text-right font-mono text-emerald-400">+{symbol} {fmtMoney(bag.income)}</td>
                                    <td className="py-3 px-2 text-right font-mono text-rose-400">−{symbol} {fmtMoney(bag.expenses)}</td>
                                    <td className={`py-3 px-2 text-right font-mono font-black text-lg ${color}`}>{symbol} {fmtMoney(bag.balance)}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {/* QA FIX (CAJA-OVR): ovrMsg se seteaba en saveOverride pero nunca se
                renderizaba — el Dueño no veía feedback de errores/éxito del ajuste. */}
            {ovrMsg && (
                <p className={`text-xs mt-1 ${ovrMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{ovrMsg.text}</p>
            )}

            {/* Detalle MN + nota salario admin */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs text-slate-500">
                <span>Ventas efectivo: <span className="font-mono text-slate-300">${fmtMoney(mnDetalle?.ventas_cash)}</span></span>
                <span>Inyecciones: <span className="font-mono text-slate-300">${fmtMoney(mnDetalle?.inyecciones)}</span></span>
                <span>Gastos efectivo: <span className="font-mono text-slate-300">${fmtMoney(mnDetalle?.gastos_cash)}</span></span>
                <span>Devoluciones: <span className="font-mono text-slate-300">${fmtMoney(mnDetalle?.devoluciones_cash)}</span></span>
                <span>Compra divisas: <span className="font-mono text-slate-300">${fmtMoney(mnDetalle?.compras_divisas_mn)}</span></span>
            </div>
            <p className="text-[11px] text-amber-400/80">
                <PiggyBank className="w-3.5 h-3.5 inline-block mr-1" />
                El <b>Salario Admin del mes anterior</b> ya viene descontado dentro de los egresos de la bolsa MN (−$ {fmtMoney(salaryAmount)}, redondeado a centenas).
            </p>

            {/* Fila de efectivo real vs diff */}
            <div className="rounded-xl border border-violet-500/20 bg-violet-500/5 p-4 space-y-3">
                <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-violet-300 flex items-center gap-2">
                        <Receipt className="w-3.5 h-3.5" /> Efectivo Real (contado físico) vs Diff
                    </h4>
                    {allCounted && (
                        balanced ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold">
                                <BadgeCheck className="w-4 h-4" /> Cuadrado
                            </span>
                        ) : (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold">
                                <AlertTriangle className="w-4 h-4" /> Descuadre
                            </span>
                        )
                    )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {BAG_META.map(({ key, label }) => {
                        const diff = diffFor(key);
                        return (
                            <div key={key}>
                                <label className="text-xs text-slate-400 block mb-1">{label}</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    disabled={!isAdmin}
                                    placeholder={isAdmin ? 'Contado físico' : 'Solo admin'}
                                    value={counts[key]}
                                    onChange={e => setCounts(prev => ({ ...prev, [key]: e.target.value }))}
                                    className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm font-mono disabled:opacity-50 disabled:cursor-not-allowed"
                                />
                                {diff !== null && (
                                    <p className={`text-xs font-mono mt-1 ${Math.abs(diff) < 0.01 ? 'text-emerald-400' : diff > 0 ? 'text-cyan-400' : 'text-rose-400'}`}>
                                        diff: {diff > 0 ? '+' : ''}{fmtMoney(diff)}
                                    </p>
                                )}
                            </div>
                        );
                    })}
                </div>
                {isAdmin && !isReadOnly && (
                    <div className="flex items-center gap-3">
                        <button
                            onClick={saveCount}
                            disabled={saving}
                            className="px-4 py-2 rounded-lg bg-violet-600/80 hover:bg-violet-600 text-white text-sm font-semibold transition-all flex items-center gap-2 disabled:opacity-50"
                        >
                            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Scale className="w-4 h-4" />}
                            Registrar Conteo
                        </button>
                        {countMsg && (
                            <span className={`text-xs ${countMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{countMsg.text}</span>
                        )}
                    </div>
                )}
            </div>

            {/* Conteos registrados en el período */}
            {data && data.physical_counts && data.physical_counts.length > 0 && (
                <div className="rounded-lg bg-secondary/30 border border-border p-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-2">
                        <BadgeCheck className="w-3.5 h-3.5" /> Conteos registrados ({data.physical_counts.length})
                    </h4>
                    <div className="space-y-1.5 text-xs font-mono text-slate-300">
                        {data.physical_counts.map((pc, i) => (
                            <div key={i} className="flex justify-between gap-3">
                                <span className="text-slate-400">{pc.date || pc.created_at || `#${i + 1}`}</span>
                                <span>
                                    MN ${fmtMoney(pc.counted_mn ?? pc.mn ?? 0)} · USD {fmtMoney(pc.counted_usd ?? pc.usd ?? 0)} · EUR {fmtMoney(pc.counted_eur ?? pc.eur ?? 0)} · Transf ${fmtMoney(pc.counted_transfer ?? pc.transfer ?? pc.transfers ?? 0)}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

// --- ENTREGAS DE EFECTIVO (KIOSCO → CAJA) ---
function DeliveriesCard({ _scope, singleBusiness, delivery, setDelivery, deliverySaving, deliveryMsg, onSave, deliveries }) {
    const list = Array.isArray(deliveries) ? deliveries : [];
    return (
        <div className="glass-card p-5">
            <h3 className="text-sm font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-2">
                <Banknote className="w-4 h-4" /> Entregas de Efectivo <span className="text-slate-500 normal-case">(Kiosco → Caja)</span>
            </h3>

            {singleBusiness ? (
                <div className="space-y-3 mt-3">
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="text-xs text-slate-400 block mb-1">Divisa</label>
                            <select
                                value={delivery.currency}
                                onChange={e => setDelivery(p => ({ ...p, currency: e.target.value }))}
                                className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                                <option value="MN">MN ($)</option>
                                <option value="USD">USD</option>
                            </select>
                        </div>
                        <div>
                            <label className="text-xs text-slate-400 block mb-1">Monto</label>
                            <input
                                type="number" step="0.01" min="0"
                                value={delivery.amount}
                                onChange={e => setDelivery(p => ({ ...p, amount: e.target.value }))}
                                className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm font-mono" />
                        </div>
                    </div>
                    <div>
                        <label className="text-xs text-slate-400 block mb-1">Nota</label>
                        <input
                            type="text"
                            value={delivery.note}
                            placeholder="Ej: entrega diaria de kiosco"
                            onChange={e => setDelivery(p => ({ ...p, note: e.target.value }))}
                            className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div className="flex items-center gap-3">
                        <button
                            onClick={onSave}
                            disabled={deliverySaving}
                            className="px-4 py-2 rounded-lg bg-cyan-600/80 hover:bg-cyan-600 text-white text-sm font-semibold transition-all flex items-center gap-2 disabled:opacity-50"
                        >
                            {deliverySaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                            Registrar Entrega
                        </button>
                        {deliveryMsg && (
                            <span className={`text-xs ${deliveryMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{deliveryMsg.text}</span>
                        )}
                    </div>
                </div>
            ) : (
                <p className="text-xs text-slate-500 mt-3">
                    Seleccioná la pestaña <b>MCH</b> o <b>M&R</b> para registrar una entrega (el negocio se toma de la pestaña activa).
                </p>
            )}

            <div className="mt-4 border-t border-border/50 pt-3">
                {list.length === 0 ? (
                    <p className="text-xs text-slate-500">Sin entregas en el período.</p>
                ) : (
                    <div className="space-y-1.5">
                        {list.map((d, i) => {
                            const isManual = String(d.source || '').toLowerCase().includes('manual');
                            return (
                                <div key={i} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-secondary/40 border border-border/50">
                                    <div className="min-w-0">
                                        <span className="text-sm font-semibold font-mono text-cyan-300">{currencyFmt(d.currency, d.amount)}</span>
                                        <span className="text-xs text-slate-500 ml-2">
                                            {d.date ? new Date(d.date).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : ''}
                                            {(d.note ? ` · ${d.note}` : '')}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isManual ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                                            {isManual ? 'manual' : 'auto'}
                                        </span>
                                        {d.session_id ? (
                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-secondary/60 text-slate-400">sesión #{d.session_id}</span>
                                        ) : (
                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-secondary/60 text-slate-400">—</span>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}

// --- EFECTIVO ENTREGADO EN USA (ingreso externo) ---
function ExternalIncomeCard({ _scope, singleBusiness, external, setExternal, externalSaving, externalMsg, onSave, items }) {
    const list = Array.isArray(items) ? items : [];
    return (
        <div className="glass-card p-5 border-emerald-500/30">
            <h3 className="text-sm font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                <Upload className="w-4 h-4" /> Efectivo Entregado en USA
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] font-bold normal-case">ingreso externo</span>
            </h3>

            {singleBusiness ? (
                <div className="space-y-3 mt-3">
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="text-xs text-slate-400 block mb-1">Divisa</label>
                            <select
                                value={external.currency}
                                onChange={e => setExternal(p => ({ ...p, currency: e.target.value }))}
                                className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm">
                                <option value="USD">USD</option>
                                <option value="MN">MN ($)</option>
                                <option value="EUR">EUR</option>
                            </select>
                        </div>
                        <div>
                            <label className="text-xs text-slate-400 block mb-1">Monto</label>
                            <input
                                type="number" step="0.01" min="0"
                                value={external.amount}
                                onChange={e => setExternal(p => ({ ...p, amount: e.target.value }))}
                                className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm font-mono" />
                        </div>
                    </div>
                    <div>
                        <label className="text-xs text-slate-400 block mb-1">Descripción</label>
                        <input
                            type="text"
                            value={external.description}
                            placeholder="Ej: remesa desde USA"
                            onChange={e => setExternal(p => ({ ...p, description: e.target.value }))}
                            className="w-full bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div className="flex items-center gap-3">
                        <button
                            onClick={onSave}
                            disabled={externalSaving}
                            className="px-4 py-2 rounded-lg bg-emerald-600/80 hover:bg-emerald-600 text-white text-sm font-semibold transition-all flex items-center gap-2 disabled:opacity-50"
                        >
                            {externalSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <TrendingUp className="w-4 h-4" />}
                            Registrar Ingreso
                        </button>
                        {externalMsg && (
                            <span className={`text-xs ${externalMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{externalMsg.text}</span>
                        )}
                    </div>
                </div>
            ) : (
                <p className="text-xs text-slate-500 mt-3">
                    Seleccioná la pestaña <b>MCH</b> o <b>M&R</b> para registrar un ingreso externo.
                </p>
            )}

            <div className="mt-4 border-t border-border/50 pt-3">
                {list.length === 0 ? (
                    <p className="text-xs text-slate-500">Sin ingresos externos en el período.</p>
                ) : (
                    <div className="space-y-1.5">
                        {list.map((d, i) => (
                            <div key={i} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-emerald-500/5 border border-emerald-500/20">
                                <div className="min-w-0">
                                    <span className="text-sm font-semibold font-mono text-emerald-300">+{currencyFmt(d.currency, d.amount)}</span>
                                    <span className="text-xs text-slate-500 ml-2">
                                        {d.date ? new Date(d.date).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : ''}
                                        {(d.description ? ` · ${d.description}` : '')}
                                    </span>
                                </div>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">ingreso</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

// --- SALARIO ADMIN MES ANTERIOR ---
function AdminSalaryCard({ scopeTitle, isAdmin, value, setValue, salaryMsg, onSave, salaryAmount }) {
    return (
        <div className="glass-card p-5">
            <h3 className="text-sm font-bold uppercase tracking-wider text-amber-400 flex items-center gap-2">
                <Users className="w-4 h-4" /> Salario Admin · Mes Anterior
            </h3>
            <p className="text-xs text-slate-500 mt-1">
                {scopeTitle} — se descuenta como egreso en la bolsa MN del bloque. El servidor lo redondea a centenas.
            </p>
            <div className="flex flex-wrap items-center gap-3 mt-3">
                <div>
                    <label className="text-xs text-slate-400 block mb-1">Monto (MN)</label>
                    <input
                        type="number" step="100" min="0"
                        value={value}
                        disabled={!isAdmin}
                        onChange={e => setValue(e.target.value)}
                        style={{ backgroundColor: '#FFFFCC' }}
                        className="w-40 bg-secondary/50 border border-border rounded-lg px-3 py-2 text-sm font-mono disabled:opacity-50 disabled:cursor-not-allowed"
                        placeholder={salaryAmount ? String(salaryAmount) : '0'}
                    />
                </div>
                {isAdmin && (
                    <button
                        onClick={onSave}
                        className="px-4 py-2 rounded-lg bg-amber-600/80 hover:bg-amber-600 text-white text-sm font-semibold transition-all flex items-center gap-2"
                    >
                        <PiggyBank className="w-4 h-4" /> Guardar
                    </button>
                )}
            </div>
            <p className="text-[11px] text-slate-400 mt-2">
                Actual: <span className="font-mono text-amber-300">$ {fmtMoney(salaryAmount)}</span>
                {Number(salaryAmount) > 0 && Number(salaryAmount) % 100 !== 0 ? ' · redondeado a centenas' : ''}
            </p>
            {salaryMsg && (
                <p className={`text-xs mt-2 ${salaryMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{salaryMsg.text}</p>
            )}
        </div>
    );
}

// --- AUDITORÍA DE SALARIOS (wages/diff) ---
function WagesAuditCard({ wages, period, wagesUnavailable }) {
    const rows = Array.isArray(wages) ? wages : [];
    return (
        <div className="glass-card p-5">
            <h3 className="text-sm font-bold uppercase tracking-wider text-violet-400 flex items-center gap-2">
                <BadgeCheck className="w-4 h-4" /> Auditoría Salarios · {period}
            </h3>

            {wagesUnavailable ? (
                <p className="text-xs text-slate-500 mt-3">
                    Endpoint <span className="font-mono text-slate-400">/api/wages/diff</span> aún no disponible (404). Mostrando vacío hasta que el backend lo habilite.
                </p>
            ) : rows.length === 0 ? (
                <p className="text-xs text-slate-500 mt-3">Sin datos de salarios en el período.</p>
            ) : (
                <div className="overflow-x-auto mt-3">
                    <table className="w-full text-xs min-w-[520px]">
                        <thead>
                            <tr className="text-left text-[10px] uppercase tracking-wider text-slate-400 border-b border-border">
                                <th className="py-1.5 px-2">Trabajador</th>
                                <th className="py-1.5 px-2">Negocio</th>
                                <th className="py-1.5 px-2 text-right">Corte</th>
                                <th className="py-1.5 px-2 text-right">Fórmula</th>
                                <th className="py-1.5 px-2 text-right">Pagado Efectivo</th>
                                <th className="py-1.5 px-2 text-right">Diff</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((w, i) => {
                                const diff = num(w.diff ?? (num(w.paid_cash) - num(w.formula)));
                                const flat = Math.abs(diff) < 0.01;
                                return (
                                    <tr key={i} className="border-b border-border/50">
                                        <td className="py-2 px-2 text-slate-300 font-medium">{w.worker || w.name || '—'}</td>
                                        <td className="py-2 px-2 text-slate-400">
                                            {w.business ? (
                                                <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold ${w.business === 'MCH' ? 'bg-rose-500/15 text-rose-300' : 'bg-sky-500/15 text-sky-300'}`}>
                                                    {BUSINESS_LABELS[w.business] || w.business}
                                                </span>
                                            ) : '—'}
                                        </td>
                                        <td className="py-2 px-2 text-right font-mono text-slate-300">{fmtMoney(w.sales_corte)}</td>
                                        <td className="py-2 px-2 text-right font-mono text-slate-300">{fmtMoney(w.formula)}</td>
                                        <td className="py-2 px-2 text-right font-mono text-slate-300">{fmtMoney(w.paid_cash)}</td>
                                        <td className={`py-2 px-2 text-right font-mono font-bold ${flat ? 'text-emerald-400' : 'text-rose-400'}`}>
                                            {flat ? '✓' : '▲'} {diff > 0 ? '+' : ''}{fmtMoney(diff)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                    <p className="text-[10px] text-slate-500 mt-2">Diff = pagado − fórmula · verde ≈ 0 · rojo ≠ 0</p>
                </div>
            )}
        </div>
    );
}
