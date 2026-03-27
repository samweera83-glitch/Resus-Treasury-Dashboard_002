// Live CSV Export URL
const csvUrl = "https://docs.google.com/spreadsheets/d/1n21xH8cSCR6Sz8JFa2qqBQ5PRk6Kn4d2/export?format=csv&gid=566514967";

// Chart instances
let liquidityChartInstance = null;
let overdraftChartInstance = null;
let debtorsChartInstance = null;

// Chart.js global defaults for Dark Theme
Chart.defaults.color = "#94a3b8";
Chart.defaults.font.family = "'Inter', sans-serif";
Chart.defaults.scale.grid.color = "rgba(255, 255, 255, 0.05)";
Chart.defaults.plugins.tooltip.backgroundColor = "rgba(15, 23, 42, 0.9)";
Chart.defaults.plugins.tooltip.titleColor = "#f8fafc";
Chart.defaults.plugins.tooltip.padding = 10;
Chart.defaults.plugins.tooltip.cornerRadius = 8;

document.addEventListener("DOMContentLoaded", () => {
    fetchData();
    // Auto-refresh every 60 seconds
    setInterval(fetchData, 60000);
});

function fetchData() {
    const statusText = document.getElementById('last-updated');
    const btn = document.querySelector('.icon-btn span');
    
    statusText.innerText = 'Syncing...';
    btn.style.animation = 'spin 1s linear infinite';
    
    // Bypass cache with timestamp
    const cacheBusterUrl = `${csvUrl}&t=${new Date().getTime()}`;

    Papa.parse(cacheBusterUrl, {
        download: true,
        header: false,
        skipEmptyLines: true,
        complete: function(results) {
            processData(results.data);
            
            const now = new Date();
            statusText.innerText = `Last synced: ${now.toLocaleTimeString()}`;
            btn.style.animation = 'none';
        },
        error: function(err) {
            console.error("Error fetching CSV:", err);
            statusText.innerText = 'Sync Failed';
            btn.style.animation = 'none';
        }
    });
}

function processData(rows) {
    if (!rows || rows.length === 0) return;
    
    // Date from Report Header (usually Row 2)
    const rawDateRow = rows[2] || [];
    const reportDate = rawDateRow[0] ? rawDateRow[0] : 'Latest';
    document.getElementById('report-date').innerText = `As of: ${reportDate}`;

    let netLiquidity = 0;
    let shortTermDebt = 0;
    let cebReceivables = 0;
    let totalOd = 0;

    let inShortTermDebt = false;
    let inDebtorAge = false;
    let inOd = false;

    const debtors = [];
    const overdrafts = [];
    const liquidityBreakdown = { 'Cash in Hand': 0, 'Unit Trust': 0, 'OD Balance': 0 };

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row) continue;
        
        // Trim strings for easier matching
        const r = row.map(v => typeof v === 'string' ? v.trim() : v);

        // --- Extrema KPI Extraction ---
        const netLiqIdx = r.indexOf('Net liquidity position');
        if (netLiqIdx !== -1) {
            netLiquidity = parseCurrency(r[netLiqIdx + 1] || r[netLiqIdx + 2] || r[netLiqIdx + 3]);
        }

        const cebIdx = r.indexOf('CEB Receivables');
        if (cebIdx !== -1) {
            cebReceivables = parseCurrency(r[cebIdx + 1] || r[cebIdx + 2] || r[cebIdx + 3]);
        }
        
        // --- Section Parsing Logic ---
        // Identify table headers
        if (r[0] === 'Short Term Debt') { inShortTermDebt = true; inDebtorAge = false; inOd = false; continue; }
        if (r[0] === 'Debtor Age Analysis') { inDebtorAge = true; inShortTermDebt = false; inOd = false; continue; }
        if (r[0] === 'Permanent Overdrafts') { inOd = true; inShortTermDebt = false; inDebtorAge = false; continue; }

        // Short Term Debt total
        if (inShortTermDebt && r[0] === 'Total') {
            shortTermDebt = parseCurrency(r[2] || r[3]);
            inShortTermDebt = false;
        }

        // Debtor Age Data
        if (inDebtorAge && r[0] && r[0] !== 'Company' && r[0] !== 'Total') {
            const totalStr = r[3] || r[r.length - 1]; // Fallback to last column sometimes
            const total = parseCurrency(totalStr);
            if (total > 0) {
                debtors.push({ company: r[0], amount: total });
            }
        }

        // Permanent Overdrafts
        if (inOd && r[0] && r[0] !== 'Company' && r[0] !== 'Total') {
            // Usually Lender is col 2, Outstanding is col 7
            let bal = parseCurrency(r[7]);
            let lender = r[2] || r[1] || r[0]; // fallback
            if (bal !== 0) {
                let absBal = Math.abs(bal);
                overdrafts.push({ lender: lender, amount: absBal });
                totalOd += absBal;
            }
        }

        // --- Liquidity Category Parsing ---
        // Look for any row containing these keywords to build the pie chart
        const rStr = r.join(' ');
        if (rStr.includes('Actual Cash in hand')) {
            const idx = r.findIndex(c => c && c.includes('Actual Cash in hand'));
            liquidityBreakdown['Cash in Hand'] += parseCurrency(r[idx + 1] || r[idx + 2]);
        }
        if (rStr.includes('Unit Trust/CAM/MM')) {
            const idx = r.findIndex(c => c && c.includes('Unit Trust/CAM/MM'));
            liquidityBreakdown['Unit Trust'] += parseCurrency(r[idx + 1] || r[idx + 2]);
        }
        if (rStr.includes('OD Balance') && !inOd) { // Exclude OD sub-headers
            const idx = r.findIndex(c => c && c.includes('OD Balance'));
            liquidityBreakdown['OD Balance'] += Math.abs(parseCurrency(r[idx + 1] || r[idx + 2]));
        }
    }

    // --- Update KPI DOM ---
    document.getElementById('kpi-liquidity').innerText = formatCurrency(netLiquidity);
    document.getElementById('kpi-debt').innerText = formatCurrency(shortTermDebt);
    document.getElementById('kpi-receivables').innerText = formatCurrency(cebReceivables);
    document.getElementById('kpi-overdraft').innerText = formatCurrency(totalOd);

    // Filter out minimal empty debtors for cleaner charts
    debtors.sort((a,b) => b.amount - a.amount);
    const topDebtors = debtors.slice(0, 10); // show top 10

    // --- Update Charts ---
    renderCharts(liquidityBreakdown, overdrafts, topDebtors);
}

function parseCurrency(str) {
    if (!str) return 0;
    // Remove quotes, commas, spaces, currency symbols, and handle (parentheses) as negative
    let cleaned = String(str).replace(/[\s,"']/g, '');
    let isNegative = false;
    if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
        isNegative = true;
        cleaned = cleaned.substring(1, cleaned.length - 1);
    } else if (cleaned.startsWith('-')) {
        isNegative = true;
        cleaned = cleaned.substring(1);
    }
    
    // Return 0 if it's explicitly '-' or empty
    if(cleaned === '-' || cleaned === '') return 0;

    let v = parseFloat(cleaned);
    if (isNaN(v)) return 0;
    return isNegative ? -v : v;
}

function formatCurrency(num) {
    return "Rs. " + num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

// --- Charting Logic ---
function renderCharts(liqData, odData, debtorData) {
    // 1. Liquidity Pie
    const ctxLiq = document.getElementById('liquidityChart').getContext('2d');
    if(liquidityChartInstance) liquidityChartInstance.destroy();
    
    liquidityChartInstance = new Chart(ctxLiq, {
        type: 'doughnut',
        data: {
            labels: Object.keys(liqData),
            datasets: [{
                data: Object.values(liqData),
                backgroundColor: ['#34d399', '#38bdf8', '#fb7185'],
                borderWidth: 0,
                hoverOffset: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom' }
            },
            cutout: '70%'
        }
    });

    // 2. Overdraft Bar
    const ctxOd = document.getElementById('overdraftChart').getContext('2d');
    if(overdraftChartInstance) overdraftChartInstance.destroy();

    // Group OD by lender just in case
    const odGroups = {};
    odData.forEach(d => {
        odGroups[d.lender] = (odGroups[d.lender] || 0) + d.amount;
    });

    overdraftChartInstance = new Chart(ctxOd, {
        type: 'bar',
        data: {
            labels: Object.keys(odGroups),
            datasets: [{
                label: 'Utilized Amount (LKR)',
                data: Object.values(odGroups),
                backgroundColor: '#818cf8',
                borderRadius: 6
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: { beginAtZero: true }
            }
        }
    });

    // 3. Debtors Bar (Horizontal)
    const ctxDebtors = document.getElementById('debtorsChart').getContext('2d');
    if(debtorsChartInstance) debtorsChartInstance.destroy();

    debtorsChartInstance = new Chart(ctxDebtors, {
        type: 'bar', // For chart.js v3+, indexAxis: 'y' makes it horizontal
        data: {
            labels: debtorData.map(d => d.company),
            datasets: [{
                label: 'Receivable Amount (LKR)',
                data: debtorData.map(d => d.amount),
                backgroundColor: debtorData.map((d, i) => `hsla(199, 95%, ${60 - (i*3)}%, 0.8)`),
                borderRadius: 4
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                x: { beginAtZero: true }
            }
        }
    });
}

// Add a simple spin animation utility to the document head
const style = document.createElement('style');
style.innerHTML = `
@keyframes spin { 100% { transform: rotate(360deg); } }
`;
document.head.appendChild(style);
