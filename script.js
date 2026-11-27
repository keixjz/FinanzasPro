// State Management
const BCV_PRIMARY_URL = 'https://rates.dolarvzla.com/bcv/current.json';
const BCV_USD_API_URL = 'https://ve.dolarapi.com/v1/dolares/oficial';
const BCV_EUR_API_URL = 'https://ve.dolarapi.com/v1/euros/oficial';
let transactions = JSON.parse(localStorage.getItem('transactions')) || [];
let debts = JSON.parse(localStorage.getItem('debts')) || [];
const rawBcvData = JSON.parse(localStorage.getItem('bcvRateData'));
let bcvRateData = rawBcvData
    ? {
        usdRate: rawBcvData.usdRate ?? rawBcvData.rate ?? null,
        eurRate: rawBcvData.eurRate ?? null,
        updatedAt: rawBcvData.updatedAt ?? null,
        lastCheckedDate: rawBcvData.lastCheckedDate ?? null,
        isManual: Boolean(rawBcvData.isManual)
    }
    : null;
let lastDashboardTotals = { balance: 0, income: 0, expenses: 0, totalDebt: 0 };
let filterDate = ''; // YYYY-MM-DD
let searchText = ''; 
let flowChartInstance = null;
let debtChartInstance = null;

// DOM Elements
const balanceEl = document.getElementById('balance');
const incomeEl = document.getElementById('total-income');
const expenseEl = document.getElementById('total-expenses');
const debtEl = document.getElementById('total-debt');
const balanceVesEl = document.getElementById('balance-ves');
const incomeVesEl = document.getElementById('income-ves');
const expensesVesEl = document.getElementById('expenses-ves');
const debtVesEl = document.getElementById('debt-ves');
const bcvRateValueEl = document.getElementById('bcv-rate-value');
const bcvRefreshBtn = document.getElementById('bcv-refresh-btn');
const bcvEditBtn = document.getElementById('bcv-edit-btn');
const transactionList = document.getElementById('transaction-list');
const debtList = document.getElementById('debt-list');
const transactionForm = document.getElementById('transaction-form');
const debtForm = document.getElementById('debt-form');

// Tab Switching Logic
function switchTab(tab) {
    const tabs = document.querySelectorAll('.tab');
    tabs.forEach(t => t.classList.remove('active'));
    
    transactionForm.style.display = 'none';
    debtForm.style.display = 'none';
    const paymentForm = document.getElementById('payment-form');
    paymentForm.style.display = 'none';
    
    if (tab === 'transaction') {
        document.querySelector('.tab:nth-child(1)').classList.add('active');
        transactionForm.style.display = 'block';
    } else if (tab === 'debt') {
        document.querySelector('.tab:nth-child(2)').classList.add('active');
        debtForm.style.display = 'block';
    } else if (tab === 'payment') {
        document.querySelector('.tab:nth-child(3)').classList.add('active');
        paymentForm.style.display = 'block';
    }
}

// Format Currency
function formatCurrency(num) {
    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2
    }).format(num);
}

// Format Venezuelan Bolívares (VES)
function formatVES(amountUsd) {
    if (!bcvRateData || !bcvRateData.usdRate) return 'Bs. --';
    const amountVes = amountUsd * bcvRateData.usdRate;
    const absRounded = Math.abs(amountVes) < 0.005 ? 0 : Math.abs(amountVes);
    const formatted = new Intl.NumberFormat('es-VE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(absRounded);
    const sign = amountVes <= -0.005 ? '-' : '';
    return `${sign}Bs. ${formatted}`;
}

function formatEUR(amountEur) {
    const formatted = new Intl.NumberFormat('de-DE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(amountEur);
    return `€${formatted}`;
}

function convertEurToUsd(amountEur) {
    if (!bcvRateData?.usdRate || !bcvRateData?.eurRate) return null;
    const usd = amountEur * (bcvRateData.eurRate / bcvRateData.usdRate);
    return Math.round(usd * 100) / 100;
}

function getOriginalCurrencyBadge(t) {
    if (t.originalCurrency === 'EUR' && t.originalAmount) {
        return `<span class="currency-tag">${formatEUR(t.originalAmount)}</span>`;
    }
    return '';
}

function formatRateCompact(rate) {
    return new Intl.NumberFormat('es-VE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(rate);
}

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
    bcvRateValueEl.innerText = bcvRateData.isManual
        ? `${usdText}${eurText} (Manual)`
        : `${usdText}${eurText}`;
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
}

async function fetchPrimaryBcvRates() {
    const response = await fetch(BCV_PRIMARY_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const usdRate = parseFloat(data?.current?.usd);
    const eurRate = parseFloat(data?.current?.eur);
    if (!Number.isFinite(usdRate) || usdRate <= 0 || !Number.isFinite(eurRate) || eurRate <= 0) {
        throw new Error('Tasas inválidas en fuente principal');
    }
    return {
        usdRate,
        eurRate,
        updatedAt: data?.current?.date || getLocalDateString()
    };
}

async function fetchSingleRate(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const rate = parseFloat(data.promedio ?? data.venta ?? data.compra);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('Tasa inválida');
    return { rate, updatedAt: data.fechaActualizacion || new Date().toISOString() };
}

async function fetchBcvRate(forceAuto = false) {
    if (bcvRateData?.isManual && !forceAuto) {
        updateBcvBadge();
        updateVESDisplay();
        updateEurPreview();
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
            const [usdRes, eurRes] = await Promise.allSettled([
                fetchSingleRate(BCV_USD_API_URL),
                fetchSingleRate(BCV_EUR_API_URL)
            ]);
            nextUsd = usdRes.status === 'fulfilled' ? usdRes.value.rate : bcvRateData?.usdRate ?? null;
            nextEur = eurRes.status === 'fulfilled' ? eurRes.value.rate : bcvRateData?.eurRate ?? null;
            updatedAt = (usdRes.status === 'fulfilled' ? usdRes.value.updatedAt : null) || getLocalDateString();
        }

        if (!nextUsd && !nextEur) {
            throw new Error('No se pudieron obtener las tasas');
        }

        bcvRateData = {
            usdRate: nextUsd,
            eurRate: nextEur,
            updatedAt,
            lastCheckedDate: getLocalDateString(),
            isManual: false
        };
        localStorage.setItem('bcvRateData', JSON.stringify(bcvRateData));
        updateBcvBadge();
        updateVESDisplay();
        updateEurPreview();
    } catch {
        if (bcvRateData?.usdRate) {
            updateBcvBadge();
            updateVESDisplay();
            updateEurPreview();
        } else {
            updateBcvBadge('Sin conexión');
            updateVESDisplay();
        }
    } finally {
        bcvRefreshBtn.classList.remove('spinning');
    }
}

// Get current local date in YYYY-MM-DD format
function getLocalDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// Update Dashboard
function updateUI() {
    // Transactions calculations
    const income = transactions
        .filter(t => t.type === 'income')
        .reduce((acc, t) => acc + t.amount, 0);
    
    const expenses = transactions
        .filter(t => t.type === 'expense')
        .reduce((acc, t) => acc + t.amount, 0);
    
    const balance = income - expenses;

    // Debt calculations
    const totalDebt = debts.reduce((acc, d) => acc + d.amount, 0);

    // Update Cards
    lastDashboardTotals = { balance, income, expenses, totalDebt };
    balanceEl.innerText = formatCurrency(balance);
    incomeEl.innerText = formatCurrency(income);
    expenseEl.innerText = formatCurrency(expenses);
    debtEl.innerText = formatCurrency(totalDebt);
    updateVESDisplay();

    // Render Lists and Selectors
    renderTransactions();
    renderDebts();
    populateDebtSelect();
    updateCharts(income, expenses, balance, totalDebt);
}

function updateCharts(income, expenses, balance, totalDebt) {
    const ctxFlow = document.getElementById('flowChart').getContext('2d');
    const ctxDebt = document.getElementById('debtChart').getContext('2d');

    const primaryColor = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
    const incomeColor = getComputedStyle(document.documentElement).getPropertyValue('--income').trim();
    const expenseColor = getComputedStyle(document.documentElement).getPropertyValue('--expense').trim();
    const textColor = '#ffffff';

    // Chart 1: Flow Comparison (Ingresos vs Egresos vs Balance)
    if (flowChartInstance) {
        flowChartInstance.data.datasets[0].data = [income, expenses, balance];
        flowChartInstance.update();
    } else {
        flowChartInstance = new Chart(ctxFlow, {
            type: 'bar',
            data: {
                labels: ['Ingresos', 'Gastos', 'Balance'],
                datasets: [{
                    label: 'Flujo de Caja',
                    data: [income, expenses, balance],
                    backgroundColor: [incomeColor, expenseColor, 'rgba(255,255,255,0.2)'],
                    borderWidth: 0,
                    borderRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                onClick: (e, elements) => {
                    if (elements.length > 0) {
                        const index = elements[0].index;
                        if (index === 0) openDetailsModal('income');
                        if (index === 1) openDetailsModal('expense');
                        if (index === 2) openDetailsModal('balance');
                    }
                },
                plugins: { legend: { display: false } },
                scales: {
                    y: { beginAtZero: true, grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#888' } },
                    x: { grid: { display: false }, ticks: { color: '#888' } }
                }
            }
        });
    }

    // Chart 2: Balance vs Debt
    if (debtChartInstance) {
        debtChartInstance.data.datasets[0].data = [balance > 0 ? balance : 0, totalDebt];
        debtChartInstance.update();
    } else {
        debtChartInstance = new Chart(ctxDebt, {
            type: 'doughnut',
            data: {
                labels: ['Balance', 'Deuda'],
                datasets: [{
                    data: [balance > 0 ? balance : 0, totalDebt],
                    backgroundColor: ['rgba(255,255,255,0.1)', expenseColor],
                    borderColor: '#0a0a0a',
                    borderWidth: 5
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'right',
                        labels: { color: '#888', font: { family: 'Outfit', size: 12 } }
                    }
                },
                cutout: '80%'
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
        option.textContent = `${d.desc} (${formatCurrency(d.amount)})`;
        select.appendChild(option);
    });
}

// Render Transactions
function renderTransactions() {
    transactionList.innerHTML = '';
    
    let filteredTransactions = transactions;
    
    // Combine filters
    if (filterDate || searchText) {
        filteredTransactions = transactions.filter(t => {
            const matchesDate = filterDate ? t.date === filterDate : true;
            const matchesText = searchText ? t.desc.toLowerCase().includes(searchText.toLowerCase()) : true;
            return matchesDate && matchesText;
        });
    }
    
    if (filteredTransactions.length === 0) {
        const msg = (filterDate || searchText) ? 'No se encontraron movimientos con esos filtros.' : 'No hay movimientos registrados.';
        transactionList.innerHTML = `<div class="empty-state">${msg}</div>`;
        return;
    }

    filteredTransactions.slice().reverse().forEach((t) => {
        // Find original index for deletion
        const originalIndex = transactions.indexOf(t);
        
        const item = document.createElement('div');
        item.className = 'item';
        
        item.innerHTML = `
            <div class="item-info">
                <h4>${t.desc}</h4>
                <p>${new Date(t.date + 'T00:00:00').toLocaleDateString()}${getOriginalCurrencyBadge(t)}</p>
            </div>
            <div style="display: flex; align-items: center; gap: 1rem;">
                <span class="item-amount ${t.type === 'income' ? 'plus' : 'minus'}">
                    ${t.type === 'income' ? '+' : '-'}${formatCurrency(t.amount)}
                </span>
                <button class="delete-btn" onclick="deleteTransaction(${originalIndex})">✕</button>
            </div>
        `;
        transactionList.appendChild(item);
    });
}

// Render Debts
function renderDebts() {
    debtList.innerHTML = '';
    
    if (debts.length === 0) {
        debtList.innerHTML = '<div class="empty-state">No tienes deudas pendientes.</div>';
        return;
    }

    debts.forEach((d, index) => {
        const item = document.createElement('div');
        item.className = 'item';
        
        item.innerHTML = `
            <div class="item-info">
                <h4>${d.desc}</h4>
                <p>Pendiente</p>
            </div>
            <div style="display: flex; align-items: center; gap: 1rem;">
                <span class="item-amount pending">${formatCurrency(d.amount)}</span>
                <button class="delete-btn" onclick="deleteDebt(${index})">✕</button>
            </div>
        `;
        debtList.appendChild(item);
    });
}

const amountInputEl = document.getElementById('amount');
const currencySelectEl = document.getElementById('currency');
const eurPreviewEl = document.getElementById('eur-preview');

function updateEurPreview() {
    if (!eurPreviewEl || !currencySelectEl) return;
    if (currencySelectEl.value !== 'EUR') {
        eurPreviewEl.style.display = 'none';
        eurPreviewEl.classList.remove('error');
        return;
    }

    const rawAmount = parseFloat(amountInputEl.value) || 0;
    if (!bcvRateData?.usdRate || !bcvRateData?.eurRate) {
        eurPreviewEl.classList.add('error');
        eurPreviewEl.innerText = 'Sin tasa BCV para convertir €. Verifica tu conexión o ajústala arriba.';
        eurPreviewEl.style.display = 'block';
        return;
    }

    eurPreviewEl.classList.remove('error');
    const convertedUsd = convertEurToUsd(rawAmount);
    eurPreviewEl.innerText = `≈ ${formatCurrency(convertedUsd)} USD (${formatVES(convertedUsd)})`;
    eurPreviewEl.style.display = 'block';
}

amountInputEl.addEventListener('input', updateEurPreview);
currencySelectEl.addEventListener('change', updateEurPreview);

// Add Transaction
transactionForm.addEventListener('submit', (e) => {
    e.preventDefault();
    
    const localDate = getLocalDateString();
    const rawAmount = parseFloat(amountInputEl.value);
    const currency = currencySelectEl.value;

    let finalUsdAmount = rawAmount;
    if (currency === 'EUR') {
        const converted = convertEurToUsd(rawAmount);
        if (converted === null) {
            updateEurPreview();
            return;
        }
        finalUsdAmount = converted;
    }
    
    const newTransaction = {
        desc: document.getElementById('desc').value,
        amount: finalUsdAmount,
        type: document.getElementById('type').value,
        date: localDate,
        originalCurrency: currency,
        ...(currency === 'EUR' ? { originalAmount: rawAmount } : {})
    };
    
    transactions.push(newTransaction);
    saveData();
    updateUI();
    transactionForm.reset();
    updateEurPreview();
});

// Add Debt
debtForm.addEventListener('submit', (e) => {
    e.preventDefault();
    
    const newDebt = {
        id: Date.now(),
        desc: document.getElementById('debt-desc').value,
        amount: parseFloat(document.getElementById('debt-amount').value)
    };
    
    debts.push(newDebt);
    saveData();
    updateUI();
    debtForm.reset();
});

// Add Payment (Abono)
document.getElementById('payment-form').addEventListener('submit', (e) => {
    e.preventDefault();
    
    const debtIndex = document.getElementById('select-debt').value;
    const amountToPay = parseFloat(document.getElementById('payment-amount').value);
    
    if (debtIndex === "" || isNaN(amountToPay)) return;
    
    const debt = debts[debtIndex];
    const localDate = getLocalDateString();
    
    // 1. Decrease debt
    debt.amount -= amountToPay;
    
    // 2. Add as expense transaction
    const paymentTransaction = {
        desc: `Abono a deuda: ${debt.desc}`,
        amount: amountToPay,
        type: 'expense',
        date: localDate
    };
    transactions.push(paymentTransaction);
    
    // 3. Cleanup if debt is paid off
    if (debt.amount <= 0) {
        debts.splice(debtIndex, 1);
    }
    
    saveData();
    updateUI();
    document.getElementById('payment-form').reset();
    switchTab('transaction'); // Show the payment in the history
});

// Filter Handlers
const dateFilterEl = document.getElementById('date-filter');
const searchInputEl = document.getElementById('search-input');

dateFilterEl.addEventListener('click', () => {
    if (typeof dateFilterEl.showPicker === 'function') {
        try {
            dateFilterEl.showPicker();
        } catch {
            // Ignore browsers that block programmatic picker opening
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

const confirmModal = document.getElementById('confirm-modal');
const confirmCancelBtn = document.getElementById('confirm-cancel');
const confirmAcceptBtn = document.getElementById('confirm-accept');

function resetFiltersAndRefresh() {
    filterDate = '';
    searchText = '';
    dateFilterEl.value = '';
    searchInputEl.value = '';
    updateUI();
}

function openConfirmModal() {
    confirmModal.style.display = 'flex';
}

function closeConfirmModal() {
    confirmModal.style.display = 'none';
}

document.getElementById('clear-filter').addEventListener('click', () => {
    if (transactions.length > 0) {
        openConfirmModal();
        return;
    }
    resetFiltersAndRefresh();
});

confirmCancelBtn.addEventListener('click', closeConfirmModal);

confirmAcceptBtn.addEventListener('click', () => {
    transactions = [];
    saveData();
    closeConfirmModal();
    resetFiltersAndRefresh();
});

// Delete Functions
function deleteTransaction(index) {
    transactions.splice(index, 1);
    saveData();
    updateUI();
}

function deleteDebt(index) {
    debts.splice(index, 1);
    saveData();
    updateUI();
}

// Persistence
function saveData() {
    localStorage.setItem('transactions', JSON.stringify(transactions));
    localStorage.setItem('debts', JSON.stringify(debts));
}

// Modal Logic
function openDetailsModal(type) {
    const modal = document.getElementById('details-modal');
    const title = document.getElementById('modal-title');
    const tbody = document.getElementById('modal-body');
    
    if (type === 'income') title.innerText = 'Detalle de Ingresos';
    else if (type === 'expense') title.innerText = 'Detalle de Gastos';
    else title.innerText = 'Historial Completo (Balance)';
    
    let filteredTransactions;
    if (type === 'balance') {
        filteredTransactions = [...transactions].sort((a, b) => new Date(b.date) - new Date(a.date));
    } else {
        filteredTransactions = transactions
            .filter(t => t.type === type)
            .sort((a, b) => new Date(b.date) - new Date(a.date));
    }
    
    tbody.innerHTML = '';
    
    if (filteredTransactions.length === 0) {
        tbody.innerHTML = `<tr><td colspan="3" style="text-align: center; padding: 2rem;">No hay registros</td></tr>`;
    } else {
        let totalIncome = 0;
        let totalExpense = 0;

        filteredTransactions.forEach(t => {
            const row = document.createElement('tr');
            const isIncome = t.type === 'income';
            if (isIncome) totalIncome += t.amount;
            else totalExpense += t.amount;

            const colorVar = isIncome ? 'var(--income)' : 'var(--expense)';
            const sign = isIncome ? '+' : '-';
            
            row.innerHTML = `
                <td>${new Date(t.date + 'T00:00:00').toLocaleDateString()}</td>
                <td>${t.desc}${getOriginalCurrencyBadge(t)}</td>
                <td style="font-weight: 600; color: ${colorVar}">${sign}${formatCurrency(t.amount)}</td>
            `;
            tbody.appendChild(row);
        });

        // Add Totals Footer
        const footer = document.createElement('tr');
        footer.style.borderTop = '2px solid var(--border)';
        footer.style.background = 'rgba(255,255,255,0.02)';
        
        if (type === 'income') {
            footer.innerHTML = `
                <td colspan="2" style="text-align: right; padding: 1.5rem; color: var(--text-muted);">TOTAL INGRESOS:</td>
                <td style="padding: 1.5rem; font-weight: 700; font-size: 1.1rem;">${formatCurrency(totalIncome)}</td>
            `;
            tbody.appendChild(footer);
        } else if (type === 'expense') {
            footer.innerHTML = `
                <td colspan="2" style="text-align: right; padding: 1.5rem; color: var(--text-muted);">TOTAL GASTOS:</td>
                <td style="padding: 1.5rem; font-weight: 700; font-size: 1.1rem; color: var(--primary);">${formatCurrency(totalExpense)}</td>
            `;
            tbody.appendChild(footer);
        } else {
            // Balance Modal - Show all three
            const incomeRow = document.createElement('tr');
            incomeRow.style.borderTop = '2px solid var(--border)';
            incomeRow.innerHTML = `
                <td colspan="2" style="text-align: right; padding: 1rem; color: var(--text-muted); font-size: 0.8rem;">TOTAL INGRESOS:</td>
                <td style="padding: 1rem; font-weight: 600;">${formatCurrency(totalIncome)}</td>
            `;
            tbody.appendChild(incomeRow);

            const expenseRow = document.createElement('tr');
            expenseRow.innerHTML = `
                <td colspan="2" style="text-align: right; padding: 0.5rem 1rem; color: var(--text-muted); font-size: 0.8rem;">TOTAL GASTOS:</td>
                <td style="padding: 0.5rem 1rem; font-weight: 600; color: var(--primary);">${formatCurrency(totalExpense)}</td>
            `;
            tbody.appendChild(expenseRow);

            const balanceRow = document.createElement('tr');
            balanceRow.style.background = 'rgba(255,255,255,0.05)';
            const finalBalance = totalIncome - totalExpense;
            balanceRow.innerHTML = `
                <td colspan="2" style="text-align: right; padding: 1.5rem; font-weight: 600;">BALANCE NETO:</td>
                <td style="padding: 1.5rem; font-weight: 700; font-size: 1.2rem; color: ${finalBalance >= 0 ? 'var(--income)' : 'var(--expense)'};">
                    ${formatCurrency(finalBalance)}
                </td>
            `;
            tbody.appendChild(balanceRow);
        }
    }
    
    modal.style.display = 'flex';
}

function closeModal() {
    document.getElementById('details-modal').style.display = 'none';
}

const bcvModal = document.getElementById('bcv-modal');
const bcvForm = document.getElementById('bcv-form');
const bcvManualInput = document.getElementById('bcv-manual-input');
const bcvManualEurInput = document.getElementById('bcv-manual-eur-input');
const bcvAutoBtn = document.getElementById('bcv-auto-btn');
const bcvCancelBtn = document.getElementById('bcv-cancel-btn');

function openBcvModal() {
    bcvManualInput.value = bcvRateData?.usdRate ? bcvRateData.usdRate : '';
    bcvManualEurInput.value = bcvRateData?.eurRate ? bcvRateData.eurRate : '';
    bcvModal.style.display = 'flex';
}

function closeBcvModal() {
    bcvModal.style.display = 'none';
}

bcvRefreshBtn.addEventListener('click', () => fetchBcvRate(true));
bcvEditBtn.addEventListener('click', openBcvModal);
bcvCancelBtn.addEventListener('click', closeBcvModal);

bcvAutoBtn.addEventListener('click', () => {
    closeBcvModal();
    fetchBcvRate(true);
});

bcvForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const usdRate = parseFloat(bcvManualInput.value);
    const eurRate = parseFloat(bcvManualEurInput.value);
    if (!Number.isFinite(usdRate) || usdRate <= 0 || !Number.isFinite(eurRate) || eurRate <= 0) return;
    bcvRateData = {
        usdRate,
        eurRate,
        updatedAt: new Date().toISOString(),
        isManual: true
    };
    localStorage.setItem('bcvRateData', JSON.stringify(bcvRateData));
    updateBcvBadge();
    updateVESDisplay();
    updateEurPreview();
    closeBcvModal();
});

// Close modals when clicking outside or pressing Escape
window.addEventListener('click', (event) => {
    const detailsModal = document.getElementById('details-modal');
    if (event.target === detailsModal) {
        closeModal();
    }
    if (event.target === confirmModal) {
        closeConfirmModal();
    }
    if (event.target === bcvModal) {
        closeBcvModal();
    }
});

window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        closeModal();
        closeConfirmModal();
        closeBcvModal();
    }
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !bcvRateData?.isManual) {
        const today = getLocalDateString();
        if (bcvRateData?.lastCheckedDate !== today) {
            fetchBcvRate();
        }
    }
});

// Initial Load
updateBcvBadge();
updateUI();
fetchBcvRate();
