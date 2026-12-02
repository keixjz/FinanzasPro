// State Management
const BCV_PRIMARY_URL = 'https://rates.dolarvzla.com/bcv/current.json';
const BCV_SECONDARY_URL = 'https://datos.cromstudio.com.ve/tasa';
const BCV_USD_API_URL = 'https://ve.dolarapi.com/v1/dolares/oficial';
const BCV_EUR_API_URL = 'https://ve.dolarapi.com/v1/euros/oficial';
const BCV_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
const BCV_RATE_DECIMALS = 4;
const RATE_HISTORY_KEY = 'finanzaspro-bcv-rate-history';

// Supabase (plan Free). La clave anon es pública; el acceso se controla con RLS.
const SUPABASE_URL = 'https://xdjfzdnshgobbhtftctk.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhkamZ6ZG5zaGdvYmJodGZ0Y3RrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4NzUxNzksImV4cCI6MjExMTQ1MTE3OX0.v6SnMoqtXEG9HoemvMyY2emp9H39ZRRXpRqauVkKrPM';
const AUTH_SESSION_KEY = 'finanzaspro-auth-session';
const DATA_UPDATED_KEY = 'finanzaspro-data-updated-at';
const PENDING_SYNC_KEY = 'finanzaspro-pending-sync';

function roundBcvRate(value) {
    if (value === null || value === undefined || value === '') return null;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return null;
    const factor = 10 ** BCV_RATE_DECIMALS;
    return Math.round((numeric + Number.EPSILON) * factor) / factor;
}

function createId(prefix = 'id') {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `${prefix}-${crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
    }[char]));
}

let transactions = (JSON.parse(localStorage.getItem('transactions')) || []).map(t => ({
    ...t,
    amount: fromCents(toCents(t.amount)),
    ...(t.originalAmount ? { originalAmount: fromCents(toCents(t.originalAmount)) } : {})
}));
let debts = (JSON.parse(localStorage.getItem('debts')) || []).map(d => ({
    ...d,
    amount: fromCents(toCents(d.amount))
}));
let savings = (JSON.parse(localStorage.getItem('savings')) || []).map(normalizeSavingsGoal);
const rawBcvData = JSON.parse(localStorage.getItem('bcvRateData'));
let bcvRateData = rawBcvData
    ? {
        usdRate: roundBcvRate(rawBcvData.usdRate ?? rawBcvData.rate ?? null),
        eurRate: roundBcvRate(rawBcvData.eurRate ?? null),
        updatedAt: rawBcvData.updatedAt ?? null,
        lastCheckedDate: rawBcvData.lastCheckedDate ?? null,
        lastCheckedAt: rawBcvData.lastCheckedAt ?? 0,
        isManual: Boolean(rawBcvData.isManual)
    }
    : null;

function loadRateHistory() {
    try {
        return JSON.parse(localStorage.getItem(RATE_HISTORY_KEY)) || {};
    } catch (error) {
        return {};
    }
}

let bcvRateHistory = loadRateHistory();

function saveRateForDate(date, usdRate, eurRate, isManual = false) {
    if (!date || !usdRate) return;
    bcvRateHistory[date] = {
        usdRate: roundBcvRate(usdRate),
        eurRate: roundBcvRate(eurRate),
        manual: isManual,
        savedAt: Date.now()
    };
    localStorage.setItem(RATE_HISTORY_KEY, JSON.stringify(bcvRateHistory));
}

function getRateForDate(date) {
    const key = date || getLocalDateString();
    if (bcvRateHistory[key]?.usdRate) return bcvRateHistory[key];
    if (key === getLocalDateString() && bcvRateData?.usdRate) {
        return { usdRate: bcvRateData.usdRate, eurRate: bcvRateData.eurRate };
    }
    return null;
}

if (bcvRateData?.usdRate) {
    const initialRateDate = bcvRateData.updatedAt || bcvRateData.lastCheckedDate || getLocalDateString();
    if (!bcvRateHistory[initialRateDate]) {
        saveRateForDate(initialRateDate, bcvRateData.usdRate, bcvRateData.eurRate, bcvRateData.isManual);
    }
}

let lastDashboardTotals = { balance: 0, income: 0, expenses: 0, totalDebt: 0, totalSavings: 0 };
let filterDate = ''; // YYYY-MM-DD
let searchText = '';
let debtSearchText = '';
let savingsSearchText = '';
let chartRange = 'month'; // 'month' | 'week'
let pendingConfirmAction = null;
let flowChartInstance = null;
let editingTransactionIndex = null;
let editingDebtIndex = null;
let editingSavingsIndex = null;
let undoToast = null;
let undoTimer = null;

// DOM Elements
const balanceEl = document.getElementById('balance');
const incomeEl = document.getElementById('total-income');
const expenseEl = document.getElementById('total-expenses');
const debtEl = document.getElementById('total-debt');
const balanceVesEl = document.getElementById('balance-ves');
const incomeVesEl = document.getElementById('income-ves');
const expensesVesEl = document.getElementById('expenses-ves');
const debtVesEl = document.getElementById('debt-ves');
const savingsEl = document.getElementById('total-savings');
const savingsVesEl = document.getElementById('savings-ves');
const netWorthEl = document.getElementById('net-worth');
const bcvRateValueEl = document.getElementById('bcv-rate-value');
const bcvRefreshBtn = document.getElementById('bcv-refresh-btn');
const bcvEditBtn = document.getElementById('bcv-edit-btn');
const transactionList = document.getElementById('transaction-list');
const debtList = document.getElementById('debt-list');
const savingsList = document.getElementById('savings-list');
const transactionForm = document.getElementById('transaction-form');
const debtForm = document.getElementById('debt-form');
const paymentForm = document.getElementById('payment-form');
const savingsForms = document.getElementById('savings-forms');
const savingsGoalForm = document.getElementById('savings-goal-form');
const savingsPaymentForm = document.getElementById('savings-payment-form');
const formPanelTitle = document.getElementById('form-panel-title');
const txSubmitBtn = document.getElementById('tx-submit');
const debtSubmitBtn = document.getElementById('debt-submit');
const savingsGoalSubmitBtn = document.getElementById('savings-goal-submit');
const txDateInput = document.getElementById('tx-date');
const txDateDisplay = document.getElementById('tx-date-display');
const txDateOpenBtn = document.getElementById('tx-date-open');
const TX_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidTxDate(value) {
    if (!TX_DATE_PATTERN.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const parsed = new Date(year, month - 1, day);
    return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
}

function setTxDate(value) {
    const next = isValidTxDate(value) ? value : getLocalDateString();
    txDateInput.value = next;
    if (txDateDisplay) {
        txDateDisplay.value = next;
        txDateDisplay.removeAttribute('aria-invalid');
    }
    updateConversionPreview();
}

function syncTxDateFromDisplay() {
    if (!txDateDisplay) return;
    const typed = txDateDisplay.value.trim();
    if (isValidTxDate(typed)) {
        txDateInput.value = typed;
        txDateDisplay.removeAttribute('aria-invalid');
    } else {
        txDateInput.value = '';
        if (typed) txDateDisplay.setAttribute('aria-invalid', 'true');
    }
    updateConversionPreview();
}

if (txDateDisplay) {
    txDateDisplay.addEventListener('input', syncTxDateFromDisplay);
    txDateDisplay.addEventListener('blur', () => {
        if (isValidTxDate(txDateDisplay.value.trim())) setTxDate(txDateDisplay.value.trim());
        else setTxDate(txDateInput.value || getLocalDateString());
    });
}

txDateInput.addEventListener('change', () => {
    if (txDateInput.value) setTxDate(txDateInput.value);
});

if (txDateOpenBtn) {
    txDateOpenBtn.addEventListener('click', () => {
        try {
            if (typeof txDateInput.showPicker === 'function') txDateInput.showPicker();
            else txDateInput.click();
        } catch (error) {
            txDateInput.focus();
        }
    });
}

const TRASH_ICON_SVG = `
<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <polyline points="3 6 5 6 21 6"></polyline>
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
    <path d="M10 11v6"></path>
    <path d="M14 11v6"></path>
    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
</svg>`;

const EDIT_ICON_SVG = `
<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 20h9"></path>
    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
</svg>`;

// Tab Switching Logic
function switchTab(tab) {
    const tabs = document.querySelectorAll('.tab');
    tabs.forEach(t => t.classList.remove('active'));

    if (tab !== 'transaction') {
        editingTransactionIndex = null;
        txSubmitBtn.textContent = 'Agregar Registro';
    }
    if (tab !== 'debt') {
        editingDebtIndex = null;
        debtSubmitBtn.textContent = 'Registrar Deuda';
    }
    if (tab !== 'savings') {
        editingSavingsIndex = null;
        if (savingsGoalSubmitBtn) savingsGoalSubmitBtn.textContent = 'Crear meta';
    }

    transactionForm.style.display = 'none';
    debtForm.style.display = 'none';
    paymentForm.style.display = 'none';
    if (savingsForms) savingsForms.style.display = 'none';

    const activeTab = document.getElementById(`tab-${tab}`);
    if (activeTab) activeTab.classList.add('active');

    if (tab === 'transaction') {
        transactionForm.style.display = 'block';
        formPanelTitle.innerText = 'Nuevo Registro';
    } else if (tab === 'debt') {
        debtForm.style.display = 'block';
        formPanelTitle.innerText = 'Nueva Deuda';
    } else if (tab === 'payment') {
        paymentForm.style.display = 'block';
        formPanelTitle.innerText = 'Abonar Deuda';
    } else if (tab === 'savings') {
        if (savingsForms) savingsForms.style.display = 'block';
        formPanelTitle.innerText = editingSavingsIndex !== null ? 'Editar Meta' : 'Metas de Ahorro';
    }

    syncEditControls();
}

// Formatting Helpers
function toCents(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 0;
    return Math.sign(numeric) * Math.round(Math.abs(numeric) * 100);
}

function fromCents(cents) {
    const numeric = Number(cents);
    if (!Number.isFinite(numeric)) return 0;
    return Math.sign(numeric) * Math.round(Math.abs(numeric)) / 100;
}

function formatCurrency(num) {
    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2
    }).format(fromCents(toCents(num)));
}

function formatVesValue(amountVes) {
    const rounded = fromCents(toCents(amountVes));
    const absRounded = Math.abs(rounded) < 0.005 ? 0 : Math.abs(rounded);
    const formatted = new Intl.NumberFormat('es-VE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(absRounded);
    const sign = rounded <= -0.005 ? '-' : '';
    return `${sign}Bs. ${formatted}`;
}

function formatVES(amountUsd) {
    if (!bcvRateData || !bcvRateData.usdRate) return 'Bs. --';
    return formatVesValue(amountUsd * bcvRateData.usdRate);
}

function formatEUR(amountEur) {
    const formatted = new Intl.NumberFormat('de-DE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(amountEur);
    return `€${formatted}`;
}

function convertEurToUsd(amountEur, date = getLocalDateString()) {
    const rate = getRateForDate(date);
    if (!rate?.usdRate || !rate?.eurRate) return null;
    const usd = amountEur * (rate.eurRate / rate.usdRate);
    return Math.round(usd * 100) / 100;
}

function convertVesToUsd(amountVes, date = getLocalDateString()) {
    const rate = getRateForDate(date);
    if (!rate?.usdRate) return null;
    return fromCents(toCents(amountVes / rate.usdRate));
}

function convertUsdToOriginal(amountUsd, currency, date = getLocalDateString()) {
    const rate = getRateForDate(date);
    if (!rate?.usdRate) return null;
    if (currency === 'VES') return fromCents(toCents(amountUsd * rate.usdRate));
    if (currency === 'EUR') {
        if (!rate.eurRate) return null;
        return Math.round((amountUsd * rate.usdRate / rate.eurRate) * 100) / 100;
    }
    return amountUsd;
}

function getOriginalCurrencyBadge(t) {
    if (t.originalCurrency === 'EUR' && t.originalAmount) {
        return `<span class="currency-tag">${formatEUR(t.originalAmount)}</span>`;
    }
    if (t.originalCurrency === 'VES' && t.originalAmount) {
        return `<span class="currency-tag">${formatVesValue(t.originalAmount)}</span>`;
    }
    return '';
}

function formatRateText(rate, currency, wasConverted) {
    if (!rate?.usdRate) return '';
    const label = wasConverted ? 'Tasa usada' : 'Tasa del día';
    if (currency === 'EUR') {
        const eurText = rate.eurRate ? `€ ${formatRateCompact(rate.eurRate)} · ` : '';
        return `${label}: ${eurText}$ ${formatRateCompact(rate.usdRate)} Bs.`;
    }
    return `${label}: $ ${formatRateCompact(rate.usdRate)} Bs./$`;
}

function getTransactionRate(t) {
    if (t?.usedUsdRate) {
        return { usdRate: t.usedUsdRate, eurRate: t.usedEurRate || null };
    }
    return getRateForDate(t?.date);
}

function getTransactionRateText(t) {
    const currency = t?.originalCurrency || 'USD';
    return formatRateText(getTransactionRate(t), currency, currency === 'EUR' || currency === 'VES');
}

function getTransactionRateBadge(t) {
    const text = getTransactionRateText(t);
    return text ? `<small class="tx-rate">${text}</small>` : '';
}

function getDebtRate(d) {
    if (d?.usedUsdRate) {
        return { usdRate: d.usedUsdRate, eurRate: d.usedEurRate || null };
    }
    return getRateForDate(getLocalDateString());
}

function getDebtRateText(d) {
    const currency = d?.enteredCurrency || 'USD';
    return formatRateText(getDebtRate(d), currency, currency === 'EUR' || currency === 'VES');
}

function getDebtRateBadge(d) {
    const text = getDebtRateText(d);
    return text ? `<small class="tx-rate">${text}</small>` : '';
}

function formatRateCompact(rate) {
    return new Intl.NumberFormat('es-VE', {
        minimumFractionDigits: BCV_RATE_DECIMALS,
        maximumFractionDigits: BCV_RATE_DECIMALS
    }).format(rate);
}

function getLocalDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// BCV Rate Management
function updateBcvBadge(statusText = null) {
    const bcvBadgeEl = document.getElementById('bcv-badge');
    if (statusText) {
        bcvRateValueEl.innerText = statusText;
        return;
    }
    if (!bcvRateData || !bcvRateData.usdRate) {
        bcvRateValueEl.innerText = 'Sin tasa';
        return;
    }
    const usdText = `$ Bs. ${formatRateCompact(bcvRateData.usdRate)}`;
    const eurText = bcvRateData.eurRate ? ` · € Bs. ${formatRateCompact(bcvRateData.eurRate)}` : '';
    bcvRateValueEl.innerText = `${usdText}${eurText}`;
    if (bcvBadgeEl) {
        const eurFull = bcvRateData.eurRate ? ` | EUR: ${bcvRateData.eurRate}` : '';
        const dateInfo = bcvRateData.updatedAt ? ` | Fecha valor: ${bcvRateData.updatedAt}` : '';
        bcvBadgeEl.title = `Tasa oficial BCV — USD: ${bcvRateData.usdRate}${eurFull}${dateInfo}`;
    }
}

function updateVESDisplay() {
    balanceVesEl.innerText = formatVES(lastDashboardTotals.balance);
    incomeVesEl.innerText = formatVES(lastDashboardTotals.income);
    expensesVesEl.innerText = formatVES(lastDashboardTotals.expenses);
    debtVesEl.innerText = formatVES(lastDashboardTotals.totalDebt);
    if (savingsVesEl) savingsVesEl.innerText = formatVES(lastDashboardTotals.totalSavings);

    // Los importes en Bs. se recalculan con la tasa vigente.
    renderDebts();
    populateDebtSelect();
    updateDebtPaymentPreviews();
    populateSavingsSelect();
    updateSavingsPreviews();
}

async function fetchPrimaryBcvRates() {
    const response = await fetch(BCV_PRIMARY_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const usdRate = roundBcvRate(data?.current?.usd);
    const eurRate = roundBcvRate(data?.current?.eur);
    if (!Number.isFinite(usdRate) || usdRate <= 0 || !Number.isFinite(eurRate) || eurRate <= 0) {
        throw new Error('Tasas inválidas en fuente principal');
    }
    return {
        usdRate,
        eurRate,
        updatedAt: data?.current?.date || getLocalDateString()
    };
}

async function fetchSecondaryBcvRates() {
    const response = await fetch(BCV_SECONDARY_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const usdRate = roundBcvRate(data?.tasas?.USD);
    const eurRate = roundBcvRate(data?.tasas?.EUR);
    if (!Number.isFinite(usdRate) || usdRate <= 0 || !Number.isFinite(eurRate) || eurRate <= 0) {
        throw new Error('Tasas inválidas en fuente secundaria');
    }
    return {
        usdRate,
        eurRate,
        updatedAt: data?.fecha_valor || data?.actualizado_el || getLocalDateString()
    };
}

async function fetchSingleRate(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const rate = roundBcvRate(data.promedio ?? data.venta ?? data.compra);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('Tasa inválida');
    return { rate, updatedAt: data.fechaActualizacion || getLocalDateString() };
}

async function fetchBcvRate(forceAuto = false) {
    const today = getLocalDateString();
    const manualSameDay = bcvRateData?.isManual && bcvRateData?.lastCheckedDate === today;
    if (manualSameDay && !forceAuto) {
        updateBcvBadge();
        updateVESDisplay();
        updateConversionPreview();
        return;
    }

    bcvRefreshBtn.classList.add('spinning');
    if (!bcvRateData?.usdRate) {
        updateBcvBadge('Cargando...');
    }

    try {
        let nextUsd = null;
        let nextEur = null;
        let updatedAt = null;

        try {
            const primary = await fetchPrimaryBcvRates();
            nextUsd = primary.usdRate;
            nextEur = primary.eurRate;
            updatedAt = primary.updatedAt;
        } catch {
            try {
                const secondary = await fetchSecondaryBcvRates();
                nextUsd = secondary.usdRate;
                nextEur = secondary.eurRate;
                updatedAt = secondary.updatedAt;
            } catch {
                const [usdRes, eurRes] = await Promise.allSettled([
                    fetchSingleRate(BCV_USD_API_URL),
                    fetchSingleRate(BCV_EUR_API_URL)
                ]);
                nextUsd = usdRes.status === 'fulfilled' ? usdRes.value.rate : bcvRateData?.usdRate ?? null;
                nextEur = eurRes.status === 'fulfilled' ? eurRes.value.rate : bcvRateData?.eurRate ?? null;
                updatedAt = (usdRes.status === 'fulfilled' ? usdRes.value.updatedAt : null) || today;
            }
        }

        if (!nextUsd && !nextEur) {
            throw new Error('No se pudieron obtener las tasas');
        }

        bcvRateData = {
            usdRate: nextUsd,
            eurRate: nextEur,
            updatedAt,
            lastCheckedDate: today,
            lastCheckedAt: Date.now(),
            isManual: false
        };
        localStorage.setItem('bcvRateData', JSON.stringify(bcvRateData));
        const historyDate = updatedAt || today;
        saveRateForDate(historyDate, nextUsd, nextEur);
        if (today !== historyDate) saveRateForDate(today, nextUsd, nextEur);
        markLocalChange();
        updateBcvBadge();
        updateVESDisplay();
        updateConversionPreview();
    } catch {
        if (bcvRateData?.usdRate) {
            updateBcvBadge();
            updateVESDisplay();
            updateConversionPreview();
        } else {
            updateBcvBadge('Sin conexión');
            updateVESDisplay();
        }
    } finally {
        bcvRefreshBtn.classList.remove('spinning');
    }
}

// Sparklines
function buildSparklineSVG(values, strokeColor) {
    const pts = values.length >= 2 ? values : [0, 0.2, 0.1, 0.35, 0.25, 0.4, 0.3];
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min || 1;
    const stepX = 80 / (pts.length - 1);

    const coords = pts.map((v, i) => {
        const x = (i * stepX).toFixed(1);
        const y = (20 - ((v - min) / span) * 15 - 2).toFixed(1);
        return `${x},${y}`;
    }).join(' ');

    return `<polyline fill="none" stroke="${strokeColor}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${coords}" style="filter: drop-shadow(0 0 3px ${strokeColor});" />`;
}

function renderSparklines() {
    const recent = transactions.slice(-8);
    const balanceSeries = [];
    let runningCents = 0;
    recent.forEach(t => {
        runningCents += t.type === 'income' ? toCents(t.amount) : -toCents(t.amount);
        balanceSeries.push(fromCents(runningCents));
    });

    const incomeSeries = recent.filter(t => t.type === 'income').map(t => t.amount);
    const expenseSeries = recent.filter(t => t.type === 'expense').map(t => t.amount);
    const debtSeries = debts.slice(-8).map(d => d.amount);
    const savingsSeries = savings
        .flatMap(goal => goal.contributions || [])
        .slice(-8)
        .map(c => fromCents(contributionCents(c)));

    const primaryColor = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
    const incomeColor = getComputedStyle(document.documentElement).getPropertyValue('--income').trim();
    const savingsColor = getComputedStyle(document.documentElement).getPropertyValue('--savings').trim();

    document.getElementById('spark-balance').innerHTML = buildSparklineSVG(balanceSeries, primaryColor);
    document.getElementById('spark-income').innerHTML = buildSparklineSVG(incomeSeries, incomeColor);
    document.getElementById('spark-expenses').innerHTML = buildSparklineSVG(expenseSeries, primaryColor);
    document.getElementById('spark-debt').innerHTML = buildSparklineSVG(debtSeries.length >= 2 ? debtSeries : [0.5, 0.5], primaryColor);
    const sparkSavings = document.getElementById('spark-savings');
    if (sparkSavings) {
        sparkSavings.innerHTML = buildSparklineSVG(savingsSeries.length >= 2 ? savingsSeries : [0, 0], savingsColor || incomeColor);
    }
}

// Flow Chart Data Builder
let flowChartMeta = [];

function buildFlowChartSeries() {
    const daysWindow = chartRange === 'week' ? 7 : 30;
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - (daysWindow - 1));
    const cutoffStr = getLocalDateString(cutoffDate);

    const ordered = transactions
        .map((t, idx) => ({ ...t, _idx: idx }))
        .sort((a, b) => (a.date || '').localeCompare(b.date || '') || a._idx - b._idx);

    let startingBalanceCents = 0;
    const inWindow = [];

    ordered.forEach(t => {
        const deltaCents = t.type === 'income' ? toCents(t.amount) : -toCents(t.amount);
        if ((t.date || '') < cutoffStr) {
            startingBalanceCents += deltaCents;
        } else {
            inWindow.push(t);
        }
    });

    const startingBalance = fromCents(startingBalanceCents);

    if (inWindow.length === 0 && startingBalance === 0) {
        if (chartRange === 'week') {
            const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
            const labels = [];
            for (let offset = 6; offset >= 0; offset--) {
                const d = new Date();
                d.setDate(d.getDate() - offset);
                labels.push(dayNames[d.getDay()]);
            }
            const zeros = labels.map(() => 0);
            return {
                labels,
                values: zeros,
                pointColors: zeros.map(() => '#f03244'),
                meta: zeros.map(() => null)
            };
        }

        const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
        const now = new Date();
        const labels = [];
        for (let offset = 5; offset >= 0; offset--) {
            const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
            labels.push(monthNames[d.getMonth()]);
        }
        const zeros = labels.map(() => 0);
        return {
            labels,
            values: zeros,
            pointColors: zeros.map(() => '#f03244'),
            meta: zeros.map(() => null)
        };
    }

    const incomeColor = getComputedStyle(document.documentElement).getPropertyValue('--income').trim();
    const expenseColor = getComputedStyle(document.documentElement).getPropertyValue('--expense').trim();

    const labels = ['Inicio'];
    const values = [startingBalance];
    const pointColors = [startingBalance > 0 ? incomeColor : (startingBalance < 0 ? expenseColor : '#7e8290')];
    const meta = [null];

    let runningCents = startingBalanceCents;
    inWindow.forEach(t => {
        runningCents += t.type === 'income' ? toCents(t.amount) : -toCents(t.amount);
        const shortDesc = (t.desc || '').trim();
        const label = shortDesc.length > 12 ? `${shortDesc.slice(0, 11)}…` : (shortDesc || t.date);
        labels.push(label);
        values.push(fromCents(runningCents));
        pointColors.push(t.type === 'income' ? incomeColor : expenseColor);
        meta.push(t);
    });

    return { labels, values, pointColors, meta };
}

// Update Dashboard
function updateUI() {
    const incomeCents = transactions
        .filter(t => t.type === 'income')
        .reduce((acc, t) => acc + toCents(t.amount), 0);

    const expensesCents = transactions
        .filter(t => t.type === 'expense')
        .reduce((acc, t) => acc + toCents(t.amount), 0);

    const debtCents = debts.reduce((acc, d) => acc + toCents(d.amount), 0);
    const savingsCents = totalSavingsCents();

    const income = fromCents(incomeCents);
    const expenses = fromCents(expensesCents);
    const balance = fromCents(incomeCents - expensesCents);
    const totalDebt = fromCents(debtCents);
    const totalSavings = fromCents(savingsCents);

    lastDashboardTotals = { balance, income, expenses, totalDebt, totalSavings };
    balanceEl.innerText = formatCurrency(balance);
    incomeEl.innerText = formatCurrency(income);
    expenseEl.innerText = formatCurrency(expenses);
    debtEl.innerText = formatCurrency(totalDebt);
    if (savingsEl) savingsEl.innerText = formatCurrency(totalSavings);
    if (netWorthEl) {
        netWorthEl.innerText = `Patrimonio: ${formatCurrency(balance + totalSavings - totalDebt)}`;
    }
    updateVESDisplay();

    renderTransactions();
    renderDebts();
    renderSavings();
    populateDebtSelect();
    renderSparklines();
    updateCharts();
}

function updateCharts() {
    if (typeof Chart === 'undefined') {
        const wrap = document.querySelector('.canvas-wrap');
        if (wrap) wrap.innerHTML = '<div class="chart-offline">Gráfica no disponible sin conexión</div>';
        return;
    }

    const ctxFlow = document.getElementById('flowChart').getContext('2d');
    const flowCardEl = document.querySelector('.flow-chart-card');
    const incomeColor = getComputedStyle(document.documentElement).getPropertyValue('--income').trim();
    const expenseColor = getComputedStyle(document.documentElement).getPropertyValue('--expense').trim();

    const { labels, values, pointColors, meta } = buildFlowChartSeries();
    flowChartMeta = meta;

    const latestValue = values.length > 0 ? values[values.length - 1] : 0;
    if (flowCardEl) {
        flowCardEl.classList.toggle('is-positive', latestValue > 0);
    }

    const segmentBorderColor = (ctx) => {
        const y0 = ctx.p0.parsed.y;
        const y1 = ctx.p1.parsed.y;
        if (y1 < 0 || y1 < y0) return expenseColor;
        if (y1 > y0 || y1 > 0) return incomeColor;
        return expenseColor;
    };

    const segmentBgColor = (ctx) => {
        const y0 = ctx.p0.parsed.y;
        const y1 = ctx.p1.parsed.y;
        if (y1 < 0 || y1 < y0) return 'rgba(240, 50, 68, 0.22)';
        if (y1 > y0 || y1 > 0) return 'rgba(24, 224, 131, 0.20)';
        return 'rgba(240, 50, 68, 0.05)';
    };

    if (flowChartInstance) {
        flowChartInstance.data.labels = labels;
        flowChartInstance.data.datasets[0].data = values;
        flowChartInstance.data.datasets[0].pointBackgroundColor = pointColors;
        flowChartInstance.update();
    } else {
        flowChartInstance = new Chart(ctxFlow, {
            type: 'line',
            data: {
                labels,
                datasets: [{
                    label: 'Flujo neto (USD)',
                    data: values,
                    borderColor: expenseColor,
                    borderWidth: 2.4,
                    backgroundColor: 'rgba(240, 50, 68, 0.14)',
                    fill: true,
                    tension: 0.35,
                    pointRadius: 3.5,
                    pointHoverRadius: 5.5,
                    pointBackgroundColor: pointColors,
                    pointBorderColor: '#0f0f13',
                    pointBorderWidth: 1.5,
                    segment: {
                        borderColor: segmentBorderColor,
                        backgroundColor: segmentBgColor
                    }
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                onClick: () => openDetailsModal('balance'),
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: '#15151b',
                        borderColor: 'rgba(255, 255, 255, 0.14)',
                        borderWidth: 1,
                        titleColor: '#f5f5f7',
                        bodyColor: '#f5f5f7',
                        callbacks: {
                            title: (items) => {
                                const idx = items[0]?.dataIndex;
                                const tx = flowChartMeta[idx];
                                return tx ? `${tx.desc} (${tx.date})` : (items[0]?.label || '');
                            },
                            label: (ctx) => {
                                const tx = flowChartMeta[ctx.dataIndex];
                                const balText = `Balance: ${formatCurrency(ctx.parsed.y)}`;
                                if (!tx) return ` ${balText}`;
                                const sign = tx.type === 'income' ? '+' : '-';
                                return [` Movimiento: ${sign}${formatCurrency(tx.amount)}`, ` ${balText}`];
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        grid: { color: 'rgba(255,255,255,0.04)' },
                        border: { display: false },
                        ticks: {
                            color: '#6e7280',
                            font: { family: 'Outfit', size: 11 }
                        }
                    },
                    x: {
                        grid: { display: false },
                        border: { display: false },
                        ticks: {
                            color: '#6e7280',
                            font: { family: 'Outfit', size: 11 }
                        }
                    }
                }
            }
        });
    }
}

function populateDebtSelect() {
    const select = document.getElementById('select-debt');
    select.innerHTML = '<option value="">-- Selecciona una deuda --</option>';

    debts.forEach((d, index) => {
        const option = document.createElement('option');
        option.value = index;
        option.textContent = `${d.desc} (${formatCurrency(d.amount)} · ${formatVES(d.amount)})`;
        select.appendChild(option);
    });
}

// Undo Toast
function dismissUndoToast() {
    if (undoTimer) {
        clearTimeout(undoTimer);
        undoTimer = null;
    }
    if (undoToast && undoToast.parentNode) undoToast.parentNode.removeChild(undoToast);
    undoToast = null;
}

function showUndoToast(message, onUndo) {
    dismissUndoToast();

    undoToast = document.createElement('div');
    undoToast.setAttribute('role', 'status');
    undoToast.style.cssText = [
        'position:fixed',
        'left:16px',
        'bottom:16px',
        'z-index:2000',
        'display:flex',
        'align-items:center',
        'gap:12px',
        'max-width:min(340px, calc(100vw - 32px))',
        'padding:10px 14px',
        'border-radius:10px',
        'background:rgba(15,15,19,0.96)',
        'border:1px solid rgba(255,255,255,0.14)',
        'color:#f5f5f7',
        'font:500 0.82rem/1.4 Outfit, sans-serif',
        'box-shadow:0 10px 30px rgba(0,0,0,0.5)'
    ].join(';');

    const text = document.createElement('span');
    text.textContent = message;

    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Deshacer';
    button.style.cssText = [
        'border:none',
        'border-radius:6px',
        'padding:5px 10px',
        'background:rgba(255,255,255,0.1)',
        'color:#f5f5f7',
        'cursor:pointer',
        'font:600 0.78rem Outfit, sans-serif',
        'white-space:nowrap'
    ].join(';');
    button.addEventListener('click', () => {
        const action = onUndo;
        dismissUndoToast();
        if (typeof action === 'function') action();
    });

    undoToast.appendChild(text);
    undoToast.appendChild(button);
    document.body.appendChild(undoToast);
    undoTimer = setTimeout(dismissUndoToast, 7000);
}

// Form edit helpers
const cancelEditBtn = document.getElementById('cancel-edit');

function syncEditControls() {
    if (!cancelEditBtn) return;
    const editing = editingTransactionIndex !== null || editingDebtIndex !== null || editingSavingsIndex !== null;
    cancelEditBtn.style.display = editing ? 'inline-flex' : 'none';
}

function focusEditForm(inputId) {
    const card = document.querySelector('.form-card');
    if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.remove('editing-flash');
        void card.offsetWidth;
        card.classList.add('editing-flash');
        setTimeout(() => card.classList.remove('editing-flash'), 1800);
    }
    const input = document.getElementById(inputId);
    if (input) setTimeout(() => { input.focus({ preventScroll: true }); input.select(); }, 300);
}

function resetTransactionForm() {
    transactionForm.reset();
    editingTransactionIndex = null;
    txSubmitBtn.textContent = 'Agregar Registro';
    formPanelTitle.innerText = 'Nuevo Registro';
    setTxDate(getLocalDateString());
    setTransactionType('income');
    updateConversionPreview();
    syncEditControls();
}

function resetDebtForm() {
    debtForm.reset();
    editingDebtIndex = null;
    debtSubmitBtn.textContent = 'Registrar Deuda';
    formPanelTitle.innerText = 'Nueva Deuda';
    debtCurrencyEl.value = 'USD';
    updateSimpleConversionPreview(debtAmountEl, debtCurrencyEl, debtConversionPreviewEl);
    syncEditControls();
}

function startEditTransaction(index) {
    const t = transactions[index];
    if (!t) return;

    const originalCurrency = (t.originalCurrency === 'EUR' || t.originalCurrency === 'VES') && t.originalAmount
        ? t.originalCurrency
        : 'USD';

    editingTransactionIndex = index;
    document.getElementById('desc').value = t.desc || '';
    amountInputEl.value = originalCurrency === 'USD' ? t.amount : t.originalAmount;
    currencySelectEl.value = originalCurrency;
    setTxDate(t.date || getLocalDateString());
    setTransactionType(t.type === 'expense' ? 'expense' : 'income');

    switchTab('transaction');
    formPanelTitle.innerText = 'Editar Movimiento';
    txSubmitBtn.textContent = 'Guardar Cambios';
    updateConversionPreview();
    syncEditControls();
    focusEditForm('desc');
}

function startEditDebt(index) {
    const d = debts[index];
    if (!d) return;

    editingDebtIndex = index;
    const savedCurrency = ['USD', 'EUR', 'VES'].includes(d.enteredCurrency) ? d.enteredCurrency : 'USD';
    const displayAmount = convertUsdToOriginal(d.amount, savedCurrency);
    const currency = displayAmount === null ? 'USD' : savedCurrency;
    document.getElementById('debt-desc').value = d.desc || '';
    debtCurrencyEl.value = currency;
    debtAmountEl.value = currency === 'USD' ? d.amount : displayAmount;

    switchTab('debt');
    formPanelTitle.innerText = 'Editar Deuda';
    debtSubmitBtn.textContent = 'Guardar Cambios';
    updateSimpleConversionPreview(debtAmountEl, debtCurrencyEl, debtConversionPreviewEl);
    syncEditControls();
    focusEditForm('debt-desc');
}

if (cancelEditBtn) {
    cancelEditBtn.addEventListener('click', () => {
        const wasSavings = editingSavingsIndex !== null;
        const wasDebt = editingDebtIndex !== null;
        if (wasSavings) resetSavingsGoalForm();
        else if (wasDebt) resetDebtForm();
        else resetTransactionForm();
        switchTab(wasSavings ? 'savings' : wasDebt ? 'debt' : 'transaction');
    });
}

// Render Transactions
function renderTransactions() {
    transactionList.innerHTML = '';

    let filteredTransactions = transactions;
    if (filterDate || searchText) {
        filteredTransactions = transactions.filter(t => {
            const matchesDate = filterDate ? t.date === filterDate : true;
            const matchesText = searchText ? t.desc.toLowerCase().includes(searchText.toLowerCase()) : true;
            return matchesDate && matchesText;
        });
    }

    if (filteredTransactions.length === 0) {
        const msg = (filterDate || searchText)
            ? 'No se encontraron movimientos con esos filtros.'
            : 'No hay movimientos registrados.';
        transactionList.innerHTML = `<div class="empty-state">${msg}</div>`;
        return;
    }

    filteredTransactions.slice().reverse().forEach((t) => {
        const originalIndex = transactions.indexOf(t);
        const item = document.createElement('div');
        item.className = 'item-row';

        item.innerHTML = `
            <div class="item-name">
                <span class="item-name-text" title="${t.desc}">${t.desc}</span>
                ${getOriginalCurrencyBadge(t)}
                ${getTransactionRateBadge(t)}
            </div>
            <div class="item-amount ${t.type === 'income' ? 'plus' : 'minus'}">
                ${t.type === 'income' ? '+' : '-'}${formatCurrency(t.amount)}
            </div>
            <div class="item-date">${new Date(t.date + 'T00:00:00').toLocaleDateString()}</div>
            <div class="row-actions">
                <button type="button" class="delete-btn edit-btn row-action-btn" data-action="edit-transaction" data-index="${originalIndex}" title="Editar movimiento" aria-label="Editar movimiento">${EDIT_ICON_SVG}<span class="action-label">Editar</span></button>
                <button type="button" class="delete-btn trash-btn row-action-btn" data-action="delete-transaction" data-index="${originalIndex}" title="Eliminar movimiento" aria-label="Eliminar movimiento">${TRASH_ICON_SVG}</button>
            </div>
        `;
        transactionList.appendChild(item);
    });
}

// Render Debts
function renderDebts() {
    debtList.innerHTML = '';

    const filteredDebts = debtSearchText
        ? debts.filter(d => d.desc.toLowerCase().includes(debtSearchText.toLowerCase()))
        : debts;

    if (filteredDebts.length === 0) {
        const msg = debtSearchText
            ? 'No se encontraron deudas con ese filtro.'
            : 'No tienes deudas pendientes.';
        debtList.innerHTML = `<div class="empty-state">${msg}</div>`;
        return;
    }

    filteredDebts.forEach((d) => {
        const originalIndex = debts.indexOf(d);
        const item = document.createElement('div');
        item.className = 'item-row debt-row';

        item.innerHTML = `
            <div class="item-name">
                <span class="item-name-text" title="${d.desc}">${d.desc}</span>
                ${getDebtRateBadge(d)}
            </div>
            <div class="debt-status-badge">
                <span class="debt-status-dot">!</span>
                <span>Pendiente</span>
            </div>
            <div class="item-amount pending">${formatCurrency(d.amount)}<small class="ves-equivalent">${formatVES(d.amount)}</small></div>
            <div class="row-actions">
                <button type="button" class="delete-btn edit-btn row-action-btn" data-action="edit-debt" data-index="${originalIndex}" title="Editar deuda" aria-label="Editar deuda">${EDIT_ICON_SVG}<span class="action-label">Editar</span></button>
                <button type="button" class="delete-btn trash-btn row-action-btn" data-action="delete-debt" data-index="${originalIndex}" title="Eliminar deuda" aria-label="Eliminar deuda">${TRASH_ICON_SVG}</button>
            </div>
        `;
        debtList.appendChild(item);
    });
}

// Render Savings Goals
function renderSavings() {
    if (!savingsList) return;
    savingsList.innerHTML = '';

    const filteredGoals = savingsSearchText
        ? savings.filter(goal => goal.desc.toLowerCase().includes(savingsSearchText.toLowerCase()))
        : savings;

    if (filteredGoals.length === 0) {
        const msg = savingsSearchText
            ? 'No se encontraron metas con ese filtro.'
            : 'No tienes metas de ahorro. Crea una, por ejemplo “Compra de moto”.';
        savingsList.innerHTML = `<div class="empty-state">${msg}</div>`;
        return;
    }

    filteredGoals.forEach((goal) => {
        const originalIndex = savings.indexOf(goal);
        const savedCents = goalSavedCents(goal);
        const targetCents = toCents(goal.targetAmount);
        const percent = targetCents > 0 ? Math.round((savedCents / targetCents) * 100) : 0;
        const displayPercent = Math.min(percent, 100);
        const saved = fromCents(savedCents);
        const remaining = fromCents(Math.max(targetCents - savedCents, 0));
        const lastContribution = goal.contributions.slice(-1)[0];
        const abonoCount = goal.contributions.length;
        const details = `${abonoCount} abono${abonoCount === 1 ? '' : 's'}${lastContribution ? ` · último ${formatDate(lastContribution.date)}` : ''}`;
        const item = document.createElement('div');
        item.className = `item-row savings-row${percent >= 100 ? ' goal-complete' : ''}`;

        item.innerHTML = `
            <div class="item-name">
                <button type="button" class="goal-name-btn" data-action="view-savings" data-index="${originalIndex}" title="Ver abonos de ${escapeHtml(goal.desc)}">${escapeHtml(goal.desc)}</button>
                ${getGoalRateBadge(goal)}
                <div class="goal-meta">${goal.targetDate ? `Meta: ${formatDate(goal.targetDate)} · ` : ''}${details}</div>
            </div>
            <div class="goal-progress">
                <div class="goal-progress-track"><span class="goal-progress-fill" style="width: ${displayPercent}%"></span></div>
                <div class="goal-progress-label"><span>${percent}%</span><span>${formatCurrency(remaining)} restante</span></div>
            </div>
            <div class="item-amount plus">
                ${formatCurrency(saved)}<small class="ves-equivalent">${formatVES(saved)}</small>
            </div>
            <div class="row-actions">
                <button type="button" class="abono-btn" data-action="abono-savings" data-index="${originalIndex}" title="Registrar abono" aria-label="Registrar abono">Abonar</button>
                <button type="button" class="delete-btn edit-btn row-action-btn" data-action="edit-savings" data-index="${originalIndex}" title="Editar meta" aria-label="Editar meta">${EDIT_ICON_SVG}</button>
                <button type="button" class="delete-btn trash-btn row-action-btn" data-action="delete-savings" data-index="${originalIndex}" title="Eliminar meta" aria-label="Eliminar meta">${TRASH_ICON_SVG}</button>
            </div>
        `;
        savingsList.appendChild(item);
    });
}

function populateSavingsSelect() {
    const select = document.getElementById('select-savings');
    if (!select) return;

    const previous = select.value;
    select.innerHTML = '<option value="">-- Selecciona una meta --</option>';

    savings.forEach((goal, index) => {
        const option = document.createElement('option');
        option.value = index;
        const saved = fromCents(goalSavedCents(goal));
        option.textContent = `${goal.desc} (${formatCurrency(saved)} de ${formatCurrency(goal.targetAmount)})`;
        select.appendChild(option);
    });

    if (previous !== '' && savings[Number(previous)]) select.value = previous;
}

// List row actions (delegación: funciona también en pantallas táctiles)
function handleListAction(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;

    const index = Number(button.dataset.index);
    if (!Number.isInteger(index) || index < 0) return;

    switch (button.dataset.action) {
        case 'edit-transaction': startEditTransaction(index); break;
        case 'delete-transaction': deleteTransaction(index); break;
        case 'edit-debt': startEditDebt(index); break;
        case 'delete-debt': deleteDebt(index); break;
        case 'edit-savings': startEditSavings(index); break;
        case 'delete-savings': deleteSavingsGoal(index); break;
        case 'abono-savings': selectSavingsForPayment(index); break;
        case 'view-savings': openSavingsDetailsModal(index); break;
    }
}

transactionList.addEventListener('click', handleListAction);
debtList.addEventListener('click', handleListAction);
if (savingsList) savingsList.addEventListener('click', handleListAction);

// Currency Preview & Type Toggles
const amountInputEl = document.getElementById('amount');
const currencySelectEl = document.getElementById('currency');
const conversionPreviewEl = document.getElementById('conversion-preview');
const debtAmountEl = document.getElementById('debt-amount');
const debtCurrencyEl = document.getElementById('debt-currency');
const debtConversionPreviewEl = document.getElementById('debt-conversion-preview');
const paymentAmountEl = document.getElementById('payment-amount');
const paymentCurrencyEl = document.getElementById('payment-currency');
const paymentConversionPreviewEl = document.getElementById('payment-conversion-preview');
const savingsDescEl = document.getElementById('savings-desc');
const savingsTargetEl = document.getElementById('savings-target');
const savingsCurrencyEl = document.getElementById('savings-currency');
const savingsDateEl = document.getElementById('savings-date');
const savingsTargetPreviewEl = document.getElementById('savings-target-preview');
const selectSavingsEl = document.getElementById('select-savings');
const savingsPaymentAmountEl = document.getElementById('savings-payment-amount');
const savingsPaymentCurrencyEl = document.getElementById('savings-payment-currency');
const savingsPaymentDateEl = document.getElementById('savings-payment-date');
const savingsPaymentPreviewEl = document.getElementById('savings-payment-preview');
const typeHiddenEl = document.getElementById('type');
const typeToggleBtns = document.querySelectorAll('.type-toggle-btn');

function setTransactionType(nextType) {
    typeHiddenEl.value = nextType;
    typeToggleBtns.forEach(btn => {
        const isActive = btn.dataset.type === nextType;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });
}

typeToggleBtns.forEach(btn => {
    btn.addEventListener('click', () => setTransactionType(btn.dataset.type));
});

function hideConversionPreview(previewEl = conversionPreviewEl) {
    if (!previewEl) return;
    previewEl.style.display = 'none';
    previewEl.classList.remove('error');
}

function showConversionError(message, previewEl = conversionPreviewEl) {
    if (!previewEl) return;
    previewEl.classList.add('error');
    previewEl.innerText = message;
    previewEl.style.display = 'block';
}

function conversionDate() {
    return txDateInput?.value || getLocalDateString();
}

function rateMissingMessage(date) {
    return `No hay tasa guardada para el ${date}. Ajusta la tasa en BCV para esa fecha.`;
}

function updateConversionPreview() {
    if (!conversionPreviewEl || !currencySelectEl) return;
    const currency = currencySelectEl.value;
    const date = conversionDate();
    amountInputEl.placeholder = currency === 'VES' ? '0,00 Bs.' : currency === 'EUR' ? '0,00 €' : '0.00';

    if (currency === 'USD') {
        hideConversionPreview();
        return;
    }

    const rate = getRateForDate(date);
    if (!rate?.usdRate || (currency === 'EUR' && !rate.eurRate)) {
        showConversionError(rateMissingMessage(date));
        return;
    }

    const rawAmount = parseFloat(amountInputEl.value) || 0;
    conversionPreviewEl.classList.remove('error');

    if (currency === 'VES') {
        const convertedUsd = convertVesToUsd(rawAmount, date);
        conversionPreviewEl.innerText = `≈ ${formatCurrency(convertedUsd)} USD · tasa ${formatRateCompact(rate.usdRate)} Bs./$ del ${date}`;
    } else {
        const convertedUsd = convertEurToUsd(rawAmount, date);
        conversionPreviewEl.innerText = `≈ ${formatCurrency(convertedUsd)} USD · tasa del ${date}`;
    }
    conversionPreviewEl.style.display = 'block';
}

function updateSimpleConversionPreview(amountEl, currencyEl, previewEl) {
    if (!amountEl || !currencyEl || !previewEl) return;
    const currency = currencyEl.value;
    const date = getLocalDateString();
    amountEl.placeholder = currency === 'VES' ? '0,00 Bs.' : currency === 'EUR' ? '0,00 €' : '0.00';

    if (currency === 'USD') {
        hideConversionPreview(previewEl);
        return;
    }

    const rate = getRateForDate(date);
    if (!rate?.usdRate || (currency === 'EUR' && !rate.eurRate)) {
        showConversionError(rateMissingMessage(date), previewEl);
        return;
    }

    const rawAmount = parseFloat(amountEl.value) || 0;
    previewEl.classList.remove('error');

    if (currency === 'VES') {
        const convertedUsd = convertVesToUsd(rawAmount, date);
        previewEl.innerText = `≈ ${formatCurrency(convertedUsd)} USD · tasa ${formatRateCompact(rate.usdRate)} Bs./$ del ${date}`;
    } else {
        const convertedUsd = convertEurToUsd(rawAmount, date);
        previewEl.innerText = `≈ ${formatCurrency(convertedUsd)} USD · tasa € ${formatRateCompact(rate.eurRate)} del ${date}`;
    }
    previewEl.style.display = 'block';
}

function updateDatedConversionPreview(amountEl, currencyEl, previewEl, dateEl) {
    if (!amountEl || !currencyEl || !previewEl) return;
    const currency = currencyEl.value;
    const date = typeof dateEl === 'string' ? dateEl : (dateEl?.value || getLocalDateString());
    amountEl.placeholder = currency === 'VES' ? '0,00 Bs.' : currency === 'EUR' ? '0,00 €' : '0.00';

    if (currency === 'USD') {
        hideConversionPreview(previewEl);
        return;
    }

    const rate = getRateForDate(date);
    if (!rate?.usdRate || (currency === 'EUR' && !rate.eurRate)) {
        showConversionError(rateMissingMessage(date), previewEl);
        return;
    }

    const rawAmount = parseFloat(amountEl.value) || 0;
    previewEl.classList.remove('error');

    if (currency === 'VES') {
        const convertedUsd = convertVesToUsd(rawAmount, date);
        previewEl.innerText = `≈ ${formatCurrency(convertedUsd)} USD · tasa ${formatRateCompact(rate.usdRate)} Bs./$ del ${date}`;
    } else {
        const convertedUsd = convertEurToUsd(rawAmount, date);
        previewEl.innerText = `≈ ${formatCurrency(convertedUsd)} USD · tasa € ${formatRateCompact(rate.eurRate)} del ${date}`;
    }
    previewEl.style.display = 'block';
}

function updateSavingsPreviews() {
    updateDatedConversionPreview(savingsTargetEl, savingsCurrencyEl, savingsTargetPreviewEl, getLocalDateString());
    updateDatedConversionPreview(savingsPaymentAmountEl, savingsPaymentCurrencyEl, savingsPaymentPreviewEl, savingsPaymentDateEl);
}

function updateDebtPaymentPreviews() {
    updateConversionPreview();
    updateSimpleConversionPreview(debtAmountEl, debtCurrencyEl, debtConversionPreviewEl);
    updateSimpleConversionPreview(paymentAmountEl, paymentCurrencyEl, paymentConversionPreviewEl);
}

amountInputEl.addEventListener('input', updateConversionPreview);
currencySelectEl.addEventListener('change', updateConversionPreview);
debtAmountEl.addEventListener('input', () => updateSimpleConversionPreview(debtAmountEl, debtCurrencyEl, debtConversionPreviewEl));
debtCurrencyEl.addEventListener('change', () => updateSimpleConversionPreview(debtAmountEl, debtCurrencyEl, debtConversionPreviewEl));
paymentAmountEl.addEventListener('input', () => updateSimpleConversionPreview(paymentAmountEl, paymentCurrencyEl, paymentConversionPreviewEl));
paymentCurrencyEl.addEventListener('change', () => updateSimpleConversionPreview(paymentAmountEl, paymentCurrencyEl, paymentConversionPreviewEl));
savingsTargetEl.addEventListener('input', () => updateDatedConversionPreview(savingsTargetEl, savingsCurrencyEl, savingsTargetPreviewEl, getLocalDateString()));
savingsCurrencyEl.addEventListener('change', () => updateDatedConversionPreview(savingsTargetEl, savingsCurrencyEl, savingsTargetPreviewEl, getLocalDateString()));
savingsPaymentAmountEl.addEventListener('input', () => updateDatedConversionPreview(savingsPaymentAmountEl, savingsPaymentCurrencyEl, savingsPaymentPreviewEl, savingsPaymentDateEl));
savingsPaymentCurrencyEl.addEventListener('change', () => updateDatedConversionPreview(savingsPaymentAmountEl, savingsPaymentCurrencyEl, savingsPaymentPreviewEl, savingsPaymentDateEl));
savingsPaymentDateEl.addEventListener('change', () => updateDatedConversionPreview(savingsPaymentAmountEl, savingsPaymentCurrencyEl, savingsPaymentPreviewEl, savingsPaymentDateEl));

// Range Toggle Handlers (Mes / Semana)
document.querySelectorAll('.range-switch').forEach(btn => {
    btn.addEventListener('click', () => {
        chartRange = btn.dataset.range;
        document.querySelectorAll('.range-switch').forEach(b => b.classList.toggle('active', b === btn));
        updateCharts();
    });
});

// Add Transaction
transactionForm.addEventListener('submit', (e) => {
    e.preventDefault();

    syncTxDateFromDisplay();
    if (!txDateInput.value) {
        showAlertModal('Fecha inválida', 'Escribe la fecha en formato AAAA-MM-DD o usa el botón de calendario.');
        if (txDateDisplay) txDateDisplay.focus();
        return;
    }
    const localDate = txDateInput.value;
    const rawAmount = parseFloat(amountInputEl.value);
    const currency = currencySelectEl.value;
    const selectedType = typeHiddenEl.value || 'income';

    let finalUsdAmount = rawAmount;
    if (currency === 'EUR') {
        const converted = convertEurToUsd(rawAmount, localDate);
        if (converted === null) {
            updateConversionPreview();
            return;
        }
        finalUsdAmount = converted;
    } else if (currency === 'VES') {
        const converted = convertVesToUsd(rawAmount, localDate);
        if (converted === null) {
            updateConversionPreview();
            return;
        }
        finalUsdAmount = converted;
    }

    finalUsdAmount = fromCents(toCents(finalUsdAmount));

    const usedRate = getRateForDate(localDate);
    const nextTransaction = {
        desc: document.getElementById('desc').value,
        amount: finalUsdAmount,
        type: selectedType,
        date: localDate,
        originalCurrency: currency,
        ...(currency === 'EUR' || currency === 'VES' ? { originalAmount: rawAmount } : {}),
        ...(usedRate ? { usedUsdRate: usedRate.usdRate, usedEurRate: usedRate.eurRate || null } : {})
    };

    // Si se edita un abono a una meta, el registro de la meta sigue al movimiento.
    const editedTransaction = editingTransactionIndex !== null ? transactions[editingTransactionIndex] : null;
    if (editedTransaction?.savingsRef) {
        const linked = findSavingsContribution(editedTransaction.savingsRef);
        if (linked) {
            if (selectedType === 'expense') {
                linked.contribution.date = localDate;
                linked.contribution.amount = finalUsdAmount;
                linked.contribution.originalCurrency = currency;
                if (currency === 'USD') delete linked.contribution.originalAmount;
                else linked.contribution.originalAmount = fromCents(toCents(rawAmount));
                if (usedRate) {
                    linked.contribution.usedUsdRate = usedRate.usdRate;
                    linked.contribution.usedEurRate = usedRate.eurRate || null;
                } else {
                    delete linked.contribution.usedUsdRate;
                    delete linked.contribution.usedEurRate;
                }
                nextTransaction.savingsRef = editedTransaction.savingsRef;
            } else {
                removeSavingsContribution(editedTransaction.savingsRef);
                delete nextTransaction.savingsRef;
            }
        }
    }

    if (editingTransactionIndex !== null && transactions[editingTransactionIndex]) {
        transactions[editingTransactionIndex] = nextTransaction;
    } else {
        transactions.push(nextTransaction);
    }

    saveData();
    updateUI();
    resetTransactionForm();
    formPanelTitle.innerText = 'Nuevo Registro';
});

// Add Debt
debtForm.addEventListener('submit', (e) => {
    e.preventDefault();

    const desc = document.getElementById('debt-desc').value;
    const rawAmount = parseFloat(debtAmountEl.value);
    const currency = debtCurrencyEl.value;
    let amount = fromCents(toCents(rawAmount));
    if (currency === 'EUR') {
        const converted = convertEurToUsd(rawAmount);
        if (converted === null) {
            updateSimpleConversionPreview(debtAmountEl, debtCurrencyEl, debtConversionPreviewEl);
            return;
        }
        amount = converted;
    } else if (currency === 'VES') {
        const converted = convertVesToUsd(rawAmount);
        if (converted === null) {
            updateSimpleConversionPreview(debtAmountEl, debtCurrencyEl, debtConversionPreviewEl);
            return;
        }
        amount = converted;
    }
    if (amount <= 0) return;

    const usedRate = getRateForDate(getLocalDateString());
    const rateFields = usedRate
        ? { usedUsdRate: usedRate.usdRate, usedEurRate: usedRate.eurRate || null }
        : {};

    if (editingDebtIndex !== null && debts[editingDebtIndex]) {
        debts[editingDebtIndex] = { ...debts[editingDebtIndex], desc, amount, enteredCurrency: currency, ...rateFields };
    } else {
        debts.push({ id: Date.now(), desc, amount, enteredCurrency: currency, ...rateFields });
    }

    saveData();
    updateUI();
    resetDebtForm();
    formPanelTitle.innerText = 'Nueva Deuda';
});

// Add Payment (Abono)
paymentForm.addEventListener('submit', (e) => {
    e.preventDefault();

    const debtIndex = document.getElementById('select-debt').value;
    const debt = debts[debtIndex];
    if (debtIndex === '' || !debt) return;

    const rawPayment = parseFloat(paymentAmountEl.value);
    const paymentCurrency = paymentCurrencyEl.value;
    let paymentUsd = fromCents(toCents(rawPayment));
    if (paymentCurrency === 'EUR') {
        const converted = convertEurToUsd(rawPayment);
        if (converted === null) {
            updateSimpleConversionPreview(paymentAmountEl, paymentCurrencyEl, paymentConversionPreviewEl);
            return;
        }
        paymentUsd = converted;
    } else if (paymentCurrency === 'VES') {
        const converted = convertVesToUsd(rawPayment);
        if (converted === null) {
            updateSimpleConversionPreview(paymentAmountEl, paymentCurrencyEl, paymentConversionPreviewEl);
            return;
        }
        paymentUsd = converted;
    }

    const paymentCents = toCents(paymentUsd);
    const debtCents = toCents(debt.amount);
    if (paymentCents <= 0) return;

    if (paymentCents > debtCents) {
        const enteredAmount = paymentCurrency === 'VES'
            ? `${formatVesValue(rawPayment)} (≈ ${formatCurrency(paymentUsd)})`
            : paymentCurrency === 'EUR'
                ? `${formatEUR(rawPayment)} (≈ ${formatCurrency(paymentUsd)})`
                : formatCurrency(paymentUsd);
        showAlertModal(
            'No se puede realizar el abono',
            `El monto ingresado (${enteredAmount}) supera el saldo pendiente de la deuda (${formatCurrency(debt.amount)} · ${formatVES(debt.amount)}). Ingresa un monto menor o igual al saldo.`
        );
        return;
    }

    debt.amount = fromCents(debtCents - paymentCents);
    const amountToPay = paymentUsd;
    const paymentDate = getLocalDateString();
    const paymentRate = getRateForDate(paymentDate);

    transactions.push({
        desc: `Abono a deuda: ${debt.desc}`,
        amount: amountToPay,
        type: 'expense',
        date: paymentDate,
        originalCurrency: paymentCurrency,
        ...(paymentCurrency === 'VES' || paymentCurrency === 'EUR' ? { originalAmount: fromCents(toCents(rawPayment)) } : {}),
        ...(paymentRate ? { usedUsdRate: paymentRate.usdRate, usedEurRate: paymentRate.eurRate || null } : {})
    });

    if (debt.amount <= 0) {
        debts.splice(debtIndex, 1);
    }

    if (editingDebtIndex === Number(debtIndex)) resetDebtForm();
    else if (editingDebtIndex > Number(debtIndex)) editingDebtIndex--;

    saveData();
    updateUI();
    paymentForm.reset();
    paymentCurrencyEl.value = 'USD';
    updateSimpleConversionPreview(paymentAmountEl, paymentCurrencyEl, paymentConversionPreviewEl);
    switchTab('transaction');
});

// Savings Goals
function resetSavingsGoalForm() {
    if (!savingsGoalForm) return;
    savingsGoalForm.reset();
    editingSavingsIndex = null;
    if (savingsGoalSubmitBtn) savingsGoalSubmitBtn.textContent = 'Crear meta';
    if (savingsCurrencyEl) savingsCurrencyEl.value = 'USD';
    updateSavingsPreviews();
    syncEditControls();
}

function resetSavingsPaymentForm() {
    if (!savingsPaymentForm) return;
    savingsPaymentForm.reset();
    if (savingsPaymentCurrencyEl) savingsPaymentCurrencyEl.value = 'USD';
    if (savingsPaymentDateEl) savingsPaymentDateEl.value = getLocalDateString();
    updateSavingsPreviews();
}

function startEditSavings(index) {
    const goal = savings[index];
    if (!goal) return;

    editingSavingsIndex = index;
    savingsDescEl.value = goal.desc;
    savingsTargetEl.value = goal.originalTargetAmount ?? goal.targetAmount;
    savingsCurrencyEl.value = goal.enteredCurrency || 'USD';
    savingsDateEl.value = goal.targetDate || '';
    if (savingsGoalSubmitBtn) savingsGoalSubmitBtn.textContent = 'Guardar Cambios';
    switchTab('savings');
    formPanelTitle.innerText = 'Editar Meta';
    updateSavingsPreviews();
    focusEditForm('savings-desc');
}

function selectSavingsForPayment(index) {
    if (!savings[index]) return;
    populateSavingsSelect();
    switchTab('savings');
    if (selectSavingsEl) selectSavingsEl.value = String(index);
    formPanelTitle.innerText = 'Abonar a Meta';
    focusEditForm('savings-payment-amount');
}

if (savingsGoalForm) {
    savingsGoalForm.addEventListener('submit', (e) => {
        e.preventDefault();

        const desc = savingsDescEl.value.trim();
        const rawTarget = parseFloat(savingsTargetEl.value);
        const currency = savingsCurrencyEl.value;
        const today = getLocalDateString();

        if (!desc || !Number.isFinite(rawTarget) || rawTarget <= 0) return;

        let targetUsd = fromCents(toCents(rawTarget));
        if (currency === 'EUR') {
            const converted = convertEurToUsd(rawTarget, today);
            if (converted === null) {
                updateSavingsPreviews();
                return;
            }
            targetUsd = converted;
        } else if (currency === 'VES') {
            const converted = convertVesToUsd(rawTarget, today);
            if (converted === null) {
                updateSavingsPreviews();
                return;
            }
            targetUsd = converted;
        }
        targetUsd = fromCents(toCents(targetUsd));
        if (targetUsd <= 0) return;

        const usedRate = getRateForDate(today);
        const rateFields = usedRate
            ? { usedUsdRate: usedRate.usdRate, usedEurRate: usedRate.eurRate || null }
            : { usedUsdRate: null, usedEurRate: null };
        const originalFields = currency === 'USD'
            ? {}
            : { originalTargetAmount: fromCents(toCents(rawTarget)) };

        if (editingSavingsIndex !== null && savings[editingSavingsIndex]) {
            const updated = {
                ...savings[editingSavingsIndex],
                desc,
                targetAmount: targetUsd,
                enteredCurrency: currency,
                targetDate: savingsDateEl.value || '',
                ...rateFields
            };
            delete updated.originalTargetAmount;
            Object.assign(updated, originalFields);
            savings[editingSavingsIndex] = updated;
        } else {
            savings.push({
                id: createId('meta'),
                createdAt: new Date().toISOString(),
                desc,
                targetAmount: targetUsd,
                enteredCurrency: currency,
                targetDate: savingsDateEl.value || '',
                contributions: [],
                ...rateFields,
                ...originalFields
            });
        }

        saveData();
        updateUI();
        resetSavingsGoalForm();
        formPanelTitle.innerText = 'Metas de Ahorro';
    });
}

if (savingsPaymentForm) {
    savingsPaymentForm.addEventListener('submit', (e) => {
        e.preventDefault();

        const index = Number(selectSavingsEl.value);
        const goal = savings[index];
        if (!Number.isInteger(index) || !goal) {
            showAlertModal('Meta no encontrada', 'Selecciona una meta antes de registrar el abono.');
            return;
        }

        const rawAmount = parseFloat(savingsPaymentAmountEl.value);
        const currency = savingsPaymentCurrencyEl.value;
        const date = savingsPaymentDateEl.value || getLocalDateString();

        if (!isValidTxDate(date)) {
            showAlertModal('Fecha inválida', 'Escribe una fecha válida para el abono.');
            return;
        }

        let amountUsd = fromCents(toCents(rawAmount));
        if (currency === 'EUR') {
            const converted = convertEurToUsd(rawAmount, date);
            if (converted === null) {
                updateSavingsPreviews();
                return;
            }
            amountUsd = converted;
        } else if (currency === 'VES') {
            const converted = convertVesToUsd(rawAmount, date);
            if (converted === null) {
                updateSavingsPreviews();
                return;
            }
            amountUsd = converted;
        }
        amountUsd = fromCents(toCents(amountUsd));
        if (amountUsd <= 0) return;

        const usedRate = getRateForDate(date);
        const rateFields = usedRate
            ? { usedUsdRate: usedRate.usdRate, usedEurRate: usedRate.eurRate || null }
            : {};
        const originalFields = currency === 'USD'
            ? {}
            : { originalAmount: fromCents(toCents(rawAmount)) };
        const contributionId = createId('abono');

        goal.contributions.push({
            id: contributionId,
            date,
            amount: amountUsd,
            originalCurrency: currency,
            ...originalFields,
            ...rateFields,
            transactionRef: contributionId
        });

        transactions.push({
            desc: `Abono a meta: ${goal.desc}`,
            amount: amountUsd,
            type: 'expense',
            date,
            originalCurrency: currency,
            ...originalFields,
            ...rateFields,
            savingsRef: contributionId
        });

        saveData();
        updateUI();
        resetSavingsPaymentForm();
        formPanelTitle.innerText = 'Metas de Ahorro';

        if (goalSavedCents(goal) >= toCents(goal.targetAmount)) {
            showAlertModal('¡Meta alcanzada!', `Ya completaste “${goal.desc}”. Puedes seguir abonando o crear una nueva meta.`);
        }
    });
}

function deleteSavingsGoal(index) {
    const goal = savings[index];
    if (!goal) return;

    openConfirmModal(
        'Eliminar meta de ahorro',
        `¿Eliminar “${goal.desc}”? También se borrarán sus ${goal.contributions.length} abonos del historial.`,
        () => {
            const refs = new Set(
                goal.contributions.map(c => c.transactionRef || c.id).filter(Boolean)
            );
            const removedTransactions = [];
            transactions.forEach((transaction, txIndex) => {
                if (transaction.savingsRef && refs.has(transaction.savingsRef)) {
                    removedTransactions.push({ index: txIndex, transaction });
                }
            });
            removedTransactions.reverse().forEach(({ index: txIndex }) => transactions.splice(txIndex, 1));

            const [removedGoal] = savings.splice(index, 1);
            saveData();
            updateUI();
            showUndoToast('Meta eliminada', () => {
                savings.splice(index, 0, removedGoal);
                removedTransactions.forEach(({ index: txIndex, transaction }) => {
                    transactions.splice(Math.min(txIndex, transactions.length), 0, transaction);
                });
                saveData();
                updateUI();
            });
        },
        'Eliminar'
    );
}

function openSavingsDetailsModal(index) {
    const goal = savings[index];
    if (!goal) return;

    const modal = document.getElementById('details-modal');
    const title = document.getElementById('modal-title');
    const tbody = document.getElementById('modal-body');
    title.innerText = `Abonos: ${goal.desc}`;
    tbody.innerHTML = '';

    const activeContributions = goal.contributions
        .filter(c => contributionCents(c) > 0)
        .sort((a, b) => a.date.localeCompare(b.date));

    if (activeContributions.length === 0) {
        tbody.innerHTML = '<tr><td colspan="3" style="text-align: center; padding: 2rem;">Aún no hay abonos registrados.</td></tr>';
    } else {
        let totalCents = 0;
        activeContributions.forEach((contribution, position) => {
            const cents = contributionCents(contribution);
            totalCents += cents;
            tbody.innerHTML += `
                <tr>
                    <td>${formatDate(contribution.date)}</td>
                    <td>Abono ${position + 1} ${getContributionBadge(contribution)}</td>
                    <td>${formatCurrency(fromCents(cents))}</td>
                </tr>
            `;
        });
        tbody.innerHTML += `
            <tr style="background: rgba(255,255,255,0.04);">
                <td colspan="2" style="text-align: right; padding: 1.15rem 1rem; font-weight: 600;">TOTAL AHORRADO:</td>
                <td style="padding: 1.15rem 1rem; font-weight: 700; color: var(--savings);">${formatCurrency(fromCents(totalCents))}</td>
            </tr>
        `;
    }

    modal.style.display = 'flex';
    focusModal(modal);
}

// Filter & Clear Handlers
const dateFilterEl = document.getElementById('date-filter');
const searchInputEl = document.getElementById('search-input');
const debtSearchInputEl = document.getElementById('debt-search-input');
const savingsSearchInputEl = document.getElementById('savings-search-input');
const confirmModal = document.getElementById('confirm-modal');
const confirmTitleEl = document.getElementById('confirm-title');
const confirmMessageEl = document.getElementById('confirm-message');
const confirmCancelBtn = document.getElementById('confirm-cancel');
const confirmAcceptBtn = document.getElementById('confirm-accept');

dateFilterEl.addEventListener('click', () => {
    if (typeof dateFilterEl.showPicker === 'function') {
        try {
            dateFilterEl.showPicker();
        } catch {
            // Ignore browsers that restrict showPicker()
        }
    }
});

dateFilterEl.addEventListener('change', (e) => {
    filterDate = e.target.value;
    renderTransactions();
});

searchInputEl.addEventListener('input', (e) => {
    searchText = e.target.value;
    renderTransactions();
});

debtSearchInputEl.addEventListener('input', (e) => {
    debtSearchText = e.target.value;
    renderDebts();
});

if (savingsSearchInputEl) {
    savingsSearchInputEl.addEventListener('input', (e) => {
        savingsSearchText = e.target.value;
        renderSavings();
    });
}

function resetTransactionFilters() {
    filterDate = '';
    searchText = '';
    dateFilterEl.value = '';
    searchInputEl.value = '';
    updateUI();
}

function resetDebtFilters() {
    debtSearchText = '';
    debtSearchInputEl.value = '';
    updateUI();
}

function openConfirmModal(title, message, onConfirm, confirmLabel = 'Limpiar') {
    confirmTitleEl.innerText = title;
    confirmMessageEl.innerText = message;
    if (confirmAcceptBtn) confirmAcceptBtn.textContent = confirmLabel;
    pendingConfirmAction = onConfirm;
    confirmModal.style.display = 'flex';
    focusModal(confirmModal);
}

function closeConfirmModal() {
    confirmModal.style.display = 'none';
    pendingConfirmAction = null;
}

// Alert modal (avisos que requieren acknowledgement)
const alertModal = document.getElementById('alert-modal');
const alertTitleEl = document.getElementById('alert-title');
const alertMessageEl = document.getElementById('alert-message');
const alertAcceptBtn = document.getElementById('alert-accept');

function showAlertModal(title, message) {
    alertTitleEl.textContent = title;
    alertMessageEl.textContent = message;
    alertModal.style.display = 'flex';
    focusModal(alertModal);
}

function closeAlertModal() {
    alertModal.style.display = 'none';
}

if (alertAcceptBtn) alertAcceptBtn.addEventListener('click', closeAlertModal);

// Cuenta / sincronización
const authModal = document.getElementById('auth-modal');
const cloudBtn = document.getElementById('cloud-btn');
const authCancelBtn = document.getElementById('auth-cancel');
const authChoice = document.getElementById('auth-choice');
const authForm = document.getElementById('auth-form');
const authFormTitle = document.getElementById('auth-form-title');
const authSubmitBtn = document.getElementById('auth-submit');
const authSendBtn = document.getElementById('auth-send');
const authHaveAccountBtn = document.getElementById('auth-have-account');
const authCreateAccountBtn = document.getElementById('auth-create-account');
const authBackBtn = document.getElementById('auth-back');
const authRecoverBtn = document.getElementById('auth-recover');
const authOfflineBtn = document.getElementById('auth-offline');
const authSavePasswordBtn = document.getElementById('auth-save-password');
const authSyncNowBtn = document.getElementById('auth-sync-now');
const authSignoutBtn = document.getElementById('auth-signout');

let authRequired = false;
let authMode = 'login';
let authGateDismissed = false;
try {
    authGateDismissed = sessionStorage.getItem('finanzaspro-auth-skipped') === '1';
} catch (error) {
    authGateDismissed = false;
}

function showAuthChoice() {
    authMode = 'login';
    if (authChoice) authChoice.style.display = 'block';
    if (authForm) authForm.style.display = 'none';
    const status = document.getElementById('auth-status');
    if (status) status.textContent = '';
}

function showAuthForm(mode) {
    authMode = mode;
    if (authChoice) authChoice.style.display = 'none';
    if (authForm) authForm.style.display = 'block';
    if (authFormTitle) authFormTitle.textContent = mode === 'signup' ? 'Crear cuenta' : 'Iniciar sesión';
    if (authSubmitBtn) authSubmitBtn.textContent = mode === 'signup' ? 'Crear cuenta' : 'Entrar';
    const status = document.getElementById('auth-status');
    if (status) status.textContent = '';
    const emailInput = document.getElementById('auth-email');
    if (emailInput) setTimeout(() => emailInput.focus(), 0);
}

function openAuthModal({ forced = false } = {}) {
    if (forced) authRequired = true;
    showAuthChoice();
    if (authOfflineBtn) authOfflineBtn.style.display = navigator.onLine ? 'none' : 'inline-flex';
    setCloudStatus(authSession ? 'Sincronización automática activada.' : 'Inicia sesión o crea una cuenta para sincronizar tus movimientos.');
    updateCloudUi();
    authModal.style.display = 'flex';
    focusModal(authModal);
}

function closeAuthModal({ force = false } = {}) {
    if (authRequired && !force && !authSession && !authGateDismissed) {
        const status = document.getElementById('auth-status');
        if (status && authForm.style.display !== 'none') {
            status.textContent = 'Inicia sesión, crea una cuenta o continúa sin conexión para usar la app.';
        } else {
            showAlertModal('Acceso requerido', 'Inicia sesión o crea una cuenta para continuar. Si estás sin conexión, usa “Continuar sin conexión”.');
        }
        return;
    }
    authModal.style.display = 'none';
}

if (cloudBtn) cloudBtn.addEventListener('click', () => openAuthModal());
if (authCancelBtn) authCancelBtn.addEventListener('click', () => closeAuthModal());
if (authHaveAccountBtn) authHaveAccountBtn.addEventListener('click', () => showAuthForm('login'));
if (authCreateAccountBtn) authCreateAccountBtn.addEventListener('click', () => showAuthForm('signup'));
if (authBackBtn) authBackBtn.addEventListener('click', showAuthChoice);
if (authRecoverBtn) authRecoverBtn.addEventListener('click', recoverPassword);
if (authOfflineBtn) {
    authOfflineBtn.addEventListener('click', () => {
        authGateDismissed = true;
        authRequired = false;
        try {
            sessionStorage.setItem('finanzaspro-auth-skipped', '1');
        } catch (error) {
            // Sin almacenamiento de sesión: la opción sigue funcionando en esta visita.
        }
        closeAuthModal({ force: true });
        showAlertModal('Modo sin conexión', 'Puedes seguir registrando movimientos en este dispositivo. Se subirán cuando inicies sesión con conexión.');
    });
}
if (authSubmitBtn) authSubmitBtn.addEventListener('click', () => {
    if (authMode === 'signup') signUpWithPassword();
    else signInWithPassword();
});
if (authSendBtn) authSendBtn.addEventListener('click', sendMagicLink);
if (authSavePasswordBtn) authSavePasswordBtn.addEventListener('click', saveAccountPassword);
if (authSyncNowBtn) authSyncNowBtn.addEventListener('click', () => syncNow());
if (authSignoutBtn) {
    authSignoutBtn.addEventListener('click', () => {
        clearAuthSession();
        localStorage.removeItem(PENDING_SYNC_KEY);
        showAlertModal('Sesión cerrada', 'Tus movimientos siguen guardados en este dispositivo.');
        openAuthModal({ forced: true });
    });
}

// PWA install
const installModal = document.getElementById('install-modal');
const installBtn = document.getElementById('install-btn');
const installCancelBtn = document.getElementById('install-cancel');
const installAndroidBtn = document.getElementById('install-android-btn');
const installIosBtn = document.getElementById('install-ios-btn');
const installAndroidHint = document.getElementById('install-android-hint');
const installIosHint = document.getElementById('install-ios-hint');
let deferredInstallPrompt = null;

function openInstallModal() {
    if (installAndroidBtn) installAndroidBtn.style.display = deferredInstallPrompt ? 'inline-flex' : 'none';
    if (installAndroidHint) {
        installAndroidHint.textContent = deferredInstallPrompt
            ? 'Tu navegador puede instalar la app directamente.'
            : 'Si no aparece el botón, usa el menú ⋮ de Chrome.';
    }
    if (installIosHint) installIosHint.textContent = '';
    installModal.style.display = 'flex';
    focusModal(installModal);
}

function closeInstallModal() {
    installModal.style.display = 'none';
}

if (installBtn) installBtn.addEventListener('click', openInstallModal);
if (installCancelBtn) installCancelBtn.addEventListener('click', closeInstallModal);

window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
});

window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    closeInstallModal();
    showAlertModal('Aplicación instalada', 'Ya puedes abrir KontaKei desde la pantalla de inicio.');
});

if (installAndroidBtn) {
    installAndroidBtn.addEventListener('click', async () => {
        if (!deferredInstallPrompt) return;
        const promptEvent = deferredInstallPrompt;
        deferredInstallPrompt = null;
        promptEvent.prompt();
        await promptEvent.userChoice;
        closeInstallModal();
    });
}

if (installIosBtn) {
    installIosBtn.addEventListener('click', async () => {
        const url = location.href.split('?')[0];
        try {
            await navigator.clipboard.writeText(url);
            if (installIosHint) installIosHint.textContent = 'Enlace copiado. Ábrelo en Safari para instalar.';
        } catch (error) {
            if (installIosHint) installIosHint.textContent = url;
        }
    });
}

document.getElementById('clear-filter').addEventListener('click', () => {
    if (transactions.length > 0) {
        openConfirmModal(
            'Limpiar historial',
            '¿Deseas eliminar todos los movimientos registrados? Esta acción no se puede deshacer.',
            () => {
                transactions = [];
                saveData();
                resetTransactionFilters();
            }
        );
        return;
    }
    resetTransactionFilters();
});

document.getElementById('clear-debts').addEventListener('click', () => {
    if (debts.length > 0) {
        openConfirmModal(
            'Limpiar deudas',
            '¿Deseas eliminar todas las deudas pendientes? Esta acción no se puede deshacer.',
            () => {
                debts = [];
                saveData();
                resetDebtFilters();
            }
        );
        return;
    }
    resetDebtFilters();
});

confirmCancelBtn.addEventListener('click', closeConfirmModal);

confirmAcceptBtn.addEventListener('click', () => {
    const action = pendingConfirmAction;
    closeConfirmModal();
    if (typeof action === 'function') action();
});

// Delete Functions
function deleteTransaction(index) {
    const removed = transactions[index];
    if (!removed) return;

    if (editingTransactionIndex === index) resetTransactionForm();
    else if (editingTransactionIndex > index) editingTransactionIndex--;

    transactions.splice(index, 1);
    saveData();
    updateUI();
    const savingsNotice = removed.savingsRef ? ' El abono dejará de contar en su meta.' : '';
    showUndoToast(`Movimiento eliminado.${savingsNotice}`, () => {
        transactions.splice(index, 0, removed);
        saveData();
        updateUI();
    });
}

function deleteDebt(index) {
    const removed = debts[index];
    if (!removed) return;

    if (editingDebtIndex === index) resetDebtForm();
    else if (editingDebtIndex > index) editingDebtIndex--;

    debts.splice(index, 1);
    saveData();
    updateUI();
    showUndoToast('Deuda eliminada', () => {
        debts.splice(index, 0, removed);
        saveData();
        updateUI();
    });
}

// Persistence
function saveData() {
    localStorage.setItem('transactions', JSON.stringify(transactions));
    localStorage.setItem('debts', JSON.stringify(debts));
    localStorage.setItem('savings', JSON.stringify(savings));
    markLocalChange();
}

// Sincronización con Supabase: localStorage sigue siendo la caché local/offline.
let authSession = loadAuthSession();
let syncInFlight = false;
let syncTimer = null;

function loadAuthSession() {
    try {
        const raw = JSON.parse(localStorage.getItem(AUTH_SESSION_KEY));
        if (!raw?.access_token) return null;
        return raw;
    } catch (error) {
        return null;
    }
}

function saveAuthSession(session) {
    authSession = session;
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
    updateCloudUi();
}

function clearAuthSession() {
    authSession = null;
    localStorage.removeItem(AUTH_SESSION_KEY);
    updateCloudUi();
}

function sbHeaders(authenticated = false) {
    const headers = {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json'
    };
    if (authenticated && authSession?.access_token) {
        headers.Authorization = `Bearer ${authSession.access_token}`;
    }
    return headers;
}

async function refreshAuthSession(force = false) {
    if (!authSession) return null;
    if (!force && (!authSession.expires_at || Date.now() < authSession.expires_at - 60 * 1000)) return authSession;
    if (!authSession.refresh_token) return authSession;

    let response;
    try {
        response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
            method: 'POST',
            headers: sbHeaders(),
            body: JSON.stringify({ refresh_token: authSession.refresh_token })
        });
    } catch (error) {
        // Sin conexión: conservamos la sesión guardada para reintentarlo después.
        localStorage.setItem(PENDING_SYNC_KEY, '1');
        return authSession;
    }

    if (!response.ok) {
        clearAuthSession();
        return null;
    }

    const data = await response.json();
    if (!data.access_token) {
        clearAuthSession();
        return null;
    }

    saveAuthSession({
        ...authSession,
        access_token: data.access_token,
        refresh_token: data.refresh_token || authSession.refresh_token,
        expires_at: Date.now() + (data.expires_in || 3600) * 1000
    });
    return authSession;
}

async function loadAuthUser() {
    let session = await refreshAuthSession();
    if (!session) return null;

    try {
        let response = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: sbHeaders(true) });

        // Si el reloj del dispositivo está desajustado, el token puede parecer vigente
        // pero Supabase ya lo haya vencido. Forzamos una renovación antes de cerrar sesión.
        if ((response.status === 401 || response.status === 403) && session.refresh_token) {
            session = await refreshAuthSession(true);
            if (!session) return null;
            response = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: sbHeaders(true) });
        }

        if (!response.ok) {
            if (response.status >= 500 || response.status === 429) {
                localStorage.setItem(PENDING_SYNC_KEY, '1');
                return session;
            }
            clearAuthSession();
            return null;
        }

        const user = await response.json();
        saveAuthSession({
            ...session,
            user: { id: user.id, email: user.email || session.user?.email || '' }
        });
        return authSession;
    } catch (error) {
        // Error de red: no cerramos sesión; los cambios siguen pendientes.
        localStorage.setItem(PENDING_SYNC_KEY, '1');
        return session;
    }
}

function normalizeTransaction(t) {
    return {
        ...t,
        amount: fromCents(toCents(t.amount)),
        ...(t.originalAmount ? { originalAmount: fromCents(toCents(t.originalAmount)) } : {})
    };
}

function normalizeDebt(d) {
    return { ...d, amount: fromCents(toCents(d.amount)) };
}

function normalizeSavingsGoal(goal) {
    const contributions = Array.isArray(goal.contributions) ? goal.contributions.map(c => ({
        ...c,
        id: c.id || createId('abono'),
        date: c.date || getLocalDateString(),
        amount: fromCents(toCents(c.amount)),
        ...(c.originalAmount ? { originalAmount: fromCents(toCents(c.originalAmount)) } : {})
    })) : [];

    return {
        ...goal,
        id: goal.id || createId('meta'),
        desc: goal.desc || '',
        targetAmount: fromCents(toCents(goal.targetAmount)),
        targetDate: goal.targetDate || '',
        createdAt: goal.createdAt || new Date().toISOString(),
        ...(goal.originalTargetAmount ? { originalTargetAmount: fromCents(toCents(goal.originalTargetAmount)) } : {}),
        enteredCurrency: goal.enteredCurrency || 'USD',
        contributions
    };
}

function contributionCents(contribution) {
    if (!contribution) return 0;
    // Si se borró el movimiento vinculado, el abono deja de contar para la meta.
    if (contribution.transactionRef && !transactions.some(t => t.savingsRef === contribution.transactionRef)) return 0;
    return toCents(contribution.amount);
}

function goalSavedCents(goal) {
    return (goal.contributions || []).reduce((sum, c) => sum + contributionCents(c), 0);
}

function totalSavingsCents() {
    return savings.reduce((sum, goal) => sum + goalSavedCents(goal), 0);
}

function formatDate(date) {
    if (!date) return '';
    return new Date(`${date}T00:00:00`).toLocaleDateString();
}

function findSavingsContribution(ref) {
    if (!ref) return null;
    for (const goal of savings) {
        const contribution = (goal.contributions || []).find(c => c.transactionRef === ref || c.id === ref);
        if (contribution) return { goal, contribution };
    }
    return null;
}

function removeSavingsContribution(ref) {
    for (const goal of savings) {
        const index = (goal.contributions || []).findIndex(c => c.transactionRef === ref || c.id === ref);
        if (index !== -1) {
            goal.contributions.splice(index, 1);
            return true;
        }
    }
    return false;
}

function getGoalRateBadge(goal) {
    if (!goal.usedUsdRate) return '';
    return `<span class="currency-tag">Tasa ${formatRateCompact(goal.usedUsdRate)} Bs./$</span>`;
}

function getContributionBadge(contribution) {
    if (contribution.originalCurrency === 'EUR' && contribution.originalAmount) {
        return `<span class="currency-tag">${formatEUR(contribution.originalAmount)}</span>`;
    }
    if (contribution.originalCurrency === 'VES' && contribution.originalAmount) {
        return `<span class="currency-tag">${formatVesValue(contribution.originalAmount)}</span>`;
    }
    if (contribution.usedUsdRate) {
        return `<span class="currency-tag">Tasa ${formatRateCompact(contribution.usedUsdRate)}</span>`;
    }
    return '';
}

function applyRemotePayload(payload, updatedAt) {
    if (!payload) return;
    if (Array.isArray(payload.transactions)) {
        transactions = payload.transactions.map(normalizeTransaction);
        localStorage.setItem('transactions', JSON.stringify(transactions));
    }
    if (Array.isArray(payload.debts)) {
        debts = payload.debts.map(normalizeDebt);
        localStorage.setItem('debts', JSON.stringify(debts));
    }
    if (Array.isArray(payload.savings)) {
        savings = payload.savings.map(normalizeSavingsGoal);
        localStorage.setItem('savings', JSON.stringify(savings));
    }
    if (payload.rateHistory && typeof payload.rateHistory === 'object') {
        bcvRateHistory = { ...bcvRateHistory, ...payload.rateHistory };
        localStorage.setItem(RATE_HISTORY_KEY, JSON.stringify(bcvRateHistory));
    }
    localStorage.setItem(DATA_UPDATED_KEY, updatedAt || new Date().toISOString());
    updateUI();
    renderBcvHistory();
}

async function pushLocalData(session) {
    const updatedAt = new Date().toISOString();
    const response = await fetch(`${SUPABASE_URL}/rest/v1/app_data`, {
        method: 'POST',
        headers: {
            ...sbHeaders(true),
            Prefer: 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify({
            user_id: session.user.id,
            payload: { transactions, debts, savings, rateHistory: bcvRateHistory },
            updated_at: updatedAt
        })
    });
    if (!response.ok) throw new Error('No se pudo subir la información');
    localStorage.setItem(DATA_UPDATED_KEY, updatedAt);
}

async function syncNow() {
    if (!authSession || syncInFlight) return;
    const session = await loadAuthUser();
    if (!session) return;

    syncInFlight = true;
    const startedAtIso = new Date().toISOString();
    setCloudStatus('Sincronizando...');

    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/app_data?user_id=eq.${encodeURIComponent(session.user.id)}&select=payload,updated_at`,
            { headers: sbHeaders(true) }
        );
        if (!response.ok) throw new Error('No se pudo leer la información remota');
        const rows = await response.json();
        const remote = rows[0];
        const localUpdatedAt = localStorage.getItem(DATA_UPDATED_KEY) || '';
        const pending = localStorage.getItem(PENDING_SYNC_KEY) === '1';
        const remoteUpdatedAt = remote?.updated_at || '';

        if (!remote || pending || remoteUpdatedAt < localUpdatedAt) {
            await pushLocalData(session);
        } else if (remoteUpdatedAt > localUpdatedAt) {
            applyRemotePayload(remote.payload, remoteUpdatedAt);
        }
        localStorage.removeItem(PENDING_SYNC_KEY);
        setCloudStatus('Sincronizado');
        updateCloudUi();
    } catch (error) {
        localStorage.setItem(PENDING_SYNC_KEY, '1');
        setCloudStatus('Cambios pendientes · se subirán al volver la conexión');
        updateCloudUi();
    } finally {
        syncInFlight = false;
        const changedDuringSync = (localStorage.getItem(DATA_UPDATED_KEY) || '') > startedAtIso;
        if (changedDuringSync || navigator.onLine === false) {
            scheduleCloudSync(1200);
        }
    }
}

function scheduleCloudSync(delay = 1000) {
    if (!authSession) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
        syncTimer = null;
        if (navigator.onLine) syncNow();
    }, delay);
}

function markLocalChange() {
    const updatedAt = new Date().toISOString();
    localStorage.setItem(DATA_UPDATED_KEY, updatedAt);
    if (authSession) {
        localStorage.setItem(PENDING_SYNC_KEY, '1');
        scheduleCloudSync();
    }
}

function setCloudStatus(text) {
    const status = document.getElementById('auth-sync-status');
    if (status) status.textContent = text;
}

function updateCloudUi() {
    const btn = document.getElementById('cloud-btn');
    const label = document.getElementById('cloud-label');
    const signedOut = document.getElementById('auth-signed-out');
    const signedIn = document.getElementById('auth-signed-in');
    const email = document.getElementById('auth-user-email');

    if (btn) btn.classList.toggle('is-synced', Boolean(authSession));
    if (label) label.textContent = authSession ? 'Sincronizado' : 'Cuenta';
    if (signedOut) signedOut.style.display = authSession ? 'none' : 'block';
    if (signedIn) signedIn.style.display = authSession ? 'block' : 'none';
    if (email && authSession) email.textContent = `Sesión: ${authSession.user?.email || 'correo registrado'}`;
}

async function readAuthError(response) {
    let message = 'No se pudo completar la operación';
    try {
        const data = await response.json();
        message = data.msg || data.error_description || data.error || message;
    } catch (error) {
        return 'No se pudo completar la operación. Revisa tu conexión.';
    }

    if (/invalid login credentials/i.test(message)) return 'Correo o contraseña incorrectos.';
    if (/user already registered/i.test(message)) return 'Ya existe una cuenta con ese correo. Inicia sesión o usa “Olvidaste tu contraseña”.';
    if (/password should be at least/i.test(message)) return 'La contraseña debe tener al menos 6 caracteres.';
    if (/unable to validate email/i.test(message)) return 'El correo no es válido.';
    return message;
}

function applyAuthData(data) {
    if (!data?.access_token) return false;
    saveAuthSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token || '',
        expires_at: Date.now() + (data.expires_in || 3600) * 1000,
        user: { id: data.user?.id, email: data.user?.email || document.getElementById('auth-email')?.value.trim() || '' }
    });
    authRequired = false;
    closeAuthModal({ force: true });
    syncNow();
    return true;
}

async function sendMagicLink() {
    const emailInput = document.getElementById('auth-email');
    const status = document.getElementById('auth-status');
    const email = emailInput?.value.trim();
    if (!email) {
        if (status) status.textContent = 'Escribe tu correo electrónico.';
        emailInput?.focus();
        return;
    }
    if (status) status.textContent = 'Enviando enlace...';
    try {
        const response = await fetch(`${SUPABASE_URL}/auth/v1/otp`, {
            method: 'POST',
            headers: sbHeaders(),
            body: JSON.stringify({
                email,
                create_user: true,
                email_redirect_to: `${location.origin}${location.pathname}`
            })
        });
        if (!response.ok) throw new Error(await readAuthError(response));
        if (status) status.textContent = `Revisa ${email} y abre el enlace que te enviamos. IMPORTANTE: debes abrirlo en este mismo navegador/dispositivo.`;
    } catch (error) {
        if (status) status.textContent = error.message || 'No se pudo enviar el enlace.';
    }
}

async function signInWithPassword() {
    const email = document.getElementById('auth-email')?.value.trim();
    const password = document.getElementById('auth-password')?.value;
    const status = document.getElementById('auth-status');
    if (!email || !password) {
        if (status) status.textContent = 'Escribe tu correo y tu contraseña.';
        return;
    }
    if (status) status.textContent = 'Iniciando sesión...';
    try {
        const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: sbHeaders(),
            body: JSON.stringify({ email, password })
        });
        if (!response.ok) throw new Error(await readAuthError(response));
        const data = await response.json();
        if (!applyAuthData(data)) throw new Error('El servidor no devolvió una sesión válida.');
    } catch (error) {
        if (status) status.textContent = error.message || 'No se pudo iniciar sesión.';
    }
}

async function signUpWithPassword() {
    const email = document.getElementById('auth-email')?.value.trim();
    const password = document.getElementById('auth-password')?.value;
    const status = document.getElementById('auth-status');
    if (!email || !password) {
        if (status) status.textContent = 'Escribe tu correo y una contraseña de al menos 6 caracteres.';
        return;
    }
    if (status) status.textContent = 'Creando cuenta...';
    try {
        const response = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
            method: 'POST',
            headers: sbHeaders(),
            body: JSON.stringify({ email, password, email_redirect_to: `${location.origin}${location.pathname}` })
        });
        if (!response.ok) throw new Error(await readAuthError(response));
        const data = await response.json();
        if (applyAuthData(data)) return;
        const verificationMessage = `Correo de verificación enviado a ${email}. Revisa tu bandeja de entrada y abre el enlace en este mismo navegador para entrar automáticamente.`;
        if (status) status.textContent = verificationMessage;
        showAlertModal(
            'Correo de verificación enviado',
            `Te enviamos un enlace de confirmación a ${email}. Ábrelo en este mismo navegador/dispositivo y entrarás automáticamente.`
        );
    } catch (error) {
        if (status) status.textContent = error.message || 'No se pudo crear la cuenta.';
    }
}

async function recoverPassword() {
    const email = document.getElementById('auth-email')?.value.trim();
    const status = document.getElementById('auth-status');
    if (!email) {
        if (status) status.textContent = 'Escribe tu correo para recuperar la contraseña.';
        document.getElementById('auth-email')?.focus();
        return;
    }
    if (status) status.textContent = 'Enviando enlace de recuperación...';
    try {
        const response = await fetch(`${SUPABASE_URL}/auth/v1/recover`, {
            method: 'POST',
            headers: sbHeaders(),
            body: JSON.stringify({ email, redirect_to: `${location.origin}${location.pathname}` })
        });
        if (!response.ok) throw new Error(await readAuthError(response));
        if (status) status.textContent = `Si existe una cuenta con ${email}, te enviamos un enlace para crear una contraseña nueva.`;
    } catch (error) {
        if (status) status.textContent = error.message || 'No se pudo enviar el enlace de recuperación.';
    }
}

async function saveAccountPassword() {
    const password = document.getElementById('auth-new-password')?.value;
    const status = document.getElementById('auth-sync-status');
    if (!password || password.length < 6) {
        if (status) status.textContent = 'La contraseña debe tener al menos 6 caracteres.';
        return;
    }
    const session = await refreshAuthSession();
    if (!session) return;
    if (status) status.textContent = 'Guardando contraseña...';
    try {
        const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
            method: 'PUT',
            headers: sbHeaders(true),
            body: JSON.stringify({ password })
        });
        if (!response.ok) throw new Error(await readAuthError(response));
        if (status) status.textContent = 'Contraseña guardada. Ya puedes entrar con correo y contraseña.';
        const input = document.getElementById('auth-new-password');
        if (input) input.value = '';
    } catch (error) {
        if (status) status.textContent = error.message || 'No se pudo guardar la contraseña.';
    }
}

function consumeAuthHash() {
    const hash = location.hash.substring(1);
    if (!hash) return false;
    const params = new URLSearchParams(hash);
    const accessToken = params.get('access_token');
    if (!accessToken) return false;
    const isRecovery = params.get('type') === 'recovery';

    saveAuthSession({
        access_token: accessToken,
        refresh_token: params.get('refresh_token') || '',
        expires_at: Date.now() + Number(params.get('expires_in') || 3600) * 1000,
        user: { email: params.get('email') || '' }
    });
    history.replaceState(null, '', location.pathname + location.search);
    authRequired = false;
    closeAuthModal({ force: true });

    if (isRecovery) {
        setTimeout(() => {
            openAuthModal();
            setCloudStatus('Escribe tu nueva contraseña y guárdala para entrar con ella.');
            const input = document.getElementById('auth-new-password');
            if (input) input.focus();
        }, 100);
    } else {
        showAlertModal('Sesión iniciada', 'Tus movimientos se están sincronizando con tu cuenta.');
    }
    syncNow();
    return true;
}

async function initCloudSync() {
    if (consumeAuthHash()) return;
    updateCloudUi();
    if (authSession) {
        await syncNow();
        if (!authSession && !authGateDismissed) openAuthModal({ forced: true });
        return;
    }
    if (!authGateDismissed) {
        openAuthModal({ forced: true });
    }
}

// Accessibility helpers
function focusModal(modal) {
    if (!modal) return;
    const target = modal.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (target) setTimeout(() => target.focus(), 0);
}

// Details Modal
function openDetailsModal(type) {
    const modal = document.getElementById('details-modal');
    const title = document.getElementById('modal-title');
    const tbody = document.getElementById('modal-body');

    if (type === 'income') title.innerText = 'Detalle de Ingresos';
    else if (type === 'expense') title.innerText = 'Detalle de Gastos';
    else title.innerText = 'Historial Completo (Balance)';

    const filteredTransactions = type === 'balance'
        ? [...transactions].sort((a, b) => new Date(b.date) - new Date(a.date))
        : transactions.filter(t => t.type === type).sort((a, b) => new Date(b.date) - new Date(a.date));

    tbody.innerHTML = '';

    if (filteredTransactions.length === 0) {
        tbody.innerHTML = `<tr><td colspan="3" style="text-align: center; padding: 2rem;">No hay registros</td></tr>`;
    } else {
        let totalIncomeCents = 0;
        let totalExpenseCents = 0;

        filteredTransactions.forEach(t => {
            const row = document.createElement('tr');
            const isIncome = t.type === 'income';
            if (isIncome) totalIncomeCents += toCents(t.amount);
            else totalExpenseCents += toCents(t.amount);

            const colorVar = isIncome ? 'var(--income)' : 'var(--expense)';
            const sign = isIncome ? '+' : '-';

            row.innerHTML = `
                <td>${new Date(t.date + 'T00:00:00').toLocaleDateString()}</td>
                <td>${t.desc}${getOriginalCurrencyBadge(t)}${getTransactionRateBadge(t)}</td>
                <td style="font-weight: 600; color: ${colorVar}">${sign}${formatCurrency(t.amount)}</td>
            `;
            tbody.appendChild(row);
        });

        const totalIncome = fromCents(totalIncomeCents);
        const totalExpense = fromCents(totalExpenseCents);

        const footer = document.createElement('tr');
        footer.style.borderTop = '2px solid var(--border)';
        footer.style.background = 'rgba(255,255,255,0.02)';

        if (type === 'income') {
            footer.innerHTML = `
                <td colspan="2" style="text-align: right; padding: 1.25rem; color: var(--text-muted);">TOTAL INGRESOS:</td>
                <td style="padding: 1.25rem; font-weight: 700;">${formatCurrency(totalIncome)}</td>
            `;
            tbody.appendChild(footer);
        } else if (type === 'expense') {
            footer.innerHTML = `
                <td colspan="2" style="text-align: right; padding: 1.25rem; color: var(--text-muted);">TOTAL GASTOS:</td>
                <td style="padding: 1.25rem; font-weight: 700; color: var(--primary);">${formatCurrency(totalExpense)}</td>
            `;
            tbody.appendChild(footer);
        } else {
            const finalBalance = fromCents(totalIncomeCents - totalExpenseCents);
            tbody.insertAdjacentHTML('beforeend', `
                <tr style="border-top: 2px solid var(--border);">
                    <td colspan="2" style="text-align: right; padding: 0.85rem 1rem; color: var(--text-muted); font-size: 0.8rem;">TOTAL INGRESOS:</td>
                    <td style="padding: 0.85rem 1rem; font-weight: 600;">${formatCurrency(totalIncome)}</td>
                </tr>
                <tr>
                    <td colspan="2" style="text-align: right; padding: 0.5rem 1rem; color: var(--text-muted); font-size: 0.8rem;">TOTAL GASTOS:</td>
                    <td style="padding: 0.5rem 1rem; font-weight: 600; color: var(--primary);">${formatCurrency(totalExpense)}</td>
                </tr>
                <tr style="background: rgba(255,255,255,0.04);">
                    <td colspan="2" style="text-align: right; padding: 1.15rem 1rem; font-weight: 600;">BALANCE NETO:</td>
                    <td style="padding: 1.15rem 1rem; font-weight: 700; color: ${finalBalance >= 0 ? 'var(--income)' : 'var(--expense)'};">${formatCurrency(finalBalance)}</td>
                </tr>
            `);
        }
    }

    modal.style.display = 'flex';
    focusModal(modal);
}

function closeModal() {
    document.getElementById('details-modal').style.display = 'none';
}

// BCV Modal
const bcvModal = document.getElementById('bcv-modal');
const bcvForm = document.getElementById('bcv-form');
const bcvManualInput = document.getElementById('bcv-manual-input');
const bcvManualEurInput = document.getElementById('bcv-manual-eur-input');
const bcvDateInput = document.getElementById('bcv-date-input');
const bcvHistoryEl = document.getElementById('bcv-history');
const bcvAutoBtn = document.getElementById('bcv-auto-btn');
const bcvCancelBtn = document.getElementById('bcv-cancel-btn');

function renderBcvHistory() {
    if (!bcvHistoryEl) return;
    const dates = Object.keys(bcvRateHistory).sort().reverse().slice(0, 12);
    if (dates.length === 0) {
        bcvHistoryEl.innerHTML = '<p class="bcv-history-empty">Aún no hay tasas guardadas.</p>';
        return;
    }
    bcvHistoryEl.innerHTML = `
        <p class="bcv-history-title">Tasas guardadas</p>
        ${dates.map(date => {
            const entry = bcvRateHistory[date];
            return `<div class="bcv-history-item">
                <span>${date}${entry.manual ? ' · manual' : ''}</span>
                <span>$ ${formatRateCompact(entry.usdRate)} · € ${entry.eurRate ? formatRateCompact(entry.eurRate) : '--'}</span>
            </div>`;
        }).join('')}
    `;
}

function openBcvModal() {
    const selectedDate = bcvDateInput?.value || getLocalDateString();
    const storedRate = getRateForDate(selectedDate);
    bcvManualInput.value = storedRate?.usdRate ? storedRate.usdRate : bcvRateData?.usdRate || '';
    bcvManualEurInput.value = storedRate?.eurRate ? storedRate.eurRate : bcvRateData?.eurRate || '';
    if (bcvDateInput) bcvDateInput.value = selectedDate;
    renderBcvHistory();
    bcvModal.style.display = 'flex';
    focusModal(bcvModal);
}

function closeBcvModal() {
    bcvModal.style.display = 'none';
}

bcvRefreshBtn.addEventListener('click', () => fetchBcvRate(true));
bcvEditBtn.addEventListener('click', openBcvModal);
bcvCancelBtn.addEventListener('click', closeBcvModal);
if (bcvDateInput) {
    bcvDateInput.addEventListener('change', () => {
        const storedRate = getRateForDate(bcvDateInput.value);
        bcvManualInput.value = storedRate?.usdRate || '';
        bcvManualEurInput.value = storedRate?.eurRate || '';
    });
}

bcvAutoBtn.addEventListener('click', () => {
    closeBcvModal();
    fetchBcvRate(true);
});

bcvForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const usdRate = roundBcvRate(bcvManualInput.value);
    const eurRate = roundBcvRate(bcvManualEurInput.value);
    const rateDate = bcvDateInput?.value || getLocalDateString();
    if (!isValidTxDate(rateDate) || !Number.isFinite(usdRate) || usdRate <= 0 || !Number.isFinite(eurRate) || eurRate <= 0) return;

    saveRateForDate(rateDate, usdRate, eurRate, true);
    if (rateDate === getLocalDateString()) {
        bcvRateData = {
            usdRate,
            eurRate,
            updatedAt: rateDate,
            lastCheckedDate: rateDate,
            lastCheckedAt: Date.now(),
            isManual: true
        };
        localStorage.setItem('bcvRateData', JSON.stringify(bcvRateData));
        updateBcvBadge();
        updateVESDisplay();
    }
    updateConversionPreview();
    updateDebtPaymentPreviews();
    updateSavingsPreviews();
    renderBcvHistory();
    markLocalChange();
    closeBcvModal();
});

// Global Modal Dismissal
window.addEventListener('click', (event) => {
    const detailsModal = document.getElementById('details-modal');
    if (event.target === detailsModal) closeModal();
    if (event.target === confirmModal) closeConfirmModal();
    if (event.target === bcvModal) closeBcvModal();
    if (event.target === alertModal) closeAlertModal();
    if (event.target === authModal) closeAuthModal();
    if (event.target === installModal) closeInstallModal();
});

window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        closeModal();
        closeConfirmModal();
        closeBcvModal();
        closeAlertModal();
        closeAuthModal();
        closeInstallModal();
        return;
    }

    if (event.key !== 'Tab') return;

    const openModal = Array.from(document.querySelectorAll('.modal-overlay'))
        .find(el => getComputedStyle(el).display !== 'none');
    if (!openModal) return;

    const focusable = Array.from(openModal.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )).filter(el => !el.disabled);
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
});

function checkAndRefreshBcvRates() {
    const today = getLocalDateString();
    const isNewDay = bcvRateData?.lastCheckedDate !== today;
    const isStale = !bcvRateData?.lastCheckedAt || (Date.now() - bcvRateData.lastCheckedAt >= BCV_REFRESH_INTERVAL_MS);
    if (isNewDay || isStale) {
        fetchBcvRate();
    }
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        checkAndRefreshBcvRates();
        if (authSession) syncNow();
    }
});

window.addEventListener('focus', () => {
    checkAndRefreshBcvRates();
    if (authSession) syncNow();
});

window.addEventListener('pageshow', () => {
    if (authSession) syncNow();
});
setInterval(checkAndRefreshBcvRates, BCV_REFRESH_INTERVAL_MS);

// Mantiene el PC y el iPhone al día aunque la app quede abierta.
setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine && authSession) {
        syncNow();
    }
}, 60000);

// Theme
function applyTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
        localStorage.setItem('theme', next);
    } catch (error) {
        // Almacenamiento no disponible: el tema sigue aplicando en esta sesión.
    }

    const button = document.getElementById('theme-toggle');
    if (button) {
        const label = next === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
        button.textContent = next === 'dark' ? '☀' : '☾';
        button.title = label;
        button.setAttribute('aria-label', label);
    }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', '#060608');
}

const themeToggleBtn = document.getElementById('theme-toggle');
if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
        applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
    });
}
applyTheme(document.documentElement.dataset.theme || 'dark');

// Offline status
let wasOffline = false;
let restoredTimer = null;

function updateOfflineBanner() {
    const banner = document.getElementById('offline-banner');
    if (!banner) return;

    const online = navigator.onLine;

    if (!online) {
        if (restoredTimer) {
            clearTimeout(restoredTimer);
            restoredTimer = null;
        }
        banner.textContent = 'Sin conexión · usando datos guardados';
        banner.classList.remove('is-online');
        banner.style.display = 'block';
    } else if (wasOffline) {
        banner.textContent = 'Conexión restablecida';
        banner.classList.add('is-online');
        banner.style.display = 'block';
        restoredTimer = setTimeout(() => {
            if (navigator.onLine) banner.style.display = 'none';
        }, 3500);
    } else {
        banner.style.display = 'none';
    }

    wasOffline = !online;
}

window.addEventListener('online', () => {
    updateOfflineBanner();
    if (authSession) syncNow();
});
window.addEventListener('offline', updateOfflineBanner);
updateOfflineBanner();

const splashStartedAt = Date.now();
const splashScreen = document.getElementById('splash-screen');
let splashHideScheduled = false;

function scheduleSplashHide() {
    if (splashHideScheduled || !splashScreen) return;
    splashHideScheduled = true;
    const remaining = Math.max(0, 800 - (Date.now() - splashStartedAt));
    setTimeout(() => {
        splashScreen.classList.add('is-hidden');
        setTimeout(() => {
            splashScreen.style.display = 'none';
            document.body.classList.add('app-ready');
        }, 450);
    }, remaining);
}

// Initial Load
setTxDate(getLocalDateString());
if (savingsPaymentDateEl) savingsPaymentDateEl.value = getLocalDateString();
updateSavingsPreviews();
updateBcvBadge();
updateUI();
fetchBcvRate();
Promise.resolve(initCloudSync()).then(scheduleSplashHide, scheduleSplashHide);
setTimeout(scheduleSplashHide, 2500);
