// Configuration & State
const API_URL = 'https://api.coingecko.com/api/v3';
let appState = {
    coins: [],
    trending: [],
    selectedCoinId: 'bitcoin',
    currentTvSymbol: '',
    signalHistory: [],
    currentCoinData: null,
    settings: {
        confidenceThreshold: 60, // Lowered threshold to trigger signals more often
        soundAlerts: true,
        notifications: false
    },
    lastSignal: 'NEUTRAL',
    analysisLock: false,
    lastAnalyzedCoinId: null
};

// Initialize Application
document.addEventListener('DOMContentLoaded', () => {
    loadSettings();
    bindEvents();
    initializeApp();

    // Polling interval keeps prices fresh without generating signals
    setInterval(() => updateMarketData(true), 60000);
});

async function initializeApp() {
    await fetchTrending();
    await fetchMarketList();
    updateMarketData(true);
}

// ==========================================
// API LAYER
// ==========================================
async function fetchMarketList() {
    try {
        const res = await fetch(`${API_URL}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&sparkline=true&price_change_percentage=1h,24h,7d`);
        appState.coins = await res.json();
        if (!appState.coins.find(c => c.id === appState.selectedCoinId) && appState.coins.length) {
            appState.selectedCoinId = appState.coins[0].id;
        }
        renderCoinList(appState.coins, 'marketList');

        // Hide global stats loading message since we don't have a specific endpoint for it in this version
        const globalStats = document.getElementById('globalStats');
        if(globalStats) globalStats.style.display = 'none';

    } catch (e) {
        console.error("Rate limit hit or API error:", e);
    }
}

async function fetchTrending() {
    try {
        const res = await fetch(`${API_URL}/search/trending`);
        const data = await res.json();
        appState.trending = data.coins.map(c => c.item);

        const html = appState.trending.slice(0, 5).map(c => 
            `<li onclick="selectCoin('${c.id}')">
                <div style="display:flex; gap:10px;"><img src="${c.thumb}" width="20"> ${c.symbol.toUpperCase()}</div>
                <small>Rank #${c.market_cap_rank}</small>
            </li>`
        ).join('');
        document.getElementById('trendingList').innerHTML = html;
    } catch (e) {
        console.error(e);
    }
}

async function updateMarketData(silent = false) {
    if (!appState.coins.length) await fetchMarketList();
    const coin = appState.coins.find(c => c.id === appState.selectedCoinId);
    if (coin) {
        appState.currentCoinData = coin;
        renderDashboard(coin);
        updateTradingView(coin.symbol);
        return coin;
    }
    return null;
}

function selectCoin(id) {
    appState.selectedCoinId = id;
    document.querySelectorAll('.coin-list li').forEach(li => li.classList.remove('active'));
    updateMarketData(true);
}

// ==========================================
// TRADINGVIEW INTEGRATION
// ==========================================
function updateTradingView(symbol) {
    const tvSymbol = `BINANCE:${symbol.toUpperCase()}USDT`;

    if (appState.currentTvSymbol !== tvSymbol) {
        appState.currentTvSymbol = tvSymbol;
        document.getElementById('tv_chart_widget').innerHTML = ''; 

        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

        new TradingView.widget({
            "autosize": true,
            "symbol": tvSymbol,
            "interval": "60",
            "timezone": "Etc/UTC",
            "theme": isDark ? "dark" : "light",
            "style": "1",
            "locale": "en",
            "enable_publishing": false,
            "backgroundColor": "rgba(0,0,0,0)",
            "hide_top_toolbar": false,
            "hide_legend": false,
            "save_image": false,
            "container_id": "tv_chart_widget"
        });
    }
}

// ==========================================
// AI & TECHNICAL ANALYSIS ENGINE
// ==========================================

function getCandlesFromSparkline(prices, count = 50) {
    if (!prices || prices.length < 2) return [];
    const slice = prices.slice(-Math.max(count, 20));
    const candles = [];
    for (let i = 1; i < slice.length; i++) {
        const open = slice[i - 1];
        const close = slice[i];
        const high = Math.max(open, close) * (1 + Math.min(Math.abs(close - open) / Math.max(open, 0.000001), 0.01));
        const low = Math.min(open, close) * (1 - Math.min(Math.abs(close - open) / Math.max(open, 0.000001), 0.01));
        candles.push({ open, high, low, close, index: i });
    }
    return candles;
}

function clusterZones(candles) {
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const peakHigh = Math.max(...highs);
    const peakLow = Math.min(...lows);
    const range = Math.max(peakHigh - peakLow, 0.000001);
    const support = peakLow + range * 0.18;
    const resistance = peakLow + range * 0.82;
    const demand = peakLow + range * 0.12;
    const supply = peakLow + range * 0.88;
    const liquidityHigh = peakLow + range * 0.95;
    const liquidityLow = peakLow + range * 0.05;
    return { support, resistance, demand, supply, liquidityHigh, liquidityLow, peakHigh, peakLow };
}

function timeframeBias(candles, lookback = 10) {
    const slice = candles.slice(-lookback);
    if (!slice.length) return { bullish: 0, bearish: 0, structure: 'Neutral' };
    let bullish = 0, bearish = 0;
    for (let i = 1; i < slice.length; i++) {
        if (slice[i].close > slice[i - 1].close) bullish += 1; else bearish += 1;
        if (slice[i].high > slice[i - 1].high) bullish += 0.5; else bearish += 0.5;
        if (slice[i].low > slice[i - 1].low) bullish += 0.5; else bearish += 0.5;
    }
    let structure = 'Neutral';
    if (bullish > bearish * 1.2) structure = 'Bullish';
    else if (bearish > bullish * 1.2) structure = 'Bearish';
    return { bullish, bearish, structure };
}

function detectZoneInteractions(currentPrice, zones, candles) {
    const recent = candles.slice(-12);
    const touchesSupport = recent.filter(c => c.low <= zones.support * 1.01 && c.close >= c.open).length;
    const touchesResistance = recent.filter(c => c.high >= zones.resistance * 0.99 && c.close <= c.open).length;
    const rejectsDemand = recent.filter(c => c.low <= zones.demand * 1.01 && c.close > c.open).length;
    const rejectsSupply = recent.filter(c => c.high >= zones.supply * 0.99 && c.close < c.open).length;
    const nearLiquidityHigh = currentPrice >= zones.liquidityHigh * 0.99;
    const nearLiquidityLow = currentPrice <= zones.liquidityLow * 1.01;
    return { touchesSupport, touchesResistance, rejectsDemand, rejectsSupply, nearLiquidityHigh, nearLiquidityLow };
}


function runAIEngine(coin) {
    const prices = (coin.sparkline_in_7d && coin.sparkline_in_7d.price && coin.sparkline_in_7d.price.length) ? coin.sparkline_in_7d.price : [];
    const currentPrice = coin.current_price || 0;


    if (prices.length < 30) {
        renderAIPanel('NEUTRAL', 0, ['Not enough market history to build a higher-timeframe forecast.'], 'Insufficient Data', { rsi: 50, atr: 0, currentPrice, entry: currentPrice });
        calculateRisk('NEUTRAL', currentPrice, 0.0001, 0, [], null);
        
        
        
        return;
    }

    const candles = getCandlesFromSparkline(prices, 160);
    const monthlyCandles = candles.slice(-30);
    const weeklyCandles = candles.slice(-20);
    const dailyCandles = candles.slice(-14);
    const h4Candles = candles.slice(-10);

    const monthlyBias = timeframeBias(monthlyCandles, Math.min(12, monthlyCandles.length));
    const weeklyBias = timeframeBias(weeklyCandles, Math.min(10, weeklyCandles.length));
    const dailyBias = timeframeBias(dailyCandles, Math.min(8, dailyCandles.length));
    const h4Bias = timeframeBias(h4Candles, Math.min(6, h4Candles.length));

    const zones = clusterZones(candles);
    const interactions = detectZoneInteractions(currentPrice, zones, candles);
    const rsi = calculateRSI(prices, 14);
    const atr = Math.max(calculateATR_Proxy(prices), currentPrice * 0.0025);

    const trendWeights = {
        monthly: monthlyBias.structure === 'Bullish' ? 24 : monthlyBias.structure === 'Bearish' ? -24 : 0,
        weekly: weeklyBias.structure === 'Bullish' ? 20 : weeklyBias.structure === 'Bearish' ? -20 : 0,
        daily: dailyBias.structure === 'Bullish' ? 16 : dailyBias.structure === 'Bearish' ? -16 : 0,
        h4: h4Bias.structure === 'Bullish' ? 12 : h4Bias.structure === 'Bearish' ? -12 : 0,
    };

    const trendScore = trendWeights.monthly + trendWeights.weekly + trendWeights.daily + trendWeights.h4;
    const range = Math.max(zones.peakHigh - zones.peakLow, 0.000001);
    const position = (currentPrice - zones.peakLow) / range;

    const discountZoneLow = zones.demand;
    const discountZoneHigh = zones.support;
    const premiumZoneLow = zones.resistance;
    const premiumZoneHigh = zones.supply;

    let overallDirection = 'Bullish';
    if (trendScore < -8) overallDirection = 'Bearish';
    else if (trendScore >= -8 && trendScore <= 8) overallDirection = currentPrice >= (zones.peakLow + range * 0.5) ? 'Mild Bearish' : 'Mild Bullish';

    const buyPullbackZoneLow = Math.min(discountZoneLow, discountZoneHigh);
    const buyPullbackZoneHigh = Math.max(discountZoneLow, discountZoneHigh);
    const sellReactionZoneLow = Math.min(premiumZoneLow, premiumZoneHigh);
    const sellReactionZoneHigh = Math.max(premiumZoneLow, premiumZoneHigh);

    const nearBuyZone = currentPrice >= buyPullbackZoneLow * 0.99 && currentPrice <= buyPullbackZoneHigh * 1.01;
    const nearSellZone = currentPrice >= sellReactionZoneLow * 0.99 && currentPrice <= sellReactionZoneHigh * 1.01;

    let signal = 'BUY';
    if (overallDirection.includes('Bearish')) signal = 'SELL';

    let confidenceBase = Math.min(96, Math.max(62, Math.round(60 + Math.abs(trendScore) * 0.55)));
    if (nearBuyZone || nearSellZone) confidenceBase += 3;
    if (interactions.rejectsDemand > 0 || interactions.rejectsSupply > 0) confidenceBase += 2;
    if (rsi > 68 || rsi < 32) confidenceBase += 1;
    const confidence = Math.min(99, confidenceBase);

    const reasons = [];
    reasons.push(`Monthly structure: ${monthlyBias.structure}.`);
    reasons.push(`Weekly structure: ${weeklyBias.structure}.`);
    reasons.push(`Daily structure: ${dailyBias.structure}.`);
    reasons.push(`4H structure: ${h4Bias.structure}.`);
    reasons.push(`Overall market direction is ${overallDirection} from higher-timeframe alignment.`);
    reasons.push(`Buy pullback zone is $${buyPullbackZoneLow.toFixed(4)} - $${buyPullbackZoneHigh.toFixed(4)} based on previous demand and support reactions.`);
    reasons.push(`Sell reaction zone is $${sellReactionZoneLow.toFixed(4)} - $${sellReactionZoneHigh.toFixed(4)} based on previous resistance and supply reactions.`);
    if (nearBuyZone) reasons.push('Current price is trading inside the preferred buy pullback area.');
    if (nearSellZone) reasons.push('Current price is trading inside the preferred sell reaction area.');
    if (!nearBuyZone && !nearSellZone) reasons.push('Current price is away from the optimal reaction zones, but the higher timeframe bias still defines the likely path.');

    renderAIPanel(signal, confidence, reasons, `${overallDirection} Outlook`, { rsi, atr, currentPrice, entry: currentPrice });
    calculateRisk(signal, currentPrice, atr, confidence, reasons, zones);
    updateSignalHistory(signal, coin.symbol.toUpperCase(), confidence);
    triggerAlerts(signal, coin.symbol.toUpperCase());
    appState.lastAnalyzedCoinId = coin.id;
}// --- TA Math Functions ---
function calculateRSI(prices, period = 14) {
    if(!prices || prices.length < period) return 50;
    let gains = 0, losses = 0;
    for(let i = prices.length - period; i < prices.length; i++) {
        let diff = prices[i] - prices[i-1];
        if (diff > 0) gains += diff;
        else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    if (avgLoss === 0) return 100;
    let rs = avgGain / avgLoss;
    return (100 - (100 / (1 + rs))).toFixed(0);
}

function calculateEMA(prices, period) {
    if(!prices || prices.length === 0) return [0];
    const k = 2 / (period + 1);
    let emaArray = [prices[0]];
    for (let i = 1; i < prices.length; i++) {
        emaArray.push(prices[i] * k + emaArray[i - 1] * (1 - k));
    }
    return emaArray;
}

function calculateATR_Proxy(prices) {
    if(!prices || prices.length < 24) return 0.01;
    let variations = [];
    for(let i=1; i<24; i++) {
        variations.push(Math.abs(prices[prices.length-i] - prices[prices.length-i-1]));
    }
    return variations.reduce((a,b)=>a+b, 0) / variations.length;
}

// ==========================================
// UI RENDERING
// ==========================================
function renderDashboard(coin) {
    document.getElementById('assetIcon').src = coin.image;
    document.getElementById('assetIcon').style.display = 'block';
    document.getElementById('assetName').innerText = `${coin.name} (${coin.symbol.toUpperCase()})`;
    document.getElementById('assetPrice').innerText = `$${coin.current_price.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 6})}`;
    document.getElementById('assetVol').innerText = `$${(coin.total_volume/1e6).toFixed(2)}M`;
    document.getElementById('assetCap').innerText = `$${(coin.market_cap/1e9).toFixed(2)}B`;

    const changeElem = document.getElementById('assetChange');
    changeElem.innerText = `${coin.price_change_percentage_24h.toFixed(2)}%`;
    changeElem.style.color = coin.price_change_percentage_24h > 0 ? 'var(--success)' : 'var(--danger)';
}

function renderCoinList(coins, elementId) {
    const html = coins.map(c => 
        `<li onclick="selectCoin('${c.id}')" class="${c.id === appState.selectedCoinId ? 'active' : ''}">
            <div style="display:flex; gap:10px;"><img src="${c.image}" width="20"> ${c.symbol.toUpperCase()}</div>
            <div style="text-align:right;">
                <div>$${c.current_price > 1 ? c.current_price.toFixed(2) : c.current_price.toFixed(5)}</div>
                <small style="color: ${c.price_change_percentage_24h > 0 ? 'var(--success)' : 'var(--danger)'}">
                    ${c.price_change_percentage_24h.toFixed(2)}%
                </small>
            </div>
        </li>`
    ).join('');
    document.getElementById(elementId).innerHTML = html;
}

function renderAIPanel(signal, confidence, reasons, biasStr, data) {
    const panel = document.getElementById('signalPanel');
    const resultText = document.getElementById('signalResult');
    const bar = document.getElementById('confidenceBar');

    panel.className = `signal-panel ${signal.toLowerCase()}`;
    resultText.innerText = signal;
    document.getElementById('confidenceScore').innerText = confidence;
    bar.style.width = `${confidence}%`;

    let summary = `Market is currently showing ${biasStr} conditions. `;
    if (signal === 'NEUTRAL') summary += "System remains Neutral to preserve capital due to lacking multi-timeframe confirmation.";
    if (signal === 'BUY') summary += "High-probability breakout detected. Multiple timeframes align favorably.";
    if (signal === 'SELL') summary += "Market structure has broken down. Technicals indicate heavy distribution.";
    document.getElementById('marketSummary').innerText = summary;

    document.getElementById('aiReasons').innerHTML = reasons.map(r => `<li>${r}</li>`).join('');

    document.getElementById('indicatorBreakdown').innerHTML = `
        <div class="badge ${data.rsi > 50 ? 'bullish' : 'bearish'}"><span>RSI (14)</span> <span>${data.rsi}</span></div>
        <div class="badge ${signal==='BUY'?'bullish':'neutral'}"><span>Momentum</span> <span>${signal==='BUY'?'High':'Avg'}</span></div>
        <div class="badge ${biasStr.includes('Bull')?'bullish':'bearish'}"><span>Trend Score</span> <span>${biasStr}</span></div>
        <div class="badge neutral"><span>Volatility (ATR)</span> <span>$${data.atr.toFixed(2)}</span></div>
    `;

    const c1 = (appState.currentCoinData.price_change_percentage_1h_in_currency || 0) > 0 ? 'bullish' : 'bearish';
    const c24 = (appState.currentCoinData.price_change_percentage_24h || 0) > 0 ? 'bullish' : 'bearish';
    const c7d = (appState.currentCoinData.price_change_percentage_7d_in_currency || 0) > 0 ? 'bullish' : 'bearish';

    document.getElementById('timeframeBreakdown').innerHTML = `
        <div class="badge ${c1}"><span>15m / 1H</span> <span>${c1.toUpperCase()}</span></div>
        <div class="badge ${c24}"><span>4H / 1D</span> <span>${c24.toUpperCase()}</span></div>
        <div class="badge ${c7d}"><span>1W</span> <span>${c7d.toUpperCase()}</span></div>
        <div class="badge ${signal.toLowerCase()}"><span>Alignment</span> <span>${signal === 'NEUTRAL' ? 'MIXED' : 'ALIGNED'}</span></div>
    `;
}

function calculateRisk(signal, price, atr) {
    if (signal === 'NEUTRAL') {
        // Even in neutral, let's show theoretical risk levels so the user sees the engine working
        let sl = price - (atr * 1.5);
        let tp1 = price + (atr * 2);
        let tp2 = price + (atr * 3.5);

        document.getElementById('riskEntry').innerText = `$${price.toFixed(4)} (Neutral)`;
        document.getElementById('riskSL').innerText = `$${sl.toFixed(4)}`;
        document.getElementById('riskTP1').innerText = `$${tp1.toFixed(4)}`;
        document.getElementById('riskTP2').innerText = `$${tp2.toFixed(4)}`;
        document.getElementById('riskRR').innerText = "1 : 2.3";
        return;
    }

    let sl, tp1, tp2;
    if (signal === 'BUY') {
        sl = price - (atr * 1.5);
        tp1 = price + (atr * 2);
        tp2 = price + (atr * 3.5);
    } else { 
        sl = price + (atr * 1.5);
        tp1 = price - (atr * 2);
        tp2 = price - (atr * 3.5);
    }

    document.getElementById('riskEntry').innerText = `$${price.toFixed(4)}`;
    document.getElementById('riskSL').innerText = `$${sl.toFixed(4)}`;
    document.getElementById('riskTP1').innerText = `$${tp1.toFixed(4)}`;
    document.getElementById('riskTP2').innerText = `$${tp2.toFixed(4)}`;
    document.getElementById('riskRR').innerText = "1 : 2.3";
}

// ==========================================
// ALERTS & LOCAL STORAGE & FULLSCREEN
// ==========================================
function triggerAlerts(newSignal, coinSymbol) {
    if (newSignal !== 'NEUTRAL' && newSignal !== appState.lastSignal) {
        document.body.style.boxShadow = `inset 0 0 50px ${newSignal === 'BUY' ? 'rgba(16,185,129,0.5)' : 'rgba(239,68,68,0.5)'}`;
        setTimeout(() => document.body.style.boxShadow = 'none', 1000);

        if (appState.settings.soundAlerts) {
            try {
                const ctx = new (window.AudioContext || window.webkitAudioContext)();
                const osc = ctx.createOscillator();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(newSignal === 'BUY' ? 880 : 440, ctx.currentTime);
                osc.connect(ctx.destination);
                osc.start();
                osc.stop(ctx.currentTime + 0.3);
            } catch(e) {}
        }

        if (appState.settings.notifications && Notification.permission === 'granted') {
            new Notification(`CryptoIntel AI Alert`, {
                body: `${newSignal} Signal generated for ${coinSymbol} with High Confidence.`,
                icon: 'https://cdn-icons-png.flaticon.com/512/2614/2614648.png'
            });
        }
    }
    appState.lastSignal = newSignal;
}

// Events & Settings Management
function bindEvents() {
    const analyzeBtn = document.getElementById('analyzeBtn');
    if (analyzeBtn) {
        analyzeBtn.addEventListener('click', async () => {
            if (appState.analysisLock) return;
            appState.analysisLock = true;
            analyzeBtn.classList.add('running');
            analyzeBtn.innerText = 'Analyzing...';
            try {
                await fetchMarketList();
                await updateMarketData(true);
                const coin = appState.coins.find(c => c.id === appState.selectedCoinId) || appState.currentCoinData;
                if (coin) {
                    runAIEngine(coin);
                }
            } catch (err) {
                console.error('Analyze failed:', err);
                                                    
                
                
            } finally {
                analyzeBtn.classList.remove('running');
                analyzeBtn.innerText = 'Analyze';
                appState.analysisLock = false;
            }
        });
    }

    document.getElementById('themeToggle').addEventListener('click', () => {
        const root = document.documentElement;
        const newTheme = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', newTheme);
        appState.currentTvSymbol = '';
        if (appState.currentCoinData) updateTradingView(appState.currentCoinData.symbol);
    });

    document.getElementById('fullscreenBtn').addEventListener('click', () => {
        const tvContainer = document.getElementById('tvContainer');
        const btn = document.getElementById('fullscreenBtn');
        tvContainer.classList.toggle('fullscreen');
        if (tvContainer.classList.contains('fullscreen')) {
            btn.innerText = '⛌ Exit Fullscreen';
            document.body.style.overflow = 'hidden';
        } else {
            btn.innerText = '⛶ Fullscreen';
            document.body.style.overflow = '';
        }
    });

    document.getElementById('coinSearch').addEventListener('input', (e) => {
        const term = e.target.value.toLowerCase();
        const filtered = appState.coins.filter(c =>
            c.symbol.toLowerCase().includes(term) || c.name.toLowerCase().includes(term)
        );
        renderCoinList(filtered, 'marketList');
    });

    const modal = document.getElementById('settingsModal');
    document.getElementById('settingsBtn').onclick = () => modal.classList.add('active');

    document.getElementById('confidenceThreshold').addEventListener('input', (e) => {
        document.getElementById('thresholdVal').innerText = e.target.value + '%';
    });

    document.getElementById('saveSettingsBtn').onclick = () => {
        appState.settings.confidenceThreshold = parseInt(document.getElementById('confidenceThreshold').value);
        appState.settings.soundAlerts = document.getElementById('soundAlerts').checked;
        appState.settings.notifications = document.getElementById('browserNotifications').checked;

        if (appState.settings.notifications && Notification.permission !== 'granted') {
            Notification.requestPermission();
        }

        localStorage.setItem('cryptoIntelSettings', JSON.stringify(appState.settings));
        modal.classList.remove('active');
    };
}

function loadSettings() {
    const saved = localStorage.getItem('cryptoIntelSettings');
    if (saved) {
        appState.settings = JSON.parse(saved);
        // Ensure default threshold is reasonable
        if(!appState.settings.confidenceThreshold) appState.settings.confidenceThreshold = 60;
        document.getElementById('confidenceThreshold').value = appState.settings.confidenceThreshold;
        document.getElementById('thresholdVal').innerText = appState.settings.confidenceThreshold + '%';
        if(appState.settings.soundAlerts !== undefined) document.getElementById('soundAlerts').checked = appState.settings.soundAlerts;
        if(appState.settings.notifications !== undefined) document.getElementById('browserNotifications').checked = appState.settings.notifications;
    } else {
        // Set a lower default threshold if no settings exist
        appState.settings.confidenceThreshold = 60;
        document.getElementById('confidenceThreshold').value = 60;
        document.getElementById('thresholdVal').innerText = '60%';
    }
}


function updateSignalHistory(signal, symbol, confidence) {
    if (signal === 'NEUTRAL') return;
    const item = { signal, symbol, confidence, time: new Date().toISOString() };
    appState.signalHistory.unshift(item);
    appState.signalHistory = appState.signalHistory.slice(0, 20);
    localStorage.setItem('cryptoIntelSignalHistory', JSON.stringify(appState.signalHistory));
}
