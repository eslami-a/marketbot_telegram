// src/sources/common.js
var USER_AGENT = "marketbot-worker/1.0";
var FETCH_TIMEOUT_MS = 8e3;
function getFetch(env) {
  if (env && typeof env.FETCH === "function") return env.FETCH;
  return globalThis.fetch;
}
async function httpGetJson(url, { fetchImpl, headers = {} } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(url, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
        ...headers
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, status: res.status, json: null, text, error: `HTTP ${res.status}` };
    }
    try {
      return { ok: true, status: res.status, json: JSON.parse(text), text, error: null };
    } catch {
      return { ok: false, status: res.status, json: null, text, error: "NON_JSON" };
    }
  } catch (err) {
    return { ok: false, status: 0, json: null, text: "", error: String(err && err.message ? err.message : err) };
  }
}
function parseLooseNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[۰-۹]/g, (d) => String("\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9".indexOf(d))).replace(/[٠-٩]/g, (d) => String("\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(d))).replace(/,/g, "").replace(/[٫،]/g, ".").trim();
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}
function failure(source, error) {
  return { ok: false, source, ts: Date.now(), error: String(error || "unknown error") };
}

// src/cache.js
var DATA_TTL_SECONDS = 900;
var TEXT_TTL_SECONDS = 3600;
async function cachedJson(cache, key, ttlSeconds, loader) {
  let cached = null;
  if (cache && typeof cache.get === "function") {
    try {
      cached = await cache.get(key, "json");
    } catch {
      cached = null;
    }
  }
  if (cached !== null && cached !== void 0) return { value: cached, cached: true };
  const value = await loader();
  if (cache && typeof cache.put === "function" && value !== null && value !== void 0) {
    try {
      await cache.put(key, JSON.stringify(value), { expirationTtl: ttlSeconds });
    } catch {
    }
  }
  return { value, cached: false };
}

// src/sources/popular.js
var SOURCE_NAME = "iran-market/popular";
var URL2 = "https://iran-market.github.io/data/popular.json";
var POPULAR_SYMBOLS = ["USD_IRR_FREE", "GOLD_18K_IRR", "COIN_EMAMI_IRR", "USDT_IRR"];
async function fetchPopular({ fetchImpl } = {}) {
  const res = await httpGetJson(URL2, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);
  const payload = res.json;
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.data)) {
    return failure(SOURCE_NAME, "NON_JSON_SHAPE");
  }
  const items = [];
  for (const row of payload.data) {
    if (!row || typeof row !== "object") continue;
    const symbol = String(row.symbol || "");
    if (!POPULAR_SYMBOLS.includes(symbol)) continue;
    const price = parseLooseNumber(row.price);
    if (price === null) continue;
    items.push({
      symbol,
      price,
      stale: Boolean(row.stale),
      source: String(row.source || SOURCE_NAME)
    });
  }
  if (items.length === 0) return failure(SOURCE_NAME, "EMPTY_ITEMS");
  const meta = payload.meta && typeof payload.meta === "object" ? payload.meta : {};
  return {
    ok: true,
    source: SOURCE_NAME,
    ts: Date.now(),
    updatedAt: meta.updated_at ? String(meta.updated_at) : null,
    publishedAt: meta.published_at ? String(meta.published_at) : null,
    items
  };
}

// src/sources/history.js
var SOURCE_NAME2 = "iran-market/history";
var HISTORY_SYMBOLS = ["USD_IRR_FREE", "GOLD_18K_IRR", "COIN_EMAMI_IRR"];
function historyUrl(symbol) {
  return `https://iran-market.github.io/data/history/${symbol}.json`;
}
async function fetchHistory(symbol, { fetchImpl } = {}) {
  if (!HISTORY_SYMBOLS.includes(symbol)) return failure(SOURCE_NAME2, `UNKNOWN_SYMBOL ${symbol}`);
  const res = await httpGetJson(historyUrl(symbol), { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME2, res.error);
  const payload = res.json;
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.data)) {
    return failure(SOURCE_NAME2, "NON_JSON_SHAPE");
  }
  const rows = [];
  for (const row of payload.data) {
    if (!row || typeof row !== "object") continue;
    const close = parseLooseNumber(row.close);
    if (close === null) continue;
    const tNum = typeof row.t === "string" ? Date.parse(row.t) : parseLooseNumber(row.t);
    rows.push({
      t: Number.isFinite(tNum) ? tNum : 0,
      open: parseLooseNumber(row.open) || close,
      high: parseLooseNumber(row.high) || close,
      low: parseLooseNumber(row.low) || close,
      close,
      dateJalali: row.date_jalali ? String(row.date_jalali) : ""
    });
  }
  if (rows.length === 0) return failure(SOURCE_NAME2, "EMPTY_ROWS");
  rows.sort((a, b) => a.t - b.t);
  return { ok: true, source: SOURCE_NAME2, ts: Date.now(), rows };
}

// src/sources/tgju.js
var SOURCE_NAME3 = "tgju/ajax";
var URL3 = "https://call1.tgju.org/ajax.json";
async function fetchTgju({ fetchImpl } = {}) {
  const res = await httpGetJson(URL3, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME3, res.error);
  const payload = res.json;
  if (!payload || typeof payload !== "object" || !payload.current || typeof payload.current !== "object") {
    return failure(SOURCE_NAME3, "NON_JSON_SHAPE");
  }
  const entry = payload.current.price_dollar_rl;
  if (!entry || typeof entry !== "object") return failure(SOURCE_NAME3, "MISSING price_dollar_rl");
  const priceRial = parseLooseNumber(entry.p);
  if (priceRial === null) return failure(SOURCE_NAME3, "BAD price");
  const goldEntry = payload.current.geram18 || payload.current.gold_18 || payload.current.tgju_gold_irg18;
  const goldRial = goldEntry ? parseLooseNumber(goldEntry.p) : null;
  const coinEntry = payload.current.sekee;
  const coinRial = coinEntry ? parseLooseNumber(coinEntry.p) : null;
  const ounceEntry = payload.current.ons;
  const ounceUsd = ounceEntry ? parseLooseNumber(ounceEntry.p) : null;
  const rialToToman = (key) => {
    const e = payload.current[key];
    const r = e ? parseLooseNumber(e.p) : null;
    return r === null ? null : r / 10;
  };
  return {
    ok: true,
    source: SOURCE_NAME3,
    ts: Date.now(),
    priceRial,
    priceToman: priceRial / 10,
    gold18Toman: goldRial === null ? null : goldRial / 10,
    coinToman: coinRial === null ? null : coinRial / 10,
    ounceUsd,
    eurToman: rialToToman("price_eur"),
    aedToman: rialToToman("price_aed"),
    mesghalToman: rialToToman("mesghal"),
    nimToman: rialToToman("nim"),
    robToman: rialToToman("rob"),
    geramiToman: rialToToman("gerami"),
    publishedAt: entry.ts ? String(entry.ts) : payload.ts ? String(payload.ts) : null
  };
}

// src/sources/coingecko.js
var SOURCE_NAME4 = "coingecko";
var PRICE_URL = "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true";
var GLOBAL_URL = "https://api.coingecko.com/api/v3/global";
async function fetchPrices({ fetchImpl } = {}) {
  const res = await httpGetJson(PRICE_URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME4, res.error);
  const payload = res.json;
  if (!payload || typeof payload !== "object") return failure(SOURCE_NAME4, "NON_JSON_SHAPE");
  const btcUsd = parseLooseNumber(payload.bitcoin && payload.bitcoin.usd);
  const ethUsd = parseLooseNumber(payload.ethereum && payload.ethereum.usd);
  if (btcUsd === null || ethUsd === null) return failure(SOURCE_NAME4, "MISSING prices");
  return {
    ok: true,
    source: SOURCE_NAME4,
    ts: Date.now(),
    btcUsd,
    ethUsd,
    btcChange24h: parseLooseNumber(payload.bitcoin && payload.bitcoin.usd_24h_change),
    ethChange24h: parseLooseNumber(payload.ethereum && payload.ethereum.usd_24h_change)
  };
}
async function fetchDominance({ fetchImpl } = {}) {
  const res = await httpGetJson(GLOBAL_URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME4, res.error);
  const payload = res.json;
  const pct = payload && payload.data && payload.data.market_cap_percentage;
  const btcDominance = parseLooseNumber(pct && pct.btc);
  if (btcDominance === null) return failure(SOURCE_NAME4, "MISSING dominance");
  return { ok: true, source: SOURCE_NAME4, ts: Date.now(), btcDominance };
}
var PAXG_URL = "https://api.coingecko.com/api/v3/simple/price?ids=pax-gold&vs_currencies=usd";
async function fetchPaxg({ fetchImpl } = {}) {
  const res = await httpGetJson(PAXG_URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME4 + "/paxg", res.error);
  const payload = res.json;
  const ounceUsd = parseLooseNumber(payload && payload["pax-gold"] && payload["pax-gold"].usd);
  if (ounceUsd === null) return failure(SOURCE_NAME4 + "/paxg", "MISSING paxg price");
  return { ok: true, source: SOURCE_NAME4 + "/paxg", ts: Date.now(), ounceUsd };
}

// src/sources/fng.js
var SOURCE_NAME5 = "alternative.me/fng";
var URL4 = "https://api.alternative.me/fng/";
function fngLabel(value) {
  if (!Number.isFinite(value)) return "\u2014";
  if (value <= 24) return "\u062A\u0631\u0633 \u0634\u062F\u06CC\u062F";
  if (value <= 44) return "\u062A\u0631\u0633";
  if (value <= 55) return "\u062E\u0646\u062B\u06CC";
  if (value <= 75) return "\u0637\u0645\u0639";
  return "\u0637\u0645\u0639 \u0634\u062F\u06CC\u062F";
}
async function fetchFng({ fetchImpl } = {}) {
  const res = await httpGetJson(URL4, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME5, res.error);
  const payload = res.json;
  const entry = payload && Array.isArray(payload.data) ? payload.data[0] : null;
  const value = parseLooseNumber(entry && entry.value);
  if (value === null) return failure(SOURCE_NAME5, "MISSING value");
  return { ok: true, source: SOURCE_NAME5, ts: Date.now(), value, label: fngLabel(value) };
}

// src/sources/yahoo.js
var SOURCE_NAME6 = "yahoo/gold";
var URL5 = "https://query1.finance.yahoo.com/v8/finance/chart/GC=F?range=1d&interval=1d";
async function fetchGoldOunce({ fetchImpl } = {}) {
  const res = await httpGetJson(URL5, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME6, res.error);
  const payload = res.json;
  const result = payload && payload.chart && Array.isArray(payload.chart.result) ? payload.chart.result[0] : null;
  const meta = result && result.meta;
  const ounceUsd = parseLooseNumber(meta && meta.regularMarketPrice);
  if (ounceUsd === null) return failure(SOURCE_NAME6, "MISSING regularMarketPrice");
  return { ok: true, source: SOURCE_NAME6, ts: Date.now(), ounceUsd };
}
var BTC_URL = "https://query1.finance.yahoo.com/v8/finance/chart/BTC-USD?range=1d&interval=1d";
async function fetchBtcUsd({ fetchImpl } = {}) {
  const res = await httpGetJson(BTC_URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME6 + "/btc", res.error);
  const payload = res.json;
  const result = payload && payload.chart && Array.isArray(payload.chart.result) ? payload.chart.result[0] : null;
  const meta = result && result.meta;
  const btcUsd = parseLooseNumber(meta && meta.regularMarketPrice);
  if (btcUsd === null) return failure(SOURCE_NAME6 + "/btc", "MISSING regularMarketPrice");
  return { ok: true, source: SOURCE_NAME6 + "/btc", ts: Date.now(), btcUsd };
}

// src/sources/kraken.js
var SOURCE_NAME7 = "kraken";
var URL6 = "https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD";
async function fetchBtcEth({ fetchImpl } = {}) {
  const res = await httpGetJson(URL6, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME7, res.error);
  const payload = res.json;
  const result = payload && typeof payload === "object" ? payload.result : null;
  const btcUsd = parseLooseNumber(result && result.XXBTZUSD && result.XXBTZUSD.c && result.XXBTZUSD.c[0]);
  const ethUsd = parseLooseNumber(result && result.XETHZUSD && result.XETHZUSD.c && result.XETHZUSD.c[0]);
  if (btcUsd === null && ethUsd === null) return failure(SOURCE_NAME7, "MISSING prices");
  return { ok: true, source: SOURCE_NAME7, ts: Date.now(), btcUsd, ethUsd };
}

// src/sources/coinpaprika.js
var SOURCE_NAME8 = "coinpaprika/global";
var URL7 = "https://api.coinpaprika.com/v1/global";
async function fetchDominance2({ fetchImpl } = {}) {
  const res = await httpGetJson(URL7, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME8, res.error);
  const payload = res.json;
  const pct = payload && (payload.bitcoin_dominance_percentage ?? payload.bitcoin_dominance ?? (payload.market_cap_dominance && payload.market_cap_dominance.btc));
  const btcDominance = parseLooseNumber(pct);
  if (btcDominance === null) return failure(SOURCE_NAME8, "MISSING dominance");
  return { ok: true, source: SOURCE_NAME8, ts: Date.now(), btcDominance };
}

// src/calc/gold.js
var GRAMS_PER_OUNCE = 31.1035;
var GOLD18_PURITY = 0.75;
function requirePositiveFinite(name, value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive finite number`);
  }
}
function gold18IntrinsicToman(ounceUsd, usdToman) {
  requirePositiveFinite("ounceUsd", ounceUsd);
  requirePositiveFinite("usdToman", usdToman);
  return ounceUsd * usdToman / GRAMS_PER_OUNCE * GOLD18_PURITY;
}
function bubblePct(marketPrice, intrinsicPrice) {
  requirePositiveFinite("marketPrice", marketPrice);
  requirePositiveFinite("intrinsicPrice", intrinsicPrice);
  return (marketPrice - intrinsicPrice) / intrinsicPrice * 100;
}

// src/userdata.js
async function addAlert(db, { userId, symbol, direction, targetPrice, now }) {
  await db.prepare(
    `INSERT INTO alerts (user_id, symbol, direction, target_price, active, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`
  ).bind(String(userId), symbol, direction, targetPrice, now).run();
}
async function removeAlert(db, userId, alertId) {
  await db.prepare("DELETE FROM alerts WHERE id = ? AND user_id = ?").bind(Number(alertId), String(userId)).run();
}
var SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('above','below')),
    target_price REAL NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    fired_at INTEGER,
    last_notified_at INTEGER
  )`,
  "CREATE INDEX IF NOT EXISTS idx_alerts_user ON alerts(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_alerts_active ON alerts(active)",
  `CREATE TABLE IF NOT EXISTS watchlist (
    user_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, symbol)
  )`,
  `CREATE TABLE IF NOT EXISTS portfolio_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    amount REAL NOT NULL,
    avg_buy_price REAL NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_portfolio_user ON portfolio_items(user_id)",
  `CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    report_hour INTEGER NOT NULL DEFAULT 20,
    report_active INTEGER NOT NULL DEFAULT 1,
    auto_jump_alerts INTEGER NOT NULL DEFAULT 1,
    last_report_date TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS idx_prices_symbol_ts ON prices (symbol, ts)"
];
var ensuredDbs = /* @__PURE__ */ new WeakSet();
async function ensureUserSchema(db) {
  if (ensuredDbs.has(db)) return;
  for (const sql of SCHEMA_STATEMENTS) await db.prepare(sql).run();
  ensuredDbs.add(db);
}
async function historySamplesNear(db, targetTs, slackMs = 2 * 3600 * 1e3) {
  const rows = await db.prepare("SELECT symbol, value, ts FROM prices WHERE ts BETWEEN ?1 AND ?2").bind(targetTs - slackMs, targetTs + slackMs).all();
  const best = /* @__PURE__ */ new Map();
  for (const r of rows.results || []) {
    if (!Number.isFinite(r.value)) continue;
    const prev = best.get(r.symbol);
    if (!prev || Math.abs(r.ts - targetTs) < Math.abs(prev.ts - targetTs)) best.set(r.symbol, r);
  }
  return best;
}
var MAX_SAMPLE_AGE_MS = 90 * 24 * 3600 * 1e3;
var MAX_SAMPLES_PER_SYMBOL = 4320;
async function pruneHistory(db, now = Date.now(), caps = RETENTION) {
  await db.prepare("DELETE FROM prices WHERE ts < ?1").bind(now - caps.MAX_SAMPLE_AGE_MS).run();
  await db.prepare(
    `DELETE FROM prices WHERE rowid IN (
         SELECT rowid FROM (
           SELECT rowid, ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY ts DESC) AS rn FROM prices
         ) WHERE rn > ?1
       )`
  ).bind(caps.MAX_SAMPLES_PER_SYMBOL).run();
}
var RETENTION = { MAX_SAMPLE_AGE_MS, MAX_SAMPLES_PER_SYMBOL };
async function listAlerts(db, userId, { activeOnly = false } = {}) {
  const sql = activeOnly ? "SELECT * FROM alerts WHERE user_id = ? AND active = 1 ORDER BY created_at DESC" : "SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC";
  const res = await db.prepare(sql).bind(String(userId)).all();
  return res && res.results || [];
}
async function listAllActiveAlerts(db) {
  const res = await db.prepare("SELECT * FROM alerts WHERE active = 1").all();
  return res && res.results || [];
}
async function markAlertFired(db, id, now) {
  await db.prepare("UPDATE alerts SET active = 0, fired_at = ?, last_notified_at = ? WHERE id = ?").bind(now, now, Number(id)).run();
}
async function addWatch(db, userId, symbol, now) {
  await db.prepare(
    "INSERT INTO watchlist (user_id, symbol, added_at) VALUES (?, ?, ?) ON CONFLICT(user_id, symbol) DO NOTHING"
  ).bind(String(userId), symbol, now).run();
}
async function removeWatch(db, userId, symbol) {
  await db.prepare("DELETE FROM watchlist WHERE user_id = ? AND symbol = ?").bind(String(userId), symbol).run();
}
async function listWatch(db, userId) {
  const res = await db.prepare("SELECT symbol, added_at FROM watchlist WHERE user_id = ? ORDER BY added_at").bind(String(userId)).all();
  return res && res.results || [];
}
async function addPortfolioItem(db, { userId, symbol, amount, avgBuyPrice, now }) {
  await db.prepare(
    `INSERT INTO portfolio_items (user_id, symbol, amount, avg_buy_price, created_at)
       VALUES (?, ?, ?, ?, ?)`
  ).bind(String(userId), symbol, amount, avgBuyPrice, now).run();
}
async function removePortfolioItem(db, userId, itemId) {
  await db.prepare("DELETE FROM portfolio_items WHERE id = ? AND user_id = ?").bind(Number(itemId), String(userId)).run();
}
async function listPortfolio(db, userId) {
  const res = await db.prepare("SELECT * FROM portfolio_items WHERE user_id = ? ORDER BY created_at").bind(String(userId)).all();
  return res && res.results || [];
}
var DEFAULT_SETTINGS = {
  report_hour: 20,
  report_active: 1,
  auto_jump_alerts: 1,
  last_report_date: null
};
async function getSettings(db, userId) {
  const row = await db.prepare("SELECT * FROM user_settings WHERE user_id = ?").bind(String(userId)).first();
  return row ? { ...DEFAULT_SETTINGS, ...row } : { ...DEFAULT_SETTINGS };
}
async function updateSettings(db, userId, patch) {
  const cur = await getSettings(db, userId);
  const next = {
    report_hour: Number.isFinite(Number(patch.report_hour)) ? Number(patch.report_hour) : cur.report_hour,
    report_active: patch.report_active === void 0 ? cur.report_active : patch.report_active ? 1 : 0,
    auto_jump_alerts: patch.auto_jump_alerts === void 0 ? cur.auto_jump_alerts : patch.auto_jump_alerts ? 1 : 0,
    last_report_date: patch.last_report_date !== void 0 ? patch.last_report_date : cur.last_report_date
  };
  await db.prepare(
    `INSERT INTO user_settings (user_id, report_hour, report_active, auto_jump_alerts, last_report_date)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         report_hour = excluded.report_hour,
         report_active = excluded.report_active,
         auto_jump_alerts = excluded.auto_jump_alerts,
         last_report_date = excluded.last_report_date`
  ).bind(String(userId), next.report_hour, next.report_active, next.auto_jump_alerts, next.last_report_date).run();
  return next;
}
async function listDueReportUsers(db, hour, today) {
  const res = await db.prepare(
    "SELECT user_id FROM user_settings WHERE report_active = 1 AND report_hour = ? AND (last_report_date IS NULL OR last_report_date != ?)"
  ).bind(Number(hour), today).all();
  return (res && res.results || []).map((r) => r.user_id);
}
async function listAutoJumpUserIds(db) {
  const res = await db.prepare("SELECT user_id FROM user_settings WHERE auto_jump_alerts = 1").all();
  return (res && res.results || []).map((r) => r.user_id);
}
async function markAutoJumpSent(db, key, now) {
  await db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING"
  ).bind(key, String(now)).run();
}

// src/calc/coin.js
var COIN_GRAMS_18K_EQUIV = 9.76;
function coinIntrinsicToman(gold18IntrinsicPerGram) {
  if (typeof gold18IntrinsicPerGram !== "number" || !Number.isFinite(gold18IntrinsicPerGram) || gold18IntrinsicPerGram <= 0) {
    throw new TypeError("gold18IntrinsicPerGram must be a positive finite number");
  }
  return gold18IntrinsicPerGram * COIN_GRAMS_18K_EQUIV;
}

// src/calc/indicators.js
function sma(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return null;
  const window = values.slice(-period);
  return window.reduce((acc, v) => acc + v, 0) / period;
}
function rsi(values, period = 14) {
  if (!Array.isArray(values) || values.length < period + 1) return null;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    if (change > 0) avgGain += change;
    else avgLoss -= change;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}
var SMA_PERIOD = 20;
var RSI_PERIOD = 14;
function computeIndicators(closes) {
  const clean = (Array.isArray(closes) ? closes : []).map(Number).filter((v) => Number.isFinite(v) && v > 0);
  return {
    points: clean.length,
    sma20: sma(clean, SMA_PERIOD),
    rsi14: rsi(clean, RSI_PERIOD),
    last: clean.length ? clean[clean.length - 1] : null
  };
}

// src/calc/scenario.js
var BUBBLE_THRESHOLD_PCT = 10;
var RSI_OVERBOUGHT = 70;
var RSI_OVERSOLD = 30;
function classify({ price, sma20, rsi14, bubblePct: bubblePct2 }) {
  let trend = "unknown";
  if (Number.isFinite(sma20) && Number.isFinite(price)) {
    if (price > sma20 * 1.001) trend = "up";
    else if (price < sma20 * 0.999) trend = "down";
    else trend = "flat";
  }
  let momentum = "unknown";
  if (Number.isFinite(rsi14)) {
    if (rsi14 > RSI_OVERBOUGHT) momentum = "overbought";
    else if (rsi14 < RSI_OVERSOLD) momentum = "oversold";
    else momentum = "normal";
  }
  let bubble = "unknown";
  if (Number.isFinite(bubblePct2)) {
    if (bubblePct2 >= BUBBLE_THRESHOLD_PCT) bubble = "high";
    else if (bubblePct2 <= -BUBBLE_THRESHOLD_PCT) bubble = "low";
    else bubble = "normal";
  }
  return { trend, momentum, bubble };
}
function buildScenario(facts) {
  const { price, sma20, rsi14, bubblePct: bubblePct2, stale = false } = facts || {};
  const { trend, momentum, bubble } = classify({ price, sma20, rsi14, bubblePct: bubblePct2 });
  let score = 0;
  const reasons = [];
  const risks = [];
  if (trend === "up") {
    score += 1;
    reasons.push("\u0642\u06CC\u0645\u062A \u0628\u0627\u0644\u0627\u06CC \u0645\u06CC\u0627\u0646\u06AF\u06CC\u0646 20 \u0631\u0648\u0632\u0647 \u0627\u0633\u062A (\u0631\u0648\u0646\u062F \u06A9\u0648\u062A\u0627\u0647\u200C\u0645\u062F\u062A \u0635\u0639\u0648\u062F\u06CC).");
  } else if (trend === "down") {
    score -= 1;
    reasons.push("\u0642\u06CC\u0645\u062A \u0632\u06CC\u0631 \u0645\u06CC\u0627\u0646\u06AF\u06CC\u0646 20 \u0631\u0648\u0632\u0647 \u0627\u0633\u062A (\u0631\u0648\u0646\u062F \u06A9\u0648\u062A\u0627\u0647\u200C\u0645\u062F\u062A \u0646\u0632\u0648\u0644\u06CC).");
  } else if (trend === "flat") {
    reasons.push("\u0642\u06CC\u0645\u062A \u0646\u0632\u062F\u06CC\u06A9 \u0645\u06CC\u0627\u0646\u06AF\u06CC\u0646 20 \u0631\u0648\u0632\u0647 \u0627\u0633\u062A (\u0631\u0648\u0646\u062F \u062E\u0646\u062B\u06CC).");
  } else {
    risks.push("\u0645\u06CC\u0627\u0646\u06AF\u06CC\u0646 20 \u0631\u0648\u0632\u0647 \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A\u061B \u0631\u0648\u0646\u062F \u0645\u0634\u062E\u0635 \u0646\u0634\u062F\u0647 \u0627\u0633\u062A.");
  }
  if (momentum === "oversold") {
    score += 1;
    reasons.push("\u0634\u0627\u062E\u0635 RSI \u0632\u06CC\u0631 30 \u0627\u0633\u062A (\u0627\u0634\u0628\u0627\u0639 \u0641\u0631\u0648\u0634).");
    risks.push("\u062F\u0631 \u0627\u0634\u0628\u0627\u0639 \u0641\u0631\u0648\u0634\u060C \u0627\u062D\u062A\u0645\u0627\u0644 \u0627\u062F\u0627\u0645\u0647\u0654 \u0627\u0641\u062A \u06A9\u0648\u062A\u0627\u0647\u200C\u0645\u062F\u062A \u0647\u0645\u0686\u0646\u0627\u0646 \u0648\u062C\u0648\u062F \u062F\u0627\u0631\u062F.");
  } else if (momentum === "overbought") {
    score -= 1;
    reasons.push("\u0634\u0627\u062E\u0635 RSI \u0628\u0627\u0644\u0627\u06CC 70 \u0627\u0633\u062A (\u0627\u0634\u0628\u0627\u0639 \u062E\u0631\u06CC\u062F).");
    risks.push("\u062F\u0631 \u0627\u0634\u0628\u0627\u0639 \u062E\u0631\u06CC\u062F\u060C \u0631\u06CC\u0633\u06A9 \u0627\u0635\u0644\u0627\u062D \u06A9\u0648\u062A\u0627\u0647\u200C\u0645\u062F\u062A \u0628\u0627\u0644\u0627\u0633\u062A.");
  } else if (momentum === "normal") {
    reasons.push("\u0634\u0627\u062E\u0635 RSI \u062F\u0631 \u0645\u062D\u062F\u0648\u062F\u0647\u0654 \u062E\u0646\u062B\u06CC \u0627\u0633\u062A.");
  } else {
    risks.push("\u0628\u0631\u0627\u06CC RSI \u062F\u0627\u062F\u0647\u0654 \u06A9\u0627\u0641\u06CC \u0646\u06CC\u0633\u062A.");
  }
  if (bubble === "high") {
    score -= 1;
    reasons.push(`\u062D\u0628\u0627\u0628 \u0642\u06CC\u0645\u062A\u06CC ${Math.round(Math.abs(bubblePct2))}% \u0628\u0627\u0644\u0627\u06CC \u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC \u0627\u0633\u062A.`);
    risks.push("\u062D\u0628\u0627\u0628 \u0628\u0627\u0644\u0627\u06CC 10% \u0631\u06CC\u0633\u06A9 \u0627\u0635\u0644\u0627\u062D \u0642\u06CC\u0645\u062A \u0628\u0647 \u0633\u0645\u062A \u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC \u0631\u0627 \u0627\u0641\u0632\u0627\u06CC\u0634 \u0645\u06CC\u200C\u062F\u0647\u062F.");
  } else if (bubble === "low") {
    score += 1;
    reasons.push(`\u0642\u06CC\u0645\u062A ${Math.round(Math.abs(bubblePct2))}% \u0632\u06CC\u0631 \u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC \u0627\u0633\u062A (\u0635\u0631\u0641 \u0645\u0646\u0641\u06CC).`);
    risks.push("\u0642\u06CC\u0645\u062A \u0632\u06CC\u0631 \u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC \u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u062F \u0646\u0634\u0627\u0646\u0647\u0654 \u0641\u0634\u0627\u0631 \u0641\u0631\u0648\u0634 \u06CC\u0627 \u062E\u0637\u0627\u06CC \u0628\u0631\u0622\u0648\u0631\u062F \u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC \u0628\u0627\u0634\u062F.");
  } else if (bubble === "normal") {
    reasons.push("\u062D\u0628\u0627\u0628 \u0642\u06CC\u0645\u062A\u06CC \u062F\u0631 \u0645\u062D\u062F\u0648\u062F\u0647\u0654 \u0639\u0627\u062F\u06CC \u0627\u0633\u062A (\u06A9\u0645\u062A\u0631 \u0627\u0632 10%).");
  }
  const scenario = score >= 2 ? "\u0635\u0639\u0648\u062F\u06CC" : score <= -2 ? "\u0646\u0632\u0648\u0644\u06CC" : "\u062E\u0646\u062B\u06CC";
  risks.push("\u0645\u0646\u0627\u0628\u0639 \u0642\u06CC\u0645\u062A\u06CC \u063A\u06CC\u0631\u0631\u0633\u0645\u06CC\u200C\u0627\u0646\u062F \u0648 \u0645\u0645\u06A9\u0646 \u0627\u0633\u062A \u0628\u0627 \u0628\u0627\u0632\u0627\u0631 \u0648\u0627\u0642\u0639\u06CC \u0627\u062E\u062A\u0644\u0627\u0641 \u062F\u0627\u0634\u062A\u0647 \u0628\u0627\u0634\u0646\u062F.");
  if (stale) risks.push("\u062F\u0627\u062F\u0647\u0654 \u0642\u06CC\u0645\u062A \u062A\u0627\u0632\u0647 \u0646\u06CC\u0633\u062A (\u0646\u0634\u0627\u0646\u06AF\u0631 stale \u0641\u0639\u0627\u0644 \u0627\u0633\u062A).");
  return { trend, momentum, bubble, scenario, reasons, risks };
}
function fallbackLine(facts) {
  const f = facts || {};
  const priceText = Number.isFinite(f.price) ? `${Math.round(f.price).toLocaleString("en-US")} ${f.price_unit || ""}`.trim() : "\u2014";
  const bubbleText = Number.isFinite(f.bubble_pct) ? `\u062D\u0628\u0627\u0628 ${f.bubble_pct < 0 ? "-" : "+"}${Math.abs(f.bubble_pct).toFixed(1)}%` : "\u062D\u0628\u0627\u0628 \u2014";
  return `\u0642\u06CC\u0645\u062A ${priceText}\u061B ${bubbleText}\u061B \u0631\u0648\u0646\u062F ${f.scenario || "\u2014"}.`;
}

// src/symbols.js
var SYMBOLS = {
  USD_IRR_FREE: {
    id: "USD_IRR_FREE",
    label: "\u062F\u0644\u0627\u0631 \u0622\u0632\u0627\u062F",
    unit: "toman",
    aliases: ["\u062F\u0644\u0627\u0631", "\u062F\u0644\u0627\u0631 \u0622\u0632\u0627\u062F", "usd", "\u0627\u0631\u0632"]
  },
  GOLD_18K_IRR: {
    id: "GOLD_18K_IRR",
    label: "\u0637\u0644\u0627\u06CC 18 \u0639\u06CC\u0627\u0631",
    unit: "toman",
    aliases: ["\u0637\u0644\u0627", "\u0637\u0644\u0627 \u06F1\u06F8", "\u0637\u0644\u0627\u06CC 18", "\u0637\u0644\u0627\u06CC \u06F1\u06F8", "gold18", "\u0637\u0644\u062718"]
  },
  COIN_EMAMI_IRR: {
    id: "COIN_EMAMI_IRR",
    label: "\u0633\u06A9\u0647 \u0627\u0645\u0627\u0645\u06CC",
    unit: "toman",
    aliases: ["\u0633\u06A9\u0647", "\u0633\u06A9\u0647 \u0627\u0645\u0627\u0645\u06CC", "\u0627\u0645\u0627\u0645\u06CC", "coin"]
  },
  USDT_IRR: {
    id: "USDT_IRR",
    label: "\u062A\u062A\u0631 (\u062A\u0648\u0645\u0627\u0646)",
    unit: "toman",
    aliases: ["\u062A\u062A\u0631", "usdt"]
  },
  BTC: {
    id: "BTC",
    label: "\u0628\u06CC\u062A\u200C\u06A9\u0648\u06CC\u0646",
    unit: "usd",
    aliases: ["\u0628\u06CC\u062A \u06A9\u0648\u06CC\u0646", "\u0628\u06CC\u062A\u200C\u06A9\u0648\u06CC\u0646", "btc", "bitcoin"]
  },
  ETH: {
    id: "ETH",
    label: "\u0627\u062A\u0631\u06CC\u0648\u0645",
    unit: "usd",
    aliases: ["\u0627\u062A\u0631\u06CC\u0648\u0645", "eth", "ethereum"]
  },
  GOLD_OUNCE_USD: {
    id: "GOLD_OUNCE_USD",
    label: "\u0627\u0648\u0646\u0633 \u0637\u0644\u0627",
    unit: "usd",
    aliases: ["\u0627\u0648\u0646\u0633", "\u0627\u0648\u0646\u0633 \u0637\u0644\u0627", "ounce", "\u0627\u0646\u0633"]
  },
  EUR_IRR: {
    id: "EUR_IRR",
    label: "\u06CC\u0648\u0631\u0648",
    unit: "toman",
    aliases: ["\u06CC\u0648\u0631\u0648", "euro", "eur"]
  },
  AED_IRR: {
    id: "AED_IRR",
    label: "\u062F\u0631\u0647\u0645",
    unit: "toman",
    aliases: ["\u062F\u0631\u0647\u0645", "aed"]
  },
  MESGHAL_IRR: {
    id: "MESGHAL_IRR",
    label: "\u0645\u062B\u0642\u0627\u0644 \u0637\u0644\u0627",
    unit: "toman",
    aliases: ["\u0645\u062B\u0642\u0627\u0644", "mesghal"]
  },
  COIN_NIM_IRR: {
    id: "COIN_NIM_IRR",
    label: "\u0646\u06CC\u0645\u200C\u0633\u06A9\u0647",
    unit: "toman",
    aliases: ["\u0646\u06CC\u0645 \u0633\u06A9\u0647", "\u0646\u06CC\u0645\u200C\u0633\u06A9\u0647", "\u0646\u06CC\u0645", "nim"]
  },
  COIN_ROB_IRR: {
    id: "COIN_ROB_IRR",
    label: "\u0631\u0628\u0639\u200C\u0633\u06A9\u0647",
    unit: "toman",
    aliases: ["\u0631\u0628\u0639 \u0633\u06A9\u0647", "\u0631\u0628\u0639\u200C\u0633\u06A9\u0647", "\u0631\u0628\u0639", "rob"]
  },
  COIN_GERAMI_IRR: {
    id: "COIN_GERAMI_IRR",
    label: "\u0633\u06A9\u0647 \u06AF\u0631\u0645\u06CC",
    unit: "toman",
    aliases: ["\u06AF\u0631\u0645\u06CC", "\u0633\u06A9\u0647 \u06AF\u0631\u0645\u06CC", "gerami"]
  },
  FEAR_GREED: {
    id: "FEAR_GREED",
    label: "\u0634\u0627\u062E\u0635 \u062A\u0631\u0633 \u0648 \u0637\u0645\u0639",
    unit: "index",
    aliases: ["\u062A\u0631\u0633", "\u062A\u0631\u0633 \u0648 \u0637\u0645\u0639", "fng"]
  },
  BTC_DOMINANCE: {
    id: "BTC_DOMINANCE",
    label: "\u062F\u0627\u0645\u06CC\u0646\u0646\u0633 \u0628\u06CC\u062A\u200C\u06A9\u0648\u06CC\u0646",
    unit: "percent",
    aliases: ["\u062F\u0627\u0645\u06CC\u0646\u0646\u0633", "dominance"]
  }
};
var ANALYSIS_SYMBOLS = ["USD_IRR_FREE", "GOLD_18K_IRR", "COIN_EMAMI_IRR"];
function resolveSymbol(text) {
  if (typeof text !== "string") return null;
  const norm = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!norm) return null;
  for (const sym of Object.values(SYMBOLS)) {
    if (sym.id.toLowerCase() === norm) return sym.id;
  }
  for (const sym of Object.values(SYMBOLS)) {
    for (const alias of sym.aliases) {
      if (alias.toLowerCase() === norm) return sym.id;
    }
  }
  return null;
}
function symbolLabel(id) {
  return SYMBOLS[id] ? SYMBOLS[id].label : id;
}

// src/market.js
async function loadCached(cache, key, fetcher) {
  const { value } = await cachedJson(cache, key, DATA_TTL_SECONDS, async () => {
    const result = await fetcher();
    return result && result.ok ? result : null;
  });
  return value || null;
}
function statusOf(result, errorText) {
  if (result) return { ok: true, updatedAt: result.updatedAt || result.publishedAt || null, error: null };
  return { ok: false, updatedAt: null, error: errorText };
}
async function collectMarketData(env, { fetchImpl } = {}) {
  const cache = env.CACHE || null;
  const doFetch = fetchImpl || env && env.FETCH || globalThis.fetch;
  const [popular, tgju, cgPrices, cgGlobal, fng, yahoo, yahooBtc, kraken, paprika, paxg, histUSD, histGOLD, histCOIN, histUSDT] = await Promise.all([
    loadCached(cache, "data:popular", () => fetchPopular({ fetchImpl: doFetch })),
    loadCached(cache, "data:tgju", () => fetchTgju({ fetchImpl: doFetch })),
    loadCached(cache, "data:coingecko", () => fetchPrices({ fetchImpl: doFetch })),
    loadCached(cache, "data:coingecko-global", () => fetchDominance({ fetchImpl: doFetch })),
    loadCached(cache, "data:fng", () => fetchFng({ fetchImpl: doFetch })),
    loadCached(cache, "data:yahoo-gold", () => fetchGoldOunce({ fetchImpl: doFetch })),
    loadCached(cache, "data:yahoo-btc", () => fetchBtcUsd({ fetchImpl: doFetch })),
    loadCached(cache, "data:kraken", () => fetchBtcEth({ fetchImpl: doFetch })),
    loadCached(cache, "data:coinpaprika", () => fetchDominance2({ fetchImpl: doFetch })),
    loadCached(cache, "data:paxg", () => fetchPaxg({ fetchImpl: doFetch })),
    loadCached(cache, "data:history:USD_IRR_FREE", () => fetchHistory("USD_IRR_FREE", { fetchImpl: doFetch })),
    loadCached(cache, "data:history:GOLD_18K_IRR", () => fetchHistory("GOLD_18K_IRR", { fetchImpl: doFetch })),
    loadCached(cache, "data:history:COIN_EMAMI_IRR", () => fetchHistory("COIN_EMAMI_IRR", { fetchImpl: doFetch })),
    loadCached(cache, "data:history:USDT_IRR", () => fetchHistory("USDT_IRR", { fetchImpl: doFetch }))
  ]);
  const popularBySymbol = {};
  const itemSources = {};
  if (popular && Array.isArray(popular.items)) {
    for (const item of popular.items) {
      popularBySymbol[item.symbol] = item;
      itemSources[item.symbol] = item.source || "iran-market/popular";
    }
  }
  const fin = (v) => Number.isFinite(v) ? v : null;
  const pick = (...pairs) => {
    for (const [value, label] of pairs) {
      if (fin(value) !== null) return { value: fin(value), via: label };
    }
    return { value: null, via: null };
  };
  const usd = pick(
    [popularBySymbol.USD_IRR_FREE ? popularBySymbol.USD_IRR_FREE.price : null, "\u0641\u06CC\u062F \u0627\u06CC\u0631\u0627\u0646"],
    [tgju ? tgju.priceToman : null, "tgju"]
  );
  const gold18 = pick(
    [popularBySymbol.GOLD_18K_IRR ? popularBySymbol.GOLD_18K_IRR.price : null, "\u0641\u06CC\u062F \u0627\u06CC\u0631\u0627\u0646"],
    [tgju ? tgju.gold18Toman : null, "tgju"]
  );
  const coin = pick(
    [popularBySymbol.COIN_EMAMI_IRR ? popularBySymbol.COIN_EMAMI_IRR.price : null, "\u0641\u06CC\u062F \u0627\u06CC\u0631\u0627\u0646"],
    [tgju ? tgju.coinToman : null, "tgju"]
  );
  const btc = pick(
    [cgPrices ? cgPrices.btcUsd : null, "CoinGecko"],
    [kraken ? kraken.btcUsd : null, "Kraken"],
    [yahooBtc ? yahooBtc.btcUsd : null, "\u06CC\u0627\u0647\u0648"]
  );
  const eth = pick(
    [cgPrices ? cgPrices.ethUsd : null, "CoinGecko"],
    [kraken ? kraken.ethUsd : null, "Kraken"]
  );
  const dominance = pick(
    [cgGlobal ? cgGlobal.btcDominance : null, "CoinGecko"],
    [paprika ? paprika.btcDominance : null, "CoinPaprika"]
  );
  const ounce = pick(
    [yahoo ? yahoo.ounceUsd : null, "\u06CC\u0627\u0647\u0648"],
    [tgju && tgju.ounceUsd !== null ? tgju.ounceUsd : null, "tgju"],
    [paxg ? paxg.ounceUsd : null, "PAXG"]
  );
  if (gold18.via === "tgju") itemSources.GOLD_18K_IRR = "tgju/ajax";
  if (coin.via === "tgju") itemSources.COIN_EMAMI_IRR = "tgju/ajax";
  const usdPrimary = popularBySymbol.USD_IRR_FREE || null;
  const data = {
    ts: Date.now(),
    usdToman: usd.value,
    usdSource: usd.via === "tgju" && tgju ? tgju.source : usdPrimary ? usdPrimary.source : null,
    usdStale: usdPrimary ? usdPrimary.stale : true,
    itemSources,
    gold18Toman: gold18.value,
    coinToman: coin.value,
    usdtToman: popularBySymbol.USDT_IRR ? popularBySymbol.USDT_IRR.price : null,
    eurToman: tgju ? tgju.eurToman : null,
    aedToman: tgju ? tgju.aedToman : null,
    mesghalToman: tgju ? tgju.mesghalToman : null,
    nimToman: tgju ? tgju.nimToman : null,
    robToman: tgju ? tgju.robToman : null,
    geramiToman: tgju ? tgju.geramiToman : null,
    btcChange24h: cgPrices ? cgPrices.btcChange24h : null,
    ethChange24h: cgPrices ? cgPrices.ethChange24h : null,
    stale: {
      USD_IRR_FREE: usdPrimary ? usdPrimary.stale : true,
      GOLD_18K_IRR: popularBySymbol.GOLD_18K_IRR ? popularBySymbol.GOLD_18K_IRR.stale : true,
      COIN_EMAMI_IRR: popularBySymbol.COIN_EMAMI_IRR ? popularBySymbol.COIN_EMAMI_IRR.stale : true,
      USDT_IRR: popularBySymbol.USDT_IRR ? popularBySymbol.USDT_IRR.stale : true
    },
    btcUsd: btc.value,
    ethUsd: eth.value,
    btcDominance: dominance.value,
    fngValue: fng ? fng.value : null,
    fngLabel: fng ? fng.label : null,
    ounceUsd: ounce.value,
    via: {
      usd: usd.via,
      gold18: gold18.via,
      coin: coin.via,
      btc: btc.via,
      eth: eth.via,
      dominance: dominance.via,
      ounce: ounce.via
    },
    histories: {
      USD_IRR_FREE: histUSD ? histUSD.rows : [],
      GOLD_18K_IRR: histGOLD ? histGOLD.rows : [],
      COIN_EMAMI_IRR: histCOIN ? histCOIN.rows : [],
      USDT_IRR: histUSDT ? histUSDT.rows : []
    },
    popularUpdatedAt: popular ? popular.updatedAt : null,
    sources: {
      popular: statusOf(popular, "\u0641\u06CC\u062F \u0627\u06CC\u0631\u0627\u0646"),
      tgju: statusOf(tgju, "tgju"),
      coingecko: statusOf(cgPrices, "coingecko"),
      coingeckoGlobal: statusOf(cgGlobal, "coingecko/global"),
      kraken: statusOf(kraken, "kraken"),
      yahooBtc: statusOf(yahooBtc, "yahoo/btc"),
      coinpaprika: statusOf(paprika, "coinpaprika"),
      fng: statusOf(fng, "alternative.me"),
      yahoo: statusOf(yahoo, "yahoo finance"),
      paxg: statusOf(paxg, "coingecko/paxg"),
      history_usd: statusOf(histUSD, "history/USD_IRR_FREE")
    }
  };
  data.change24h = {};
  try {
    const samples = await historySamplesNear(env.DB, Date.now() - 24 * 3600 * 1e3);
    for (const id of MAIN_METRICS) {
      const sample = samples.get(id);
      const a = analyzeSymbol(data, id);
      if (sample && a.available && sample.value > 0) {
        data.change24h[id] = (a.price - sample.value) / sample.value * 100;
      }
    }
  } catch {
  }
  return data;
}
function analyzeSymbol(market, symbolId) {
  const meta = SYMBOLS[symbolId];
  if (!meta) throw new Error(`Unknown symbol ${symbolId}`);
  const histories = market.histories || {};
  const rows = histories[symbolId] || [];
  const closes = rows.map((r) => r.close);
  const indicators = computeIndicators(closes);
  let price = null;
  let source = null;
  let intrinsicToman = null;
  let bubblePctValue = null;
  switch (symbolId) {
    case "USD_IRR_FREE":
      price = market.usdToman;
      source = market.usdSource;
      break;
    case "GOLD_18K_IRR":
      price = market.gold18Toman;
      source = market.itemSources ? market.itemSources.GOLD_18K_IRR || null : null;
      if (Number.isFinite(market.ounceUsd) && Number.isFinite(market.usdToman)) {
        intrinsicToman = gold18IntrinsicToman(market.ounceUsd, market.usdToman);
        if (Number.isFinite(price)) bubblePctValue = bubblePct(price, intrinsicToman);
      }
      break;
    case "COIN_EMAMI_IRR":
      price = market.coinToman;
      source = market.itemSources ? market.itemSources.COIN_EMAMI_IRR || null : null;
      if (Number.isFinite(market.ounceUsd) && Number.isFinite(market.usdToman)) {
        const gold18Intrinsic = gold18IntrinsicToman(market.ounceUsd, market.usdToman);
        intrinsicToman = coinIntrinsicToman(gold18Intrinsic);
        if (Number.isFinite(price)) bubblePctValue = bubblePct(price, intrinsicToman);
      }
      break;
    case "USDT_IRR":
      price = market.usdtToman;
      source = market.itemSources ? market.itemSources.USDT_IRR || null : null;
      break;
    case "EUR_IRR":
      price = market.eurToman;
      source = price !== null ? "tgju/ajax" : null;
      break;
    case "AED_IRR":
      price = market.aedToman;
      source = price !== null ? "tgju/ajax" : null;
      break;
    case "MESGHAL_IRR":
      price = market.mesghalToman;
      source = price !== null ? "tgju/ajax" : null;
      break;
    case "COIN_NIM_IRR":
      price = market.nimToman;
      source = price !== null ? "tgju/ajax" : null;
      break;
    case "COIN_ROB_IRR":
      price = market.robToman;
      source = price !== null ? "tgju/ajax" : null;
      break;
    case "COIN_GERAMI_IRR":
      price = market.geramiToman;
      source = price !== null ? "tgju/ajax" : null;
      break;
    case "BTC":
      price = market.btcUsd;
      source = market.btcUsd ? "coingecko" : null;
      break;
    case "ETH":
      price = market.ethUsd;
      source = market.ethUsd ? "coingecko" : null;
      break;
    case "GOLD_OUNCE_USD":
      price = market.ounceUsd;
      source = market.ounceUsd ? "yahoo/gold" : null;
      break;
    case "FEAR_GREED":
      price = market.fngValue;
      source = market.fngValue !== null ? "alternative.me/fng" : null;
      break;
    case "BTC_DOMINANCE":
      price = market.btcDominance;
      source = market.btcDominance !== null ? "coingecko/global" : null;
      break;
    default:
      price = null;
  }
  const available = Number.isFinite(price);
  const stale = market.stale ? Boolean(market.stale[symbolId]) : false;
  let changePct = symbolId === "BTC" && Number.isFinite(market.btcChange24h) ? market.btcChange24h : symbolId === "ETH" && Number.isFinite(market.ethChange24h) ? market.ethChange24h : null;
  if (changePct === null && closes.length >= 2) {
    const last = closes[closes.length - 1];
    const prev = closes[closes.length - 2];
    if (Number.isFinite(last) && Number.isFinite(prev) && prev > 0) {
      changePct = (last - prev) / prev * 100;
    }
  }
  const scenario = buildScenario({
    price: available ? price : null,
    sma20: indicators.sma20,
    rsi14: indicators.rsi14,
    bubblePct: bubblePctValue,
    stale
  });
  const facts = {
    symbol: symbolId,
    label: meta.label,
    price: available ? price : null,
    price_unit: meta.unit === "toman" ? "\u062A\u0648\u0645\u0627\u0646" : meta.unit === "usd" ? "\u062F\u0644\u0627\u0631" : "\u0648\u0627\u062D\u062F",
    change_pct: changePct,
    intrinsic_toman: intrinsicToman,
    bubble_pct: bubblePctValue,
    sma20: indicators.sma20,
    rsi14: indicators.rsi14,
    trend: scenario.trend,
    momentum: scenario.momentum,
    bubble: scenario.bubble,
    scenario: scenario.scenario
  };
  return {
    symbol: symbolId,
    label: meta.label,
    unit: meta.unit,
    available,
    price,
    source,
    sources: [source, Number.isFinite(intrinsicToman) ? "yahoo/gold + coingecko" : null],
    ts: market.ts,
    stale,
    intrinsicToman,
    bubblePct: bubblePctValue,
    changePct,
    indicators,
    scenario,
    facts
  };
}
function analyzeAll(market) {
  return ANALYSIS_SYMBOLS.map((id) => analyzeSymbol(market, id));
}
var MAIN_METRICS = [
  "USD_IRR_FREE",
  "EUR_IRR",
  "AED_IRR",
  "GOLD_18K_IRR",
  "MESGHAL_IRR",
  "COIN_EMAMI_IRR",
  "COIN_NIM_IRR",
  "COIN_ROB_IRR",
  "COIN_GERAMI_IRR",
  "USDT_IRR",
  "BTC",
  "ETH",
  "GOLD_OUNCE_USD"
];
function marketMetrics(market) {
  return MAIN_METRICS.map((id) => {
    const a = analyzeSymbol(market, id);
    const computed = market.change24h ? market.change24h[id] : void 0;
    return {
      id,
      label: a.label,
      unit: a.unit,
      price: a.available ? a.price : null,
      available: a.available,
      change_pct: Number.isFinite(computed) ? computed : Number.isFinite(a.changePct) ? a.changePct : null,
      source: a.source
    };
  });
}
function marketMovers(metrics) {
  const withChange = metrics.filter((m) => Number.isFinite(m.change_pct));
  withChange.sort((x, y) => y.change_pct - x.change_pct);
  return {
    top: withChange.length ? withChange[0] : null,
    bottom: withChange.length ? withChange[withChange.length - 1] : null
  };
}

// src/security.js
var encoder = new TextEncoder();
function bytesToHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function hmacSha256Hex(key, message) {
  const keyBytes = typeof key === "string" ? encoder.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message));
  return bytesToHex(signature);
}
async function computeInitDataHash(params, botToken) {
  const pairs = [];
  for (const [key, value] of params) {
    if (key !== "hash") pairs.push(`${key}=${value}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join("\n");
  const secretKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode("WebAppData"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const secretKeyBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", secretKey, encoder.encode(botToken))
  );
  return hmacSha256Hex(secretKeyBytes, dataCheckString);
}
async function validateInitData(initData, botToken, options = {}) {
  const { maxAgeSec = 86400, nowSec = Math.floor(Date.now() / 1e3) } = options;
  if (!initData || typeof initData !== "string") return { valid: false, reason: "MISSING" };
  if (!botToken) return { valid: false, reason: "NO_TOKEN" };
  if (initData.length > 4096) return { valid: false, reason: "TOO_LONG" };
  const params = new URLSearchParams(initData);
  const received = params.get("hash");
  if (!received) return { valid: false, reason: "NO_HASH" };
  const expected = await computeInitDataHash(params, botToken);
  if (!timingSafeEqualHex(expected, String(received).toLowerCase())) {
    return { valid: false, reason: "BAD_HASH" };
  }
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || nowSec - authDate > maxAgeSec) {
    return { valid: false, reason: "STALE" };
  }
  let user = null;
  const userRaw = params.get("user");
  if (userRaw) {
    try {
      user = JSON.parse(userRaw);
    } catch {
      user = null;
    }
  }
  return { valid: true, reason: null, user };
}
function checkWebhookSecret(headerValue, botSecret) {
  if (!botSecret) return true;
  return timingSafeEqualHex(String(headerValue || ""), String(botSecret));
}
function sanitizeText(value, maxLen = 200) {
  const text = String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return text.slice(0, maxLen);
}
function parseAllowedIds(raw) {
  if (!raw) return [];
  return String(raw).split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean).map(Number).filter((n) => Number.isInteger(n));
}
function isUserInList(userId, raw) {
  return parseAllowedIds(raw).includes(Number(userId));
}

// src/db.js
var RATE_LIMIT = 20;
var RATE_WINDOW_SEC = 3600;
async function recordPrice(db, { symbol, source, value, ts }) {
  await db.prepare("INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)").bind(symbol, source, value, ts).run();
}
async function recordAnalysis(db, { symbol, ts, json: json2 }) {
  await db.prepare("INSERT INTO analyses (symbol, ts, json) VALUES (?, ?, ?)").bind(symbol, ts, json2).run();
}
async function getUser(db, tgId) {
  return db.prepare("SELECT tg_id, username, first_seen, last_seen, req_count, req_hour_ts FROM users WHERE tg_id = ?").bind(tgId).first();
}
async function upsertUser(db, tgId, username, nowSec) {
  await db.prepare(
    `INSERT INTO users (tg_id, username, first_seen, last_seen, req_count, req_hour_ts)
       VALUES (?, ?, ?, ?, 0, 0)
       ON CONFLICT(tg_id) DO UPDATE SET username = excluded.username, last_seen = excluded.last_seen`
  ).bind(tgId, username || "", nowSec, nowSec).run();
}
async function checkAndUpdateRateLimit(db, tgId, username, nowSec) {
  const user = await getUser(db, tgId);
  if (!user) {
    await upsertUser(db, tgId, username, nowSec);
    await db.prepare("UPDATE users SET req_count = 1, req_hour_ts = ?, last_seen = ? WHERE tg_id = ?").bind(nowSec, nowSec, tgId).run();
    return { allowed: true, count: 1, retryAfterSec: 0 };
  }
  const windowStart = Number(user.req_hour_ts) || 0;
  if (nowSec - windowStart >= RATE_WINDOW_SEC) {
    await db.prepare("UPDATE users SET req_count = 1, req_hour_ts = ?, last_seen = ? WHERE tg_id = ?").bind(nowSec, nowSec, tgId).run();
    return { allowed: true, count: 1, retryAfterSec: 0 };
  }
  const count = Number(user.req_count) || 0;
  if (count >= RATE_LIMIT) {
    return { allowed: false, count, retryAfterSec: RATE_WINDOW_SEC - (nowSec - windowStart) };
  }
  await db.prepare("UPDATE users SET req_count = req_count + 1, last_seen = ? WHERE tg_id = ?").bind(nowSec, tgId).run();
  return { allowed: true, count: count + 1, retryAfterSec: 0 };
}
async function setMeta(db, key, value) {
  await db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, String(value)).run();
}
async function getMeta(db, key) {
  const row = await db.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}
async function getSecret(env, name) {
  const v = env[name];
  if (v !== void 0 && v !== null && String(v) !== "") return String(v);
  try {
    return await getMeta(env.DB, name) || "";
  } catch {
    return "";
  }
}

// src/llm.js
var DEFAULT_MODEL = "openai/gpt-oss-120b";
var DEFAULT_BASE_URL = "https://api.groq.com/openai/v1";
var TEMPERATURE = 0.2;
var MAX_TOKENS = 220;
var MAX_TOKENS_REASONING = 700;
function buildPrompt(facts) {
  return [
    "\u0628\u0631 \u0627\u0633\u0627\u0633 JSON \u0632\u06CC\u0631 \u062F\u0631 \u06F4 \u062C\u0645\u0644\u0647\u0654 \u06A9\u0648\u062A\u0627\u0647 \u0641\u0627\u0631\u0633\u06CC \u062A\u0648\u0636\u06CC\u062D \u0628\u062F\u0647: \u0648\u0636\u0639\u06CC\u062A \u0642\u06CC\u0645\u062A\u060C \u062D\u0628\u0627\u0628/\u0635\u0631\u0641\u060C \u0631\u0648\u0646\u062F\u060C \u0631\u06CC\u0633\u06A9.",
    "\u0639\u062F\u062F \u062C\u062F\u06CC\u062F \u0627\u0636\u0627\u0641\u0647 \u0646\u06A9\u0646.",
    "JSON:",
    JSON.stringify(facts)
  ].join("\n");
}
function isReasoningModel(model) {
  return /gpt-oss|reasoning/i.test(model || "");
}
async function chatCompletion(env, prompt, { fetchImpl } = {}) {
  const baseUrl = (await getSecret(env, "LLM_BASE_URL") || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const apiKey = await getSecret(env, "LLM_API_KEY");
  const model = await getSecret(env, "LLM_MODEL") || DEFAULT_MODEL;
  if (!apiKey) return { ok: false, text: "", error: "LLM_DISABLED" };
  const doFetch = fetchImpl || env.FETCH || globalThis.fetch;
  try {
    const res = await doFetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: TEMPERATURE,
        max_tokens: isReasoningModel(model) ? MAX_TOKENS_REASONING : MAX_TOKENS,
        messages: [{ role: "user", content: prompt }]
      }),
      signal: AbortSignal.timeout(15e3)
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, text: "", error: `HTTP ${res.status}` };
    const payload = JSON.parse(text);
    const message = payload && Array.isArray(payload.choices) && payload.choices[0] ? payload.choices[0].message : null;
    const content = message && typeof message.content === "string" ? message.content.trim() : "";
    if (!content) {
      return { ok: false, text: "", error: "EMPTY_CONTENT" };
    }
    return { ok: true, text: content, error: null };
  } catch (err) {
    return { ok: false, text: "", error: String(err && err.message ? err.message : err) };
  }
}
async function getAnalysisText(env, symbol, facts, { fetchImpl } = {}) {
  const model = await getSecret(env, "LLM_MODEL") || DEFAULT_MODEL;
  const hash = (await hmacSha256Hex(`${model}|${JSON.stringify(facts)}`, "txt")).slice(0, 16);
  const key = `txt:${symbol}:${hash}`;
  const cache = env.CACHE || null;
  const fallback = () => ({
    text: fallbackLine(facts),
    via: "fallback",
    cached: false
  });
  if (!await getSecret(env, "LLM_API_KEY")) return fallback();
  const { value } = await cachedJson(cache, key, TEXT_TTL_SECONDS, async () => {
    const result = await chatCompletion(env, buildPrompt(facts), { fetchImpl });
    if (!result.ok) return null;
    return { text: result.text, via: "llm" };
  });
  if (value && typeof value === "object" && typeof value.text === "string" && value.text) {
    return { text: value.text, via: value.via || "llm", cached: true };
  }
  return fallback();
}

// src/bot/telegram.js
var API_TIMEOUT_MS = 1e4;
function telegramUrl(token, method) {
  return `https://api.telegram.org/bot${token}/${method}`;
}
async function apiCall(token, method, params = {}, { fetchImpl } = {}) {
  if (!token) return { ok: false, result: null, error: "NO_BOT_TOKEN" };
  const doFetch = fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(telegramUrl(token, method), {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    });
    const text = await res.text();
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    if (!res.ok || !payload || payload.ok !== true) {
      const desc = payload && payload.description ? payload.description : `HTTP ${res.status}`;
      return { ok: false, result: payload, error: desc };
    }
    return { ok: true, result: payload.result, error: null };
  } catch (err) {
    return { ok: false, result: null, error: String(err && err.message ? err.message : err) };
  }
}
async function sendMessage(token, chatId, text, { replyMarkup, parseMode, fetchImpl } = {}) {
  const params = { chat_id: chatId, text };
  if (replyMarkup) params.reply_markup = replyMarkup;
  if (parseMode) params.parse_mode = parseMode;
  return apiCall(token, "sendMessage", params, { fetchImpl });
}
async function answerCallbackQuery(token, callbackQueryId, text, { fetchImpl } = {}) {
  const params = { callback_query_id: callbackQueryId };
  if (text) params.text = text;
  return apiCall(token, "answerCallbackQuery", params, { fetchImpl });
}

// src/jalali.js
var JALALI_MONTHS = [
  "\u0641\u0631\u0648\u0631\u062F\u06CC\u0646",
  "\u0627\u0631\u062F\u06CC\u0628\u0647\u0634\u062A",
  "\u062E\u0631\u062F\u0627\u062F",
  "\u062A\u06CC\u0631",
  "\u0645\u0631\u062F\u0627\u062F",
  "\u0634\u0647\u0631\u06CC\u0648\u0631",
  "\u0645\u0647\u0631",
  "\u0622\u0628\u0627\u0646",
  "\u0622\u0630\u0631",
  "\u062F\u06CC",
  "\u0628\u0647\u0645\u0646",
  "\u0627\u0633\u0641\u0646\u062F"
];
var BREAKS = [
  -61,
  9,
  38,
  199,
  426,
  686,
  756,
  818,
  1111,
  1181,
  1210,
  1635,
  2060,
  2097,
  2192,
  2262,
  2324,
  2394,
  2456,
  3178
];
var div = (a, b) => ~~(a / b);
var mod = (a, b) => a - ~~(a / b) * b;
function jalCal(jy) {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jm;
  let jump = 0;
  if (jy < jp || jy >= BREAKS[bl - 1]) {
    throw new Error(`Invalid Jalaali year ${jy}`);
  }
  for (let i = 1; i < bl; i += 1) {
    jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  const n0 = jy - jp;
  let leapJ2 = leapJ + div(n0, 33) * 8 + div(mod(n0, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n0 === 4) leapJ2 += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ2 - leapG;
  let n = n0;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;
  return { leap, gy, march };
}
function gregorianToJDN(gy, gm, gd) {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}
function gregorianFromJDN(jdn) {
  let j = 4 * jdn + 139361631;
  j += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}
function jalaliFromJDN(jdn) {
  const { gy } = gregorianFromJDN(jdn);
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = gregorianToJDN(gy, 3, r.march);
  let k = jdn - jdn1f;
  let jm;
  let jd;
  if (k >= 0) {
    if (k <= 185) {
      return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  jm = 7 + div(k, 30);
  jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}
function gregorianToJalali(year, month, day) {
  const j = jalaliFromJDN(gregorianToJDN(year, month, day));
  return { year: j.jy, month: j.jm, day: j.jd };
}
function todayJalali(date = /* @__PURE__ */ new Date()) {
  const shifted = new Date(date.getTime() + 3.5 * 3600 * 1e3);
  return gregorianToJalali(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate()
  );
}
function formatJalali(date = /* @__PURE__ */ new Date(), { long = false } = {}) {
  const j = todayJalali(date);
  if (long) return `${j.day} ${JALALI_MONTHS[j.month - 1]} ${j.year}`;
  return `${j.year}/${String(j.month).padStart(2, "0")}/${String(j.day).padStart(2, "0")}`;
}
function tehranTime(date = /* @__PURE__ */ new Date()) {
  const shifted = new Date(date.getTime() + 3.5 * 3600 * 1e3);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(
    shifted.getUTCMinutes()
  ).padStart(2, "0")}`;
}

// src/bot/format.js
var UNAVAILABLE = "\u0645\u0648\u0642\u062A\u0627\u064B \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A";
function groupDigits(value) {
  if (!Number.isFinite(value)) return "\u2014";
  return Math.round(value).toLocaleString("en-US");
}
function formatPrice(value, unit) {
  if (!Number.isFinite(value)) return UNAVAILABLE;
  if (unit === "toman") return `${groupDigits(value)} \u062A\u0648\u0645\u0627\u0646`;
  if (unit === "usd") return `${groupDigits(value)} \u062F\u0644\u0627\u0631`;
  if (unit === "percent") return `${value.toFixed(1)}%`;
  return value.toFixed(1);
}
function formatPct(value) {
  if (!Number.isFinite(value)) return "\u2014";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}
function footer(sourceText, updatedAtText) {
  return `\u0645\u0646\u0628\u0639: ${sourceText || UNAVAILABLE} | \u0628\u0647\u200C\u0631\u0648\u0632\u0631\u0633\u0627\u0646\u06CC: ${updatedAtText || "\u2014"} \u062A\u0647\u0631\u0627\u0646`;
}
function footerFrom(sources, tsMs) {
  const names = sources.filter(Boolean).join(" + ");
  const time = tsMs ? `${tehranTime(new Date(tsMs))} (${formatJalali(new Date(tsMs))})` : "";
  return footer(names, time);
}
function welcomeMessage(userId) {
  return [
    "\u0631\u0628\u0627\u062A \u062A\u062D\u0644\u06CC\u0644 \u0628\u0627\u0632\u0627\u0631",
    "",
    "\u0642\u06CC\u0645\u062A \u0644\u062D\u0638\u0647\u200C\u0627\u06CC \u0627\u06CC\u0631\u0627\u0646 \u0648 \u062C\u0647\u0627\u0646\u060C \u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC \u0648 \u062D\u0628\u0627\u0628 \u0637\u0644\u0627 \u0648 \u0633\u06A9\u0647\u060C \u0631\u0648\u0646\u062F \u0648 \u0633\u0646\u0627\u0631\u06CC\u0648.",
    "",
    "\u0627\u0632 \u062F\u06A9\u0645\u0647\u200C\u0647\u0627\u06CC \u067E\u0627\u06CC\u06CC\u0646 \u0635\u0641\u062D\u0647 \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u06A9\u0646\u06CC\u062F:",
    "\u0642\u06CC\u0645\u062A\u200C\u0647\u0627 \u2014 \u0642\u06CC\u0645\u062A \u0647\u0645\u0647 \u0646\u0645\u0627\u062F\u0647\u0627",
    "\u062A\u062D\u0644\u06CC\u0644 \u2014 \u062A\u062D\u0644\u06CC\u0644 \u06CC\u06A9 \u0646\u0645\u0627\u062F (\u0645\u062B\u0644\u0627\u064B \u062F\u0644\u0627\u0631)",
    "\u0645\u0646\u0627\u0628\u0639 \u2014 \u0645\u0646\u0628\u0639 \u0648 \u0632\u0645\u0627\u0646 \u062F\u0627\u062F\u0647\u200C\u0647\u0627",
    "\u062F\u0631\u0628\u0627\u0631\u0647 \u2014 \u062F\u0631\u0628\u0627\u0631\u0647 \u0631\u0628\u0627\u062A \u0648 \u0633\u0644\u0628 \u0645\u0633\u0626\u0648\u0644\u06CC\u062A",
    "",
    "\u0646\u0648\u0634\u062A\u0646 \u0645\u0633\u062A\u0642\u06CC\u0645 \u0647\u0645 \u06A9\u0627\u0631 \u0645\u06CC\u200C\u06A9\u0646\u062F\u061B \u0645\u062B\u0644\u0627\u064B: \u062A\u062D\u0644\u06CC\u0644 \u062F\u0644\u0627\u0631",
    "",
    `\u0634\u0646\u0627\u0633\u0647\u0654 \u0634\u0645\u0627: ${userId}`
  ].join("\n");
}
function mainKeyboard(isAdmin) {
  const rows = [
    [{ text: "\u0642\u06CC\u0645\u062A\u200C\u0647\u0627" }, { text: "\u062A\u062D\u0644\u06CC\u0644" }],
    [{ text: "\u0647\u0634\u062F\u0627\u0631\u0647\u0627" }, { text: "\u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A" }],
    [{ text: "\u067E\u0631\u062A\u0641\u0648\u06CC \u0645\u0646" }, { text: "\u06AF\u0632\u0627\u0631\u0634 \u0631\u0648\u0632\u0627\u0646\u0647" }],
    [{ text: "\u0645\u0646\u0627\u0628\u0639" }, { text: "\u0631\u0627\u0647\u0646\u0645\u0627" }],
    [{ text: "\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632" }]
  ];
  if (isAdmin) rows.push([{ text: "\u0645\u062F\u06CC\u0631\u06CC\u062A" }]);
  return { keyboard: rows, resize_keyboard: true };
}
function webappButton(webappUrl) {
  return {
    inline_keyboard: [[{ text: "\u0628\u0627\u0632 \u06A9\u0631\u062F\u0646 \u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632", web_app: { url: webappUrl } }]]
  };
}
function webappOpenMessage() {
  return "\u0628\u0631\u0627\u06CC \u0628\u0627\u0632 \u06A9\u0631\u062F\u0646 \xAB\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632\xBB\u060C \u062F\u06A9\u0645\u0647\u0654 \u0632\u06CC\u0631 \u0631\u0627 \u0628\u0632\u0646\u06CC\u062F:";
}
function askSymbolMessage() {
  return "\u06A9\u062F\u0627\u0645 \u0646\u0645\u0627\u062F \u0631\u0627 \u062A\u062D\u0644\u06CC\u0644 \u06A9\u0646\u0645\u061F";
}
function hintMessage() {
  return "\u067E\u06CC\u0627\u0645 \u0634\u0645\u0627 \u0631\u0627 \u0645\u062A\u0648\u062C\u0647 \u0646\u0634\u062F\u0645. \u0627\u0632 \u062F\u06A9\u0645\u0647\u200C\u0647\u0627\u06CC \u067E\u0627\u06CC\u06CC\u0646 \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u06A9\u0646\u06CC\u062F \u06CC\u0627 \u0645\u062B\u0644\u0627\u064B \u0628\u0646\u0648\u06CC\u0633\u06CC\u062F: \u062A\u062D\u0644\u06CC\u0644 \u062F\u0644\u0627\u0631";
}
function deniedMessage(userId) {
  return [
    "\u0627\u06CC\u0646 \u0631\u0628\u0627\u062A \u062E\u0635\u0648\u0635\u06CC \u0627\u0633\u062A \u0648 \u0641\u0642\u0637 \u0628\u0631\u0627\u06CC \u06A9\u0627\u0631\u0628\u0631\u0627\u0646 \u0645\u062C\u0627\u0632 \u0641\u0639\u0627\u0644 \u0627\u0633\u062A.",
    `\u0634\u0646\u0627\u0633\u0647\u0654 \u062A\u0644\u06AF\u0631\u0627\u0645 \u0634\u0645\u0627: ${userId}`,
    "\u0628\u0631\u0627\u06CC \u062F\u0633\u062A\u0631\u0633\u06CC\u060C \u0627\u06CC\u0646 \u0634\u0646\u0627\u0633\u0647 \u0631\u0627 \u0628\u0647 \u0645\u062F\u06CC\u0631 \u0631\u0628\u0627\u062A \u0628\u062F\u0647\u06CC\u062F."
  ].join("\n");
}
function adminMessage(mode, allowedRaw) {
  const allowed = String(allowedRaw || "").split(/[\s,;]+/).filter(Boolean);
  return [
    "\u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A",
    "",
    `\u062D\u0627\u0644\u062A \u0631\u0628\u0627\u062A: ${mode === "private" ? "\u062E\u0635\u0648\u0635\u06CC (\u0641\u0642\u0637 \u06A9\u0627\u0631\u0628\u0631\u0627\u0646 \u0645\u062C\u0627\u0632)" : "\u0639\u0645\u0648\u0645\u06CC (\u0647\u0645\u0647 \u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u0646\u062F \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u06A9\u0646\u0646\u062F)"}`,
    `\u06A9\u0627\u0631\u0628\u0631\u0627\u0646 \u0645\u062C\u0627\u0632: ${allowed.length ? allowed.join("\u060C ") : "\u2014"}`,
    "",
    "\u062A\u0646\u0638\u06CC\u0645\u0627\u062A (\u0642\u0641\u0644/\u0628\u0627\u0632 \u06A9\u0631\u062F\u0646 \u0648 \u0645\u062F\u06CC\u0631\u06CC\u062A \u06A9\u0627\u0631\u0628\u0631\u0627\u0646) \u062F\u0631 \u0648\u0628\u200C\u0627\u067E \u0627\u0633\u062A:",
    "\u062F\u06A9\u0645\u0647\u0654 \u0645\u0646\u0648\u06CC \u0631\u0628\u0627\u062A \u0631\u0627 \u0628\u0627\u0632 \u06A9\u0646\u06CC\u062F \u062A\u0627 \xAB\u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A\xBB \u0631\u0627 \u0628\u0628\u06CC\u0646\u06CC\u062F."
  ].join("\n");
}
function quickKeyboard(webappUrl) {
  const rows = [
    [
      { text: "\u062F\u0644\u0627\u0631 \u0622\u0632\u0627\u062F", callback_data: "a:USD_IRR_FREE" },
      { text: "\u0637\u0644\u0627\u06CC 18 \u0639\u06CC\u0627\u0631", callback_data: "a:GOLD_18K_IRR" }
    ],
    [
      { text: "\u0633\u06A9\u0647 \u0627\u0645\u0627\u0645\u06CC", callback_data: "a:COIN_EMAMI_IRR" },
      { text: "\u0628\u06CC\u062A\u200C\u06A9\u0648\u06CC\u0646", callback_data: "a:BTC" }
    ]
  ];
  if (webappUrl) rows.push([{ text: "\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632 (\u0645\u06CC\u0646\u06CC\u200C\u0627\u067E)", web_app: { url: webappUrl } }]);
  return { inline_keyboard: rows };
}
function helpMessage() {
  return [
    "\u0631\u0627\u0647\u0646\u0645\u0627",
    "",
    "\u062F\u06A9\u0645\u0647\u200C\u0647\u0627\u06CC \u067E\u0627\u06CC\u06CC\u0646 \u0635\u0641\u062D\u0647:",
    "\u0642\u06CC\u0645\u062A\u200C\u0647\u0627 \u2014 \u0642\u06CC\u0645\u062A \u0647\u0645\u0647 \u0646\u0645\u0627\u062F\u0647\u0627 \u0628\u0627 \u0645\u0646\u0628\u0639 \u0648 \u0632\u0645\u0627\u0646",
    "\u062A\u062D\u0644\u06CC\u0644 \u2014 \u062A\u062D\u0644\u06CC\u0644 \u0631\u0648\u0646\u062F\u060C \u062D\u0628\u0627\u0628 \u0648 \u0633\u0646\u0627\u0631\u06CC\u0648",
    "   \u0646\u0645\u0627\u062F\u0647\u0627: \u062F\u0644\u0627\u0631\u060C \u0637\u0644\u0627\u06CC 18\u060C \u0633\u06A9\u0647\u060C \u062A\u062A\u0631\u060C \u0628\u06CC\u062A\u200C\u06A9\u0648\u06CC\u0646\u060C \u0627\u062A\u0631\u06CC\u0648\u0645\u060C \u0627\u0648\u0646\u0633\u060C \u062A\u0631\u0633 \u0648 \u0637\u0645\u0639\u060C \u062F\u0627\u0645\u06CC\u0646\u0646\u0633",
    "\u0645\u0646\u0627\u0628\u0639 \u2014 \u0648\u0636\u0639\u06CC\u062A \u0645\u0646\u0627\u0628\u0639 \u062F\u0627\u062F\u0647",
    "\u062F\u0631\u0628\u0627\u0631\u0647 \u2014 \u062F\u0631\u0628\u0627\u0631\u0647 \u0631\u0628\u0627\u062A",
    "",
    "\u0646\u0648\u0634\u062A\u0646 \u0645\u0633\u062A\u0642\u06CC\u0645 \u0647\u0645 \u06A9\u0627\u0631 \u0645\u06CC\u200C\u06A9\u0646\u062F\u061B \u0645\u062B\u0644\u0627\u064B: \u062A\u062D\u0644\u06CC\u0644 \u062F\u0644\u0627\u0631",
    "\u0645\u062D\u062F\u0648\u062F\u06CC\u062A: 20 \u062F\u0631\u062E\u0648\u0627\u0633\u062A \u062F\u0631 \u0633\u0627\u0639\u062A \u0628\u0631\u0627\u06CC \u0647\u0631 \u06A9\u0627\u0631\u0628\u0631."
  ].join("\n");
}
function aboutMessage() {
  return [
    "\u062F\u0631\u0628\u0627\u0631\u0647 \u0627\u06CC\u0646 \u0631\u0628\u0627\u062A",
    "",
    "\u062F\u0627\u062F\u0647\u200C\u0647\u0627 \u0627\u0632 \u0645\u0646\u0627\u0628\u0639 \u0639\u0645\u0648\u0645\u06CC \u0648 \u063A\u06CC\u0631\u0631\u0633\u0645\u06CC \u06AF\u0631\u062F\u0622\u0648\u0631\u06CC \u0645\u06CC\u200C\u0634\u0648\u0646\u062F.",
    "\u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC \u0648 \u062D\u0628\u0627\u0628 \u0628\u0627 \u0641\u0631\u0645\u0648\u0644\u200C\u0647\u0627\u06CC \u0633\u0627\u062F\u0647 \u0648 \u062A\u0642\u0631\u06CC\u0628\u06CC \u0645\u062D\u0627\u0633\u0628\u0647 \u0645\u06CC\u200C\u0634\u0648\u0646\u062F."
  ].join("\n");
}
function rateLimitMessage(retryAfterSec) {
  const minutes = Math.max(1, Math.ceil((retryAfterSec || 0) / 60));
  return `\u0633\u0647\u0645\u06CC\u0647 \u062F\u0631\u062E\u0648\u0627\u0633\u062A \u0634\u0645\u0627 \u062A\u06A9\u0645\u06CC\u0644 \u0627\u0633\u062A (20 \u062F\u0631\u062E\u0648\u0627\u0633\u062A \u062F\u0631 \u0633\u0627\u0639\u062A).
\u062D\u062F\u0648\u062F ${minutes} \u062F\u0642\u06CC\u0642\u0647 \u062F\u06CC\u06AF\u0631 \u062F\u0648\u0628\u0627\u0631\u0647 \u062A\u0644\u0627\u0634 \u06A9\u0646\u06CC\u062F.`;
}
function priceListMessage(rows) {
  const lines = ["\u0642\u06CC\u0645\u062A\u200C\u0647\u0627", ""];
  for (const row of rows) {
    const value = row.available ? formatPrice(row.value, row.unit) : UNAVAILABLE;
    lines.push(`\u2022 ${symbolLabel(row.symbol)}: ${value}`);
    if (Number.isFinite(row.change)) lines.push(`  \u062A\u063A\u06CC\u06CC\u0631 \u0631\u0648\u0632\u0627\u0646\u0647: ${formatPct(row.change)}`);
    if (row.note) lines.push(`  ${row.note}`);
    lines.push(`  \u0645\u0646\u0628\u0639: ${row.source || UNAVAILABLE} | \u0628\u0647\u200C\u0631\u0648\u0632\u0631\u0633\u0627\u0646\u06CC: ${row.updated || "\u2014"}`);
  }
  return lines.join("\n");
}
function analysisMessage(analysis) {
  const lines = [`\u062A\u062D\u0644\u06CC\u0644 ${symbolLabel(analysis.symbol)}`, ""];
  if (!analysis.available) {
    lines.push(`\u0642\u06CC\u0645\u062A: ${UNAVAILABLE}`);
    lines.push("");
    lines.push(footerFrom(analysis.sources, analysis.ts));
    return lines.join("\n");
  }
  lines.push(`\u0642\u06CC\u0645\u062A: ${formatPrice(analysis.price, analysis.unit)}`);
  if (Number.isFinite(analysis.intrinsicToman)) {
    lines.push(`\u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC (\u062A\u0642\u0631\u06CC\u0628\u06CC): ${formatPrice(analysis.intrinsicToman, "toman")}`);
  }
  if (Number.isFinite(analysis.bubblePct)) {
    lines.push(`\u062D\u0628\u0627\u0628: ${formatPct(analysis.bubblePct)}`);
  }
  if (Number.isFinite(analysis.changePct)) {
    lines.push(`\u062A\u063A\u06CC\u06CC\u0631 \u0631\u0648\u0632\u0627\u0646\u0647: ${formatPct(analysis.changePct)}`);
  }
  const sc = analysis.scenario || {};
  const trendText = { up: "\u0635\u0639\u0648\u062F\u06CC", down: "\u0646\u0632\u0648\u0644\u06CC", flat: "\u062E\u0646\u062B\u06CC", unknown: "\u0646\u0627\u0645\u0634\u062E\u0635" }[sc.trend] || "\u0646\u0627\u0645\u0634\u062E\u0635";
  const momentumText = {
    overbought: "\u0627\u0634\u0628\u0627\u0639 \u062E\u0631\u06CC\u062F",
    oversold: "\u0627\u0634\u0628\u0627\u0639 \u0641\u0631\u0648\u0634",
    normal: "\u062E\u0646\u062B\u06CC",
    unknown: "\u0646\u0627\u0645\u0634\u062E\u0635"
  }[sc.momentum] || "\u0646\u0627\u0645\u0634\u062E\u0635";
  const bubbleText = {
    high: "\u062D\u0628\u0627\u0628 \u0628\u0627\u0644\u0627",
    low: "\u0632\u06CC\u0631 \u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC",
    normal: "\u0639\u0627\u062F\u06CC",
    unknown: "\u0646\u0627\u0645\u0634\u062E\u0635"
  }[sc.bubble] || "\u0646\u0627\u0645\u0634\u062E\u0635";
  lines.push(`\u0631\u0648\u0646\u062F: ${trendText} | \u0645\u0648\u0645\u0646\u062A\u0648\u0645: ${momentumText} | \u062D\u0628\u0627\u0628: ${bubbleText}`);
  lines.push(`\u0633\u0646\u0627\u0631\u06CC\u0648: ${sc.scenario || "\u2014"}`);
  lines.push("");
  if (analysis.text) lines.push(analysis.text);
  if (sc.reasons && sc.reasons.length) {
    lines.push("");
    lines.push("\u062F\u0644\u0627\u06CC\u0644:");
    for (const reason of sc.reasons) lines.push(`\u2022 ${reason}`);
  }
  if (sc.risks && sc.risks.length) {
    lines.push("");
    lines.push("\u0631\u06CC\u0633\u06A9\u200C\u0647\u0627:");
    for (const risk of sc.risks) lines.push(`\u2022 ${risk}`);
  }
  lines.push("");
  lines.push(footerFrom(analysis.sources, analysis.ts));
  return lines.join("\n");
}
function sourcesMessage(statuses) {
  const lines = ["\u0648\u0636\u0639\u06CC\u062A \u0645\u0646\u0627\u0628\u0639", ""];
  for (const s of statuses) {
    const state = s.ok ? "\u2713" : "\u2717";
    const via = s.ok && s.via ? ` \u2014 \u0627\u0632 ${s.via}` : "";
    lines.push(`${state} ${s.title}: ${s.ok ? s.updated || "\u0622\u0645\u0627\u062F\u0647" : UNAVAILABLE}${via}`);
    if (!s.ok && s.error) lines.push(`  (${s.error})`);
  }
  return lines.join("\n");
}
function genericErrorMessage() {
  return "\u062E\u0637\u0627\u06CC \u0645\u0648\u0642\u062A \u062F\u0631 \u067E\u0631\u062F\u0627\u0632\u0634. \u0644\u0637\u0641\u0627\u064B \u06A9\u0645\u06CC \u0628\u0639\u062F \u062F\u0648\u0628\u0627\u0631\u0647 \u062A\u0644\u0627\u0634 \u06A9\u0646\u06CC\u062F.";
}
function alertsSummaryMessage(activeCount, totalCount) {
  return [
    `\u0647\u0634\u062F\u0627\u0631\u0647\u0627\u06CC \u0642\u06CC\u0645\u062A \u0634\u0645\u0627: ${activeCount} \u0641\u0639\u0627\u0644${totalCount > activeCount ? ` \u0627\u0632 ${totalCount}` : ""}`,
    "",
    "\u0628\u0631\u0627\u06CC \u0627\u0641\u0632\u0648\u062F\u0646 \u06CC\u0627 \u062D\u0630\u0641 \u0647\u0634\u062F\u0627\u0631\u060C \u0645\u06CC\u0646\u06CC\u200C\u0627\u067E \xAB\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632\xBB \u0631\u0627 \u0628\u0627\u0632 \u06A9\u0646\u06CC\u062F (\u0628\u062E\u0634 \u0647\u0634\u062F\u0627\u0631\u0647\u0627)."
  ].join("\n");
}
function watchSummaryMessage(symbolIds) {
  const names = symbolIds.map((id) => symbolLabel(id)).join("\u060C ");
  return [
    `\u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A \u0634\u0645\u0627: ${symbolIds.length} \u0646\u0645\u0627\u062F${names ? ` \u2014 ${names}` : ""}`,
    "",
    "\u0645\u062F\u06CC\u0631\u06CC\u062A \u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A \u062F\u0631 \u0645\u06CC\u0646\u06CC\u200C\u0627\u067E \xAB\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632\xBB \u0627\u0633\u062A (\u0628\u062E\u0634 \u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A)."
  ].join("\n");
}
function portfolioSummaryMessage(count, totalToman) {
  const total = Number.isFinite(totalToman) ? `${groupDigits(totalToman)} \u062A\u0648\u0645\u0627\u0646` : "\u2014";
  return [
    `\u067E\u0631\u062A\u0641\u0648\u06CC \u0634\u0645\u0627: ${count} \u062F\u0627\u0631\u0627\u06CC\u06CC \u2014 \u0627\u0631\u0632\u0634 \u0627\u0645\u0631\u0648\u0632: ${total}`,
    "",
    "\u0627\u0641\u0632\u0648\u062F\u0646/\u062D\u0630\u0641 \u062F\u0627\u0631\u0627\u06CC\u06CC \u0648 \u0633\u0648\u062F \u0648 \u0632\u06CC\u0627\u0646 \u062F\u0631 \u0645\u06CC\u0646\u06CC\u200C\u0627\u067E \xAB\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632\xBB \u0627\u0633\u062A (\u0628\u062E\u0634 \u067E\u0631\u062A\u0641\u0648\u06CC)."
  ].join("\n");
}
function reportSummaryMessage(settings) {
  const s = settings || {};
  const state = Number(s.report_active) === 1 ? `\u0641\u0639\u0627\u0644 \u2014 \u0647\u0631 \u0631\u0648\u0632 \u0633\u0627\u0639\u062A ${s.report_hour}` : "\u063A\u06CC\u0631\u0641\u0639\u0627\u0644";
  return [
    `\u06AF\u0632\u0627\u0631\u0634 \u0631\u0648\u0632\u0627\u0646\u0647: ${state}`,
    "",
    `\u0647\u0634\u062F\u0627\u0631 \u062E\u0648\u062F\u06A9\u0627\u0631 \u062C\u0647\u0634 \u0631\u0648\u0632\u0627\u0646\u0647: ${Number(s.auto_jump_alerts) === 1 ? "\u0641\u0639\u0627\u0644" : "\u063A\u06CC\u0631\u0641\u0639\u0627\u0644"}`,
    "",
    "\u062A\u0646\u0638\u06CC\u0645\u0627\u062A \u062F\u0631 \u0645\u06CC\u0646\u06CC\u200C\u0627\u067E \xAB\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632\xBB \u0627\u0633\u062A (\u0628\u062E\u0634 \u0627\u0628\u0632\u0627\u0631\u0647\u0627)."
  ].join("\n");
}
function escapeHtml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function unitText(unit) {
  return unit === "usd" ? "\u062F\u0644\u0627\u0631" : "\u062A\u0648\u0645\u0627\u0646";
}
function alertFiredMessage({ label, price, unit, direction, target }) {
  const dirText = direction === "above" ? "\u0628\u0627\u0644\u0627\u06CC" : "\u0632\u06CC\u0631";
  return [
    "\u{1F6A8} \u0647\u0634\u062F\u0627\u0631 \u0642\u06CC\u0645\u062A",
    "",
    `<b>${escapeHtml(label)}</b> \u0628\u0647 <b>${escapeHtml(formatPrice(price, unit))}</b> \u0631\u0633\u06CC\u062F`,
    `\u{1F3AF} \u0634\u0631\u0637 \u0634\u0645\u0627: ${dirText} ${escapeHtml(groupDigits(target))} ${unitText(unit)}`
  ].join("\n");
}
function jumpAlertMessage({ label, price, unit, change }) {
  return [
    "\u{1F525} \u062C\u0647\u0634 \u0642\u06CC\u0645\u062A",
    "",
    `<b>${escapeHtml(label)}</b>: ${escapeHtml(formatPrice(price, unit))}`,
    `\u{1F4C8} \u062A\u063A\u06CC\u06CC\u0631 24 \u0633\u0627\u0639\u062A\u0647: ${escapeHtml(formatPct(change))}`
  ].join("\n");
}
function dailyReportMessage({ dateJalali, lines, firedCount }) {
  const out = [`\u{1F4CA} <b>\u06AF\u0632\u0627\u0631\u0634 \u0631\u0648\u0632\u0627\u0646\u0647 \u0628\u0627\u0632\u0627\u0631</b> \u2014 ${escapeHtml(dateJalali)}`, ""];
  for (const line of lines) out.push(escapeHtml(line));
  out.push("");
  out.push(firedCount > 0 ? `\u{1F514} \u0627\u0645\u0631\u0648\u0632 ${firedCount} \u0647\u0634\u062F\u0627\u0631 \u0641\u0639\u0627\u0644 \u0634\u062F.` : "\u{1F515} \u0627\u0645\u0631\u0648\u0632 \u0647\u0634\u062F\u0627\u0631\u06CC \u0641\u0639\u0627\u0644 \u0646\u0634\u062F.");
  return out.join("\n");
}

// src/cron.js
async function handleScheduled(env) {
  const fetchImpl = getFetch(env);
  const ts = Date.now();
  const errors = [];
  let market;
  try {
    market = await collectMarketData(env, { fetchImpl });
  } catch (err) {
    try {
      await setMeta(env.DB, "last_cron_errors", "collect:" + (err && err.message ? err.message : "error"));
    } catch {
    }
    return { ts, errors: ["collect"] };
  }
  try {
    const obs = await recordObservations(env, market, ts);
    if (obs.failed > 0) errors.push("prices");
  } catch {
    errors.push("prices");
  }
  try {
    await pruneHistory(env.DB, ts);
  } catch {
    errors.push("prune");
  }
  for (const analysis of analyzeAll(market)) {
    try {
      const textLayer = await getAnalysisText(env, analysis.symbol, analysis.facts, { fetchImpl });
      const json2 = JSON.stringify({
        ...analysis.facts,
        scenario: analysis.scenario,
        text: textLayer.text,
        text_via: textLayer.via,
        generated_at: new Date(ts).toISOString()
      });
      await recordAnalysis(env.DB, { symbol: analysis.symbol, ts, json: json2 });
    } catch {
      errors.push(`analysis:${analysis.symbol}`);
    }
  }
  try {
    await setMeta(env.DB, "last_cron_ok", new Date(ts).toISOString());
    await setMeta(env.DB, "source_status", JSON.stringify(market.sources));
    await setMeta(env.DB, "last_cron_errors", errors.join(","));
  } catch {
    errors.push("meta");
  }
  try {
    await runNotifications(env, market, ts, fetchImpl);
  } catch {
    errors.push("notifications");
  }
  return { ts, errors };
}
async function runNotifications(env, market, ts, fetchImpl = void 0) {
  const token = await getSecret(env, "BOT_TOKEN");
  if (!token) return { fired: 0, jumped: 0, reported: 0 };
  await ensureUserSchema(env.DB);
  const metrics = marketMetrics(market);
  const byId = new Map(metrics.map((m) => [m.id, m]));
  const shifted = new Date(ts + 3.5 * 3600 * 1e3);
  const hour = shifted.getUTCHours();
  const today = shifted.toISOString().slice(0, 10);
  let fired = 0;
  let jumped = 0;
  let reported = 0;
  const alerts = await listAllActiveAlerts(env.DB);
  for (const alert of alerts) {
    try {
      const m = byId.get(alert.symbol);
      if (!m || !Number.isFinite(m.price)) continue;
      const target = Number(alert.target_price);
      const crossed = alert.direction === "above" && m.price >= target || alert.direction === "below" && m.price <= target;
      if (!crossed) continue;
      const res = await sendMessage(token, alert.user_id, alertFiredMessage({
        label: m.label,
        price: m.price,
        unit: m.unit,
        direction: alert.direction,
        target
      }), { fetchImpl, parseMode: "HTML" });
      if (res && res.ok) {
        await markAlertFired(env.DB, alert.id, ts);
        fired += 1;
        await bumpAlertCount(env.DB, today, alert.user_id);
      }
    } catch {
    }
  }
  const jumps = metrics.filter((m) => Number.isFinite(m.change_pct) && Math.abs(m.change_pct) >= 5);
  if (jumps.length) {
    const jumpUsers = await listAutoJumpUserIds(env.DB);
    for (const uid of jumpUsers) {
      for (const m of jumps) {
        try {
          const key = `autojump:${today}:${uid}:${m.id}`;
          if (await getMeta(env.DB, key)) continue;
          const res = await sendMessage(token, uid, jumpAlertMessage({
            label: m.label,
            price: m.price,
            unit: m.unit,
            change: m.change_pct
          }), { fetchImpl, parseMode: "HTML" });
          if (res && res.ok) {
            await markAutoJumpSent(env.DB, key, ts);
            jumped += 1;
            await bumpAlertCount(env.DB, today, uid);
          }
        } catch {
        }
      }
    }
  }
  const due = await listDueReportUsers(env.DB, hour, today);
  for (const uid of due) {
    try {
      const lines = [];
      for (const id of ["USD_IRR_FREE", "GOLD_18K_IRR", "COIN_EMAMI_IRR", "BTC"]) {
        const m = byId.get(id);
        if (!m) continue;
        const price = m.available ? formatPrice(m.price, m.unit) : UNAVAILABLE;
        const chg = Number.isFinite(m.change_pct) ? ` (${formatPct(m.change_pct)})` : "";
        lines.push(`${m.label}: ${price}${chg}`);
      }
      const coin = analyzeSymbol(market, "COIN_EMAMI_IRR");
      if (Number.isFinite(coin.bubblePct)) lines.push(`\u062D\u0628\u0627\u0628 \u0633\u06A9\u0647: ${formatPct(coin.bubblePct)}`);
      if (market.fngValue !== null) lines.push(`\u062A\u0631\u0633 \u0648 \u0637\u0645\u0639: ${market.fngValue} (${market.fngLabel})`);
      const dayTotal = Number(await getMeta(env.DB, `alertcount:${today}:${uid}`)) || 0;
      const res = await sendMessage(token, uid, dailyReportMessage({
        dateJalali: formatJalali(new Date(ts)),
        lines,
        firedCount: dayTotal
      }), { fetchImpl, parseMode: "HTML" });
      if (res && res.ok) {
        await updateSettings(env.DB, uid, { last_report_date: today });
        reported += 1;
      }
    } catch {
    }
  }
  return { fired, jumped, reported };
}
async function bumpAlertCount(db, today, userId) {
  try {
    const key = `alertcount:${today}:${userId}`;
    const cur = Number(await getMeta(db, key)) || 0;
    await setMeta(db, key, String(cur + 1));
  } catch {
  }
}
async function recordObservations(env, market, ts, { minIntervalMs = 0 } = {}) {
  const out = { written: 0, failed: 0, skipped: false };
  if (!env || !env.DB || !market) return out;
  if (minIntervalMs > 0) {
    try {
      const last = Number(await getMeta(env.DB, "obs_last_ts"));
      if (Number.isFinite(last) && ts - last < minIntervalMs) {
        out.skipped = true;
        return out;
      }
    } catch {
    }
  }
  const observations = [
    ["USD_IRR_FREE", market.usdSource, market.usdToman],
    ["GOLD_18K_IRR", "iran-market/popular", market.gold18Toman],
    ["COIN_EMAMI_IRR", "iran-market/popular", market.coinToman],
    ["USDT_IRR", "iran-market/popular", market.usdtToman],
    ["BTC", "coingecko", market.btcUsd],
    ["ETH", "coingecko", market.ethUsd],
    ["GOLD_OUNCE_USD", "yahoo/gold", market.ounceUsd],
    ["FEAR_GREED", "alternative.me/fng", market.fngValue],
    ["BTC_DOMINANCE", "coingecko/global", market.btcDominance],
    ["EUR_IRR", "tgju/ajax", market.eurToman],
    ["AED_IRR", "tgju/ajax", market.aedToman],
    ["MESGHAL_IRR", "tgju/ajax", market.mesghalToman],
    ["COIN_NIM_IRR", "tgju/ajax", market.nimToman],
    ["COIN_ROB_IRR", "tgju/ajax", market.robToman],
    ["COIN_GERAMI_IRR", "tgju/ajax", market.geramiToman]
  ];
  for (const [symbol, source, value] of observations) {
    if (!Number.isFinite(value)) continue;
    try {
      await recordPrice(env.DB, { symbol, source, value, ts });
      out.written += 1;
    } catch {
      out.failed += 1;
    }
  }
  if (minIntervalMs > 0 && out.written > 0) {
    try {
      await setMeta(env.DB, "obs_last_ts", String(ts));
    } catch {
    }
  }
  return out;
}

// src/bot/commands.js
function parseCommand(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const body = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  const parts = body.split(/\s+/);
  const head = parts[0].replace(/@[^@]+$/, "").toLowerCase();
  const arg = parts.slice(1).join(" ").trim();
  const aliases = {
    start: "start",
    \u0634\u0631\u0648\u0639: "start",
    help: "help",
    \u0631\u0627\u0647\u0646\u0645\u0627: "help",
    \u06A9\u0645\u06A9: "help",
    price: "price",
    \u0642\u06CC\u0645\u062A: "price",
    "\u0642\u06CC\u0645\u062A\u200C\u0647\u0627": "price",
    \u0642\u06CC\u0645\u062A\u0647\u0627: "price",
    source: "source",
    \u0645\u0646\u0628\u0639: "source",
    \u0645\u0646\u0627\u0628\u0639: "source",
    about: "about",
    \u062F\u0631\u0628\u0627\u0631\u0647: "about",
    analysis: "analysis",
    \u062A\u062D\u0644\u06CC\u0644: "analysis",
    tahlil: "analysis",
    admin: "admin",
    \u0645\u062F\u06CC\u0631\u06CC\u062A: "admin",
    webapp: "webapp",
    \u0628\u0627\u0632\u0627\u0631: "webapp",
    "\u0645\u06CC\u0646\u06CC\u200C\u0627\u067E": "webapp",
    \u0645\u06CC\u0646\u06CC\u0627\u067E: "webapp",
    alerts: "alerts",
    \u0647\u0634\u062F\u0627\u0631: "alerts",
    \u0647\u0634\u062F\u0627\u0631\u0647\u0627: "alerts",
    watch: "watch",
    \u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A: "watch",
    portfolio: "portfolio",
    \u067E\u0631\u062A\u0641\u0648\u06CC: "portfolio",
    report: "report",
    \u06AF\u0632\u0627\u0631\u0634: "report"
  };
  const cmd = aliases[head] || null;
  return cmd ? { cmd, arg } : null;
}
function shortWhen(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
  const shifted = new Date(date.getTime() + 3.5 * 3600 * 1e3);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}
function priceRows(market) {
  const updated = shortWhen(market.popularUpdatedAt) || shortWhen(market.ts);
  return marketMetrics(market).map((m) => ({
    symbol: m.id,
    value: m.price,
    unit: m.unit,
    source: m.source,
    updated,
    change: m.change_pct,
    available: m.available
  }));
}
function sourceStatuses(market) {
  const s = market.sources || {};
  const via = market.via || {};
  const okOf = (...keys) => keys.some((k) => s[k] && s[k].ok);
  return [
    {
      title: "\u062F\u0644\u0627\u0631 (\u0641\u06CC\u062F \u0627\u06CC\u0631\u0627\u0646 \u2190 tgju)",
      ok: okOf("popular", "tgju"),
      updated: shortWhen(s.popular && s.popular.updatedAt),
      via: via.usd
    },
    {
      title: "\u0637\u0644\u0627 \u0648 \u0633\u06A9\u0647 (\u0641\u06CC\u062F \u0627\u06CC\u0631\u0627\u0646 \u2190 tgju)",
      ok: okOf("popular", "tgju"),
      updated: shortWhen(s.popular && s.popular.updatedAt),
      via: via.gold18
    },
    {
      title: "\u0628\u06CC\u062A\u200C\u06A9\u0648\u06CC\u0646 (CoinGecko \u2190 Binance \u2190 \u06CC\u0627\u0647\u0648)",
      ok: okOf("coingecko", "binance", "yahooBtc"),
      updated: shortWhen(market.ts),
      via: via.btc
    },
    {
      title: "\u062F\u0627\u0645\u06CC\u0646\u0646\u0633 (CoinGecko \u2190 CoinPaprika)",
      ok: okOf("coingeckoGlobal", "coinpaprika"),
      updated: shortWhen(market.ts),
      via: via.dominance
    },
    { title: "\u0634\u0627\u062E\u0635 \u062A\u0631\u0633 \u0648 \u0637\u0645\u0639 (alternative.me)", ok: !!(s.fng && s.fng.ok), updated: shortWhen(market.ts) },
    {
      title: "\u0627\u0648\u0646\u0633 (\u06CC\u0627\u0647\u0648 \u2190 Stooq \u2190 PAXG)",
      ok: okOf("yahoo", "stooq", "paxg"),
      updated: shortWhen(market.ts),
      via: via.ounce
    },
    {
      title: "\u062A\u0627\u0631\u06CC\u062E\u0686\u0647\u0654 \u062F\u0644\u0627\u0631",
      ok: !!(s.history_usd && s.history_usd.ok),
      updated: shortWhen(s.history_usd && s.history_usd.updatedAt)
    }
  ];
}
async function rateLimit(env, userId, username, nowSec) {
  try {
    return await checkAndUpdateRateLimit(env.DB, userId, username, nowSec);
  } catch {
    return { allowed: true, count: 0, retryAfterSec: 0, degraded: true };
  }
}
async function accessBlocked(env, userId) {
  const admins = await getSecret(env, "ADMIN_IDS");
  if (isUserInList(userId, admins)) return false;
  const mode = await getSecret(env, "BOT_MODE") || "public";
  if (mode !== "private") return false;
  return !isUserInList(userId, await getSecret(env, "ALLOWED_IDS"));
}
async function runAnalysis(env, symbolId, { fetchImpl }) {
  const market = await collectMarketData(env, { fetchImpl });
  const analysis = analyzeSymbol(market, symbolId);
  const textLayer = await getAnalysisText(env, symbolId, analysis.facts, { fetchImpl });
  return analysisMessage({ ...analysis, text: textLayer.text });
}
async function dispatch(env, update, options = {}) {
  const fetchImpl = options.fetchImpl || env.FETCH || globalThis.fetch;
  const token = await getSecret(env, "BOT_TOKEN");
  const webappUrl = await getSecret(env, "WEBAPP_URL");
  const nowSec = options.nowSec || Math.floor(Date.now() / 1e3);
  if (update && update.callback_query) {
    const cq = update.callback_query;
    const chatId2 = cq.message && cq.message.chat ? cq.message.chat.id : cq.from ? cq.from.id : null;
    const userId2 = cq.from ? cq.from.id : chatId2;
    const username2 = cq.from && cq.from.username ? cq.from.username : "";
    const data = sanitizeText(cq.data, 64);
    const send2 = (text2, markup) => sendMessage(token, chatId2, text2, { replyMarkup: markup, fetchImpl });
    if (data.startsWith("a:") && chatId2 !== null) {
      const symbolId = data.slice(2);
      if (await accessBlocked(env, userId2)) {
        await answerCallbackQuery(token, cq.id, "\u062F\u0633\u062A\u0631\u0633\u06CC \u0645\u062C\u0627\u0632 \u0646\u06CC\u0633\u062A", { fetchImpl });
        await send2(deniedMessage(userId2));
        return { handled: "denied", ok: true };
      }
      const limit2 = await rateLimit(env, userId2, username2, nowSec);
      await answerCallbackQuery(token, cq.id, limit2.allowed ? "\u062F\u0631 \u062D\u0627\u0644 \u0622\u0645\u0627\u062F\u0647\u200C\u0633\u0627\u0632\u06CC\u2026" : "\u0633\u0647\u0645\u06CC\u0647 \u062A\u0645\u0627\u0645 \u0634\u062F", { fetchImpl });
      if (!limit2.allowed) {
        await send2(rateLimitMessage(limit2.retryAfterSec));
        return { handled: "ratelimit", ok: true };
      }
      try {
        const text2 = await runAnalysis(env, symbolId, { fetchImpl });
        await send2(text2, quickKeyboard(webappUrl));
        return { handled: "analysis", ok: true, symbol: symbolId };
      } catch (err) {
        console.error("analysis dispatch error", err);
        await send2(genericErrorMessage());
        return { handled: "analysis", ok: false, symbol: symbolId };
      }
    }
    await answerCallbackQuery(token, cq.id, "", { fetchImpl });
    return { handled: "callback", ok: true };
  }
  const message = update && update.message;
  if (!message || typeof message.text !== "string") return { handled: "none", ok: true };
  const chatId = message.chat ? message.chat.id : null;
  const userId = message.from ? message.from.id : chatId;
  const username = message.from && message.from.username ? message.from.username : "";
  const text = sanitizeText(message.text, 200);
  const send = (msg, markup) => sendMessage(token, chatId, msg, { replyMarkup: markup, fetchImpl });
  const parsed = parseCommand(text);
  if (await accessBlocked(env, userId)) {
    await send(deniedMessage(userId));
    return { handled: "denied", ok: true };
  }
  const limit = await rateLimit(env, userId, username, nowSec);
  if (!limit.allowed) {
    await send(rateLimitMessage(limit.retryAfterSec));
    return { handled: "ratelimit", ok: true };
  }
  if (!parsed) {
    await send(hintMessage(), mainKeyboard(isUserInList(userId, await getSecret(env, "ADMIN_IDS"))));
    return { handled: "unknown", ok: true };
  }
  try {
    await ensureUserSchema(env.DB);
    switch (parsed.cmd) {
      case "start": {
        const isAdmin = isUserInList(userId, await getSecret(env, "ADMIN_IDS"));
        await send(welcomeMessage(userId), mainKeyboard(isAdmin));
        return { handled: "start", ok: true };
      }
      case "help":
        await send(helpMessage(), mainKeyboard(isUserInList(userId, await getSecret(env, "ADMIN_IDS"))));
        return { handled: "help", ok: true };
      case "about":
        await send(aboutMessage());
        return { handled: "about", ok: true };
      case "admin": {
        const admins = await getSecret(env, "ADMIN_IDS");
        if (!isUserInList(userId, admins)) {
          await send("\u0627\u06CC\u0646 \u0628\u062E\u0634 \u0641\u0642\u0637 \u0628\u0631\u0627\u06CC \u0645\u062F\u06CC\u0631 \u0631\u0628\u0627\u062A \u0627\u0633\u062A.");
          return { handled: "admin-denied", ok: true };
        }
        const mode = await getSecret(env, "BOT_MODE") || "public";
        const allowed = await getSecret(env, "ALLOWED_IDS");
        await send(adminMessage(mode, allowed));
        return { handled: "admin", ok: true };
      }
      case "webapp": {
        if (!webappUrl) {
          await send("\u0645\u06CC\u0646\u06CC\u200C\u0627\u067E \u0647\u0646\u0648\u0632 \u062A\u0646\u0638\u06CC\u0645 \u0646\u0634\u062F\u0647 \u0627\u0633\u062A.");
          return { handled: "webapp-unset", ok: true };
        }
        await send(webappOpenMessage(), webappButton(webappUrl));
        return { handled: "webapp", ok: true };
      }
      case "alerts": {
        const rows = await listAlerts(env.DB, userId);
        const active = rows.filter((r) => Number(r.active) === 1);
        await send(
          alertsSummaryMessage(active.length, rows.length),
          webappUrl ? webappButton(webappUrl) : void 0
        );
        return { handled: "alerts", ok: true };
      }
      case "watch": {
        const rows = await listWatch(env.DB, userId);
        await send(
          watchSummaryMessage(rows.map((r) => r.symbol)),
          webappUrl ? webappButton(webappUrl) : void 0
        );
        return { handled: "watch", ok: true };
      }
      case "portfolio": {
        const items = await listPortfolio(env.DB, userId);
        let total = null;
        if (items.length) {
          const market = await collectMarketData(env, { fetchImpl });
          total = 0;
          for (const it of items) {
            const a = analyzeSymbol(market, it.symbol);
            if (!a.available) continue;
            const fx = a.unit === "usd" ? market.usdToman || 0 : 1;
            total += Number(it.amount) * a.price * fx;
          }
        }
        await send(
          portfolioSummaryMessage(items.length, total),
          webappUrl ? webappButton(webappUrl) : void 0
        );
        return { handled: "portfolio", ok: true };
      }
      case "report": {
        const settings = await getSettings(env.DB, userId);
        await send(
          reportSummaryMessage(settings),
          webappUrl ? webappButton(webappUrl) : void 0
        );
        return { handled: "report", ok: true };
      }
      case "price": {
        const market = await collectMarketData(env, { fetchImpl });
        await send(priceListMessage(priceRows(market)));
        return { handled: "price", ok: true };
      }
      case "source": {
        const market = await collectMarketData(env, { fetchImpl });
        await send(sourcesMessage(sourceStatuses(market)));
        return { handled: "source", ok: true };
      }
      case "analysis": {
        const symbolId = resolveSymbol(parsed.arg);
        if (!symbolId) {
          await send(askSymbolMessage(), quickKeyboard(webappUrl));
          return { handled: "analysis-badarg", ok: true };
        }
        const textOut = await runAnalysis(env, symbolId, { fetchImpl });
        await send(textOut, quickKeyboard(webappUrl));
        return { handled: "analysis", ok: true, symbol: symbolId };
      }
      default:
        await send(helpMessage());
        return { handled: "help", ok: true };
    }
  } catch (err) {
    console.error("dispatch error", err);
    await send(genericErrorMessage());
    return { handled: parsed.cmd, ok: false };
  }
}

// src/calc/levels.js
function computeLevels(rows, currentPrice) {
  const empty = { supports: [], resistances: [], computed: false };
  if (!Array.isArray(rows) || rows.length < 30 || !Number.isFinite(currentPrice)) return empty;
  const window = 3;
  const pivotsHigh = [];
  const pivotsLow = [];
  for (let i = window; i < rows.length - window; i += 1) {
    const c = rows[i].close;
    if (!Number.isFinite(c)) continue;
    let isHigh = true;
    let isLow = true;
    for (let j = i - window; j <= i + window; j += 1) {
      if (j === i) continue;
      const o = rows[j].close;
      if (!Number.isFinite(o)) continue;
      if (o >= c) isHigh = false;
      if (o <= c) isLow = false;
    }
    if (isHigh) pivotsHigh.push(c);
    if (isLow) pivotsLow.push(c);
  }
  const resistances = [...new Set(pivotsHigh.filter((p) => p > currentPrice))].sort((a, b) => a - b);
  const supports = [...new Set(pivotsLow.filter((p) => p < currentPrice))].sort((a, b) => b - a);
  return {
    supports: supports.slice(0, 2),
    resistances: resistances.slice(0, 2),
    computed: resistances.length > 0 || supports.length > 0
  };
}

// src/overview.js
var CHART_POINTS = 60;
async function buildOverview(env, { fetchImpl } = {}, userId = null) {
  const market = await collectMarketData(env, { fetchImpl });
  try {
    await recordObservations(env, market, Date.now(), { minIntervalMs: 10 * 60 * 1e3 });
  } catch {
  }
  const metrics = marketMetrics(market).map((m) => ({
    ...m,
    price_text: m.available ? formatPrice(m.price, m.unit) : "\u0645\u0648\u0642\u062A\u0627\u064B \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A",
    change_text: Number.isFinite(m.change_pct) ? formatPct(m.change_pct) : "\u2014",
    label_fa: m.label,
    unit_fa: m.unit === "toman" ? "\u062A\u0648\u0645\u0627\u0646" : m.unit === "usd" ? "\u062F\u0644\u0627\u0631" : "\u0648\u0627\u062D\u062F"
  }));
  const movers = marketMovers(metrics);
  const bubbles = [];
  for (const id of ["COIN_EMAMI_IRR", "GOLD_18K_IRR"]) {
    const a = analyzeSymbol(market, id);
    if (Number.isFinite(a.bubblePct)) {
      bubbles.push({
        id,
        label: a.label,
        bubble_pct: a.bubblePct,
        intrinsic_toman: a.intrinsicToman
      });
    }
  }
  const levels = {};
  for (const id of ["USD_IRR_FREE", "GOLD_18K_IRR", "COIN_EMAMI_IRR"]) {
    const a = analyzeSymbol(market, id);
    levels[id] = computeLevels(market.histories ? market.histories[id] : [], a.price);
  }
  const analyses = analyzeAll(market).map((a) => ({
    id: a.symbol,
    label: a.label,
    scenario: a.scenario ? a.scenario.scenario : "\u2014",
    reasons: a.scenario && a.scenario.reasons ? a.scenario.reasons : [],
    risks: a.scenario && a.scenario.risks ? a.scenario.risks : [],
    sma20: a.indicators ? a.indicators.sma20 : null,
    rsi14: a.indicators ? a.indicators.rsi14 : null
  }));
  const history = market.histories && market.histories.USD_IRR_FREE ? market.histories.USD_IRR_FREE.slice(-CHART_POINTS) : [];
  const chart = history.map((row) => ({ d: row.dateJalali || "", v: row.close }));
  const payload = {
    generated_at: new Date(market.ts).toISOString(),
    metrics,
    movers,
    bubbles,
    levels,
    analyses,
    fear_greed: {
      available: market.fngValue !== null,
      value: market.fngValue,
      label: market.fngLabel
    },
    dominance: {
      available: Number.isFinite(market.btcDominance),
      value: market.btcDominance
    },
    chart,
    sources: market.sources
  };
  if (userId !== null && userId !== void 0) {
    try {
      const [watch, alerts, portfolio, settings] = await Promise.all([
        listWatch(env.DB, userId),
        listAlerts(env.DB, userId),
        listPortfolio(env.DB, userId),
        getSettings(env.DB, userId)
      ]);
      payload.user = { watch, alerts, portfolio, settings };
    } catch {
      payload.user = { watch: [], alerts: [], portfolio: [], settings: null };
    }
  }
  return payload;
}

// src/miniapp.js
var MINI_APP_HTML = `<!DOCTYPE html>
<!-- build: 2026-12-17.2 -->
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/rastikerdar/vazirmatn@v33.003/Vazirmatn-font-face.css">
<style>
  :root{
    --bg:#f4f6f5; --card:#ffffff; --ink:#111c17; --muted:#66766d; --line:#e3e9e5;
    --up:#0e7a4f; --up-bg:#e3f2ea; --down:#b3261e; --down-bg:#fbeae9;
    --accent:#0e7a4f; --accent-ink:#fff; --chip:#eef2f0; --shadow:0 1px 3px rgba(10,30,20,.07);
    --gold:#8a6d1f;
  }
  html.dark{
    --bg:#0e1512; --card:#17211c; --ink:#e7efe9; --muted:#8ba294; --line:#25332c;
    --up:#37c98b; --up-bg:#123226; --down:#ff7a6e; --down-bg:#3a1b18;
    --accent:#37c98b; --accent-ink:#06231a; --chip:#1e2b24; --shadow:0 1px 3px rgba(0,0,0,.35);
  }
  @media (prefers-color-scheme: dark){
    :root{
      --bg:#0e1512; --card:#17211c; --ink:#e7efe9; --muted:#8ba294; --line:#25332c;
      --up:#37c98b; --up-bg:#123226; --down:#ff7a6e; --down-bg:#3a1b18;
      --accent:#37c98b; --accent-ink:#06231a; --chip:#1e2b24; --shadow:0 1px 3px rgba(0,0,0,.35);
    }
  }
  *{box-sizing:border-box; margin:0; padding:0;}
  body{font-family:'Vazirmatn','Segoe UI',Tahoma,sans-serif; background:var(--bg); color:var(--ink); line-height:1.9;}
  .app-head{position:sticky; top:0; z-index:5; background:var(--card); border-bottom:1px solid var(--line); padding:12px 16px; display:flex; justify-content:space-between; align-items:center;}
  .app-head h2{font-size:16.5px;}
  .app-head .meta{font-size:11px; color:var(--muted);}
  .icon-btn{border:1px solid var(--line); background:var(--chip); color:var(--ink); border-radius:10px; width:34px; height:34px; font-size:15px; cursor:pointer;}
  .content{padding:13px 13px 84px;}
  .tabbar{position:fixed; bottom:0; left:0; right:0; display:flex; background:var(--card); border-top:1px solid var(--line); z-index:5;}
  .tabbar button{flex:1; background:none; border:none; color:var(--muted); font-family:inherit; font-size:10.8px; padding:8px 0 10px; cursor:pointer; border-top:2.5px solid transparent;}
  .tabbar button.on{color:var(--accent); border-top-color:var(--accent); font-weight:700;}
  .tabbar svg{display:block; margin:0 auto 2px; width:21px; height:21px;}
  .grid{display:grid; grid-template-columns:1fr 1fr; gap:9px; margin-bottom:11px;}
  .card{background:var(--card); border:1px solid var(--line); border-radius:14px; padding:11px 12px; box-shadow:var(--shadow);}
  .card .name{font-size:11.5px; color:var(--muted);}
  .card .val{font-size:15.8px; font-weight:700; direction:ltr; text-align:right; font-variant-numeric:tabular-nums;}
  .card .val small{font-size:10px; color:var(--muted); font-weight:400;}
  .chg{font-size:11px; direction:ltr; display:inline-block; padding:0 8px; border-radius:999px; font-variant-numeric:tabular-nums;}
  .chg.up{color:var(--up); background:var(--up-bg);} .chg.down{color:var(--down); background:var(--down-bg);} .chg.flat{color:var(--muted); background:var(--chip);}
  .section-title{font-size:12.3px; color:var(--muted); margin:14px 2px 7px; display:flex; justify-content:space-between; align-items:center;}
  .row{display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 2px; border-bottom:1px dashed var(--line); font-size:12.8px;}
  .row:last-child{border-bottom:none;}
  .num{direction:ltr; unicode-bidi:embed; font-variant-numeric:tabular-nums;}
  .chip{background:var(--chip); border-radius:999px; padding:1px 10px; font-size:10.5px; color:var(--muted);}
  .chip.ok{background:var(--up-bg); color:var(--up);}
  .chip.warn{background:var(--down-bg); color:var(--down);}
  .btn{display:block; width:100%; background:var(--accent); color:var(--accent-ink); border:none; border-radius:12px; padding:10px; font-family:inherit; font-size:13px; font-weight:700; cursor:pointer; margin:9px 0;}
  .btn.ghost{background:var(--chip); color:var(--ink); font-weight:500;}
  .btn.danger{background:var(--down-bg); color:var(--down); font-weight:600;}
  .field{display:flex; gap:8px; margin:7px 0;}
  .field select, .field input{flex:1; border:1px solid var(--line); background:var(--card); color:var(--ink); border-radius:10px; padding:8px 10px; font-family:inherit; font-size:12.5px; min-width:0;}
  .switch{position:relative; width:41px; height:22px; background:var(--line); border-radius:999px; cursor:pointer; transition:.2s; flex-shrink:0;}
  .switch::after{content:''; position:absolute; top:2.5px; right:3px; width:17px; height:17px; background:#fff; border-radius:50%; transition:.2s;}
  .switch.on{background:var(--accent);}
  .switch.on::after{right:21px;}
  .bar-track{height:7px; background:var(--chip); border-radius:999px; overflow:hidden; margin-top:4px;}
  .bar-fill{height:100%; border-radius:999px;}
  .gauge-wrap{display:flex; align-items:center; gap:13px;}
  .tabpane{display:none;} .tabpane.on{display:block;}
  .mini-note{font-size:10.6px; color:var(--muted);}
  .words-line{font-size:11px; color:var(--muted); margin:5px 2px 2px; min-height:14px; line-height:1.8;}
  .chart-screen{position:fixed; inset:0; background:var(--bg); z-index:50; display:none; overflow-y:auto; padding:12px;}
  .chart-head{display:flex; align-items:center; gap:9px; margin-bottom:8px;}
  .chart-back{background:var(--chip); border:1px solid var(--line); color:var(--ink); font-family:inherit; font-size:13px; padding:7px 12px; border-radius:10px; cursor:pointer;}
  .chart-title{font-size:14px; font-weight:800;}
  .chart-price{font-size:15px; font-weight:800; direction:ltr;}
  .chart-tf{display:flex; gap:6px; direction:ltr; margin:8px 0;}
  .chart-tf button{background:var(--chip); color:var(--ink); border:0; font-family:inherit; font-size:12px; font-weight:700; padding:7px 13px; border-radius:9px; cursor:pointer;}
  .chart-tf button.on{background:var(--accent); color:var(--accent-ink);}
  .chart-toggles{display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;}
  .chart-toggles .tg{cursor:pointer;}
  .chart-box2{background:var(--card); border:1px solid var(--line); border-radius:14px; padding:8px; direction:ltr;}
  .chart-note{color:var(--muted); font-size:11px; margin-top:8px; line-height:1.9; text-align:right;}
  .pf-hero{background:var(--card); border:1px solid var(--line); border-radius:16px; padding:15px 16px; box-shadow:var(--shadow); margin-bottom:11px;}
  .pf-hero .total{font-size:23px; font-weight:800; direction:ltr; text-align:right; font-variant-numeric:tabular-nums;}
  .pf-hero .total small{font-size:11px; color:var(--muted); font-weight:400;}
  .pf-stats{display:flex; gap:8px; margin-top:11px;}
  .pf-stat{flex:1; background:var(--chip); border-radius:11px; padding:8px 10px;}
  .pf-stat .lbl{font-size:10.3px; color:var(--muted);}
  .pf-stat .v{font-size:13px; font-weight:700; direction:ltr; text-align:right; font-variant-numeric:tabular-nums;}
  .holding{background:var(--card); border:1px solid var(--line); border-radius:13px; padding:11px 12px; margin-bottom:8px; box-shadow:var(--shadow);}
  .holding .top{display:flex; justify-content:space-between; align-items:center;}
  .holding .nm{font-size:13px; font-weight:700;}
  .holding .cols{display:flex; justify-content:space-between; margin-top:7px; gap:6px;}
  .holding .col{flex:1;}
  .holding .col .lbl{font-size:9.6px; color:var(--muted); display:block;}
  .holding .col .v{font-size:11.6px; font-weight:600; direction:ltr; display:block; text-align:right; font-variant-numeric:tabular-nums;}
  .alloc{display:flex; height:9px; border-radius:999px; overflow:hidden; margin:10px 2px 4px;}
  .fail{max-width:430px; margin:60px auto; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:18px 16px; text-align:center;}
  .del{color:var(--down); cursor:pointer; font-size:15px; padding:0 6px;}
</style>
</head>
<body>

<div class="app-head">
  <div>
    <h2>\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632</h2>
    <div class="meta" id="head-meta">\u062F\u0631 \u062D\u0627\u0644 \u0628\u0627\u0631\u06AF\u0630\u0627\u0631\u06CC...</div>
  </div>
  <div style="display:flex; gap:8px;">
    <button class="icon-btn" id="theme-btn" title="\u0631\u0648\u0634\u0646/\u062A\u06CC\u0631\u0647">\u25D0</button>
    <button class="icon-btn" id="refresh-btn" title="\u0628\u0647\u200C\u0631\u0648\u0632\u0631\u0633\u0627\u0646\u06CC">\u21BB</button>
  </div>
</div>

<div class="content" id="content">
  <div class="fail" id="fail-box" style="display:none;"></div>

  <!-- MARKET -->
  <div class="tabpane on" id="tab-market">
    <div class="card" id="fng-card" style="margin-bottom:10px;"></div>
    <div class="grid" id="metrics-grid"></div>
    <div class="mini-note" id="market-closed-note" style="display:none; margin:8px 2px 0;">\u0628\u0627\u0632\u0627\u0631 \u0627\u06CC\u0631\u0627\u0646 \u062A\u0639\u0637\u06CC\u0644 \u0627\u0633\u062A\u061B \u0642\u06CC\u0645\u062A\u200C\u0647\u0627 \u0627\u0632 \u0622\u062E\u0631\u06CC\u0646 \u062C\u0644\u0633\u0647\u0654 \u0645\u0639\u0627\u0645\u0644\u0627\u062A\u06CC \u062B\u0627\u0628\u062A\u200C\u0627\u0646\u062F.</div>
    <div class="section-title"><span>\u062E\u0644\u0627\u0635\u0647\u0654 \u062A\u062D\u0644\u06CC\u0644</span><span id="scenario-chip" class="chip"></span></div>
    <div class="card" id="analyses-card"></div>
    <div class="section-title"><span>\u0628\u06CC\u0634\u062A\u0631\u06CC\u0646 \u062A\u063A\u06CC\u06CC\u0631\u0627\u062A (24 \u0633\u0627\u0639\u062A)</span></div>
    <div class="card" id="movers-card"></div>
    <div class="section-title"><span>\u0646\u0645\u0648\u062F\u0627\u0631 \u062F\u0644\u0627\u0631 (60 \u0631\u0648\u0632)</span></div>
    <div class="card" style="padding:8px 10px;" id="chart-card"></div>
  </div>

  <!-- WATCHLIST -->
  <div class="tabpane" id="tab-watch">
    <div class="section-title"><span>\u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A \u0645\u0646</span><span class="chip" id="watch-count"></span></div>
    <div class="card" id="watch-card"></div>
    <div class="section-title"><span>\u0627\u0641\u0632\u0648\u062F\u0646 \u0646\u0645\u0627\u062F</span></div>
    <div class="card">
      <div class="field"><select id="watch-symbol"></select></div>
      <button class="btn" id="watch-add">\u0627\u0641\u0632\u0648\u062F\u0646 \u0628\u0647 \u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A</button>
    </div>
  </div>

  <!-- ALERTS -->
  <div class="tabpane" id="tab-alerts">
    <div class="card" style="margin-bottom:11px;">
      <div class="row" style="border:none;">
        <div>
          <div style="font-size:12.8px; font-weight:700;">\u0647\u0634\u062F\u0627\u0631 \u062E\u0648\u062F\u06A9\u0627\u0631 \u062C\u0647\u0634 \u0631\u0648\u0632\u0627\u0646\u0647</div>
          <div class="mini-note">\u0647\u0631 \u0646\u0645\u0627\u062F\u06CC \u06A9\u0647 \u0628\u06CC\u0634 \u0627\u0632 5 \u062F\u0631\u0635\u062F \u062C\u0627\u0628\u0647\u200C\u062C\u0627 \u0634\u0648\u062F\u060C \u062E\u0628\u0631 \u0645\u06CC\u200C\u062F\u0647\u062F</div>
        </div>
        <div class="switch" id="auto-jump-switch"></div>
      </div>
    </div>
    <div class="section-title"><span>\u0647\u0634\u062F\u0627\u0631\u0647\u0627\u06CC \u0645\u0646</span><span class="chip" id="alert-count"></span></div>
    <div class="card" id="alerts-card"></div>
    <div class="section-title"><span>\u0647\u0634\u062F\u0627\u0631 \u062C\u062F\u06CC\u062F</span></div>
    <div class="card">
      <div class="field">
        <select id="alert-symbol"></select>
        <select id="alert-direction"><option value="above">\u0628\u0627\u0644\u0627\u062A\u0631 \u0627\u0632</option><option value="below">\u067E\u0627\u06CC\u06CC\u0646\u200C\u062A\u0631 \u0627\u0632</option></select>
      </div>
      <div class="field"><input class="num" id="alert-target" placeholder="\u0642\u06CC\u0645\u062A \u0647\u062F\u0641" inputmode="decimal"></div>
      <div class="words-line" id="alert-target-words"></div>
      <button class="btn" id="alert-add">\u062B\u0628\u062A \u0647\u0634\u062F\u0627\u0631</button>
    </div>
  </div>

  <!-- PORTFOLIO -->
  <div class="tabpane" id="tab-portfolio">
    <div class="pf-hero" id="pf-hero"></div>
    <div class="section-title"><span>\u062F\u0627\u0631\u0627\u06CC\u06CC\u200C\u0647\u0627</span><span class="chip">\u0628\u0631 \u0627\u0633\u0627\u0633 \u0642\u06CC\u0645\u062A \u0627\u0645\u0631\u0648\u0632</span></div>
    <div id="pf-items"></div>
    <div class="section-title"><span>\u0627\u0641\u0632\u0648\u062F\u0646 \u062F\u0627\u0631\u0627\u06CC\u06CC</span></div>
    <div class="card">
      <div class="field">
        <select id="pf-symbol"></select>
        <input class="num" id="pf-amount" placeholder="\u062A\u0639\u062F\u0627\u062F/\u0645\u0642\u062F\u0627\u0631" inputmode="decimal">
      </div>
      <div class="words-line" id="pf-amount-words"></div>
      <div class="field"><input class="num" id="pf-avg" placeholder="\u0645\u06CC\u0627\u0646\u06AF\u06CC\u0646 \u0642\u06CC\u0645\u062A \u062E\u0631\u06CC\u062F" inputmode="numeric"></div>
      <div class="words-line" id="pf-avg-words"></div>
      <button class="btn" id="pf-add">\u0627\u0641\u0632\u0648\u062F\u0646</button>
    </div>
  </div>

  <!-- TOOLS -->
  <div class="tabpane" id="tab-tools">
    <div class="section-title"><span>\u062A\u0628\u062F\u06CC\u0644\u200C\u06AF\u0631</span></div>
    <div class="card">
      <div class="field">
        <input class="num" id="cv-amount" value="1" inputmode="decimal">
        <select id="cv-from"></select>
      </div>
      <div class="words-line" id="cv-words"></div>
      <div class="row" style="border:none;">
        <span class="mini-note">\u0628\u0631\u0627\u0628\u0631 \u0627\u0633\u062A \u0628\u0627</span>
        <span class="num" id="cv-result" style="font-size:16.5px; font-weight:700;">\u2014</span>
        <span class="mini-note">\u062A\u0648\u0645\u0627\u0646</span>
      </div>
      <div class="words-line" id="cv-result-words"></div>
    </div>
    <div class="section-title"><span>\u0633\u0637\u0648\u062D \u062A\u06A9\u0646\u06CC\u06A9\u0627\u0644</span></div>
    <div class="card" id="levels-card"></div>
    <div class="section-title"><span>\u062D\u0628\u0627\u0628 \u062F\u0627\u0631\u0627\u06CC\u06CC\u200C\u0647\u0627</span></div>
    <div class="card" id="bubbles-card"></div>
    <div class="section-title"><span>\u06AF\u0632\u0627\u0631\u0634 \u0631\u0648\u0632\u0627\u0646\u0647</span></div>
    <div class="card">
      <div class="row" style="border:none;">
        <div>
          <div style="font-size:12.8px; font-weight:700;">\u0627\u0631\u0633\u0627\u0644 \u062E\u0644\u0627\u0635\u0647\u0654 \u0631\u0648\u0632\u0627\u0646\u0647 \u062F\u0631 \u062A\u0644\u06AF\u0631\u0627\u0645</div>
          <div class="mini-note">\u0633\u0627\u0639\u062A \u0627\u0631\u0633\u0627\u0644 \u0631\u0627 \u0627\u0646\u062A\u062E\u0627\u0628 \u06A9\u0646\u06CC\u062F</div>
        </div>
        <div class="switch" id="report-switch"></div>
      </div>
      <div class="field">
        <select id="report-hour"></select>
      </div>
    </div>
    <div class="section-title"><span>\u0648\u0636\u0639\u06CC\u062A \u0645\u0646\u0627\u0628\u0639 \u062F\u0627\u062F\u0647</span></div>
    <div class="card" id="sources-card"></div>
    <div id="admin-section"></div>
  </div>
</div>

<div class="tabbar">
  <button class="on" data-tab="market">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 17 9 11 13 15 21 7"/><polyline points="15 7 21 7 21 13"/></svg>
    \u0628\u0627\u0632\u0627\u0631
  </button>
  <button data-tab="watch">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
    \u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A
  </button>
  <button data-tab="alerts">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>
    \u0647\u0634\u062F\u0627\u0631\u0647\u0627
  </button>
  <button data-tab="portfolio">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/></svg>
    \u067E\u0631\u062A\u0641\u0648\u06CC
  </button>
  <button data-tab="tools">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>
    \u0627\u0628\u0632\u0627\u0631\u0647\u0627
  </button>
</div>

  <div class="chart-screen" id="chart-screen">
    <div class="chart-head">
      <button class="chart-back" id="chart-back">\u0628\u0627\u0632\u06AF\u0634\u062A</button>
      <div class="chart-title" id="chart-title">\u2014</div>
      <div style="flex:1;"></div>
      <div class="chart-price" id="chart-price">\u2014</div>
      <span class="chg" id="chart-change">\u2014</span>
    </div>
    <div class="chart-tf" id="chart-tf">
      <button data-tf="30m">30m</button>
      <button data-tf="1h" class="on">1H</button>
      <button data-tf="4h">4H</button>
      <button data-tf="1d">1D</button>
    </div>
    <div class="chart-toggles">
      <button class="tg on" data-k="candles">\u06A9\u0646\u062F\u0644</button>
      <button class="tg on" data-k="sma20">SMA20</button>
      <button class="tg on" data-k="sma50">SMA50</button>
      <button class="tg on" data-k="levels">\u0633\u0637\u0648\u062D</button>
      <button class="tg on" data-k="alerts">\u0647\u0634\u062F\u0627\u0631\u0647\u0627\u06CC \u0645\u0646</button>
      <button class="tg on" data-k="rsi">RSI14</button>
    </div>
    <div class="chart-box2"><div id="lw-chart" style="height:300px;"></div></div>
    <div class="chart-box2" id="rsi-box" style="margin-top:8px;"><div id="lw-rsi" style="height:88px;"></div></div>
    <div class="chart-note" id="chart-note"></div>
    <div class="chart-note">\u06A9\u0646\u062F\u0644\u200C\u0647\u0627 \u0627\u0632 \u062F\u0627\u062F\u0647\u200C\u0647\u0627\u06CC \u0648\u0627\u0642\u0639\u06CC \u0647\u0631 30 \u062F\u0642\u06CC\u0642\u0647 \u0633\u0627\u062E\u062A\u0647 \u0645\u06CC\u200C\u0634\u0648\u0646\u062F \u0648 \u0628\u0627 \u06AF\u0630\u0634\u062A \u0632\u0645\u0627\u0646 \u06A9\u0627\u0645\u0644\u200C\u062A\u0631 \u0645\u06CC\u200C\u0634\u0648\u0646\u062F.</div>
  </div>
<script>
/* Lightweight Charts v4.2.3 \u2014 Apache License 2.0 (TradingView, Inc.) */
/*!
 * @license
 * TradingView Lightweight Charts\u2122 v4.2.3
 * Copyright (c) 2025 TradingView, Inc.
 * Licensed under Apache License 2.0 https://www.apache.org/licenses/LICENSE-2.0
 */
!function(){"use strict";const t={upColor:"#26a69a",downColor:"#ef5350",wickVisible:!0,borderVisible:!0,borderColor:"#378658",borderUpColor:"#26a69a",borderDownColor:"#ef5350",wickColor:"#737375",wickUpColor:"#26a69a",wickDownColor:"#ef5350"},i={upColor:"#26a69a",downColor:"#ef5350",openVisible:!0,thinBars:!0},n={color:"#2196f3",lineStyle:0,lineWidth:3,lineType:0,lineVisible:!0,crosshairMarkerVisible:!0,crosshairMarkerRadius:4,crosshairMarkerBorderColor:"",crosshairMarkerBorderWidth:2,crosshairMarkerBackgroundColor:"",lastPriceAnimation:0,pointMarkersVisible:!1},s={topColor:"rgba( 46, 220, 135, 0.4)",bottomColor:"rgba( 40, 221, 100, 0)",invertFilledArea:!1,lineColor:"#33D778",lineStyle:0,lineWidth:3,lineType:0,lineVisible:!0,crosshairMarkerVisible:!0,crosshairMarkerRadius:4,crosshairMarkerBorderColor:"",crosshairMarkerBorderWidth:2,crosshairMarkerBackgroundColor:"",lastPriceAnimation:0,pointMarkersVisible:!1},e={baseValue:{type:"price",price:0},topFillColor1:"rgba(38, 166, 154, 0.28)",topFillColor2:"rgba(38, 166, 154, 0.05)",topLineColor:"rgba(38, 166, 154, 1)",bottomFillColor1:"rgba(239, 83, 80, 0.05)",bottomFillColor2:"rgba(239, 83, 80, 0.28)",bottomLineColor:"rgba(239, 83, 80, 1)",lineWidth:3,lineStyle:0,lineType:0,lineVisible:!0,crosshairMarkerVisible:!0,crosshairMarkerRadius:4,crosshairMarkerBorderColor:"",crosshairMarkerBorderWidth:2,crosshairMarkerBackgroundColor:"",lastPriceAnimation:0,pointMarkersVisible:!1},r={color:"#26a69a",base:0},h={color:"#2196f3"},l={title:"",visible:!0,lastValueVisible:!0,priceLineVisible:!0,priceLineSource:0,priceLineWidth:1,priceLineColor:"",priceLineStyle:2,baseLineVisible:!0,baseLineWidth:1,baseLineColor:"#B2B5BE",baseLineStyle:0,priceFormat:{type:"price",precision:2,minMove:.01}};var a,o;function _(t,i){const n={0:[],1:[t.lineWidth,t.lineWidth],2:[2*t.lineWidth,2*t.lineWidth],3:[6*t.lineWidth,6*t.lineWidth],4:[t.lineWidth,4*t.lineWidth]}[i];t.setLineDash(n)}function u(t,i,n,s){t.beginPath();const e=t.lineWidth%2?.5:0;t.moveTo(n,i+e),t.lineTo(s,i+e),t.stroke()}function c(t,i){if(!t)throw new Error("Assertion failed"+(i?": "+i:""))}function d(t){if(void 0===t)throw new Error("Value is undefined");return t}function f(t){if(null===t)throw new Error("Value is null");return t}function v(t){return f(d(t))}!function(t){t[t.Simple=0]="Simple",t[t.WithSteps=1]="WithSteps",t[t.Curved=2]="Curved"}(a||(a={})),function(t){t[t.Solid=0]="Solid",t[t.Dotted=1]="Dotted",t[t.Dashed=2]="Dashed",t[t.LargeDashed=3]="LargeDashed",t[t.SparseDotted=4]="SparseDotted"}(o||(o={}));const p={khaki:"#f0e68c",azure:"#f0ffff",aliceblue:"#f0f8ff",ghostwhite:"#f8f8ff",gold:"#ffd700",goldenrod:"#daa520",gainsboro:"#dcdcdc",gray:"#808080",green:"#008000",honeydew:"#f0fff0",floralwhite:"#fffaf0",lightblue:"#add8e6",lightcoral:"#f08080",lemonchiffon:"#fffacd",hotpink:"#ff69b4",lightyellow:"#ffffe0",greenyellow:"#adff2f",lightgoldenrodyellow:"#fafad2",limegreen:"#32cd32",linen:"#faf0e6",lightcyan:"#e0ffff",magenta:"#f0f",maroon:"#800000",olive:"#808000",orange:"#ffa500",oldlace:"#fdf5e6",mediumblue:"#0000cd",transparent:"#0000",lime:"#0f0",lightpink:"#ffb6c1",mistyrose:"#ffe4e1",moccasin:"#ffe4b5",midnightblue:"#191970",orchid:"#da70d6",mediumorchid:"#ba55d3",mediumturquoise:"#48d1cc",orangered:"#ff4500",royalblue:"#4169e1",powderblue:"#b0e0e6",red:"#f00",coral:"#ff7f50",turquoise:"#40e0d0",white:"#fff",whitesmoke:"#f5f5f5",wheat:"#f5deb3",teal:"#008080",steelblue:"#4682b4",bisque:"#ffe4c4",aquamarine:"#7fffd4",aqua:"#0ff",sienna:"#a0522d",silver:"#c0c0c0",springgreen:"#00ff7f",antiquewhite:"#faebd7",burlywood:"#deb887",brown:"#a52a2a",beige:"#f5f5dc",chocolate:"#d2691e",chartreuse:"#7fff00",cornflowerblue:"#6495ed",cornsilk:"#fff8dc",crimson:"#dc143c",cadetblue:"#5f9ea0",tomato:"#ff6347",fuchsia:"#f0f",blue:"#00f",salmon:"#fa8072",blanchedalmond:"#ffebcd",slateblue:"#6a5acd",slategray:"#708090",thistle:"#d8bfd8",tan:"#d2b48c",cyan:"#0ff",darkblue:"#00008b",darkcyan:"#008b8b",darkgoldenrod:"#b8860b",darkgray:"#a9a9a9",blueviolet:"#8a2be2",black:"#000",darkmagenta:"#8b008b",darkslateblue:"#483d8b",darkkhaki:"#bdb76b",darkorchid:"#9932cc",darkorange:"#ff8c00",darkgreen:"#006400",darkred:"#8b0000",dodgerblue:"#1e90ff",darkslategray:"#2f4f4f",dimgray:"#696969",deepskyblue:"#00bfff",firebrick:"#b22222",forestgreen:"#228b22",indigo:"#4b0082",ivory:"#fffff0",lavenderblush:"#fff0f5",feldspar:"#d19275",indianred:"#cd5c5c",lightgreen:"#90ee90",lightgrey:"#d3d3d3",lightskyblue:"#87cefa",lightslategray:"#789",lightslateblue:"#8470ff",snow:"#fffafa",lightseagreen:"#20b2aa",lightsalmon:"#ffa07a",darksalmon:"#e9967a",darkviolet:"#9400d3",mediumpurple:"#9370d8",mediumaquamarine:"#66cdaa",skyblue:"#87ceeb",lavender:"#e6e6fa",lightsteelblue:"#b0c4de",mediumvioletred:"#c71585",mintcream:"#f5fffa",navajowhite:"#ffdead",navy:"#000080",olivedrab:"#6b8e23",palevioletred:"#d87093",violetred:"#d02090",yellow:"#ff0",yellowgreen:"#9acd32",lawngreen:"#7cfc00",pink:"#ffc0cb",paleturquoise:"#afeeee",palegoldenrod:"#eee8aa",darkolivegreen:"#556b2f",darkseagreen:"#8fbc8f",darkturquoise:"#00ced1",peachpuff:"#ffdab9",deeppink:"#ff1493",violet:"#ee82ee",palegreen:"#98fb98",mediumseagreen:"#3cb371",peru:"#cd853f",saddlebrown:"#8b4513",sandybrown:"#f4a460",rosybrown:"#bc8f8f",purple:"#800080",seagreen:"#2e8b57",seashell:"#fff5ee",papayawhip:"#ffefd5",mediumslateblue:"#7b68ee",plum:"#dda0dd",mediumspringgreen:"#00fa9a"};function m(t){return t<0?0:t>255?255:Math.round(t)||0}function b(t){return t<=0||t>1?Math.min(Math.max(t,0),1):Math.round(1e4*t)/1e4}const w=/^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/i,g=/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i,M=/^rgb\\(\\s*(-?\\d{1,10})\\s*,\\s*(-?\\d{1,10})\\s*,\\s*(-?\\d{1,10})\\s*\\)$/,x=/^rgba\\(\\s*(-?\\d{1,10})\\s*,\\s*(-?\\d{1,10})\\s*,\\s*(-?\\d{1,10})\\s*,\\s*(-?\\d*\\.?\\d+)\\s*\\)$/;function S(t){(t=t.toLowerCase())in p&&(t=p[t]);{const i=x.exec(t)||M.exec(t);if(i)return[m(parseInt(i[1],10)),m(parseInt(i[2],10)),m(parseInt(i[3],10)),b(i.length<5?1:parseFloat(i[4]))]}{const i=g.exec(t);if(i)return[m(parseInt(i[1],16)),m(parseInt(i[2],16)),m(parseInt(i[3],16)),1]}{const i=w.exec(t);if(i)return[m(17*parseInt(i[1],16)),m(17*parseInt(i[2],16)),m(17*parseInt(i[3],16)),1]}throw new Error(\`Cannot parse color: \${t}\`)}function k(t){return.199*t[0]+.687*t[1]+.114*t[2]}function y(t){const i=S(t);return{t:\`rgb(\${i[0]}, \${i[1]}, \${i[2]})\`,i:k(i)>160?"black":"white"}}class C{constructor(){this.h=[]}l(t,i,n){const s={o:t,_:i,u:!0===n};this.h.push(s)}v(t){const i=this.h.findIndex((i=>t===i.o));i>-1&&this.h.splice(i,1)}p(t){this.h=this.h.filter((i=>i._!==t))}m(t,i,n){const s=[...this.h];this.h=this.h.filter((t=>!t.u)),s.forEach((s=>s.o(t,i,n)))}M(){return this.h.length>0}S(){this.h=[]}}function T(t,...i){for(const n of i)for(const i in n)void 0!==n[i]&&Object.prototype.hasOwnProperty.call(n,i)&&!["__proto__","constructor","prototype"].includes(i)&&("object"!=typeof n[i]||void 0===t[i]||Array.isArray(n[i])?t[i]=n[i]:T(t[i],n[i]));return t}function P(t){return"number"==typeof t&&isFinite(t)}function R(t){return"number"==typeof t&&t%1==0}function D(t){return"string"==typeof t}function O(t){return"boolean"==typeof t}function B(t){const i=t;if(!i||"object"!=typeof i)return i;let n,s,e;for(s in n=Array.isArray(i)?[]:{},i)i.hasOwnProperty(s)&&(e=i[s],n[s]=e&&"object"==typeof e?B(e):e);return n}function V(t){return null!==t}function A(t){return null===t?void 0:t}const z="-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif";function E(t,i,n){return void 0===i&&(i=z),\`\${n=void 0!==n?\`\${n} \`:""}\${t}px \${i}\`}class I{constructor(t){this.k={C:1,T:5,P:NaN,R:"",D:"",O:"",B:"",V:0,A:0,I:0,L:0,N:0},this.F=t}W(){const t=this.k,i=this.j(),n=this.H();return t.P===i&&t.D===n||(t.P=i,t.D=n,t.R=E(i,n),t.L=2.5/12*i,t.V=t.L,t.A=i/12*t.T,t.I=i/12*t.T,t.N=0),t.O=this.$(),t.B=this.U(),this.k}$(){return this.F.W().layout.textColor}U(){return this.F.q()}j(){return this.F.W().layout.fontSize}H(){return this.F.W().layout.fontFamily}}class L{constructor(){this.Y=[]}Z(t){this.Y=t}X(t,i,n){this.Y.forEach((s=>{s.X(t,i,n)}))}}class N{X(t,i,n){t.useBitmapCoordinateSpace((t=>this.K(t,i,n)))}}class F extends N{constructor(){super(...arguments),this.G=null}J(t){this.G=t}K({context:t,horizontalPixelRatio:i,verticalPixelRatio:n}){if(null===this.G||null===this.G.tt)return;const s=this.G.tt,e=this.G,r=Math.max(1,Math.floor(i))%2/2,h=h=>{t.beginPath();for(let l=s.to-1;l>=s.from;--l){const s=e.it[l],a=Math.round(s.nt*i)+r,o=s.st*n,_=h*n+r;t.moveTo(a,o),t.arc(a,o,_,0,2*Math.PI)}t.fill()};e.et>0&&(t.fillStyle=e.rt,h(e.ht+e.et)),t.fillStyle=e.lt,h(e.ht)}}function W(){return{it:[{nt:0,st:0,ot:0,_t:0}],lt:"",rt:"",ht:0,et:0,tt:null}}const j={from:0,to:1};class H{constructor(t,i){this.ut=new L,this.ct=[],this.dt=[],this.ft=!0,this.F=t,this.vt=i,this.ut.Z(this.ct)}bt(t){const i=this.F.wt();i.length!==this.ct.length&&(this.dt=i.map(W),this.ct=this.dt.map((t=>{const i=new F;return i.J(t),i})),this.ut.Z(this.ct)),this.ft=!0}gt(){return this.ft&&(this.Mt(),this.ft=!1),this.ut}Mt(){const t=2===this.vt.W().mode,i=this.F.wt(),n=this.vt.xt(),s=this.F.St();i.forEach(((i,e)=>{var r;const h=this.dt[e],l=i.kt(n);if(t||null===l||!i.yt())return void(h.tt=null);const a=f(i.Ct());h.lt=l.Tt,h.ht=l.ht,h.et=l.Pt,h.it[0]._t=l._t,h.it[0].st=i.Dt().Rt(l._t,a.Ot),h.rt=null!==(r=l.Bt)&&void 0!==r?r:this.F.Vt(h.it[0].st/i.Dt().At()),h.it[0].ot=n,h.it[0].nt=s.zt(n),h.tt=j}))}}class $ extends N{constructor(t){super(),this.Et=t}K({context:t,bitmapSize:i,horizontalPixelRatio:n,verticalPixelRatio:s}){if(null===this.Et)return;const e=this.Et.It.yt,r=this.Et.Lt.yt;if(!e&&!r)return;const h=Math.round(this.Et.nt*n),l=Math.round(this.Et.st*s);t.lineCap="butt",e&&h>=0&&(t.lineWidth=Math.floor(this.Et.It.et*n),t.strokeStyle=this.Et.It.O,t.fillStyle=this.Et.It.O,_(t,this.Et.It.Nt),function(t,i,n,s){t.beginPath();const e=t.lineWidth%2?.5:0;t.moveTo(i+e,n),t.lineTo(i+e,s),t.stroke()}(t,h,0,i.height)),r&&l>=0&&(t.lineWidth=Math.floor(this.Et.Lt.et*s),t.strokeStyle=this.Et.Lt.O,t.fillStyle=this.Et.Lt.O,_(t,this.Et.Lt.Nt),u(t,l,0,i.width))}}class U{constructor(t){this.ft=!0,this.Ft={It:{et:1,Nt:0,O:"",yt:!1},Lt:{et:1,Nt:0,O:"",yt:!1},nt:0,st:0},this.Wt=new $(this.Ft),this.jt=t}bt(){this.ft=!0}gt(){return this.ft&&(this.Mt(),this.ft=!1),this.Wt}Mt(){const t=this.jt.yt(),i=f(this.jt.Ht()),n=i.$t().W().crosshair,s=this.Ft;if(2===n.mode)return s.Lt.yt=!1,void(s.It.yt=!1);s.Lt.yt=t&&this.jt.Ut(i),s.It.yt=t&&this.jt.qt(),s.Lt.et=n.horzLine.width,s.Lt.Nt=n.horzLine.style,s.Lt.O=n.horzLine.color,s.It.et=n.vertLine.width,s.It.Nt=n.vertLine.style,s.It.O=n.vertLine.color,s.nt=this.jt.Yt(),s.st=this.jt.Zt()}}function q(t,i,n,s,e,r){t.fillRect(i+r,n,s-2*r,r),t.fillRect(i+r,n+e-r,s-2*r,r),t.fillRect(i,n,r,e),t.fillRect(i+s-r,n,r,e)}function Y(t,i,n,s,e,r){t.save(),t.globalCompositeOperation="copy",t.fillStyle=r,t.fillRect(i,n,s,e),t.restore()}function Z(t,i,n,s,e,r){t.beginPath(),t.roundRect?t.roundRect(i,n,s,e,r):(t.lineTo(i+s-r[1],n),0!==r[1]&&t.arcTo(i+s,n,i+s,n+r[1],r[1]),t.lineTo(i+s,n+e-r[2]),0!==r[2]&&t.arcTo(i+s,n+e,i+s-r[2],n+e,r[2]),t.lineTo(i+r[3],n+e),0!==r[3]&&t.arcTo(i,n+e,i,n+e-r[3],r[3]),t.lineTo(i,n+r[0]),0!==r[0]&&t.arcTo(i,n,i+r[0],n,r[0]))}function X(t,i,n,s,e,r,h=0,l=[0,0,0,0],a=""){if(t.save(),!h||!a||a===r)return Z(t,i,n,s,e,l),t.fillStyle=r,t.fill(),void t.restore();const o=h/2;var _;Z(t,i+o,n+o,s-h,e-h,(_=-o,l.map((t=>0===t?t:t+_)))),"transparent"!==r&&(t.fillStyle=r,t.fill()),"transparent"!==a&&(t.lineWidth=h,t.strokeStyle=a,t.closePath(),t.stroke()),t.restore()}function K(t,i,n,s,e,r,h){t.save(),t.globalCompositeOperation="copy";const l=t.createLinearGradient(0,0,0,e);l.addColorStop(0,r),l.addColorStop(1,h),t.fillStyle=l,t.fillRect(i,n,s,e),t.restore()}class G{constructor(t,i){this.J(t,i)}J(t,i){this.Et=t,this.Xt=i}At(t,i){return this.Et.yt?t.P+t.L+t.V:0}X(t,i,n,s){if(!this.Et.yt||0===this.Et.Kt.length)return;const e=this.Et.O,r=this.Xt.t,h=t.useBitmapCoordinateSpace((t=>{const h=t.context;h.font=i.R;const l=this.Gt(t,i,n,s),a=l.Jt;return l.Qt?X(h,a.ti,a.ii,a.ni,a.si,r,a.ei,[a.ht,0,0,a.ht],r):X(h,a.ri,a.ii,a.ni,a.si,r,a.ei,[0,a.ht,a.ht,0],r),this.Et.hi&&(h.fillStyle=e,h.fillRect(a.ri,a.li,a.ai-a.ri,a.oi)),this.Et._i&&(h.fillStyle=i.B,h.fillRect(l.Qt?a.ui-a.ei:0,a.ii,a.ei,a.ci-a.ii)),l}));t.useMediaCoordinateSpace((({context:t})=>{const n=h.di;t.font=i.R,t.textAlign=h.Qt?"right":"left",t.textBaseline="middle",t.fillStyle=e,t.fillText(this.Et.Kt,n.fi,(n.ii+n.ci)/2+n.pi)}))}Gt(t,i,n,s){var e;const{context:r,bitmapSize:h,mediaSize:l,horizontalPixelRatio:a,verticalPixelRatio:o}=t,_=this.Et.hi||!this.Et.mi?i.T:0,u=this.Et.bi?i.C:0,c=i.L+this.Xt.wi,d=i.V+this.Xt.gi,f=i.A,v=i.I,p=this.Et.Kt,m=i.P,b=n.Mi(r,p),w=Math.ceil(n.xi(r,p)),g=m+c+d,M=i.C+f+v+w+_,x=Math.max(1,Math.floor(o));let S=Math.round(g*o);S%2!=x%2&&(S+=1);const k=u>0?Math.max(1,Math.floor(u*a)):0,y=Math.round(M*a),C=Math.round(_*a),T=null!==(e=this.Xt.Si)&&void 0!==e?e:this.Xt.ki,P=Math.round(T*o)-Math.floor(.5*o),R=Math.floor(P+x/2-S/2),D=R+S,O="right"===s,B=O?l.width-u:u,V=O?h.width-k:k;let A,z,E;return O?(A=V-y,z=V-C,E=B-_-f-u):(A=V+y,z=V+C,E=B+_+f),{Qt:O,Jt:{ii:R,li:P,ci:D,ni:y,si:S,ht:2*a,ei:k,ti:A,ri:V,ai:z,oi:x,ui:h.width},di:{ii:R/o,ci:D/o,fi:E,pi:b}}}}class J{constructor(t){this.yi={ki:0,t:"#000",gi:0,wi:0},this.Ci={Kt:"",yt:!1,hi:!0,mi:!1,Bt:"",O:"#FFF",_i:!1,bi:!1},this.Ti={Kt:"",yt:!1,hi:!1,mi:!0,Bt:"",O:"#FFF",_i:!0,bi:!0},this.ft=!0,this.Pi=new(t||G)(this.Ci,this.yi),this.Ri=new(t||G)(this.Ti,this.yi)}Kt(){return this.Di(),this.Ci.Kt}ki(){return this.Di(),this.yi.ki}bt(){this.ft=!0}At(t,i=!1){return Math.max(this.Pi.At(t,i),this.Ri.At(t,i))}Oi(){return this.yi.Si||0}Bi(t){this.yi.Si=t}Vi(){return this.Di(),this.Ci.yt||this.Ti.yt}Ai(){return this.Di(),this.Ci.yt}gt(t){return this.Di(),this.Ci.hi=this.Ci.hi&&t.W().ticksVisible,this.Ti.hi=this.Ti.hi&&t.W().ticksVisible,this.Pi.J(this.Ci,this.yi),this.Ri.J(this.Ti,this.yi),this.Pi}zi(){return this.Di(),this.Pi.J(this.Ci,this.yi),this.Ri.J(this.Ti,this.yi),this.Ri}Di(){this.ft&&(this.Ci.hi=!0,this.Ti.hi=!1,this.Ei(this.Ci,this.Ti,this.yi))}}class Q extends J{constructor(t,i,n){super(),this.jt=t,this.Ii=i,this.Li=n}Ei(t,i,n){if(t.yt=!1,2===this.jt.W().mode)return;const s=this.jt.W().horzLine;if(!s.labelVisible)return;const e=this.Ii.Ct();if(!this.jt.yt()||this.Ii.Ni()||null===e)return;const r=y(s.labelBackgroundColor);n.t=r.t,t.O=r.i;const h=2/12*this.Ii.P();n.wi=h,n.gi=h;const l=this.Li(this.Ii);n.ki=l.ki,t.Kt=this.Ii.Fi(l._t,e),t.yt=!0}}const tt=/[1-9]/g;class it{constructor(){this.Et=null}J(t){this.Et=t}X(t,i){if(null===this.Et||!1===this.Et.yt||0===this.Et.Kt.length)return;const n=t.useMediaCoordinateSpace((({context:t})=>(t.font=i.R,Math.round(i.Wi.xi(t,f(this.Et).Kt,tt)))));if(n<=0)return;const s=i.ji,e=n+2*s,r=e/2,h=this.Et.Hi;let l=this.Et.ki,a=Math.floor(l-r)+.5;a<0?(l+=Math.abs(0-a),a=Math.floor(l-r)+.5):a+e>h&&(l-=Math.abs(h-(a+e)),a=Math.floor(l-r)+.5);const o=a+e,_=Math.ceil(0+i.C+i.T+i.L+i.P+i.V);t.useBitmapCoordinateSpace((({context:t,horizontalPixelRatio:n,verticalPixelRatio:s})=>{const e=f(this.Et);t.fillStyle=e.t;const r=Math.round(a*n),h=Math.round(0*s),l=Math.round(o*n),u=Math.round(_*s),c=Math.round(2*n);if(t.beginPath(),t.moveTo(r,h),t.lineTo(r,u-c),t.arcTo(r,u,r+c,u,c),t.lineTo(l-c,u),t.arcTo(l,u,l,u-c,c),t.lineTo(l,h),t.fill(),e.hi){const r=Math.round(e.ki*n),l=h,a=Math.round((l+i.T)*s);t.fillStyle=e.O;const o=Math.max(1,Math.floor(n)),_=Math.floor(.5*n);t.fillRect(r-_,l,o,a-l)}})),t.useMediaCoordinateSpace((({context:t})=>{const n=f(this.Et),e=0+i.C+i.T+i.L+i.P/2;t.font=i.R,t.textAlign="left",t.textBaseline="middle",t.fillStyle=n.O;const r=i.Wi.Mi(t,"Apr0");t.translate(a+s,e+r),t.fillText(n.Kt,0,0)}))}}class nt{constructor(t,i,n){this.ft=!0,this.Wt=new it,this.Ft={yt:!1,t:"#4c525e",O:"white",Kt:"",Hi:0,ki:NaN,hi:!0},this.vt=t,this.$i=i,this.Li=n}bt(){this.ft=!0}gt(){return this.ft&&(this.Mt(),this.ft=!1),this.Wt.J(this.Ft),this.Wt}Mt(){const t=this.Ft;if(t.yt=!1,2===this.vt.W().mode)return;const i=this.vt.W().vertLine;if(!i.labelVisible)return;const n=this.$i.St();if(n.Ni())return;t.Hi=n.Hi();const s=this.Li();if(null===s)return;t.ki=s.ki;const e=n.Ui(this.vt.xt());t.Kt=n.qi(f(e)),t.yt=!0;const r=y(i.labelBackgroundColor);t.t=r.t,t.O=r.i,t.hi=n.W().ticksVisible}}class st{constructor(){this.Yi=null,this.Zi=0}Xi(){return this.Zi}Ki(t){this.Zi=t}Dt(){return this.Yi}Gi(t){this.Yi=t}Ji(t){return[]}Qi(){return[]}yt(){return!0}}var et;!function(t){t[t.Normal=0]="Normal",t[t.Magnet=1]="Magnet",t[t.Hidden=2]="Hidden"}(et||(et={}));class rt extends st{constructor(t,i){super(),this.tn=null,this.nn=NaN,this.sn=0,this.en=!0,this.rn=new Map,this.hn=!1,this.ln=NaN,this.an=NaN,this._n=NaN,this.un=NaN,this.$i=t,this.cn=i,this.dn=new H(t,this);this.fn=((t,i)=>n=>{const s=i(),e=t();if(n===f(this.tn).vn())return{_t:e,ki:s};{const t=f(n.Ct());return{_t:n.pn(s,t),ki:s}}})((()=>this.nn),(()=>this.an));const n=((t,i)=>()=>{const n=this.$i.St().mn(t()),s=i();return n&&Number.isFinite(s)?{ot:n,ki:s}:null})((()=>this.sn),(()=>this.Yt()));this.bn=new nt(this,t,n),this.wn=new U(this)}W(){return this.cn}gn(t,i){this._n=t,this.un=i}Mn(){this._n=NaN,this.un=NaN}xn(){return this._n}Sn(){return this.un}kn(t,i,n){this.hn||(this.hn=!0),this.en=!0,this.yn(t,i,n)}xt(){return this.sn}Yt(){return this.ln}Zt(){return this.an}yt(){return this.en}Cn(){this.en=!1,this.Tn(),this.nn=NaN,this.ln=NaN,this.an=NaN,this.tn=null,this.Mn()}Pn(t){return null!==this.tn?[this.wn,this.dn]:[]}Ut(t){return t===this.tn&&this.cn.horzLine.visible}qt(){return this.cn.vertLine.visible}Rn(t,i){this.en&&this.tn===t||this.rn.clear();const n=[];return this.tn===t&&n.push(this.Dn(this.rn,i,this.fn)),n}Qi(){return this.en?[this.bn]:[]}Ht(){return this.tn}On(){this.wn.bt(),this.rn.forEach((t=>t.bt())),this.bn.bt(),this.dn.bt()}Bn(t){return t&&!t.vn().Ni()?t.vn():null}yn(t,i,n){this.Vn(t,i,n)&&this.On()}Vn(t,i,n){const s=this.ln,e=this.an,r=this.nn,h=this.sn,l=this.tn,a=this.Bn(n);this.sn=t,this.ln=isNaN(t)?NaN:this.$i.St().zt(t),this.tn=n;const o=null!==a?a.Ct():null;return null!==a&&null!==o?(this.nn=i,this.an=a.Rt(i,o)):(this.nn=NaN,this.an=NaN),s!==this.ln||e!==this.an||h!==this.sn||r!==this.nn||l!==this.tn}Tn(){const t=this.$i.wt().map((t=>t.zn().An())).filter(V),i=0===t.length?null:Math.max(...t);this.sn=null!==i?i:NaN}Dn(t,i,n){let s=t.get(i);return void 0===s&&(s=new Q(this,i,n),t.set(i,s)),s}}function ht(t){return"left"===t||"right"===t}class lt{constructor(t){this.En=new Map,this.In=[],this.Ln=t}Nn(t,i){const n=function(t,i){return void 0===t?i:{Fn:Math.max(t.Fn,i.Fn),Wn:t.Wn||i.Wn}}(this.En.get(t),i);this.En.set(t,n)}jn(){return this.Ln}Hn(t){const i=this.En.get(t);return void 0===i?{Fn:this.Ln}:{Fn:Math.max(this.Ln,i.Fn),Wn:i.Wn}}$n(){this.Un(),this.In=[{qn:0}]}Yn(t){this.Un(),this.In=[{qn:1,Ot:t}]}Zn(t){this.Xn(),this.In.push({qn:5,Ot:t})}Un(){this.Xn(),this.In.push({qn:6})}Kn(){this.Un(),this.In=[{qn:4}]}Gn(t){this.Un(),this.In.push({qn:2,Ot:t})}Jn(t){this.Un(),this.In.push({qn:3,Ot:t})}Qn(){return this.In}ts(t){for(const i of t.In)this.ns(i);this.Ln=Math.max(this.Ln,t.Ln),t.En.forEach(((t,i)=>{this.Nn(i,t)}))}static ss(){return new lt(2)}static es(){return new lt(3)}ns(t){switch(t.qn){case 0:this.$n();break;case 1:this.Yn(t.Ot);break;case 2:this.Gn(t.Ot);break;case 3:this.Jn(t.Ot);break;case 4:this.Kn();break;case 5:this.Zn(t.Ot);break;case 6:this.Xn()}}Xn(){const t=this.In.findIndex((t=>5===t.qn));-1!==t&&this.In.splice(t,1)}}const at=".";function ot(t,i){if(!P(t))return"n/a";if(!R(i))throw new TypeError("invalid length");if(i<0||i>16)throw new TypeError("invalid length");if(0===i)return t.toString();return("0000000000000000"+t.toString()).slice(-i)}class _t{constructor(t,i){if(i||(i=1),P(t)&&R(t)||(t=100),t<0)throw new TypeError("invalid base");this.Ii=t,this.rs=i,this.hs()}format(t){const i=t<0?"\u2212":"";return t=Math.abs(t),i+this.ls(t)}hs(){if(this._s=0,this.Ii>0&&this.rs>0){let t=this.Ii;for(;t>1;)t/=10,this._s++}}ls(t){const i=this.Ii/this.rs;let n=Math.floor(t),s="";const e=void 0!==this._s?this._s:NaN;if(i>1){let r=+(Math.round(t*i)-n*i).toFixed(this._s);r>=i&&(r-=i,n+=1),s=at+ot(+r.toFixed(this._s)*this.rs,e)}else n=Math.round(n*i)/i,e>0&&(s=at+ot(0,e));return n.toFixed(0)+s}}class ut extends _t{constructor(t=100){super(t)}format(t){return\`\${super.format(t)}%\`}}class ct{constructor(t){this.us=t}format(t){let i="";return t<0&&(i="-",t=-t),t<995?i+this.cs(t):t<999995?i+this.cs(t/1e3)+"K":t<999999995?(t=1e3*Math.round(t/1e3),i+this.cs(t/1e6)+"M"):(t=1e6*Math.round(t/1e6),i+this.cs(t/1e9)+"B")}cs(t){let i;const n=Math.pow(10,this.us);return i=(t=Math.round(t*n)/n)>=1e-15&&t<1?t.toFixed(this.us).replace(/\\.?0+$/,""):String(t),i.replace(/(\\.[1-9]*)0+$/,((t,i)=>i))}}function dt(t,i,n,s,e,r,h){if(0===i.length||s.from>=i.length||s.to<=0)return;const{context:l,horizontalPixelRatio:a,verticalPixelRatio:o}=t,_=i[s.from];let u=r(t,_),c=_;if(s.to-s.from<2){const i=e/2;l.beginPath();const n={nt:_.nt-i,st:_.st},s={nt:_.nt+i,st:_.st};l.moveTo(n.nt*a,n.st*o),l.lineTo(s.nt*a,s.st*o),h(t,u,n,s)}else{const e=(i,n)=>{h(t,u,c,n),l.beginPath(),u=i,c=n};let d=c;l.beginPath(),l.moveTo(_.nt*a,_.st*o);for(let h=s.from+1;h<s.to;++h){d=i[h];const s=r(t,d);switch(n){case 0:l.lineTo(d.nt*a,d.st*o);break;case 1:l.lineTo(d.nt*a,i[h-1].st*o),s!==u&&(e(s,d),l.lineTo(d.nt*a,i[h-1].st*o)),l.lineTo(d.nt*a,d.st*o);break;case 2:{const[t,n]=mt(i,h-1,h);l.bezierCurveTo(t.nt*a,t.st*o,n.nt*a,n.st*o,d.nt*a,d.st*o);break}}1!==n&&s!==u&&(e(s,d),l.moveTo(d.nt*a,d.st*o))}(c!==d||c===d&&1===n)&&h(t,u,c,d)}}const ft=6;function vt(t,i){return{nt:t.nt-i.nt,st:t.st-i.st}}function pt(t,i){return{nt:t.nt/i,st:t.st/i}}function mt(t,i,n){const s=Math.max(0,i-1),e=Math.min(t.length-1,n+1);var r,h;return[(r=t[i],h=pt(vt(t[n],t[s]),ft),{nt:r.nt+h.nt,st:r.st+h.st}),vt(t[n],pt(vt(t[e],t[i]),ft))]}function bt(t,i,n,s,e){const{context:r,horizontalPixelRatio:h,verticalPixelRatio:l}=i;r.lineTo(e.nt*h,t*l),r.lineTo(s.nt*h,t*l),r.closePath(),r.fillStyle=n,r.fill()}class wt extends N{constructor(){super(...arguments),this.G=null}J(t){this.G=t}K(t){var i;if(null===this.G)return;const{it:n,tt:s,ds:e,et:r,Nt:h,fs:l}=this.G,a=null!==(i=this.G.vs)&&void 0!==i?i:this.G.ps?0:t.mediaSize.height;if(null===s)return;const o=t.context;o.lineCap="butt",o.lineJoin="round",o.lineWidth=r,_(o,h),o.lineWidth=1,dt(t,n,l,s,e,this.bs.bind(this),bt.bind(null,a))}}function gt(t,i,n){return Math.min(Math.max(t,i),n)}function Mt(t,i,n){return i-t<=n}function xt(t){const i=Math.ceil(t);return i%2==0?i-1:i}class St{ws(t,i){const n=this.gs,{Ms:s,xs:e,Ss:r,ks:h,ys:l,vs:a}=i;if(void 0===this.Cs||void 0===n||n.Ms!==s||n.xs!==e||n.Ss!==r||n.ks!==h||n.vs!==a||n.ys!==l){const n=t.context.createLinearGradient(0,0,0,l);if(n.addColorStop(0,s),null!=a){const i=gt(a*t.verticalPixelRatio/l,0,1);n.addColorStop(i,e),n.addColorStop(i,r)}n.addColorStop(1,h),this.Cs=n,this.gs=i}return this.Cs}}class kt extends wt{constructor(){super(...arguments),this.Ts=new St}bs(t,i){return this.Ts.ws(t,{Ms:i.Ps,xs:"",Ss:"",ks:i.Rs,ys:t.bitmapSize.height})}}function yt(t,i){const n=t.context;n.strokeStyle=i,n.stroke()}class Ct extends N{constructor(){super(...arguments),this.G=null}J(t){this.G=t}K(t){if(null===this.G)return;const{it:i,tt:n,ds:s,fs:e,et:r,Nt:h,Ds:l}=this.G;if(null===n)return;const a=t.context;a.lineCap="butt",a.lineWidth=r*t.verticalPixelRatio,_(a,h),a.lineJoin="round";const o=this.Os.bind(this);void 0!==e&&dt(t,i,e,n,s,o,yt),l&&function(t,i,n,s,e){const{horizontalPixelRatio:r,verticalPixelRatio:h,context:l}=t;let a=null;const o=Math.max(1,Math.floor(r))%2/2,_=n*h+o;for(let n=s.to-1;n>=s.from;--n){const s=i[n];if(s){const i=e(t,s);i!==a&&(l.beginPath(),null!==a&&l.fill(),l.fillStyle=i,a=i);const n=Math.round(s.nt*r)+o,u=s.st*h;l.moveTo(n,u),l.arc(n,u,_,0,2*Math.PI)}}l.fill()}(t,i,l,n,o)}}class Tt extends Ct{Os(t,i){return i.lt}}function Pt(t,i,n,s,e=0,r=i.length){let h=r-e;for(;0<h;){const r=h>>1,l=e+r;s(i[l],n)===t?(e=l+1,h-=r+1):h=r}return e}const Rt=Pt.bind(null,!0),Dt=Pt.bind(null,!1);function Ot(t,i){return t.ot<i}function Bt(t,i){return i<t.ot}function Vt(t,i,n){const s=i.Bs(),e=i.ui(),r=Rt(t,s,Ot),h=Dt(t,e,Bt);if(!n)return{from:r,to:h};let l=r,a=h;return r>0&&r<t.length&&t[r].ot>=s&&(l=r-1),h>0&&h<t.length&&t[h-1].ot<=e&&(a=h+1),{from:l,to:a}}class At{constructor(t,i,n){this.Vs=!0,this.As=!0,this.zs=!0,this.Es=[],this.Is=null,this.Ls=t,this.Ns=i,this.Fs=n}bt(t){this.Vs=!0,"data"===t&&(this.As=!0),"options"===t&&(this.zs=!0)}gt(){return this.Ls.yt()?(this.Ws(),null===this.Is?null:this.js):null}Hs(){this.Es=this.Es.map((t=>Object.assign(Object.assign({},t),this.Ls.Us().$s(t.ot))))}qs(){this.Is=null}Ws(){this.As&&(this.Ys(),this.As=!1),this.zs&&(this.Hs(),this.zs=!1),this.Vs&&(this.Zs(),this.Vs=!1)}Zs(){const t=this.Ls.Dt(),i=this.Ns.St();if(this.qs(),i.Ni()||t.Ni())return;const n=i.Xs();if(null===n)return;if(0===this.Ls.zn().Ks())return;const s=this.Ls.Ct();null!==s&&(this.Is=Vt(this.Es,n,this.Fs),this.Gs(t,i,s.Ot),this.Js())}}class zt extends At{constructor(t,i){super(t,i,!0)}Gs(t,i,n){i.Qs(this.Es,A(this.Is)),t.te(this.Es,n,A(this.Is))}ie(t,i){return{ot:t,_t:i,nt:NaN,st:NaN}}Ys(){const t=this.Ls.Us();this.Es=this.Ls.zn().ne().map((i=>{const n=i.Ot[3];return this.se(i.ee,n,t)}))}}class Et extends zt{constructor(t,i){super(t,i),this.js=new L,this.re=new kt,this.he=new Tt,this.js.Z([this.re,this.he])}se(t,i,n){return Object.assign(Object.assign({},this.ie(t,i)),n.$s(t))}Js(){const t=this.Ls.W();this.re.J({fs:t.lineType,it:this.Es,Nt:t.lineStyle,et:t.lineWidth,vs:null,ps:t.invertFilledArea,tt:this.Is,ds:this.Ns.St().le()}),this.he.J({fs:t.lineVisible?t.lineType:void 0,it:this.Es,Nt:t.lineStyle,et:t.lineWidth,tt:this.Is,ds:this.Ns.St().le(),Ds:t.pointMarkersVisible?t.pointMarkersRadius||t.lineWidth/2+2:void 0})}}class It extends N{constructor(){super(...arguments),this.Et=null,this.ae=0,this.oe=0}J(t){this.Et=t}K({context:t,horizontalPixelRatio:i,verticalPixelRatio:n}){if(null===this.Et||0===this.Et.zn.length||null===this.Et.tt)return;if(this.ae=this._e(i),this.ae>=2){Math.max(1,Math.floor(i))%2!=this.ae%2&&this.ae--}this.oe=this.Et.ue?Math.min(this.ae,Math.floor(i)):this.ae;let s=null;const e=this.oe<=this.ae&&this.Et.le>=Math.floor(1.5*i);for(let r=this.Et.tt.from;r<this.Et.tt.to;++r){const h=this.Et.zn[r];s!==h.ce&&(t.fillStyle=h.ce,s=h.ce);const l=Math.floor(.5*this.oe),a=Math.round(h.nt*i),o=a-l,_=this.oe,u=o+_-1,c=Math.min(h.de,h.fe),d=Math.max(h.de,h.fe),f=Math.round(c*n)-l,v=Math.round(d*n)+l,p=Math.max(v-f,this.oe);t.fillRect(o,f,_,p);const m=Math.ceil(1.5*this.ae);if(e){if(this.Et.ve){const i=a-m;let s=Math.max(f,Math.round(h.pe*n)-l),e=s+_-1;e>f+p-1&&(e=f+p-1,s=e-_+1),t.fillRect(i,s,o-i,e-s+1)}const i=a+m;let s=Math.max(f,Math.round(h.me*n)-l),e=s+_-1;e>f+p-1&&(e=f+p-1,s=e-_+1),t.fillRect(u+1,s,i-u,e-s+1)}}}_e(t){const i=Math.floor(t);return Math.max(i,Math.floor(function(t,i){return Math.floor(.3*t*i)}(f(this.Et).le,t)))}}class Lt extends At{constructor(t,i){super(t,i,!1)}Gs(t,i,n){i.Qs(this.Es,A(this.Is)),t.be(this.Es,n,A(this.Is))}we(t,i,n){return{ot:t,ge:i.Ot[0],Me:i.Ot[1],xe:i.Ot[2],Se:i.Ot[3],nt:NaN,pe:NaN,de:NaN,fe:NaN,me:NaN}}Ys(){const t=this.Ls.Us();this.Es=this.Ls.zn().ne().map((i=>this.se(i.ee,i,t)))}}class Nt extends Lt{constructor(){super(...arguments),this.js=new It}se(t,i,n){return Object.assign(Object.assign({},this.we(t,i,n)),n.$s(t))}Js(){const t=this.Ls.W();this.js.J({zn:this.Es,le:this.Ns.St().le(),ve:t.openVisible,ue:t.thinBars,tt:this.Is})}}class Ft extends wt{constructor(){super(...arguments),this.Ts=new St}bs(t,i){const n=this.G;return this.Ts.ws(t,{Ms:i.ke,xs:i.ye,Ss:i.Ce,ks:i.Te,ys:t.bitmapSize.height,vs:n.vs})}}class Wt extends Ct{constructor(){super(...arguments),this.Pe=new St}Os(t,i){const n=this.G;return this.Pe.ws(t,{Ms:i.Re,xs:i.Re,Ss:i.De,ks:i.De,ys:t.bitmapSize.height,vs:n.vs})}}class jt extends zt{constructor(t,i){super(t,i),this.js=new L,this.Oe=new Ft,this.Be=new Wt,this.js.Z([this.Oe,this.Be])}se(t,i,n){return Object.assign(Object.assign({},this.ie(t,i)),n.$s(t))}Js(){const t=this.Ls.Ct();if(null===t)return;const i=this.Ls.W(),n=this.Ls.Dt().Rt(i.baseValue.price,t.Ot),s=this.Ns.St().le();this.Oe.J({it:this.Es,et:i.lineWidth,Nt:i.lineStyle,fs:i.lineType,vs:n,ps:!1,tt:this.Is,ds:s}),this.Be.J({it:this.Es,et:i.lineWidth,Nt:i.lineStyle,fs:i.lineVisible?i.lineType:void 0,Ds:i.pointMarkersVisible?i.pointMarkersRadius||i.lineWidth/2+2:void 0,vs:n,tt:this.Is,ds:s})}}class Ht extends N{constructor(){super(...arguments),this.Et=null,this.ae=0}J(t){this.Et=t}K(t){if(null===this.Et||0===this.Et.zn.length||null===this.Et.tt)return;const{horizontalPixelRatio:i}=t;if(this.ae=function(t,i){if(t>=2.5&&t<=4)return Math.floor(3*i);const n=1-.2*Math.atan(Math.max(4,t)-4)/(.5*Math.PI),s=Math.floor(t*n*i),e=Math.floor(t*i),r=Math.min(s,e);return Math.max(Math.floor(i),r)}(this.Et.le,i),this.ae>=2){Math.floor(i)%2!=this.ae%2&&this.ae--}const n=this.Et.zn;this.Et.Ve&&this.Ae(t,n,this.Et.tt),this.Et._i&&this.ze(t,n,this.Et.tt);const s=this.Ee(i);(!this.Et._i||this.ae>2*s)&&this.Ie(t,n,this.Et.tt)}Ae(t,i,n){if(null===this.Et)return;const{context:s,horizontalPixelRatio:e,verticalPixelRatio:r}=t;let h="",l=Math.min(Math.floor(e),Math.floor(this.Et.le*e));l=Math.max(Math.floor(e),Math.min(l,this.ae));const a=Math.floor(.5*l);let o=null;for(let t=n.from;t<n.to;t++){const n=i[t];n.Le!==h&&(s.fillStyle=n.Le,h=n.Le);const _=Math.round(Math.min(n.pe,n.me)*r),u=Math.round(Math.max(n.pe,n.me)*r),c=Math.round(n.de*r),d=Math.round(n.fe*r);let f=Math.round(e*n.nt)-a;const v=f+l-1;null!==o&&(f=Math.max(o+1,f),f=Math.min(f,v));const p=v-f+1;s.fillRect(f,c,p,_-c),s.fillRect(f,u+1,p,d-u),o=v}}Ee(t){let i=Math.floor(1*t);this.ae<=2*i&&(i=Math.floor(.5*(this.ae-1)));const n=Math.max(Math.floor(t),i);return this.ae<=2*n?Math.max(Math.floor(t),Math.floor(1*t)):n}ze(t,i,n){if(null===this.Et)return;const{context:s,horizontalPixelRatio:e,verticalPixelRatio:r}=t;let h="";const l=this.Ee(e);let a=null;for(let t=n.from;t<n.to;t++){const n=i[t];n.Ne!==h&&(s.fillStyle=n.Ne,h=n.Ne);let o=Math.round(n.nt*e)-Math.floor(.5*this.ae);const _=o+this.ae-1,u=Math.round(Math.min(n.pe,n.me)*r),c=Math.round(Math.max(n.pe,n.me)*r);if(null!==a&&(o=Math.max(a+1,o),o=Math.min(o,_)),this.Et.le*e>2*l)q(s,o,u,_-o+1,c-u+1,l);else{const t=_-o+1;s.fillRect(o,u,t,c-u+1)}a=_}}Ie(t,i,n){if(null===this.Et)return;const{context:s,horizontalPixelRatio:e,verticalPixelRatio:r}=t;let h="";const l=this.Ee(e);for(let t=n.from;t<n.to;t++){const n=i[t];let a=Math.round(Math.min(n.pe,n.me)*r),o=Math.round(Math.max(n.pe,n.me)*r),_=Math.round(n.nt*e)-Math.floor(.5*this.ae),u=_+this.ae-1;if(n.ce!==h){const t=n.ce;s.fillStyle=t,h=t}this.Et._i&&(_+=l,a+=l,u-=l,o-=l),a>o||s.fillRect(_,a,u-_+1,o-a+1)}}}class $t extends Lt{constructor(){super(...arguments),this.js=new Ht}se(t,i,n){return Object.assign(Object.assign({},this.we(t,i,n)),n.$s(t))}Js(){const t=this.Ls.W();this.js.J({zn:this.Es,le:this.Ns.St().le(),Ve:t.wickVisible,_i:t.borderVisible,tt:this.Is})}}class Ut{constructor(t,i){this.Fe=t,this.Ii=i}X(t,i,n){this.Fe.draw(t,this.Ii,i,n)}}class qt extends At{constructor(t,i,n){super(t,i,!1),this.wn=n,this.js=new Ut(this.wn.renderer(),(i=>{const n=t.Ct();return null===n?null:t.Dt().Rt(i,n.Ot)}))}We(t){return this.wn.priceValueBuilder(t)}je(t){return this.wn.isWhitespace(t)}Ys(){const t=this.Ls.Us();this.Es=this.Ls.zn().ne().map((i=>Object.assign(Object.assign({ot:i.ee,nt:NaN},t.$s(i.ee)),{He:i.$e})))}Gs(t,i){i.Qs(this.Es,A(this.Is))}Js(){this.wn.update({bars:this.Es.map(Yt),barSpacing:this.Ns.St().le(),visibleRange:this.Is},this.Ls.W())}}function Yt(t){return{x:t.nt,time:t.ot,originalData:t.He,barColor:t.ce}}class Zt extends N{constructor(){super(...arguments),this.Et=null,this.Ue=[]}J(t){this.Et=t,this.Ue=[]}K({context:t,horizontalPixelRatio:i,verticalPixelRatio:n}){if(null===this.Et||0===this.Et.it.length||null===this.Et.tt)return;this.Ue.length||this.qe(i);const s=Math.max(1,Math.floor(n)),e=Math.round(this.Et.Ye*n)-Math.floor(s/2),r=e+s;for(let i=this.Et.tt.from;i<this.Et.tt.to;i++){const h=this.Et.it[i],l=this.Ue[i-this.Et.tt.from],a=Math.round(h.st*n);let o,_;t.fillStyle=h.ce,a<=e?(o=a,_=r):(o=e,_=a-Math.floor(s/2)+s),t.fillRect(l.Bs,o,l.ui-l.Bs+1,_-o)}}qe(t){if(null===this.Et||0===this.Et.it.length||null===this.Et.tt)return void(this.Ue=[]);const i=Math.ceil(this.Et.le*t)<=1?0:Math.max(1,Math.floor(t)),n=Math.round(this.Et.le*t)-i;this.Ue=new Array(this.Et.tt.to-this.Et.tt.from);for(let i=this.Et.tt.from;i<this.Et.tt.to;i++){const s=this.Et.it[i],e=Math.round(s.nt*t);let r,h;if(n%2){const t=(n-1)/2;r=e-t,h=e+t}else{const t=n/2;r=e-t,h=e+t-1}this.Ue[i-this.Et.tt.from]={Bs:r,ui:h,Ze:e,Xe:s.nt*t,ot:s.ot}}for(let t=this.Et.tt.from+1;t<this.Et.tt.to;t++){const n=this.Ue[t-this.Et.tt.from],s=this.Ue[t-this.Et.tt.from-1];n.ot===s.ot+1&&(n.Bs-s.ui!==i+1&&(s.Ze>s.Xe?s.ui=n.Bs-i-1:n.Bs=s.ui+i+1))}let s=Math.ceil(this.Et.le*t);for(let t=this.Et.tt.from;t<this.Et.tt.to;t++){const i=this.Ue[t-this.Et.tt.from];i.ui<i.Bs&&(i.ui=i.Bs);const n=i.ui-i.Bs+1;s=Math.min(n,s)}if(i>0&&s<4)for(let t=this.Et.tt.from;t<this.Et.tt.to;t++){const i=this.Ue[t-this.Et.tt.from];i.ui-i.Bs+1>s&&(i.Ze>i.Xe?i.ui-=1:i.Bs+=1)}}}class Xt extends zt{constructor(){super(...arguments),this.js=new Zt}se(t,i,n){return Object.assign(Object.assign({},this.ie(t,i)),n.$s(t))}Js(){const t={it:this.Es,le:this.Ns.St().le(),tt:this.Is,Ye:this.Ls.Dt().Rt(this.Ls.W().base,f(this.Ls.Ct()).Ot)};this.js.J(t)}}class Kt extends zt{constructor(){super(...arguments),this.js=new Tt}se(t,i,n){return Object.assign(Object.assign({},this.ie(t,i)),n.$s(t))}Js(){const t=this.Ls.W(),i={it:this.Es,Nt:t.lineStyle,fs:t.lineVisible?t.lineType:void 0,et:t.lineWidth,Ds:t.pointMarkersVisible?t.pointMarkersRadius||t.lineWidth/2+2:void 0,tt:this.Is,ds:this.Ns.St().le()};this.js.J(i)}}const Gt=/[2-9]/g;class Jt{constructor(t=50){this.Ke=0,this.Ge=1,this.Je=1,this.Qe={},this.tr=new Map,this.ir=t}nr(){this.Ke=0,this.tr.clear(),this.Ge=1,this.Je=1,this.Qe={}}xi(t,i,n){return this.sr(t,i,n).width}Mi(t,i,n){const s=this.sr(t,i,n);return((s.actualBoundingBoxAscent||0)-(s.actualBoundingBoxDescent||0))/2}sr(t,i,n){const s=n||Gt,e=String(i).replace(s,"0");if(this.tr.has(e))return d(this.tr.get(e)).er;if(this.Ke===this.ir){const t=this.Qe[this.Je];delete this.Qe[this.Je],this.tr.delete(t),this.Je++,this.Ke--}t.save(),t.textBaseline="middle";const r=t.measureText(e);return t.restore(),0===r.width&&i.length||(this.tr.set(e,{er:r,rr:this.Ge}),this.Qe[this.Ge]=e,this.Ke++,this.Ge++),r}}class Qt{constructor(t){this.hr=null,this.k=null,this.lr="right",this.ar=t}_r(t,i,n){this.hr=t,this.k=i,this.lr=n}X(t){null!==this.k&&null!==this.hr&&this.hr.X(t,this.k,this.ar,this.lr)}}class ti{constructor(t,i,n){this.ur=t,this.ar=new Jt(50),this.cr=i,this.F=n,this.j=-1,this.Wt=new Qt(this.ar)}gt(){const t=this.F.dr(this.cr);if(null===t)return null;const i=t.vr(this.cr)?t.pr():this.cr.Dt();if(null===i)return null;const n=t.mr(i);if("overlay"===n)return null;const s=this.F.br();return s.P!==this.j&&(this.j=s.P,this.ar.nr()),this.Wt._r(this.ur.zi(),s,n),this.Wt}}class ii extends N{constructor(){super(...arguments),this.Et=null}J(t){this.Et=t}wr(t,i){var n;if(!(null===(n=this.Et)||void 0===n?void 0:n.yt))return null;const{st:s,et:e,gr:r}=this.Et;return i>=s-e-7&&i<=s+e+7?{Mr:this.Et,gr:r}:null}K({context:t,bitmapSize:i,horizontalPixelRatio:n,verticalPixelRatio:s}){if(null===this.Et)return;if(!1===this.Et.yt)return;const e=Math.round(this.Et.st*s);e<0||e>i.height||(t.lineCap="butt",t.strokeStyle=this.Et.O,t.lineWidth=Math.floor(this.Et.et*n),_(t,this.Et.Nt),u(t,e,0,i.width))}}class ni{constructor(t){this.Sr={st:0,O:"rgba(0, 0, 0, 0)",et:1,Nt:0,yt:!1},this.kr=new ii,this.ft=!0,this.Ls=t,this.Ns=t.$t(),this.kr.J(this.Sr)}bt(){this.ft=!0}gt(){return this.Ls.yt()?(this.ft&&(this.yr(),this.ft=!1),this.kr):null}}class si extends ni{constructor(t){super(t)}yr(){this.Sr.yt=!1;const t=this.Ls.Dt(),i=t.Cr().Cr;if(2!==i&&3!==i)return;const n=this.Ls.W();if(!n.baseLineVisible||!this.Ls.yt())return;const s=this.Ls.Ct();null!==s&&(this.Sr.yt=!0,this.Sr.st=t.Rt(s.Ot,s.Ot),this.Sr.O=n.baseLineColor,this.Sr.et=n.baseLineWidth,this.Sr.Nt=n.baseLineStyle)}}class ei extends N{constructor(){super(...arguments),this.Et=null}J(t){this.Et=t}$e(){return this.Et}K({context:t,horizontalPixelRatio:i,verticalPixelRatio:n}){const s=this.Et;if(null===s)return;const e=Math.max(1,Math.floor(i)),r=e%2/2,h=Math.round(s.Xe.x*i)+r,l=s.Xe.y*n;t.fillStyle=s.Tr,t.beginPath();const a=Math.max(2,1.5*s.Pr)*i;t.arc(h,l,a,0,2*Math.PI,!1),t.fill(),t.fillStyle=s.Rr,t.beginPath(),t.arc(h,l,s.ht*i,0,2*Math.PI,!1),t.fill(),t.lineWidth=e,t.strokeStyle=s.Dr,t.beginPath(),t.arc(h,l,s.ht*i+e/2,0,2*Math.PI,!1),t.stroke()}}const ri=[{Or:0,Br:.25,Vr:4,Ar:10,zr:.25,Er:0,Ir:.4,Lr:.8},{Or:.25,Br:.525,Vr:10,Ar:14,zr:0,Er:0,Ir:.8,Lr:0},{Or:.525,Br:1,Vr:14,Ar:14,zr:0,Er:0,Ir:0,Lr:0}];function hi(t,i,n,s){return function(t,i){if("transparent"===t)return t;const n=S(t),s=n[3];return\`rgba(\${n[0]}, \${n[1]}, \${n[2]}, \${i*s})\`}(t,n+(s-n)*i)}function li(t,i){const n=t%2600/2600;let s;for(const t of ri)if(n>=t.Or&&n<=t.Br){s=t;break}c(void 0!==s,"Last price animation internal logic error");const e=(n-s.Or)/(s.Br-s.Or);return{Rr:hi(i,e,s.zr,s.Er),Dr:hi(i,e,s.Ir,s.Lr),ht:(r=e,h=s.Vr,l=s.Ar,h+(l-h)*r)};var r,h,l}class ai{constructor(t){this.Wt=new ei,this.ft=!0,this.Nr=!0,this.Fr=performance.now(),this.Wr=this.Fr-1,this.jr=t}Hr(){this.Wr=this.Fr-1,this.bt()}$r(){if(this.bt(),2===this.jr.W().lastPriceAnimation){const t=performance.now(),i=this.Wr-t;if(i>0)return void(i<650&&(this.Wr+=2600));this.Fr=t,this.Wr=t+2600}}bt(){this.ft=!0}Ur(){this.Nr=!0}yt(){return 0!==this.jr.W().lastPriceAnimation}qr(){switch(this.jr.W().lastPriceAnimation){case 0:return!1;case 1:return!0;case 2:return performance.now()<=this.Wr}}gt(){return this.ft?(this.Mt(),this.ft=!1,this.Nr=!1):this.Nr&&(this.Yr(),this.Nr=!1),this.Wt}Mt(){this.Wt.J(null);const t=this.jr.$t().St(),i=t.Xs(),n=this.jr.Ct();if(null===i||null===n)return;const s=this.jr.Zr(!0);if(s.Xr||!i.Kr(s.ee))return;const e={x:t.zt(s.ee),y:this.jr.Dt().Rt(s._t,n.Ot)},r=s.O,h=this.jr.W().lineWidth,l=li(this.Gr(),r);this.Wt.J({Tr:r,Pr:h,Rr:l.Rr,Dr:l.Dr,ht:l.ht,Xe:e})}Yr(){const t=this.Wt.$e();if(null!==t){const i=li(this.Gr(),t.Tr);t.Rr=i.Rr,t.Dr=i.Dr,t.ht=i.ht}}Gr(){return this.qr()?performance.now()-this.Fr:2599}}function oi(t,i){return xt(Math.min(Math.max(t,12),30)*i)}function _i(t,i){switch(t){case"arrowDown":case"arrowUp":return oi(i,1);case"circle":return oi(i,.8);case"square":return oi(i,.7)}}function ui(t){return function(t){const i=Math.ceil(t);return i%2!=0?i-1:i}(oi(t,1))}function ci(t){return Math.max(oi(t,.1),3)}function di(t,i,n){return i?t:n?Math.ceil(t/2):0}function fi(t,i,n,s,e){const r=_i("square",n),h=(r-1)/2,l=t-h,a=i-h;return s>=l&&s<=l+r&&e>=a&&e<=a+r}function vi(t,i,n,s){const e=(_i("arrowUp",s)-1)/2*n.Jr,r=(xt(s/2)-1)/2*n.Jr;i.beginPath(),t?(i.moveTo(n.nt-e,n.st),i.lineTo(n.nt,n.st-e),i.lineTo(n.nt+e,n.st),i.lineTo(n.nt+r,n.st),i.lineTo(n.nt+r,n.st+e),i.lineTo(n.nt-r,n.st+e),i.lineTo(n.nt-r,n.st)):(i.moveTo(n.nt-e,n.st),i.lineTo(n.nt,n.st+e),i.lineTo(n.nt+e,n.st),i.lineTo(n.nt+r,n.st),i.lineTo(n.nt+r,n.st-e),i.lineTo(n.nt-r,n.st-e),i.lineTo(n.nt-r,n.st)),i.fill()}function pi(t,i,n,s,e,r){return fi(i,n,s,e,r)}class mi extends N{constructor(){super(...arguments),this.Et=null,this.ar=new Jt,this.j=-1,this.H="",this.Qr=""}J(t){this.Et=t}_r(t,i){this.j===t&&this.H===i||(this.j=t,this.H=i,this.Qr=E(t,i),this.ar.nr())}wr(t,i){if(null===this.Et||null===this.Et.tt)return null;for(let n=this.Et.tt.from;n<this.Et.tt.to;n++){const s=this.Et.it[n];if(wi(s,t,i))return{Mr:s.th,gr:s.gr}}return null}K({context:t,horizontalPixelRatio:i,verticalPixelRatio:n},s,e){if(null!==this.Et&&null!==this.Et.tt){t.textBaseline="middle",t.font=this.Qr;for(let s=this.Et.tt.from;s<this.Et.tt.to;s++){const e=this.Et.it[s];void 0!==e.Kt&&(e.Kt.Hi=this.ar.xi(t,e.Kt.ih),e.Kt.At=this.j,e.Kt.nt=e.nt-e.Kt.Hi/2),bi(e,t,i,n)}}}}function bi(t,i,n,s){i.fillStyle=t.O,void 0!==t.Kt&&function(t,i,n,s,e,r){t.save(),t.scale(e,r),t.fillText(i,n,s),t.restore()}(i,t.Kt.ih,t.Kt.nt,t.Kt.st,n,s),function(t,i,n){if(0===t.Ks)return;switch(t.nh){case"arrowDown":return void vi(!1,i,n,t.Ks);case"arrowUp":return void vi(!0,i,n,t.Ks);case"circle":return void function(t,i,n){const s=(_i("circle",n)-1)/2;t.beginPath(),t.arc(i.nt,i.st,s*i.Jr,0,2*Math.PI,!1),t.fill()}(i,n,t.Ks);case"square":return void function(t,i,n){const s=_i("square",n),e=(s-1)*i.Jr/2,r=i.nt-e,h=i.st-e;t.fillRect(r,h,s*i.Jr,s*i.Jr)}(i,n,t.Ks)}t.nh}(t,i,function(t,i,n){const s=Math.max(1,Math.floor(i))%2/2;return{nt:Math.round(t.nt*i)+s,st:t.st*n,Jr:i}}(t,n,s))}function wi(t,i,n){return!(void 0===t.Kt||!function(t,i,n,s,e,r){const h=s/2;return e>=t&&e<=t+n&&r>=i-h&&r<=i+h}(t.Kt.nt,t.Kt.st,t.Kt.Hi,t.Kt.At,i,n))||function(t,i,n){if(0===t.Ks)return!1;switch(t.nh){case"arrowDown":case"arrowUp":return pi(0,t.nt,t.st,t.Ks,i,n);case"circle":return function(t,i,n,s,e){const r=2+_i("circle",n)/2,h=t-s,l=i-e;return Math.sqrt(h*h+l*l)<=r}(t.nt,t.st,t.Ks,i,n);case"square":return fi(t.nt,t.st,t.Ks,i,n)}}(t,i,n)}function gi(t,i,n,s,e,r,h,l,a){const o=P(n)?n:n.Se,_=P(n)?n:n.Me,u=P(n)?n:n.xe,c=P(i.size)?Math.max(i.size,0):1,d=ui(l.le())*c,f=d/2;switch(t.Ks=d,i.position){case"inBar":return t.st=h.Rt(o,a),void(void 0!==t.Kt&&(t.Kt.st=t.st+f+r+.6*e));case"aboveBar":return t.st=h.Rt(_,a)-f-s.sh,void 0!==t.Kt&&(t.Kt.st=t.st-f-.6*e,s.sh+=1.2*e),void(s.sh+=d+r);case"belowBar":return t.st=h.Rt(u,a)+f+s.eh,void 0!==t.Kt&&(t.Kt.st=t.st+f+r+.6*e,s.eh+=1.2*e),void(s.eh+=d+r)}i.position}class Mi{constructor(t,i){this.ft=!0,this.rh=!0,this.hh=!0,this.ah=null,this.oh=null,this.Wt=new mi,this.jr=t,this.$i=i,this.Et={it:[],tt:null}}bt(t){this.ft=!0,this.hh=!0,"data"===t&&(this.rh=!0,this.oh=null)}gt(t){if(!this.jr.yt())return null;this.ft&&this._h();const i=this.$i.W().layout;return this.Wt._r(i.fontSize,i.fontFamily),this.Wt.J(this.Et),this.Wt}uh(){if(this.hh){if(this.jr.dh().length>0){const t=this.$i.St().le(),i=ci(t),n=1.5*ui(t)+2*i,s=this.fh();this.ah={above:di(n,s.aboveBar,s.inBar),below:di(n,s.belowBar,s.inBar)}}else this.ah=null;this.hh=!1}return this.ah}fh(){return null===this.oh&&(this.oh=this.jr.dh().reduce(((t,i)=>(t[i.position]||(t[i.position]=!0),t)),{inBar:!1,aboveBar:!1,belowBar:!1})),this.oh}_h(){const t=this.jr.Dt(),i=this.$i.St(),n=this.jr.dh();this.rh&&(this.Et.it=n.map((t=>({ot:t.time,nt:0,st:0,Ks:0,nh:t.shape,O:t.color,th:t.th,gr:t.id,Kt:void 0}))),this.rh=!1);const s=this.$i.W().layout;this.Et.tt=null;const e=i.Xs();if(null===e)return;const r=this.jr.Ct();if(null===r)return;if(0===this.Et.it.length)return;let h=NaN;const l=ci(i.le()),a={sh:l,eh:l};this.Et.tt=Vt(this.Et.it,e,!0);for(let e=this.Et.tt.from;e<this.Et.tt.to;e++){const o=n[e];o.time!==h&&(a.sh=l,a.eh=l,h=o.time);const _=this.Et.it[e];_.nt=i.zt(o.time),void 0!==o.text&&o.text.length>0&&(_.Kt={ih:o.text,nt:0,st:0,Hi:0,At:0});const u=this.jr.ph(o.time);null!==u&&gi(_,o,u,a,s.fontSize,l,t,i,r.Ot)}this.ft=!1}}class xi extends ni{constructor(t){super(t)}yr(){const t=this.Sr;t.yt=!1;const i=this.Ls.W();if(!i.priceLineVisible||!this.Ls.yt())return;const n=this.Ls.Zr(0===i.priceLineSource);n.Xr||(t.yt=!0,t.st=n.ki,t.O=this.Ls.mh(n.O),t.et=i.priceLineWidth,t.Nt=i.priceLineStyle)}}class Si extends J{constructor(t){super(),this.jt=t}Ei(t,i,n){t.yt=!1,i.yt=!1;const s=this.jt;if(!s.yt())return;const e=s.W(),r=e.lastValueVisible,h=""!==s.bh(),l=0===e.seriesLastValueMode,a=s.Zr(!1);if(a.Xr)return;r&&(t.Kt=this.wh(a,r,l),t.yt=0!==t.Kt.length),(h||l)&&(i.Kt=this.gh(a,r,h,l),i.yt=i.Kt.length>0);const o=s.mh(a.O),_=y(o);n.t=_.t,n.ki=a.ki,i.Bt=s.$t().Vt(a.ki/s.Dt().At()),t.Bt=o,t.O=_.i,i.O=_.i}gh(t,i,n,s){let e="";const r=this.jt.bh();return n&&0!==r.length&&(e+=\`\${r} \`),i&&s&&(e+=this.jt.Dt().Mh()?t.xh:t.Sh),e.trim()}wh(t,i,n){return i?n?this.jt.Dt().Mh()?t.Sh:t.xh:t.Kt:""}}function ki(t,i,n,s){const e=Number.isFinite(i),r=Number.isFinite(n);return e&&r?t(i,n):e||r?e?i:n:s}class yi{constructor(t,i){this.kh=t,this.yh=i}Ch(t){return null!==t&&(this.kh===t.kh&&this.yh===t.yh)}Th(){return new yi(this.kh,this.yh)}Ph(){return this.kh}Rh(){return this.yh}Dh(){return this.yh-this.kh}Ni(){return this.yh===this.kh||Number.isNaN(this.yh)||Number.isNaN(this.kh)}ts(t){return null===t?this:new yi(ki(Math.min,this.Ph(),t.Ph(),-1/0),ki(Math.max,this.Rh(),t.Rh(),1/0))}Oh(t){if(!P(t))return;if(0===this.yh-this.kh)return;const i=.5*(this.yh+this.kh);let n=this.yh-i,s=this.kh-i;n*=t,s*=t,this.yh=i+n,this.kh=i+s}Bh(t){P(t)&&(this.yh+=t,this.kh+=t)}Vh(){return{minValue:this.kh,maxValue:this.yh}}static Ah(t){return null===t?null:new yi(t.minValue,t.maxValue)}}class Ci{constructor(t,i){this.zh=t,this.Eh=i||null}Ih(){return this.zh}Lh(){return this.Eh}Vh(){return null===this.zh?null:{priceRange:this.zh.Vh(),margins:this.Eh||void 0}}static Ah(t){return null===t?null:new Ci(yi.Ah(t.priceRange),t.margins)}}class Ti extends ni{constructor(t,i){super(t),this.Nh=i}yr(){const t=this.Sr;t.yt=!1;const i=this.Nh.W();if(!this.Ls.yt()||!i.lineVisible)return;const n=this.Nh.Fh();null!==n&&(t.yt=!0,t.st=n,t.O=i.color,t.et=i.lineWidth,t.Nt=i.lineStyle,t.gr=this.Nh.W().id)}}class Pi extends J{constructor(t,i){super(),this.jr=t,this.Nh=i}Ei(t,i,n){t.yt=!1,i.yt=!1;const s=this.Nh.W(),e=s.axisLabelVisible,r=""!==s.title,h=this.jr;if(!e||!h.yt())return;const l=this.Nh.Fh();if(null===l)return;r&&(i.Kt=s.title,i.yt=!0),i.Bt=h.$t().Vt(l/h.Dt().At()),t.Kt=this.Wh(s.price),t.yt=!0;const a=y(s.axisLabelColor||s.color);n.t=a.t;const o=s.axisLabelTextColor||a.i;t.O=o,i.O=o,n.ki=l}Wh(t){const i=this.jr.Ct();return null===i?"":this.jr.Dt().Fi(t,i.Ot)}}class Ri{constructor(t,i){this.jr=t,this.cn=i,this.jh=new Ti(t,this),this.ur=new Pi(t,this),this.Hh=new ti(this.ur,t,t.$t())}$h(t){T(this.cn,t),this.bt(),this.jr.$t().Uh()}W(){return this.cn}qh(){return this.jh}Yh(){return this.Hh}Zh(){return this.ur}bt(){this.jh.bt(),this.ur.bt()}Fh(){const t=this.jr,i=t.Dt();if(t.$t().St().Ni()||i.Ni())return null;const n=t.Ct();return null===n?null:i.Rt(this.cn.price,n.Ot)}}class Di extends st{constructor(t){super(),this.$i=t}$t(){return this.$i}}const Oi={Bar:(t,i,n,s)=>{var e;const r=i.upColor,h=i.downColor,l=f(t(n,s)),a=v(l.Ot[0])<=v(l.Ot[3]);return{ce:null!==(e=l.O)&&void 0!==e?e:a?r:h}},Candlestick:(t,i,n,s)=>{var e,r,h;const l=i.upColor,a=i.downColor,o=i.borderUpColor,_=i.borderDownColor,u=i.wickUpColor,c=i.wickDownColor,d=f(t(n,s)),p=v(d.Ot[0])<=v(d.Ot[3]);return{ce:null!==(e=d.O)&&void 0!==e?e:p?l:a,Ne:null!==(r=d.Bt)&&void 0!==r?r:p?o:_,Le:null!==(h=d.Xh)&&void 0!==h?h:p?u:c}},Custom:(t,i,n,s)=>{var e;return{ce:null!==(e=f(t(n,s)).O)&&void 0!==e?e:i.color}},Area:(t,i,n,s)=>{var e,r,h,l;const a=f(t(n,s));return{ce:null!==(e=a.lt)&&void 0!==e?e:i.lineColor,lt:null!==(r=a.lt)&&void 0!==r?r:i.lineColor,Ps:null!==(h=a.Ps)&&void 0!==h?h:i.topColor,Rs:null!==(l=a.Rs)&&void 0!==l?l:i.bottomColor}},Baseline:(t,i,n,s)=>{var e,r,h,l,a,o;const _=f(t(n,s));return{ce:_.Ot[3]>=i.baseValue.price?i.topLineColor:i.bottomLineColor,Re:null!==(e=_.Re)&&void 0!==e?e:i.topLineColor,De:null!==(r=_.De)&&void 0!==r?r:i.bottomLineColor,ke:null!==(h=_.ke)&&void 0!==h?h:i.topFillColor1,ye:null!==(l=_.ye)&&void 0!==l?l:i.topFillColor2,Ce:null!==(a=_.Ce)&&void 0!==a?a:i.bottomFillColor1,Te:null!==(o=_.Te)&&void 0!==o?o:i.bottomFillColor2}},Line:(t,i,n,s)=>{var e,r;const h=f(t(n,s));return{ce:null!==(e=h.O)&&void 0!==e?e:i.color,lt:null!==(r=h.O)&&void 0!==r?r:i.color}},Histogram:(t,i,n,s)=>{var e;return{ce:null!==(e=f(t(n,s)).O)&&void 0!==e?e:i.color}}};class Bi{constructor(t){this.Kh=(t,i)=>void 0!==i?i.Ot:this.jr.zn().Gh(t),this.jr=t,this.Jh=Oi[t.Qh()]}$s(t,i){return this.Jh(this.Kh,this.jr.W(),t,i)}}var Vi;!function(t){t[t.NearestLeft=-1]="NearestLeft",t[t.None=0]="None",t[t.NearestRight=1]="NearestRight"}(Vi||(Vi={}));const Ai=30;class zi{constructor(){this.tl=[],this.il=new Map,this.nl=new Map}sl(){return this.Ks()>0?this.tl[this.tl.length-1]:null}el(){return this.Ks()>0?this.rl(0):null}An(){return this.Ks()>0?this.rl(this.tl.length-1):null}Ks(){return this.tl.length}Ni(){return 0===this.Ks()}Kr(t){return null!==this.hl(t,0)}Gh(t){return this.ll(t)}ll(t,i=0){const n=this.hl(t,i);return null===n?null:Object.assign(Object.assign({},this.al(n)),{ee:this.rl(n)})}ne(){return this.tl}ol(t,i,n){if(this.Ni())return null;let s=null;for(const e of n){s=Ei(s,this._l(t,i,e))}return s}J(t){this.nl.clear(),this.il.clear(),this.tl=t}rl(t){return this.tl[t].ee}al(t){return this.tl[t]}hl(t,i){const n=this.ul(t);if(null===n&&0!==i)switch(i){case-1:return this.cl(t);case 1:return this.dl(t);default:throw new TypeError("Unknown search mode")}return n}cl(t){let i=this.fl(t);return i>0&&(i-=1),i!==this.tl.length&&this.rl(i)<t?i:null}dl(t){const i=this.vl(t);return i!==this.tl.length&&t<this.rl(i)?i:null}ul(t){const i=this.fl(t);return i===this.tl.length||t<this.tl[i].ee?null:i}fl(t){return Rt(this.tl,t,((t,i)=>t.ee<i))}vl(t){return Dt(this.tl,t,((t,i)=>t.ee>i))}pl(t,i,n){let s=null;for(let e=t;e<i;e++){const t=this.tl[e].Ot[n];Number.isNaN(t)||(null===s?s={ml:t,bl:t}:(t<s.ml&&(s.ml=t),t>s.bl&&(s.bl=t)))}return s}_l(t,i,n){if(this.Ni())return null;let s=null;const e=f(this.el()),r=f(this.An()),h=Math.max(t,e),l=Math.min(i,r),a=Math.ceil(h/Ai)*Ai,o=Math.max(a,Math.floor(l/Ai)*Ai);{const t=this.fl(h),e=this.vl(Math.min(l,a,i));s=Ei(s,this.pl(t,e,n))}let _=this.il.get(n);void 0===_&&(_=new Map,this.il.set(n,_));for(let t=Math.max(a+1,h);t<o;t+=Ai){const i=Math.floor(t/Ai);let e=_.get(i);if(void 0===e){const t=this.fl(i*Ai),s=this.vl((i+1)*Ai-1);e=this.pl(t,s,n),_.set(i,e)}s=Ei(s,e)}{const t=this.fl(o),i=this.vl(l);s=Ei(s,this.pl(t,i,n))}return s}}function Ei(t,i){if(null===t)return i;if(null===i)return t;return{ml:Math.min(t.ml,i.ml),bl:Math.max(t.bl,i.bl)}}class Ii{constructor(t){this.wl=t}X(t,i,n){this.wl.draw(t)}gl(t,i,n){var s,e;null===(e=(s=this.wl).drawBackground)||void 0===e||e.call(s,t)}}class Li{constructor(t){this.tr=null,this.wn=t}gt(){var t;const i=this.wn.renderer();if(null===i)return null;if((null===(t=this.tr)||void 0===t?void 0:t.Ml)===i)return this.tr.xl;const n=new Ii(i);return this.tr={Ml:i,xl:n},n}Sl(){var t,i,n;return null!==(n=null===(i=(t=this.wn).zOrder)||void 0===i?void 0:i.call(t))&&void 0!==n?n:"normal"}}function Ni(t){var i,n,s,e,r;return{Kt:t.text(),ki:t.coordinate(),Si:null===(i=t.fixedCoordinate)||void 0===i?void 0:i.call(t),O:t.textColor(),t:t.backColor(),yt:null===(s=null===(n=t.visible)||void 0===n?void 0:n.call(t))||void 0===s||s,hi:null===(r=null===(e=t.tickVisible)||void 0===e?void 0:e.call(t))||void 0===r||r}}class Fi{constructor(t,i){this.Wt=new it,this.kl=t,this.yl=i}gt(){return this.Wt.J(Object.assign({Hi:this.yl.Hi()},Ni(this.kl))),this.Wt}}class Wi extends J{constructor(t,i){super(),this.kl=t,this.Ii=i}Ei(t,i,n){const s=Ni(this.kl);n.t=s.t,t.O=s.O;const e=2/12*this.Ii.P();n.wi=e,n.gi=e,n.ki=s.ki,n.Si=s.Si,t.Kt=s.Kt,t.yt=s.yt,t.hi=s.hi}}class ji{constructor(t,i){this.Cl=null,this.Tl=null,this.Pl=null,this.Rl=null,this.Dl=null,this.Ol=t,this.jr=i}Bl(){return this.Ol}On(){var t,i;null===(i=(t=this.Ol).updateAllViews)||void 0===i||i.call(t)}Pn(){var t,i,n,s;const e=null!==(n=null===(i=(t=this.Ol).paneViews)||void 0===i?void 0:i.call(t))&&void 0!==n?n:[];if((null===(s=this.Cl)||void 0===s?void 0:s.Ml)===e)return this.Cl.xl;const r=e.map((t=>new Li(t)));return this.Cl={Ml:e,xl:r},r}Qi(){var t,i,n,s;const e=null!==(n=null===(i=(t=this.Ol).timeAxisViews)||void 0===i?void 0:i.call(t))&&void 0!==n?n:[];if((null===(s=this.Tl)||void 0===s?void 0:s.Ml)===e)return this.Tl.xl;const r=this.jr.$t().St(),h=e.map((t=>new Fi(t,r)));return this.Tl={Ml:e,xl:h},h}Rn(){var t,i,n,s;const e=null!==(n=null===(i=(t=this.Ol).priceAxisViews)||void 0===i?void 0:i.call(t))&&void 0!==n?n:[];if((null===(s=this.Pl)||void 0===s?void 0:s.Ml)===e)return this.Pl.xl;const r=this.jr.Dt(),h=e.map((t=>new Wi(t,r)));return this.Pl={Ml:e,xl:h},h}Vl(){var t,i,n,s;const e=null!==(n=null===(i=(t=this.Ol).priceAxisPaneViews)||void 0===i?void 0:i.call(t))&&void 0!==n?n:[];if((null===(s=this.Rl)||void 0===s?void 0:s.Ml)===e)return this.Rl.xl;const r=e.map((t=>new Li(t)));return this.Rl={Ml:e,xl:r},r}Al(){var t,i,n,s;const e=null!==(n=null===(i=(t=this.Ol).timeAxisPaneViews)||void 0===i?void 0:i.call(t))&&void 0!==n?n:[];if((null===(s=this.Dl)||void 0===s?void 0:s.Ml)===e)return this.Dl.xl;const r=e.map((t=>new Li(t)));return this.Dl={Ml:e,xl:r},r}zl(t,i){var n,s,e;return null!==(e=null===(s=(n=this.Ol).autoscaleInfo)||void 0===s?void 0:s.call(n,t,i))&&void 0!==e?e:null}wr(t,i){var n,s,e;return null!==(e=null===(s=(n=this.Ol).hitTest)||void 0===s?void 0:s.call(n,t,i))&&void 0!==e?e:null}}function Hi(t,i,n,s){t.forEach((t=>{i(t).forEach((t=>{t.Sl()===n&&s.push(t)}))}))}function $i(t){return t.Pn()}function Ui(t){return t.Vl()}function qi(t){return t.Al()}class Yi extends Di{constructor(t,i,n,s,e){super(t),this.Et=new zi,this.jh=new xi(this),this.El=[],this.Il=new si(this),this.Ll=null,this.Nl=null,this.Fl=[],this.Wl=[],this.jl=null,this.Hl=[],this.cn=i,this.$l=n;const r=new Si(this);this.rn=[r],this.Hh=new ti(r,this,t),"Area"!==n&&"Line"!==n&&"Baseline"!==n||(this.Ll=new ai(this)),this.Ul(),this.ql(e)}S(){null!==this.jl&&clearTimeout(this.jl)}mh(t){return this.cn.priceLineColor||t}Zr(t){const i={Xr:!0},n=this.Dt();if(this.$t().St().Ni()||n.Ni()||this.Et.Ni())return i;const s=this.$t().St().Xs(),e=this.Ct();if(null===s||null===e)return i;let r,h;if(t){const t=this.Et.sl();if(null===t)return i;r=t,h=t.ee}else{const t=this.Et.ll(s.ui(),-1);if(null===t)return i;if(r=this.Et.Gh(t.ee),null===r)return i;h=t.ee}const l=r.Ot[3],a=this.Us().$s(h,{Ot:r}),o=n.Rt(l,e.Ot);return{Xr:!1,_t:l,Kt:n.Fi(l,e.Ot),xh:n.Yl(l),Sh:n.Zl(l,e.Ot),O:a.ce,ki:o,ee:h}}Us(){return null!==this.Nl||(this.Nl=new Bi(this)),this.Nl}W(){return this.cn}$h(t){const i=t.priceScaleId;void 0!==i&&i!==this.cn.priceScaleId&&this.$t().Xl(this,i),T(this.cn,t),void 0!==t.priceFormat&&(this.Ul(),this.$t().Kl()),this.$t().Gl(this),this.$t().Jl(),this.wn.bt("options")}J(t,i){this.Et.J(t),this.Ql(),this.wn.bt("data"),this.dn.bt("data"),null!==this.Ll&&(i&&i.ta?this.Ll.$r():0===t.length&&this.Ll.Hr());const n=this.$t().dr(this);this.$t().ia(n),this.$t().Gl(this),this.$t().Jl(),this.$t().Uh()}na(t){this.Fl=t,this.Ql();const i=this.$t().dr(this);this.dn.bt("data"),this.$t().ia(i),this.$t().Gl(this),this.$t().Jl(),this.$t().Uh()}sa(){return this.Fl}dh(){return this.Wl}ea(t){const i=new Ri(this,t);return this.El.push(i),this.$t().Gl(this),i}ra(t){const i=this.El.indexOf(t);-1!==i&&this.El.splice(i,1),this.$t().Gl(this)}Qh(){return this.$l}Ct(){const t=this.ha();return null===t?null:{Ot:t.Ot[3],la:t.ot}}ha(){const t=this.$t().St().Xs();if(null===t)return null;const i=t.Bs();return this.Et.ll(i,1)}zn(){return this.Et}ph(t){const i=this.Et.Gh(t);return null===i?null:"Bar"===this.$l||"Candlestick"===this.$l||"Custom"===this.$l?{ge:i.Ot[0],Me:i.Ot[1],xe:i.Ot[2],Se:i.Ot[3]}:i.Ot[3]}aa(t){const i=[];Hi(this.Hl,$i,"top",i);const n=this.Ll;return null!==n&&n.yt()?(null===this.jl&&n.qr()&&(this.jl=setTimeout((()=>{this.jl=null,this.$t().oa()}),0)),n.Ur(),i.unshift(n),i):i}Pn(){const t=[];this._a()||t.push(this.Il),t.push(this.wn,this.jh,this.dn);const i=this.El.map((t=>t.qh()));return t.push(...i),Hi(this.Hl,$i,"normal",t),t}ua(){return this.ca($i,"bottom")}da(t){return this.ca(Ui,t)}fa(t){return this.ca(qi,t)}va(t,i){return this.Hl.map((n=>n.wr(t,i))).filter((t=>null!==t))}Ji(t){return[this.Hh,...this.El.map((t=>t.Yh()))]}Rn(t,i){if(i!==this.Yi&&!this._a())return[];const n=[...this.rn];for(const t of this.El)n.push(t.Zh());return this.Hl.forEach((t=>{n.push(...t.Rn())})),n}Qi(){const t=[];return this.Hl.forEach((i=>{t.push(...i.Qi())})),t}zl(t,i){if(void 0!==this.cn.autoscaleInfoProvider){const n=this.cn.autoscaleInfoProvider((()=>{const n=this.pa(t,i);return null===n?null:n.Vh()}));return Ci.Ah(n)}return this.pa(t,i)}ma(){return this.cn.priceFormat.minMove}ba(){return this.wa}On(){var t;this.wn.bt(),this.dn.bt();for(const t of this.rn)t.bt();for(const t of this.El)t.bt();this.jh.bt(),this.Il.bt(),null===(t=this.Ll)||void 0===t||t.bt(),this.Hl.forEach((t=>t.On()))}Dt(){return f(super.Dt())}kt(t){if(!(("Line"===this.$l||"Area"===this.$l||"Baseline"===this.$l)&&this.cn.crosshairMarkerVisible))return null;const i=this.Et.Gh(t);if(null===i)return null;return{_t:i.Ot[3],ht:this.ga(),Bt:this.Ma(),Pt:this.xa(),Tt:this.Sa(t)}}bh(){return this.cn.title}yt(){return this.cn.visible}ka(t){this.Hl.push(new ji(t,this))}ya(t){this.Hl=this.Hl.filter((i=>i.Bl()!==t))}Ca(){if(this.wn instanceof qt!=!1)return t=>this.wn.We(t)}Ta(){if(this.wn instanceof qt!=!1)return t=>this.wn.je(t)}_a(){return!ht(this.Dt().Pa())}pa(t,i){if(!R(t)||!R(i)||this.Et.Ni())return null;const n="Line"===this.$l||"Area"===this.$l||"Baseline"===this.$l||"Histogram"===this.$l?[3]:[2,1],s=this.Et.ol(t,i,n);let e=null!==s?new yi(s.ml,s.bl):null;if("Histogram"===this.Qh()){const t=this.cn.base,i=new yi(t,t);e=null!==e?e.ts(i):i}let r=this.dn.uh();return this.Hl.forEach((n=>{const s=n.zl(t,i);if(null==s?void 0:s.priceRange){const t=new yi(s.priceRange.minValue,s.priceRange.maxValue);e=null!==e?e.ts(t):t}var h,l,a,o;(null==s?void 0:s.margins)&&(h=r,l=s.margins,r={above:Math.max(null!==(a=null==h?void 0:h.above)&&void 0!==a?a:0,l.above),below:Math.max(null!==(o=null==h?void 0:h.below)&&void 0!==o?o:0,l.below)})})),new Ci(e,r)}ga(){switch(this.$l){case"Line":case"Area":case"Baseline":return this.cn.crosshairMarkerRadius}return 0}Ma(){switch(this.$l){case"Line":case"Area":case"Baseline":{const t=this.cn.crosshairMarkerBorderColor;if(0!==t.length)return t}}return null}xa(){switch(this.$l){case"Line":case"Area":case"Baseline":return this.cn.crosshairMarkerBorderWidth}return 0}Sa(t){switch(this.$l){case"Line":case"Area":case"Baseline":{const t=this.cn.crosshairMarkerBackgroundColor;if(0!==t.length)return t}}return this.Us().$s(t).ce}Ul(){switch(this.cn.priceFormat.type){case"custom":this.wa={format:this.cn.priceFormat.formatter};break;case"volume":this.wa=new ct(this.cn.priceFormat.precision);break;case"percent":this.wa=new ut(this.cn.priceFormat.precision);break;default:{const t=Math.pow(10,this.cn.priceFormat.precision);this.wa=new _t(t,this.cn.priceFormat.minMove*t)}}null!==this.Yi&&this.Yi.Ra()}Ql(){const t=this.$t().St();if(!t.Da()||this.Et.Ni())return void(this.Wl=[]);const i=f(this.Et.el());this.Wl=this.Fl.map(((n,s)=>{const e=f(t.Oa(n.time,!0)),r=e<i?1:-1;return{time:f(this.Et.ll(e,r)).ee,position:n.position,shape:n.shape,color:n.color,id:n.id,th:s,text:n.text,size:n.size,originalTime:n.originalTime}}))}ql(t){switch(this.dn=new Mi(this,this.$t()),this.$l){case"Bar":this.wn=new Nt(this,this.$t());break;case"Candlestick":this.wn=new $t(this,this.$t());break;case"Line":this.wn=new Kt(this,this.$t());break;case"Custom":this.wn=new qt(this,this.$t(),d(t));break;case"Area":this.wn=new Et(this,this.$t());break;case"Baseline":this.wn=new jt(this,this.$t());break;case"Histogram":this.wn=new Xt(this,this.$t());break;default:throw Error("Unknown chart style assigned: "+this.$l)}}ca(t,i){const n=[];return Hi(this.Hl,t,i,n),n}}class Zi{constructor(t){this.cn=t}Ba(t,i,n){let s=t;if(0===this.cn.mode)return s;const e=n.vn(),r=e.Ct();if(null===r)return s;const h=e.Rt(t,r),l=n.Va().filter((t=>t instanceof Yi)).reduce(((t,s)=>{if(n.vr(s)||!s.yt())return t;const e=s.Dt(),r=s.zn();if(e.Ni()||!r.Kr(i))return t;const h=r.Gh(i);if(null===h)return t;const l=v(s.Ct());return t.concat([e.Rt(h.Ot[3],l.Ot)])}),[]);if(0===l.length)return s;l.sort(((t,i)=>Math.abs(t-h)-Math.abs(i-h)));const a=l[0];return s=e.pn(a,r),s}}class Xi extends N{constructor(){super(...arguments),this.Et=null}J(t){this.Et=t}K({context:t,bitmapSize:i,horizontalPixelRatio:n,verticalPixelRatio:s}){if(null===this.Et)return;const e=Math.max(1,Math.floor(n));t.lineWidth=e,function(t,i){t.save(),t.lineWidth%2&&t.translate(.5,.5),i(),t.restore()}(t,(()=>{const r=f(this.Et);if(r.Aa){t.strokeStyle=r.za,_(t,r.Ea),t.beginPath();for(const s of r.Ia){const r=Math.round(s.La*n);t.moveTo(r,-e),t.lineTo(r,i.height+e)}t.stroke()}if(r.Na){t.strokeStyle=r.Fa,_(t,r.Wa),t.beginPath();for(const n of r.ja){const r=Math.round(n.La*s);t.moveTo(-e,r),t.lineTo(i.width+e,r)}t.stroke()}}))}}class Ki{constructor(t){this.Wt=new Xi,this.ft=!0,this.tn=t}bt(){this.ft=!0}gt(){if(this.ft){const t=this.tn.$t().W().grid,i={Na:t.horzLines.visible,Aa:t.vertLines.visible,Fa:t.horzLines.color,za:t.vertLines.color,Wa:t.horzLines.style,Ea:t.vertLines.style,ja:this.tn.vn().Ha(),Ia:(this.tn.$t().St().Ha()||[]).map((t=>({La:t.coord})))};this.Wt.J(i),this.ft=!1}return this.Wt}}class Gi{constructor(t){this.wn=new Ki(t)}qh(){return this.wn}}const Ji={$a:4,Ua:1e-4};function Qi(t,i){const n=100*(t-i)/i;return i<0?-n:n}function tn(t,i){const n=Qi(t.Ph(),i),s=Qi(t.Rh(),i);return new yi(n,s)}function nn(t,i){const n=100*(t-i)/i+100;return i<0?-n:n}function sn(t,i){const n=nn(t.Ph(),i),s=nn(t.Rh(),i);return new yi(n,s)}function en(t,i){const n=Math.abs(t);if(n<1e-15)return 0;const s=Math.log10(n+i.Ua)+i.$a;return t<0?-s:s}function rn(t,i){const n=Math.abs(t);if(n<1e-15)return 0;const s=Math.pow(10,n-i.$a)-i.Ua;return t<0?-s:s}function hn(t,i){if(null===t)return null;const n=en(t.Ph(),i),s=en(t.Rh(),i);return new yi(n,s)}function ln(t,i){if(null===t)return null;const n=rn(t.Ph(),i),s=rn(t.Rh(),i);return new yi(n,s)}function an(t){if(null===t)return Ji;const i=Math.abs(t.Rh()-t.Ph());if(i>=1||i<1e-15)return Ji;const n=Math.ceil(Math.abs(Math.log10(i))),s=Ji.$a+n;return{$a:s,Ua:1/Math.pow(10,s)}}class on{constructor(t,i){if(this.qa=t,this.Ya=i,function(t){if(t<0)return!1;for(let i=t;i>1;i/=10)if(i%10!=0)return!1;return!0}(this.qa))this.Za=[2,2.5,2];else{this.Za=[];for(let t=this.qa;1!==t;){if(t%2==0)this.Za.push(2),t/=2;else{if(t%5!=0)throw new Error("unexpected base");this.Za.push(2,2.5),t/=5}if(this.Za.length>100)throw new Error("something wrong with base")}}}Xa(t,i,n){const s=0===this.qa?0:1/this.qa;let e=Math.pow(10,Math.max(0,Math.ceil(Math.log10(t-i)))),r=0,h=this.Ya[0];for(;;){const t=Mt(e,s,1e-14)&&e>s+1e-14,i=Mt(e,n*h,1e-14),l=Mt(e,1,1e-14);if(!(t&&i&&l))break;e/=h,h=this.Ya[++r%this.Ya.length]}if(e<=s+1e-14&&(e=s),e=Math.max(1,e),this.Za.length>0&&(l=e,a=1,o=1e-14,Math.abs(l-a)<o))for(r=0,h=this.Za[0];Mt(e,n*h,1e-14)&&e>s+1e-14;)e/=h,h=this.Za[++r%this.Za.length];var l,a,o;return e}}class _n{constructor(t,i,n,s){this.Ka=[],this.Ii=t,this.qa=i,this.Ga=n,this.Ja=s}Xa(t,i){if(t<i)throw new Error("high < low");const n=this.Ii.At(),s=(t-i)*this.Qa()/n,e=new on(this.qa,[2,2.5,2]),r=new on(this.qa,[2,2,2.5]),h=new on(this.qa,[2.5,2,2]),l=[];return l.push(e.Xa(t,i,s),r.Xa(t,i,s),h.Xa(t,i,s)),function(t){if(t.length<1)throw Error("array is empty");let i=t[0];for(let n=1;n<t.length;++n)t[n]<i&&(i=t[n]);return i}(l)}io(){const t=this.Ii,i=t.Ct();if(null===i)return void(this.Ka=[]);const n=t.At(),s=this.Ga(n-1,i),e=this.Ga(0,i),r=this.Ii.W().entireTextOnly?this.no()/2:0,h=r,l=n-1-r,a=Math.max(s,e),o=Math.min(s,e);if(a===o)return void(this.Ka=[]);let _=this.Xa(a,o),u=a%_;u+=u<0?_:0;const c=a>=o?1:-1;let d=null,f=0;for(let n=a-u;n>o;n-=_){const s=this.Ja(n,i,!0);null!==d&&Math.abs(s-d)<this.Qa()||(s<h||s>l||(f<this.Ka.length?(this.Ka[f].La=s,this.Ka[f].so=t.eo(n)):this.Ka.push({La:s,so:t.eo(n)}),f++,d=s,t.ro()&&(_=this.Xa(n*c,o))))}this.Ka.length=f}Ha(){return this.Ka}no(){return this.Ii.P()}Qa(){return Math.ceil(2.5*this.no())}}function un(t){return t.slice().sort(((t,i)=>f(t.Xi())-f(i.Xi())))}var cn;!function(t){t[t.Normal=0]="Normal",t[t.Logarithmic=1]="Logarithmic",t[t.Percentage=2]="Percentage",t[t.IndexedTo100=3]="IndexedTo100"}(cn||(cn={}));const dn=new ut,fn=new _t(100,1);class vn{constructor(t,i,n,s){this.ho=0,this.lo=null,this.zh=null,this.ao=null,this.oo={_o:!1,uo:null},this.co=0,this.do=0,this.fo=new C,this.vo=new C,this.po=[],this.mo=null,this.bo=null,this.wo=null,this.Mo=null,this.wa=fn,this.xo=an(null),this.So=t,this.cn=i,this.ko=n,this.yo=s,this.Co=new _n(this,100,this.To.bind(this),this.Po.bind(this))}Pa(){return this.So}W(){return this.cn}$h(t){if(T(this.cn,t),this.Ra(),void 0!==t.mode&&this.Ro({Cr:t.mode}),void 0!==t.scaleMargins){const i=d(t.scaleMargins.top),n=d(t.scaleMargins.bottom);if(i<0||i>1)throw new Error(\`Invalid top margin - expect value between 0 and 1, given=\${i}\`);if(n<0||n>1)throw new Error(\`Invalid bottom margin - expect value between 0 and 1, given=\${n}\`);if(i+n>1)throw new Error(\`Invalid margins - sum of margins must be less than 1, given=\${i+n}\`);this.Do(),this.bo=null}}Oo(){return this.cn.autoScale}ro(){return 1===this.cn.mode}Mh(){return 2===this.cn.mode}Bo(){return 3===this.cn.mode}Cr(){return{Wn:this.cn.autoScale,Vo:this.cn.invertScale,Cr:this.cn.mode}}Ro(t){const i=this.Cr();let n=null;void 0!==t.Wn&&(this.cn.autoScale=t.Wn),void 0!==t.Cr&&(this.cn.mode=t.Cr,2!==t.Cr&&3!==t.Cr||(this.cn.autoScale=!0),this.oo._o=!1),1===i.Cr&&t.Cr!==i.Cr&&(!function(t,i){if(null===t)return!1;const n=rn(t.Ph(),i),s=rn(t.Rh(),i);return isFinite(n)&&isFinite(s)}(this.zh,this.xo)?this.cn.autoScale=!0:(n=ln(this.zh,this.xo),null!==n&&this.Ao(n))),1===t.Cr&&t.Cr!==i.Cr&&(n=hn(this.zh,this.xo),null!==n&&this.Ao(n));const s=i.Cr!==this.cn.mode;s&&(2===i.Cr||this.Mh())&&this.Ra(),s&&(3===i.Cr||this.Bo())&&this.Ra(),void 0!==t.Vo&&i.Vo!==t.Vo&&(this.cn.invertScale=t.Vo,this.zo()),this.vo.m(i,this.Cr())}Eo(){return this.vo}P(){return this.ko.fontSize}At(){return this.ho}Io(t){this.ho!==t&&(this.ho=t,this.Do(),this.bo=null)}Lo(){if(this.lo)return this.lo;const t=this.At()-this.No()-this.Fo();return this.lo=t,t}Ih(){return this.Wo(),this.zh}Ao(t,i){const n=this.zh;(i||null===n&&null!==t||null!==n&&!n.Ch(t))&&(this.bo=null,this.zh=t)}Ni(){return this.Wo(),0===this.ho||!this.zh||this.zh.Ni()}jo(t){return this.Vo()?t:this.At()-1-t}Rt(t,i){return this.Mh()?t=Qi(t,i):this.Bo()&&(t=nn(t,i)),this.Po(t,i)}te(t,i,n){this.Wo();const s=this.Fo(),e=f(this.Ih()),r=e.Ph(),h=e.Rh(),l=this.Lo()-1,a=this.Vo(),o=l/(h-r),_=void 0===n?0:n.from,u=void 0===n?t.length:n.to,c=this.Ho();for(let n=_;n<u;n++){const e=t[n],h=e._t;if(isNaN(h))continue;let l=h;null!==c&&(l=c(e._t,i));const _=s+o*(l-r),u=a?_:this.ho-1-_;e.st=u}}be(t,i,n){this.Wo();const s=this.Fo(),e=f(this.Ih()),r=e.Ph(),h=e.Rh(),l=this.Lo()-1,a=this.Vo(),o=l/(h-r),_=void 0===n?0:n.from,u=void 0===n?t.length:n.to,c=this.Ho();for(let n=_;n<u;n++){const e=t[n];let h=e.ge,l=e.Me,_=e.xe,u=e.Se;null!==c&&(h=c(e.ge,i),l=c(e.Me,i),_=c(e.xe,i),u=c(e.Se,i));let d=s+o*(h-r),f=a?d:this.ho-1-d;e.pe=f,d=s+o*(l-r),f=a?d:this.ho-1-d,e.de=f,d=s+o*(_-r),f=a?d:this.ho-1-d,e.fe=f,d=s+o*(u-r),f=a?d:this.ho-1-d,e.me=f}}pn(t,i){const n=this.To(t,i);return this.$o(n,i)}$o(t,i){let n=t;return this.Mh()?n=function(t,i){return i<0&&(t=-t),t/100*i+i}(n,i):this.Bo()&&(n=function(t,i){return t-=100,i<0&&(t=-t),t/100*i+i}(n,i)),n}Va(){return this.po}Uo(){if(this.mo)return this.mo;let t=[];for(let i=0;i<this.po.length;i++){const n=this.po[i];null===n.Xi()&&n.Ki(i+1),t.push(n)}return t=un(t),this.mo=t,this.mo}qo(t){-1===this.po.indexOf(t)&&(this.po.push(t),this.Ra(),this.Yo())}Zo(t){const i=this.po.indexOf(t);if(-1===i)throw new Error("source is not attached to scale");this.po.splice(i,1),0===this.po.length&&(this.Ro({Wn:!0}),this.Ao(null)),this.Ra(),this.Yo()}Ct(){let t=null;for(const i of this.po){const n=i.Ct();null!==n&&((null===t||n.la<t.la)&&(t=n))}return null===t?null:t.Ot}Vo(){return this.cn.invertScale}Ha(){const t=null===this.Ct();if(null!==this.bo&&(t||this.bo.Xo===t))return this.bo.Ha;this.Co.io();const i=this.Co.Ha();return this.bo={Ha:i,Xo:t},this.fo.m(),i}Ko(){return this.fo}Go(t){this.Mh()||this.Bo()||null===this.wo&&null===this.ao&&(this.Ni()||(this.wo=this.ho-t,this.ao=f(this.Ih()).Th()))}Jo(t){if(this.Mh()||this.Bo())return;if(null===this.wo)return;this.Ro({Wn:!1}),(t=this.ho-t)<0&&(t=0);let i=(this.wo+.2*(this.ho-1))/(t+.2*(this.ho-1));const n=f(this.ao).Th();i=Math.max(i,.1),n.Oh(i),this.Ao(n)}Qo(){this.Mh()||this.Bo()||(this.wo=null,this.ao=null)}t_(t){this.Oo()||null===this.Mo&&null===this.ao&&(this.Ni()||(this.Mo=t,this.ao=f(this.Ih()).Th()))}i_(t){if(this.Oo())return;if(null===this.Mo)return;const i=f(this.Ih()).Dh()/(this.Lo()-1);let n=t-this.Mo;this.Vo()&&(n*=-1);const s=n*i,e=f(this.ao).Th();e.Bh(s),this.Ao(e,!0),this.bo=null}n_(){this.Oo()||null!==this.Mo&&(this.Mo=null,this.ao=null)}ba(){return this.wa||this.Ra(),this.wa}Fi(t,i){switch(this.cn.mode){case 2:return this.s_(Qi(t,i));case 3:return this.ba().format(nn(t,i));default:return this.Wh(t)}}eo(t){switch(this.cn.mode){case 2:return this.s_(t);case 3:return this.ba().format(t);default:return this.Wh(t)}}Yl(t){return this.Wh(t,f(this.e_()).ba())}Zl(t,i){return t=Qi(t,i),this.s_(t,dn)}r_(){return this.po}h_(t){this.oo={uo:t,_o:!1}}On(){this.po.forEach((t=>t.On()))}Ra(){this.bo=null;const t=this.e_();let i=100;null!==t&&(i=Math.round(1/t.ma())),this.wa=fn,this.Mh()?(this.wa=dn,i=100):this.Bo()?(this.wa=new _t(100,1),i=100):null!==t&&(this.wa=t.ba()),this.Co=new _n(this,i,this.To.bind(this),this.Po.bind(this)),this.Co.io()}Yo(){this.mo=null}e_(){return this.po[0]||null}No(){return this.Vo()?this.cn.scaleMargins.bottom*this.At()+this.do:this.cn.scaleMargins.top*this.At()+this.co}Fo(){return this.Vo()?this.cn.scaleMargins.top*this.At()+this.co:this.cn.scaleMargins.bottom*this.At()+this.do}Wo(){this.oo._o||(this.oo._o=!0,this.l_())}Do(){this.lo=null}Po(t,i){if(this.Wo(),this.Ni())return 0;t=this.ro()&&t?en(t,this.xo):t;const n=f(this.Ih()),s=this.Fo()+(this.Lo()-1)*(t-n.Ph())/n.Dh();return this.jo(s)}To(t,i){if(this.Wo(),this.Ni())return 0;const n=this.jo(t),s=f(this.Ih()),e=s.Ph()+s.Dh()*((n-this.Fo())/(this.Lo()-1));return this.ro()?rn(e,this.xo):e}zo(){this.bo=null,this.Co.io()}l_(){const t=this.oo.uo;if(null===t)return;let i=null;const n=this.r_();let s=0,e=0;for(const r of n){if(!r.yt())continue;const n=r.Ct();if(null===n)continue;const h=r.zl(t.Bs(),t.ui());let l=h&&h.Ih();if(null!==l){switch(this.cn.mode){case 1:l=hn(l,this.xo);break;case 2:l=tn(l,n.Ot);break;case 3:l=sn(l,n.Ot)}if(i=null===i?l:i.ts(f(l)),null!==h){const t=h.Lh();null!==t&&(s=Math.max(s,t.above),e=Math.max(e,t.below))}}}if(s===this.co&&e===this.do||(this.co=s,this.do=e,this.bo=null,this.Do()),null!==i){if(i.Ph()===i.Rh()){const t=this.e_(),n=5*(null===t||this.Mh()||this.Bo()?1:t.ma());this.ro()&&(i=ln(i,this.xo)),i=new yi(i.Ph()-n,i.Rh()+n),this.ro()&&(i=hn(i,this.xo))}if(this.ro()){const t=ln(i,this.xo),n=an(t);if(r=n,h=this.xo,r.$a!==h.$a||r.Ua!==h.Ua){const s=null!==this.ao?ln(this.ao,this.xo):null;this.xo=n,i=hn(t,n),null!==s&&(this.ao=hn(s,n))}}this.Ao(i)}else null===this.zh&&(this.Ao(new yi(-.5,.5)),this.xo=an(null));var r,h;this.oo._o=!0}Ho(){return this.Mh()?Qi:this.Bo()?nn:this.ro()?t=>en(t,this.xo):null}a_(t,i,n){return void 0===i?(void 0===n&&(n=this.ba()),n.format(t)):i(t)}Wh(t,i){return this.a_(t,this.yo.priceFormatter,i)}s_(t,i){return this.a_(t,this.yo.percentageFormatter,i)}}class pn{constructor(t,i){this.po=[],this.o_=new Map,this.ho=0,this.__=0,this.u_=1e3,this.mo=null,this.c_=new C,this.yl=t,this.$i=i,this.d_=new Gi(this);const n=i.W();this.f_=this.v_("left",n.leftPriceScale),this.p_=this.v_("right",n.rightPriceScale),this.f_.Eo().l(this.m_.bind(this,this.f_),this),this.p_.Eo().l(this.m_.bind(this,this.p_),this),this.b_(n)}b_(t){if(t.leftPriceScale&&this.f_.$h(t.leftPriceScale),t.rightPriceScale&&this.p_.$h(t.rightPriceScale),t.localization&&(this.f_.Ra(),this.p_.Ra()),t.overlayPriceScales){const i=Array.from(this.o_.values());for(const n of i){const i=f(n[0].Dt());i.$h(t.overlayPriceScales),t.localization&&i.Ra()}}}w_(t){switch(t){case"left":return this.f_;case"right":return this.p_}return this.o_.has(t)?d(this.o_.get(t))[0].Dt():null}S(){this.$t().g_().p(this),this.f_.Eo().p(this),this.p_.Eo().p(this),this.po.forEach((t=>{t.S&&t.S()})),this.c_.m()}M_(){return this.u_}x_(t){this.u_=t}$t(){return this.$i}Hi(){return this.__}At(){return this.ho}S_(t){this.__=t,this.k_()}Io(t){this.ho=t,this.f_.Io(t),this.p_.Io(t),this.po.forEach((i=>{if(this.vr(i)){const n=i.Dt();null!==n&&n.Io(t)}})),this.k_()}Va(){return this.po}vr(t){const i=t.Dt();return null===i||this.f_!==i&&this.p_!==i}qo(t,i,n){const s=void 0!==n?n:this.C_().y_+1;this.T_(t,i,s)}Zo(t){const i=this.po.indexOf(t);c(-1!==i,"removeDataSource: invalid data source"),this.po.splice(i,1);const n=f(t.Dt()).Pa();if(this.o_.has(n)){const i=d(this.o_.get(n)),s=i.indexOf(t);-1!==s&&(i.splice(s,1),0===i.length&&this.o_.delete(n))}const s=t.Dt();s&&s.Va().indexOf(t)>=0&&s.Zo(t),null!==s&&(s.Yo(),this.P_(s)),this.mo=null}mr(t){return t===this.f_?"left":t===this.p_?"right":"overlay"}R_(){return this.f_}D_(){return this.p_}O_(t,i){t.Go(i)}B_(t,i){t.Jo(i),this.k_()}V_(t){t.Qo()}A_(t,i){t.t_(i)}z_(t,i){t.i_(i),this.k_()}E_(t){t.n_()}k_(){this.po.forEach((t=>{t.On()}))}vn(){let t=null;return this.$i.W().rightPriceScale.visible&&0!==this.p_.Va().length?t=this.p_:this.$i.W().leftPriceScale.visible&&0!==this.f_.Va().length?t=this.f_:0!==this.po.length&&(t=this.po[0].Dt()),null===t&&(t=this.p_),t}pr(){let t=null;return this.$i.W().rightPriceScale.visible?t=this.p_:this.$i.W().leftPriceScale.visible&&(t=this.f_),t}P_(t){null!==t&&t.Oo()&&this.I_(t)}L_(t){const i=this.yl.Xs();t.Ro({Wn:!0}),null!==i&&t.h_(i),this.k_()}N_(){this.I_(this.f_),this.I_(this.p_)}F_(){this.P_(this.f_),this.P_(this.p_),this.po.forEach((t=>{this.vr(t)&&this.P_(t.Dt())})),this.k_(),this.$i.Uh()}Uo(){return null===this.mo&&(this.mo=un(this.po)),this.mo}W_(){return this.c_}j_(){return this.d_}I_(t){const i=t.r_();if(i&&i.length>0&&!this.yl.Ni()){const i=this.yl.Xs();null!==i&&t.h_(i)}t.On()}C_(){const t=this.Uo();if(0===t.length)return{H_:0,y_:0};let i=0,n=0;for(let s=0;s<t.length;s++){const e=t[s].Xi();null!==e&&(e<i&&(i=e),e>n&&(n=e))}return{H_:i,y_:n}}T_(t,i,n){let s=this.w_(i);if(null===s&&(s=this.v_(i,this.$i.W().overlayPriceScales)),this.po.push(t),!ht(i)){const n=this.o_.get(i)||[];n.push(t),this.o_.set(i,n)}s.qo(t),t.Gi(s),t.Ki(n),this.P_(s),this.mo=null}m_(t,i,n){i.Cr!==n.Cr&&this.I_(t)}v_(t,i){const n=Object.assign({visible:!0,autoScale:!0},B(i)),s=new vn(t,n,this.$i.W().layout,this.$i.W().localization);return s.Io(this.At()),s}}class mn{constructor(t,i,n=50){this.Ke=0,this.Ge=1,this.Je=1,this.tr=new Map,this.Qe=new Map,this.U_=t,this.q_=i,this.ir=n}Y_(t){const i=t.time,n=this.q_.cacheKey(i),s=this.tr.get(n);if(void 0!==s)return s.Z_;if(this.Ke===this.ir){const t=this.Qe.get(this.Je);this.Qe.delete(this.Je),this.tr.delete(d(t)),this.Je++,this.Ke--}const e=this.U_(t);return this.tr.set(n,{Z_:e,rr:this.Ge}),this.Qe.set(this.Ge,n),this.Ke++,this.Ge++,e}}class bn{constructor(t,i){c(t<=i,"right should be >= left"),this.X_=t,this.K_=i}Bs(){return this.X_}ui(){return this.K_}G_(){return this.K_-this.X_+1}Kr(t){return this.X_<=t&&t<=this.K_}Ch(t){return this.X_===t.Bs()&&this.K_===t.ui()}}function wn(t,i){return null===t||null===i?t===i:t.Ch(i)}class gn{constructor(){this.J_=new Map,this.tr=null,this.Q_=!1}tu(t){this.Q_=t,this.tr=null}iu(t,i){this.nu(i),this.tr=null;for(let n=i;n<t.length;++n){const i=t[n];let s=this.J_.get(i.timeWeight);void 0===s&&(s=[],this.J_.set(i.timeWeight,s)),s.push({index:n,time:i.time,weight:i.timeWeight,originalTime:i.originalTime})}}su(t,i){const n=Math.ceil(i/t);return null!==this.tr&&this.tr.eu===n||(this.tr={Ha:this.ru(n),eu:n}),this.tr.Ha}nu(t){if(0===t)return void this.J_.clear();const i=[];this.J_.forEach(((n,s)=>{t<=n[0].index?i.push(s):n.splice(Rt(n,t,(i=>i.index<t)),1/0)}));for(const t of i)this.J_.delete(t)}ru(t){let i=[];for(const n of Array.from(this.J_.keys()).sort(((t,i)=>i-t))){if(!this.J_.get(n))continue;const s=i;i=[];const e=s.length;let r=0;const h=d(this.J_.get(n)),l=h.length;let a=1/0,o=-1/0;for(let n=0;n<l;n++){const l=h[n],_=l.index;for(;r<e;){const t=s[r],n=t.index;if(!(n<_)){a=n;break}r++,i.push(t),o=n,a=1/0}if(a-_>=t&&_-o>=t)i.push(l),o=_;else if(this.Q_)return s}for(;r<e;r++)i.push(s[r])}return i}}class Mn{constructor(t){this.hu=t}lu(){return null===this.hu?null:new bn(Math.floor(this.hu.Bs()),Math.ceil(this.hu.ui()))}au(){return this.hu}static ou(){return new Mn(null)}}function xn(t,i){return t.weight>i.weight?t:i}class Sn{constructor(t,i,n,s){this.__=0,this._u=null,this.uu=[],this.Mo=null,this.wo=null,this.cu=new gn,this.du=new Map,this.fu=Mn.ou(),this.vu=!0,this.pu=new C,this.mu=new C,this.bu=new C,this.wu=null,this.gu=null,this.Mu=[],this.cn=i,this.yo=n,this.xu=i.rightOffset,this.Su=i.barSpacing,this.$i=t,this.q_=s,this.ku(),this.cu.tu(i.uniformDistribution)}W(){return this.cn}yu(t){T(this.yo,t),this.Cu(),this.ku()}$h(t,i){var n;T(this.cn,t),this.cn.fixLeftEdge&&this.Tu(),this.cn.fixRightEdge&&this.Pu(),void 0!==t.barSpacing&&this.$i.Gn(t.barSpacing),void 0!==t.rightOffset&&this.$i.Jn(t.rightOffset),void 0!==t.minBarSpacing&&this.$i.Gn(null!==(n=t.barSpacing)&&void 0!==n?n:this.Su),this.Cu(),this.ku(),this.bu.m()}mn(t){var i,n;return null!==(n=null===(i=this.uu[t])||void 0===i?void 0:i.time)&&void 0!==n?n:null}Ui(t){var i;return null!==(i=this.uu[t])&&void 0!==i?i:null}Oa(t,i){if(this.uu.length<1)return null;if(this.q_.key(t)>this.q_.key(this.uu[this.uu.length-1].time))return i?this.uu.length-1:null;const n=Rt(this.uu,this.q_.key(t),((t,i)=>this.q_.key(t.time)<i));return this.q_.key(t)<this.q_.key(this.uu[n].time)?i?n:null:n}Ni(){return 0===this.__||0===this.uu.length||null===this._u}Da(){return this.uu.length>0}Xs(){return this.Ru(),this.fu.lu()}Du(){return this.Ru(),this.fu.au()}Ou(){const t=this.Xs();if(null===t)return null;const i={from:t.Bs(),to:t.ui()};return this.Bu(i)}Bu(t){const i=Math.round(t.from),n=Math.round(t.to),s=f(this.Vu()),e=f(this.Au());return{from:f(this.Ui(Math.max(s,i))),to:f(this.Ui(Math.min(e,n)))}}zu(t){return{from:f(this.Oa(t.from,!0)),to:f(this.Oa(t.to,!0))}}Hi(){return this.__}S_(t){if(!isFinite(t)||t<=0)return;if(this.__===t)return;const i=this.Du(),n=this.__;if(this.__=t,this.vu=!0,this.cn.lockVisibleTimeRangeOnResize&&0!==n){const i=this.Su*t/n;this.Su=i}if(this.cn.fixLeftEdge&&null!==i&&i.Bs()<=0){const i=n-t;this.xu-=Math.round(i/this.Su)+1,this.vu=!0}this.Eu(),this.Iu()}zt(t){if(this.Ni()||!R(t))return 0;const i=this.Lu()+this.xu-t;return this.__-(i+.5)*this.Su-1}Qs(t,i){const n=this.Lu(),s=void 0===i?0:i.from,e=void 0===i?t.length:i.to;for(let i=s;i<e;i++){const s=t[i].ot,e=n+this.xu-s,r=this.__-(e+.5)*this.Su-1;t[i].nt=r}}Nu(t){return Math.ceil(this.Fu(t))}Jn(t){this.vu=!0,this.xu=t,this.Iu(),this.$i.Wu(),this.$i.Uh()}le(){return this.Su}Gn(t){this.ju(t),this.Iu(),this.$i.Wu(),this.$i.Uh()}Hu(){return this.xu}Ha(){if(this.Ni())return null;if(null!==this.gu)return this.gu;const t=this.Su,i=5*(this.$i.W().layout.fontSize+4)/8*(this.cn.tickMarkMaxCharacterLength||8),n=Math.round(i/t),s=f(this.Xs()),e=Math.max(s.Bs(),s.Bs()-n),r=Math.max(s.ui(),s.ui()-n),h=this.cu.su(t,i),l=this.Vu()+n,a=this.Au()-n,o=this.$u(),_=this.cn.fixLeftEdge||o,u=this.cn.fixRightEdge||o;let c=0;for(const t of h){if(!(e<=t.index&&t.index<=r))continue;let n;c<this.Mu.length?(n=this.Mu[c],n.coord=this.zt(t.index),n.label=this.Uu(t),n.weight=t.weight):(n={needAlignCoordinate:!1,coord:this.zt(t.index),label:this.Uu(t),weight:t.weight},this.Mu.push(n)),this.Su>i/2&&!o?n.needAlignCoordinate=!1:n.needAlignCoordinate=_&&t.index<=l||u&&t.index>=a,c++}return this.Mu.length=c,this.gu=this.Mu,this.Mu}qu(){this.vu=!0,this.Gn(this.cn.barSpacing),this.Jn(this.cn.rightOffset)}Yu(t){this.vu=!0,this._u=t,this.Iu(),this.Tu()}Zu(t,i){const n=this.Fu(t),s=this.le(),e=s+i*(s/10);this.Gn(e),this.cn.rightBarStaysOnScroll||this.Jn(this.Hu()+(n-this.Fu(t)))}Go(t){this.Mo&&this.n_(),null===this.wo&&null===this.wu&&(this.Ni()||(this.wo=t,this.Xu()))}Jo(t){if(null===this.wu)return;const i=gt(this.__-t,0,this.__),n=gt(this.__-f(this.wo),0,this.__);0!==i&&0!==n&&this.Gn(this.wu.le*i/n)}Qo(){null!==this.wo&&(this.wo=null,this.Ku())}t_(t){null===this.Mo&&null===this.wu&&(this.Ni()||(this.Mo=t,this.Xu()))}i_(t){if(null===this.Mo)return;const i=(this.Mo-t)/this.le();this.xu=f(this.wu).Hu+i,this.vu=!0,this.Iu()}n_(){null!==this.Mo&&(this.Mo=null,this.Ku())}Gu(){this.Ju(this.cn.rightOffset)}Ju(t,i=400){if(!isFinite(t))throw new RangeError("offset is required and must be finite number");if(!isFinite(i)||i<=0)throw new RangeError("animationDuration (optional) must be finite positive number");const n=this.xu,s=performance.now();this.$i.Zn({Qu:t=>(t-s)/i>=1,tc:e=>{const r=(e-s)/i;return r>=1?t:n+(t-n)*r}})}bt(t,i){this.vu=!0,this.uu=t,this.cu.iu(t,i),this.Iu()}nc(){return this.pu}sc(){return this.mu}ec(){return this.bu}Lu(){return this._u||0}rc(t){const i=t.G_();this.ju(this.__/i),this.xu=t.ui()-this.Lu(),this.Iu(),this.vu=!0,this.$i.Wu(),this.$i.Uh()}hc(){const t=this.Vu(),i=this.Au();null!==t&&null!==i&&this.rc(new bn(t,i+this.cn.rightOffset))}lc(t){const i=new bn(t.from,t.to);this.rc(i)}qi(t){return void 0!==this.yo.timeFormatter?this.yo.timeFormatter(t.originalTime):this.q_.formatHorzItem(t.time)}$u(){const{handleScroll:t,handleScale:i}=this.$i.W();return!(t.horzTouchDrag||t.mouseWheel||t.pressedMouseMove||t.vertTouchDrag||i.axisDoubleClickReset.time||i.axisPressedMouseMove.time||i.mouseWheel||i.pinch)}Vu(){return 0===this.uu.length?null:0}Au(){return 0===this.uu.length?null:this.uu.length-1}ac(t){return(this.__-1-t)/this.Su}Fu(t){const i=this.ac(t),n=this.Lu()+this.xu-i;return Math.round(1e6*n)/1e6}ju(t){const i=this.Su;this.Su=t,this.Eu(),i!==this.Su&&(this.vu=!0,this.oc())}Ru(){if(!this.vu)return;if(this.vu=!1,this.Ni())return void this._c(Mn.ou());const t=this.Lu(),i=this.__/this.Su,n=this.xu+t,s=new bn(n-i+1,n);this._c(new Mn(s))}Eu(){const t=this.uc();if(this.Su<t&&(this.Su=t,this.vu=!0),0!==this.__){const t=.5*this.__;this.Su>t&&(this.Su=t,this.vu=!0)}}uc(){return this.cn.fixLeftEdge&&this.cn.fixRightEdge&&0!==this.uu.length?this.__/this.uu.length:this.cn.minBarSpacing}Iu(){const t=this.cc();null!==t&&this.xu<t&&(this.xu=t,this.vu=!0);const i=this.dc();this.xu>i&&(this.xu=i,this.vu=!0)}cc(){const t=this.Vu(),i=this._u;if(null===t||null===i)return null;return t-i-1+(this.cn.fixLeftEdge?this.__/this.Su:Math.min(2,this.uu.length))}dc(){return this.cn.fixRightEdge?0:this.__/this.Su-Math.min(2,this.uu.length)}Xu(){this.wu={le:this.le(),Hu:this.Hu()}}Ku(){this.wu=null}Uu(t){let i=this.du.get(t.weight);return void 0===i&&(i=new mn((t=>this.fc(t)),this.q_),this.du.set(t.weight,i)),i.Y_(t)}fc(t){return this.q_.formatTickmark(t,this.yo)}_c(t){const i=this.fu;this.fu=t,wn(i.lu(),this.fu.lu())||this.pu.m(),wn(i.au(),this.fu.au())||this.mu.m(),this.oc()}oc(){this.gu=null}Cu(){this.oc(),this.du.clear()}ku(){this.q_.updateFormatter(this.yo)}Tu(){if(!this.cn.fixLeftEdge)return;const t=this.Vu();if(null===t)return;const i=this.Xs();if(null===i)return;const n=i.Bs()-t;if(n<0){const t=this.xu-n-1;this.Jn(t)}this.Eu()}Pu(){this.Iu(),this.Eu()}}class kn{X(t,i,n){t.useMediaCoordinateSpace((t=>this.K(t,i,n)))}gl(t,i,n){t.useMediaCoordinateSpace((t=>this.vc(t,i,n)))}vc(t,i,n){}}class yn extends kn{constructor(t){super(),this.mc=new Map,this.Et=t}K(t){}vc(t){if(!this.Et.yt)return;const{context:i,mediaSize:n}=t;let s=0;for(const t of this.Et.bc){if(0===t.Kt.length)continue;i.font=t.R;const e=this.wc(i,t.Kt);e>n.width?t.Zu=n.width/e:t.Zu=1,s+=t.gc*t.Zu}let e=0;switch(this.Et.Mc){case"top":e=0;break;case"center":e=Math.max((n.height-s)/2,0);break;case"bottom":e=Math.max(n.height-s,0)}i.fillStyle=this.Et.O;for(const t of this.Et.bc){i.save();let s=0;switch(this.Et.xc){case"left":i.textAlign="left",s=t.gc/2;break;case"center":i.textAlign="center",s=n.width/2;break;case"right":i.textAlign="right",s=n.width-1-t.gc/2}i.translate(s,e),i.textBaseline="top",i.font=t.R,i.scale(t.Zu,t.Zu),i.fillText(t.Kt,0,t.Sc),i.restore(),e+=t.gc*t.Zu}}wc(t,i){const n=this.kc(t.font);let s=n.get(i);return void 0===s&&(s=t.measureText(i).width,n.set(i,s)),s}kc(t){let i=this.mc.get(t);return void 0===i&&(i=new Map,this.mc.set(t,i)),i}}class Cn{constructor(t){this.ft=!0,this.Ft={yt:!1,O:"",bc:[],Mc:"center",xc:"center"},this.Wt=new yn(this.Ft),this.jt=t}bt(){this.ft=!0}gt(){return this.ft&&(this.Mt(),this.ft=!1),this.Wt}Mt(){const t=this.jt.W(),i=this.Ft;i.yt=t.visible,i.yt&&(i.O=t.color,i.xc=t.horzAlign,i.Mc=t.vertAlign,i.bc=[{Kt:t.text,R:E(t.fontSize,t.fontFamily,t.fontStyle),gc:1.2*t.fontSize,Sc:0,Zu:0}])}}class Tn extends st{constructor(t,i){super(),this.cn=i,this.wn=new Cn(this)}Rn(){return[]}Pn(){return[this.wn]}W(){return this.cn}On(){this.wn.bt()}}var Pn,Rn,Dn,On,Bn;!function(t){t[t.OnTouchEnd=0]="OnTouchEnd",t[t.OnNextTap=1]="OnNextTap"}(Pn||(Pn={}));class Vn{constructor(t,i,n){this.yc=[],this.Cc=[],this.__=0,this.Tc=null,this.Pc=new C,this.Rc=new C,this.Dc=null,this.Oc=t,this.cn=i,this.q_=n,this.Bc=new I(this),this.yl=new Sn(this,i.timeScale,this.cn.localization,n),this.vt=new rt(this,i.crosshair),this.Vc=new Zi(i.crosshair),this.Ac=new Tn(this,i.watermark),this.zc(),this.yc[0].x_(2e3),this.Ec=this.Ic(0),this.Lc=this.Ic(1)}Kl(){this.Nc(lt.es())}Uh(){this.Nc(lt.ss())}oa(){this.Nc(new lt(1))}Gl(t){const i=this.Fc(t);this.Nc(i)}Wc(){return this.Tc}jc(t){const i=this.Tc;this.Tc=t,null!==i&&this.Gl(i.Hc),null!==t&&this.Gl(t.Hc)}W(){return this.cn}$h(t){T(this.cn,t),this.yc.forEach((i=>i.b_(t))),void 0!==t.timeScale&&this.yl.$h(t.timeScale),void 0!==t.localization&&this.yl.yu(t.localization),(t.leftPriceScale||t.rightPriceScale)&&this.Pc.m(),this.Ec=this.Ic(0),this.Lc=this.Ic(1),this.Kl()}$c(t,i){if("left"===t)return void this.$h({leftPriceScale:i});if("right"===t)return void this.$h({rightPriceScale:i});const n=this.Uc(t);null!==n&&(n.Dt.$h(i),this.Pc.m())}Uc(t){for(const i of this.yc){const n=i.w_(t);if(null!==n)return{Ht:i,Dt:n}}return null}St(){return this.yl}qc(){return this.yc}Yc(){return this.Ac}Zc(){return this.vt}Xc(){return this.Rc}Kc(t,i){t.Io(i),this.Wu()}S_(t){this.__=t,this.yl.S_(this.__),this.yc.forEach((i=>i.S_(t))),this.Wu()}zc(t){const i=new pn(this.yl,this);void 0!==t?this.yc.splice(t,0,i):this.yc.push(i);const n=void 0===t?this.yc.length-1:t,s=lt.es();return s.Nn(n,{Fn:0,Wn:!0}),this.Nc(s),i}O_(t,i,n){t.O_(i,n)}B_(t,i,n){t.B_(i,n),this.Jl(),this.Nc(this.Gc(t,2))}V_(t,i){t.V_(i),this.Nc(this.Gc(t,2))}A_(t,i,n){i.Oo()||t.A_(i,n)}z_(t,i,n){i.Oo()||(t.z_(i,n),this.Jl(),this.Nc(this.Gc(t,2)))}E_(t,i){i.Oo()||(t.E_(i),this.Nc(this.Gc(t,2)))}L_(t,i){t.L_(i),this.Nc(this.Gc(t,2))}Jc(t){this.yl.Go(t)}Qc(t,i){const n=this.St();if(n.Ni()||0===i)return;const s=n.Hi();t=Math.max(1,Math.min(t,s)),n.Zu(t,i),this.Wu()}td(t){this.nd(0),this.sd(t),this.ed()}rd(t){this.yl.Jo(t),this.Wu()}hd(){this.yl.Qo(),this.Uh()}nd(t){this.yl.t_(t)}sd(t){this.yl.i_(t),this.Wu()}ed(){this.yl.n_(),this.Uh()}wt(){return this.Cc}ld(t,i,n,s,e){this.vt.gn(t,i);let r=NaN,h=this.yl.Nu(t);const l=this.yl.Xs();null!==l&&(h=Math.min(Math.max(l.Bs(),h),l.ui()));const a=s.vn(),o=a.Ct();null!==o&&(r=a.pn(i,o)),r=this.Vc.Ba(r,h,s),this.vt.kn(h,r,s),this.oa(),e||this.Rc.m(this.vt.xt(),{x:t,y:i},n)}ad(t,i,n){const s=n.vn(),e=s.Ct(),r=s.Rt(t,f(e)),h=this.yl.Oa(i,!0),l=this.yl.zt(f(h));this.ld(l,r,null,n,!0)}od(t){this.Zc().Cn(),this.oa(),t||this.Rc.m(null,null,null)}Jl(){const t=this.vt.Ht();if(null!==t){const i=this.vt.xn(),n=this.vt.Sn();this.ld(i,n,null,t)}this.vt.On()}_d(t,i,n){const s=this.yl.mn(0);void 0!==i&&void 0!==n&&this.yl.bt(i,n);const e=this.yl.mn(0),r=this.yl.Lu(),h=this.yl.Xs();if(null!==h&&null!==s&&null!==e){const i=h.Kr(r),l=this.q_.key(s)>this.q_.key(e),a=null!==t&&t>r&&!l,o=this.yl.W().allowShiftVisibleRangeOnWhitespaceReplacement,_=i&&(!(void 0===n)||o)&&this.yl.W().shiftVisibleRangeOnNewBar;if(a&&!_){const i=t-r;this.yl.Jn(this.yl.Hu()-i)}}this.yl.Yu(t)}ia(t){null!==t&&t.F_()}dr(t){const i=this.yc.find((i=>i.Uo().includes(t)));return void 0===i?null:i}Wu(){this.Ac.On(),this.yc.forEach((t=>t.F_())),this.Jl()}S(){this.yc.forEach((t=>t.S())),this.yc.length=0,this.cn.localization.priceFormatter=void 0,this.cn.localization.percentageFormatter=void 0,this.cn.localization.timeFormatter=void 0}ud(){return this.Bc}br(){return this.Bc.W()}g_(){return this.Pc}dd(t,i,n){const s=this.yc[0],e=this.fd(i,t,s,n);return this.Cc.push(e),1===this.Cc.length?this.Kl():this.Uh(),e}vd(t){const i=this.dr(t),n=this.Cc.indexOf(t);c(-1!==n,"Series not found"),this.Cc.splice(n,1),f(i).Zo(t),t.S&&t.S()}Xl(t,i){const n=f(this.dr(t));n.Zo(t);const s=this.Uc(i);if(null===s){const s=t.Xi();n.qo(t,i,s)}else{const e=s.Ht===n?t.Xi():void 0;s.Ht.qo(t,i,e)}}hc(){const t=lt.ss();t.$n(),this.Nc(t)}pd(t){const i=lt.ss();i.Yn(t),this.Nc(i)}Kn(){const t=lt.ss();t.Kn(),this.Nc(t)}Gn(t){const i=lt.ss();i.Gn(t),this.Nc(i)}Jn(t){const i=lt.ss();i.Jn(t),this.Nc(i)}Zn(t){const i=lt.ss();i.Zn(t),this.Nc(i)}Un(){const t=lt.ss();t.Un(),this.Nc(t)}md(){return this.cn.rightPriceScale.visible?"right":"left"}bd(){return this.Lc}q(){return this.Ec}Vt(t){const i=this.Lc,n=this.Ec;if(i===n)return i;if(t=Math.max(0,Math.min(100,Math.round(100*t))),null===this.Dc||this.Dc.Ps!==n||this.Dc.Rs!==i)this.Dc={Ps:n,Rs:i,wd:new Map};else{const i=this.Dc.wd.get(t);if(void 0!==i)return i}const s=function(t,i,n){const[s,e,r,h]=S(t),[l,a,o,_]=S(i),u=[m(s+n*(l-s)),m(e+n*(a-e)),m(r+n*(o-r)),b(h+n*(_-h))];return\`rgba(\${u[0]}, \${u[1]}, \${u[2]}, \${u[3]})\`}(n,i,t/100);return this.Dc.wd.set(t,s),s}Gc(t,i){const n=new lt(i);if(null!==t){const s=this.yc.indexOf(t);n.Nn(s,{Fn:i})}return n}Fc(t,i){return void 0===i&&(i=2),this.Gc(this.dr(t),i)}Nc(t){this.Oc&&this.Oc(t),this.yc.forEach((t=>t.j_().qh().bt()))}fd(t,i,n,s){const e=new Yi(this,t,i,n,s),r=void 0!==t.priceScaleId?t.priceScaleId:this.md();return n.qo(e,r),ht(r)||e.$h(t),e}Ic(t){const i=this.cn.layout;return"gradient"===i.background.type?0===t?i.background.topColor:i.background.bottomColor:i.background.color}}function An(t){return!P(t)&&!D(t)}function zn(t){return P(t)}!function(t){t[t.Disabled=0]="Disabled",t[t.Continuous=1]="Continuous",t[t.OnDataUpdate=2]="OnDataUpdate"}(Rn||(Rn={})),function(t){t[t.LastBar=0]="LastBar",t[t.LastVisible=1]="LastVisible"}(Dn||(Dn={})),function(t){t.Solid="solid",t.VerticalGradient="gradient"}(On||(On={})),function(t){t[t.Year=0]="Year",t[t.Month=1]="Month",t[t.DayOfMonth=2]="DayOfMonth",t[t.Time=3]="Time",t[t.TimeWithSeconds=4]="TimeWithSeconds"}(Bn||(Bn={}));const En=t=>t.getUTCFullYear();function In(t,i,n){return i.replace(/yyyy/g,(t=>ot(En(t),4))(t)).replace(/yy/g,(t=>ot(En(t)%100,2))(t)).replace(/MMMM/g,((t,i)=>new Date(t.getUTCFullYear(),t.getUTCMonth(),1).toLocaleString(i,{month:"long"}))(t,n)).replace(/MMM/g,((t,i)=>new Date(t.getUTCFullYear(),t.getUTCMonth(),1).toLocaleString(i,{month:"short"}))(t,n)).replace(/MM/g,(t=>ot((t=>t.getUTCMonth()+1)(t),2))(t)).replace(/dd/g,(t=>ot((t=>t.getUTCDate())(t),2))(t))}class Ln{constructor(t="yyyy-MM-dd",i="default"){this.gd=t,this.Md=i}Y_(t){return In(t,this.gd,this.Md)}}class Nn{constructor(t){this.xd=t||"%h:%m:%s"}Y_(t){return this.xd.replace("%h",ot(t.getUTCHours(),2)).replace("%m",ot(t.getUTCMinutes(),2)).replace("%s",ot(t.getUTCSeconds(),2))}}const Fn={Sd:"yyyy-MM-dd",kd:"%h:%m:%s",yd:" ",Cd:"default"};class Wn{constructor(t={}){const i=Object.assign(Object.assign({},Fn),t);this.Td=new Ln(i.Sd,i.Cd),this.Pd=new Nn(i.kd),this.Rd=i.yd}Y_(t){return\`\${this.Td.Y_(t)}\${this.Rd}\${this.Pd.Y_(t)}\`}}function jn(t){return 60*t*60*1e3}function Hn(t){return 60*t*1e3}const $n=[{Dd:(Un=1,1e3*Un),Od:10},{Dd:Hn(1),Od:20},{Dd:Hn(5),Od:21},{Dd:Hn(30),Od:22},{Dd:jn(1),Od:30},{Dd:jn(3),Od:31},{Dd:jn(6),Od:32},{Dd:jn(12),Od:33}];var Un;function qn(t,i){if(t.getUTCFullYear()!==i.getUTCFullYear())return 70;if(t.getUTCMonth()!==i.getUTCMonth())return 60;if(t.getUTCDate()!==i.getUTCDate())return 50;for(let n=$n.length-1;n>=0;--n)if(Math.floor(i.getTime()/$n[n].Dd)!==Math.floor(t.getTime()/$n[n].Dd))return $n[n].Od;return 0}function Yn(t){let i=t;if(D(t)&&(i=Xn(t)),!An(i))throw new Error("time must be of type BusinessDay");const n=new Date(Date.UTC(i.year,i.month-1,i.day,0,0,0,0));return{Bd:Math.round(n.getTime()/1e3),Vd:i}}function Zn(t){if(!zn(t))throw new Error("time must be of type isUTCTimestamp");return{Bd:t}}function Xn(t){const i=new Date(t);if(isNaN(i.getTime()))throw new Error(\`Invalid date string=\${t}, expected format=yyyy-mm-dd\`);return{day:i.getUTCDate(),month:i.getUTCMonth()+1,year:i.getUTCFullYear()}}function Kn(t){D(t.time)&&(t.time=Xn(t.time))}class Gn{options(){return this.cn}setOptions(t){this.cn=t,this.updateFormatter(t.localization)}preprocessData(t){Array.isArray(t)?function(t){t.forEach(Kn)}(t):Kn(t)}createConverterToInternalObj(t){return f(function(t){return 0===t.length?null:An(t[0].time)||D(t[0].time)?Yn:Zn}(t))}key(t){return"object"==typeof t&&"Bd"in t?t.Bd:this.key(this.convertHorzItemToInternal(t))}cacheKey(t){const i=t;return void 0===i.Vd?new Date(1e3*i.Bd).getTime():new Date(Date.UTC(i.Vd.year,i.Vd.month-1,i.Vd.day)).getTime()}convertHorzItemToInternal(t){return zn(i=t)?Zn(i):An(i)?Yn(i):Yn(Xn(i));var i}updateFormatter(t){if(!this.cn)return;const i=t.dateFormat;this.cn.timeScale.timeVisible?this.Ad=new Wn({Sd:i,kd:this.cn.timeScale.secondsVisible?"%h:%m:%s":"%h:%m",yd:"   ",Cd:t.locale}):this.Ad=new Ln(i,t.locale)}formatHorzItem(t){const i=t;return this.Ad.Y_(new Date(1e3*i.Bd))}formatTickmark(t,i){const n=function(t,i,n){switch(t){case 0:case 10:return i?n?4:3:2;case 20:case 21:case 22:case 30:case 31:case 32:case 33:return i?3:2;case 50:return 2;case 60:return 1;case 70:return 0}}(t.weight,this.cn.timeScale.timeVisible,this.cn.timeScale.secondsVisible),s=this.cn.timeScale;if(void 0!==s.tickMarkFormatter){const e=s.tickMarkFormatter(t.originalTime,n,i.locale);if(null!==e)return e}return function(t,i,n){const s={};switch(i){case 0:s.year="numeric";break;case 1:s.month="short";break;case 2:s.day="numeric";break;case 3:s.hour12=!1,s.hour="2-digit",s.minute="2-digit";break;case 4:s.hour12=!1,s.hour="2-digit",s.minute="2-digit",s.second="2-digit"}const e=void 0===t.Vd?new Date(1e3*t.Bd):new Date(Date.UTC(t.Vd.year,t.Vd.month-1,t.Vd.day));return new Date(e.getUTCFullYear(),e.getUTCMonth(),e.getUTCDate(),e.getUTCHours(),e.getUTCMinutes(),e.getUTCSeconds(),e.getUTCMilliseconds()).toLocaleString(n,s)}(t.time,n,i.locale)}maxTickMarkWeight(t){let i=t.reduce(xn,t[0]).weight;return i>30&&i<50&&(i=30),i}fillWeightsForPoints(t,i){!function(t,i=0){if(0===t.length)return;let n=0===i?null:t[i-1].time.Bd,s=null!==n?new Date(1e3*n):null,e=0;for(let r=i;r<t.length;++r){const i=t[r],h=new Date(1e3*i.time.Bd);null!==s&&(i.timeWeight=qn(h,s)),e+=i.time.Bd-(n||i.time.Bd),n=i.time.Bd,s=h}if(0===i&&t.length>1){const i=Math.ceil(e/(t.length-1)),n=new Date(1e3*(t[0].time.Bd-i));t[0].timeWeight=qn(new Date(1e3*t[0].time.Bd),n)}}(t,i)}static zd(t){return T({localization:{dateFormat:"dd MMM 'yy"}},null!=t?t:{})}}function Jn(t){var i=t.width,n=t.height;if(i<0)throw new Error("Negative width is not allowed for Size");if(n<0)throw new Error("Negative height is not allowed for Size");return{width:i,height:n}}function Qn(t,i){return t.width===i.width&&t.height===i.height}var ts=function(){function t(t){var i=this;this._resolutionListener=function(){return i._onResolutionChanged()},this._resolutionMediaQueryList=null,this._observers=[],this._window=t,this._installResolutionListener()}return t.prototype.dispose=function(){this._uninstallResolutionListener(),this._window=null},Object.defineProperty(t.prototype,"value",{get:function(){return this._window.devicePixelRatio},enumerable:!1,configurable:!0}),t.prototype.subscribe=function(t){var i=this,n={next:t};return this._observers.push(n),{unsubscribe:function(){i._observers=i._observers.filter((function(t){return t!==n}))}}},t.prototype._installResolutionListener=function(){if(null!==this._resolutionMediaQueryList)throw new Error("Resolution listener is already installed");var t=this._window.devicePixelRatio;this._resolutionMediaQueryList=this._window.matchMedia("all and (resolution: ".concat(t,"dppx)")),this._resolutionMediaQueryList.addListener(this._resolutionListener)},t.prototype._uninstallResolutionListener=function(){null!==this._resolutionMediaQueryList&&(this._resolutionMediaQueryList.removeListener(this._resolutionListener),this._resolutionMediaQueryList=null)},t.prototype._reinstallResolutionListener=function(){this._uninstallResolutionListener(),this._installResolutionListener()},t.prototype._onResolutionChanged=function(){var t=this;this._observers.forEach((function(i){return i.next(t._window.devicePixelRatio)})),this._reinstallResolutionListener()},t}();var is=function(){function t(t,i,n){var s;this._canvasElement=null,this._bitmapSizeChangedListeners=[],this._suggestedBitmapSize=null,this._suggestedBitmapSizeChangedListeners=[],this._devicePixelRatioObservable=null,this._canvasElementResizeObserver=null,this._canvasElement=t,this._canvasElementClientSize=Jn({width:this._canvasElement.clientWidth,height:this._canvasElement.clientHeight}),this._transformBitmapSize=null!=i?i:function(t){return t},this._allowResizeObserver=null===(s=null==n?void 0:n.allowResizeObserver)||void 0===s||s,this._chooseAndInitObserver()}return t.prototype.dispose=function(){var t,i;if(null===this._canvasElement)throw new Error("Object is disposed");null===(t=this._canvasElementResizeObserver)||void 0===t||t.disconnect(),this._canvasElementResizeObserver=null,null===(i=this._devicePixelRatioObservable)||void 0===i||i.dispose(),this._devicePixelRatioObservable=null,this._suggestedBitmapSizeChangedListeners.length=0,this._bitmapSizeChangedListeners.length=0,this._canvasElement=null},Object.defineProperty(t.prototype,"canvasElement",{get:function(){if(null===this._canvasElement)throw new Error("Object is disposed");return this._canvasElement},enumerable:!1,configurable:!0}),Object.defineProperty(t.prototype,"canvasElementClientSize",{get:function(){return this._canvasElementClientSize},enumerable:!1,configurable:!0}),Object.defineProperty(t.prototype,"bitmapSize",{get:function(){return Jn({width:this.canvasElement.width,height:this.canvasElement.height})},enumerable:!1,configurable:!0}),t.prototype.resizeCanvasElement=function(t){this._canvasElementClientSize=Jn(t),this.canvasElement.style.width="".concat(this._canvasElementClientSize.width,"px"),this.canvasElement.style.height="".concat(this._canvasElementClientSize.height,"px"),this._invalidateBitmapSize()},t.prototype.subscribeBitmapSizeChanged=function(t){this._bitmapSizeChangedListeners.push(t)},t.prototype.unsubscribeBitmapSizeChanged=function(t){this._bitmapSizeChangedListeners=this._bitmapSizeChangedListeners.filter((function(i){return i!==t}))},Object.defineProperty(t.prototype,"suggestedBitmapSize",{get:function(){return this._suggestedBitmapSize},enumerable:!1,configurable:!0}),t.prototype.subscribeSuggestedBitmapSizeChanged=function(t){this._suggestedBitmapSizeChangedListeners.push(t)},t.prototype.unsubscribeSuggestedBitmapSizeChanged=function(t){this._suggestedBitmapSizeChangedListeners=this._suggestedBitmapSizeChangedListeners.filter((function(i){return i!==t}))},t.prototype.applySuggestedBitmapSize=function(){if(null!==this._suggestedBitmapSize){var t=this._suggestedBitmapSize;this._suggestedBitmapSize=null,this._resizeBitmap(t),this._emitSuggestedBitmapSizeChanged(t,this._suggestedBitmapSize)}},t.prototype._resizeBitmap=function(t){var i=this.bitmapSize;Qn(i,t)||(this.canvasElement.width=t.width,this.canvasElement.height=t.height,this._emitBitmapSizeChanged(i,t))},t.prototype._emitBitmapSizeChanged=function(t,i){var n=this;this._bitmapSizeChangedListeners.forEach((function(s){return s.call(n,t,i)}))},t.prototype._suggestNewBitmapSize=function(t){var i=this._suggestedBitmapSize,n=Jn(this._transformBitmapSize(t,this._canvasElementClientSize)),s=Qn(this.bitmapSize,n)?null:n;null===i&&null===s||null!==i&&null!==s&&Qn(i,s)||(this._suggestedBitmapSize=s,this._emitSuggestedBitmapSizeChanged(i,s))},t.prototype._emitSuggestedBitmapSizeChanged=function(t,i){var n=this;this._suggestedBitmapSizeChangedListeners.forEach((function(s){return s.call(n,t,i)}))},t.prototype._chooseAndInitObserver=function(){var t=this;this._allowResizeObserver?new Promise((function(t){var i=new ResizeObserver((function(n){t(n.every((function(t){return"devicePixelContentBoxSize"in t}))),i.disconnect()}));i.observe(document.body,{box:"device-pixel-content-box"})})).catch((function(){return!1})).then((function(i){return i?t._initResizeObserver():t._initDevicePixelRatioObservable()})):this._initDevicePixelRatioObservable()},t.prototype._initDevicePixelRatioObservable=function(){var t=this;if(null!==this._canvasElement){var i=ns(this._canvasElement);if(null===i)throw new Error("No window is associated with the canvas");this._devicePixelRatioObservable=function(t){return new ts(t)}(i),this._devicePixelRatioObservable.subscribe((function(){return t._invalidateBitmapSize()})),this._invalidateBitmapSize()}},t.prototype._invalidateBitmapSize=function(){var t,i;if(null!==this._canvasElement){var n=ns(this._canvasElement);if(null!==n){var s=null!==(i=null===(t=this._devicePixelRatioObservable)||void 0===t?void 0:t.value)&&void 0!==i?i:n.devicePixelRatio,e=this._canvasElement.getClientRects(),r=void 0!==e[0]?function(t,i){return Jn({width:Math.round(t.left*i+t.width*i)-Math.round(t.left*i),height:Math.round(t.top*i+t.height*i)-Math.round(t.top*i)})}(e[0],s):Jn({width:this._canvasElementClientSize.width*s,height:this._canvasElementClientSize.height*s});this._suggestNewBitmapSize(r)}}},t.prototype._initResizeObserver=function(){var t=this;null!==this._canvasElement&&(this._canvasElementResizeObserver=new ResizeObserver((function(i){var n=i.find((function(i){return i.target===t._canvasElement}));if(n&&n.devicePixelContentBoxSize&&n.devicePixelContentBoxSize[0]){var s=n.devicePixelContentBoxSize[0],e=Jn({width:s.inlineSize,height:s.blockSize});t._suggestNewBitmapSize(e)}})),this._canvasElementResizeObserver.observe(this._canvasElement,{box:"device-pixel-content-box"}))},t}();function ns(t){return t.ownerDocument.defaultView}var ss=function(){function t(t,i,n){if(0===i.width||0===i.height)throw new TypeError("Rendering target could only be created on a media with positive width and height");if(this._mediaSize=i,0===n.width||0===n.height)throw new TypeError("Rendering target could only be created using a bitmap with positive integer width and height");this._bitmapSize=n,this._context=t}return t.prototype.useMediaCoordinateSpace=function(t){try{return this._context.save(),this._context.setTransform(1,0,0,1,0,0),this._context.scale(this._horizontalPixelRatio,this._verticalPixelRatio),t({context:this._context,mediaSize:this._mediaSize})}finally{this._context.restore()}},t.prototype.useBitmapCoordinateSpace=function(t){try{return this._context.save(),this._context.setTransform(1,0,0,1,0,0),t({context:this._context,mediaSize:this._mediaSize,bitmapSize:this._bitmapSize,horizontalPixelRatio:this._horizontalPixelRatio,verticalPixelRatio:this._verticalPixelRatio})}finally{this._context.restore()}},Object.defineProperty(t.prototype,"_horizontalPixelRatio",{get:function(){return this._bitmapSize.width/this._mediaSize.width},enumerable:!1,configurable:!0}),Object.defineProperty(t.prototype,"_verticalPixelRatio",{get:function(){return this._bitmapSize.height/this._mediaSize.height},enumerable:!1,configurable:!0}),t}();function es(t,i){var n=t.canvasElementClientSize;if(0===n.width||0===n.height)return null;var s=t.bitmapSize;if(0===s.width||0===s.height)return null;var e=t.canvasElement.getContext("2d",i);return null===e?null:new ss(e,n,s)}const rs="undefined"!=typeof window;function hs(){return!!rs&&window.navigator.userAgent.toLowerCase().indexOf("firefox")>-1}function ls(){return!!rs&&/iPhone|iPad|iPod/.test(window.navigator.platform)}function as(t){return t+t%2}function os(t,i){return t.Ed-i.Ed}function _s(t,i,n){const s=(t.Ed-i.Ed)/(t.ot-i.ot);return Math.sign(s)*Math.min(Math.abs(s),n)}class us{constructor(t,i,n,s){this.Id=null,this.Ld=null,this.Nd=null,this.Fd=null,this.Wd=null,this.jd=0,this.Hd=0,this.$d=t,this.Ud=i,this.qd=n,this.rs=s}Yd(t,i){if(null!==this.Id){if(this.Id.ot===i)return void(this.Id.Ed=t);if(Math.abs(this.Id.Ed-t)<this.rs)return}this.Fd=this.Nd,this.Nd=this.Ld,this.Ld=this.Id,this.Id={ot:i,Ed:t}}Or(t,i){if(null===this.Id||null===this.Ld)return;if(i-this.Id.ot>50)return;let n=0;const s=_s(this.Id,this.Ld,this.Ud),e=os(this.Id,this.Ld),r=[s],h=[e];if(n+=e,null!==this.Nd){const t=_s(this.Ld,this.Nd,this.Ud);if(Math.sign(t)===Math.sign(s)){const i=os(this.Ld,this.Nd);if(r.push(t),h.push(i),n+=i,null!==this.Fd){const t=_s(this.Nd,this.Fd,this.Ud);if(Math.sign(t)===Math.sign(s)){const i=os(this.Nd,this.Fd);r.push(t),h.push(i),n+=i}}}}let l=0;for(let t=0;t<r.length;++t)l+=h[t]/n*r[t];Math.abs(l)<this.$d||(this.Wd={Ed:t,ot:i},this.Hd=l,this.jd=function(t,i){const n=Math.log(i);return Math.log(1*n/-t)/n}(Math.abs(l),this.qd))}tc(t){const i=f(this.Wd),n=t-i.ot;return i.Ed+this.Hd*(Math.pow(this.qd,n)-1)/Math.log(this.qd)}Qu(t){return null===this.Wd||this.Zd(t)===this.jd}Zd(t){const i=t-f(this.Wd).ot;return Math.min(i,this.jd)}}class cs{constructor(t,i){this.Xd=void 0,this.Kd=void 0,this.Gd=void 0,this.en=!1,this.Jd=t,this.Qd=i,this.tf()}bt(){this.tf()}if(){this.Xd&&this.Jd.removeChild(this.Xd),this.Kd&&this.Jd.removeChild(this.Kd),this.Xd=void 0,this.Kd=void 0}nf(){return this.en!==this.sf()||this.Gd!==this.ef()}ef(){return k(S(this.Qd.W().layout.textColor))>160?"dark":"light"}sf(){return this.Qd.W().layout.attributionLogo}rf(){const t=new URL(location.href);return t.hostname?"&utm_source="+t.hostname+t.pathname:""}tf(){this.nf()&&(this.if(),this.en=this.sf(),this.en&&(this.Gd=this.ef(),this.Kd=document.createElement("style"),this.Kd.innerText="a#tv-attr-logo{--fill:#131722;--stroke:#fff;position:absolute;left:10px;bottom:10px;height:19px;width:35px;margin:0;padding:0;border:0;z-index:3;}a#tv-attr-logo[data-dark]{--fill:#D1D4DC;--stroke:#131722;}",this.Xd=document.createElement("a"),this.Xd.href=\`https://www.tradingview.com/?utm_medium=lwc-link&utm_campaign=lwc-chart\${this.rf()}\`,this.Xd.title="Charting by TradingView",this.Xd.id="tv-attr-logo",this.Xd.target="_blank",this.Xd.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 35 19" width="35" height="19" fill="none"><g fill-rule="evenodd" clip-path="url(#a)" clip-rule="evenodd"><path fill="var(--stroke)" d="M2 0H0v10h6v9h21.4l.5-1.3 6-15 1-2.7H23.7l-.5 1.3-.2.6a5 5 0 0 0-7-.9V0H2Zm20 17h4l5.2-13 .8-2h-7l-1 2.5-.2.5-1.5 3.8-.3.7V17Zm-.8-10a3 3 0 0 0 .7-2.7A3 3 0 1 0 16.8 7h4.4ZM14 7V2H2v6h6v9h4V7h2Z"/><path fill="var(--fill)" d="M14 2H2v6h6v9h6V2Zm12 15h-7l6-15h7l-6 15Zm-7-9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/></g><defs><clipPath id="a"><path fill="var(--stroke)" d="M0 0h35v19H0z"/></clipPath></defs></svg>',this.Xd.toggleAttribute("data-dark","dark"===this.Gd),this.Jd.appendChild(this.Kd),this.Jd.appendChild(this.Xd)))}}function ds(t,i){const n=f(t.ownerDocument).createElement("canvas");t.appendChild(n);const s=function(t,i){if("device-pixel-content-box"===i.type)return new is(t,i.transform,i.options);throw new Error("Unsupported binding target")}(n,{type:"device-pixel-content-box",options:{allowResizeObserver:!1},transform:(t,i)=>({width:Math.max(t.width,i.width),height:Math.max(t.height,i.height)})});return s.resizeCanvasElement(i),s}function fs(t){var i;t.width=1,t.height=1,null===(i=t.getContext("2d"))||void 0===i||i.clearRect(0,0,1,1)}function vs(t,i,n,s){t.gl&&t.gl(i,n,s)}function ps(t,i,n,s){t.X(i,n,s)}function ms(t,i,n,s){const e=t(n,s);for(const t of e){const n=t.gt();null!==n&&i(n)}}function bs(t){rs&&void 0!==window.chrome&&t.addEventListener("mousedown",(t=>{if(1===t.button)return t.preventDefault(),!1}))}class ws{constructor(t,i,n){this.hf=0,this.lf=null,this.af={nt:Number.NEGATIVE_INFINITY,st:Number.POSITIVE_INFINITY},this._f=0,this.uf=null,this.cf={nt:Number.NEGATIVE_INFINITY,st:Number.POSITIVE_INFINITY},this.df=null,this.ff=!1,this.vf=null,this.pf=null,this.mf=!1,this.bf=!1,this.wf=!1,this.gf=null,this.Mf=null,this.xf=null,this.Sf=null,this.kf=null,this.yf=null,this.Cf=null,this.Tf=0,this.Pf=!1,this.Rf=!1,this.Df=!1,this.Of=0,this.Bf=null,this.Vf=!ls(),this.Af=t=>{this.zf(t)},this.Ef=t=>{if(this.If(t)){const i=this.Lf(t);if(++this._f,this.uf&&this._f>1){const{Nf:n}=this.Ff(xs(t),this.cf);n<30&&!this.wf&&this.Wf(i,this.Hf.jf),this.$f()}}else{const i=this.Lf(t);if(++this.hf,this.lf&&this.hf>1){const{Nf:n}=this.Ff(xs(t),this.af);n<5&&!this.bf&&this.Uf(i,this.Hf.qf),this.Yf()}}},this.Zf=t,this.Hf=i,this.cn=n,this.Xf()}S(){null!==this.gf&&(this.gf(),this.gf=null),null!==this.Mf&&(this.Mf(),this.Mf=null),null!==this.Sf&&(this.Sf(),this.Sf=null),null!==this.kf&&(this.kf(),this.kf=null),null!==this.yf&&(this.yf(),this.yf=null),null!==this.xf&&(this.xf(),this.xf=null),this.Kf(),this.Yf()}Gf(t){this.Sf&&this.Sf();const i=this.Jf.bind(this);if(this.Sf=()=>{this.Zf.removeEventListener("mousemove",i)},this.Zf.addEventListener("mousemove",i),this.If(t))return;const n=this.Lf(t);this.Uf(n,this.Hf.Qf),this.Vf=!0}Yf(){null!==this.lf&&clearTimeout(this.lf),this.hf=0,this.lf=null,this.af={nt:Number.NEGATIVE_INFINITY,st:Number.POSITIVE_INFINITY}}$f(){null!==this.uf&&clearTimeout(this.uf),this._f=0,this.uf=null,this.cf={nt:Number.NEGATIVE_INFINITY,st:Number.POSITIVE_INFINITY}}Jf(t){if(this.Df||null!==this.pf)return;if(this.If(t))return;const i=this.Lf(t);this.Uf(i,this.Hf.tv),this.Vf=!0}iv(t){const i=ks(t.changedTouches,f(this.Bf));if(null===i)return;if(this.Of=Ss(t),null!==this.Cf)return;if(this.Rf)return;this.Pf=!0;const n=this.Ff(xs(i),f(this.pf)),{nv:s,sv:e,Nf:r}=n;if(this.mf||!(r<5)){if(!this.mf){const t=.5*s,i=e>=t&&!this.cn.ev(),n=t>e&&!this.cn.rv();i||n||(this.Rf=!0),this.mf=!0,this.wf=!0,this.Kf(),this.$f()}if(!this.Rf){const n=this.Lf(t,i);this.Wf(n,this.Hf.hv),Ms(t)}}}lv(t){if(0!==t.button)return;const i=this.Ff(xs(t),f(this.vf)),{Nf:n}=i;if(n>=5&&(this.bf=!0,this.Yf()),this.bf){const i=this.Lf(t);this.Uf(i,this.Hf.av)}}Ff(t,i){const n=Math.abs(i.nt-t.nt),s=Math.abs(i.st-t.st);return{nv:n,sv:s,Nf:n+s}}ov(t){let i=ks(t.changedTouches,f(this.Bf));if(null===i&&0===t.touches.length&&(i=t.changedTouches[0]),null===i)return;this.Bf=null,this.Of=Ss(t),this.Kf(),this.pf=null,this.yf&&(this.yf(),this.yf=null);const n=this.Lf(t,i);if(this.Wf(n,this.Hf._v),++this._f,this.uf&&this._f>1){const{Nf:t}=this.Ff(xs(i),this.cf);t<30&&!this.wf&&this.Wf(n,this.Hf.jf),this.$f()}else this.wf||(this.Wf(n,this.Hf.uv),this.Hf.uv&&Ms(t));0===this._f&&Ms(t),0===t.touches.length&&this.ff&&(this.ff=!1,Ms(t))}zf(t){if(0!==t.button)return;const i=this.Lf(t);if(this.vf=null,this.Df=!1,this.kf&&(this.kf(),this.kf=null),hs()){this.Zf.ownerDocument.documentElement.removeEventListener("mouseleave",this.Af)}if(!this.If(t))if(this.Uf(i,this.Hf.cv),++this.hf,this.lf&&this.hf>1){const{Nf:n}=this.Ff(xs(t),this.af);n<5&&!this.bf&&this.Uf(i,this.Hf.qf),this.Yf()}else this.bf||this.Uf(i,this.Hf.dv)}Kf(){null!==this.df&&(clearTimeout(this.df),this.df=null)}fv(t){if(null!==this.Bf)return;const i=t.changedTouches[0];this.Bf=i.identifier,this.Of=Ss(t);const n=this.Zf.ownerDocument.documentElement;this.wf=!1,this.mf=!1,this.Rf=!1,this.pf=xs(i),this.yf&&(this.yf(),this.yf=null);{const i=this.iv.bind(this),s=this.ov.bind(this);this.yf=()=>{n.removeEventListener("touchmove",i),n.removeEventListener("touchend",s)},n.addEventListener("touchmove",i,{passive:!1}),n.addEventListener("touchend",s,{passive:!1}),this.Kf(),this.df=setTimeout(this.vv.bind(this,t),240)}const s=this.Lf(t,i);this.Wf(s,this.Hf.pv),this.uf||(this._f=0,this.uf=setTimeout(this.$f.bind(this),500),this.cf=xs(i))}mv(t){if(0!==t.button)return;const i=this.Zf.ownerDocument.documentElement;hs()&&i.addEventListener("mouseleave",this.Af),this.bf=!1,this.vf=xs(t),this.kf&&(this.kf(),this.kf=null);{const t=this.lv.bind(this),n=this.zf.bind(this);this.kf=()=>{i.removeEventListener("mousemove",t),i.removeEventListener("mouseup",n)},i.addEventListener("mousemove",t),i.addEventListener("mouseup",n)}if(this.Df=!0,this.If(t))return;const n=this.Lf(t);this.Uf(n,this.Hf.bv),this.lf||(this.hf=0,this.lf=setTimeout(this.Yf.bind(this),500),this.af=xs(t))}Xf(){this.Zf.addEventListener("mouseenter",this.Gf.bind(this)),this.Zf.addEventListener("touchcancel",this.Kf.bind(this));{const t=this.Zf.ownerDocument,i=t=>{this.Hf.wv&&(t.composed&&this.Zf.contains(t.composedPath()[0])||t.target&&this.Zf.contains(t.target)||this.Hf.wv())};this.Mf=()=>{t.removeEventListener("touchstart",i)},this.gf=()=>{t.removeEventListener("mousedown",i)},t.addEventListener("mousedown",i),t.addEventListener("touchstart",i,{passive:!0})}ls()&&(this.xf=()=>{this.Zf.removeEventListener("dblclick",this.Ef)},this.Zf.addEventListener("dblclick",this.Ef)),this.Zf.addEventListener("mouseleave",this.gv.bind(this)),this.Zf.addEventListener("touchstart",this.fv.bind(this),{passive:!0}),bs(this.Zf),this.Zf.addEventListener("mousedown",this.mv.bind(this)),this.Mv(),this.Zf.addEventListener("touchmove",(()=>{}),{passive:!1})}Mv(){void 0===this.Hf.xv&&void 0===this.Hf.Sv&&void 0===this.Hf.kv||(this.Zf.addEventListener("touchstart",(t=>this.yv(t.touches)),{passive:!0}),this.Zf.addEventListener("touchmove",(t=>{if(2===t.touches.length&&null!==this.Cf&&void 0!==this.Hf.Sv){const i=gs(t.touches[0],t.touches[1])/this.Tf;this.Hf.Sv(this.Cf,i),Ms(t)}}),{passive:!1}),this.Zf.addEventListener("touchend",(t=>{this.yv(t.touches)})))}yv(t){1===t.length&&(this.Pf=!1),2!==t.length||this.Pf||this.ff?this.Cv():this.Tv(t)}Tv(t){const i=this.Zf.getBoundingClientRect()||{left:0,top:0};this.Cf={nt:(t[0].clientX-i.left+(t[1].clientX-i.left))/2,st:(t[0].clientY-i.top+(t[1].clientY-i.top))/2},this.Tf=gs(t[0],t[1]),void 0!==this.Hf.xv&&this.Hf.xv(),this.Kf()}Cv(){null!==this.Cf&&(this.Cf=null,void 0!==this.Hf.kv&&this.Hf.kv())}gv(t){if(this.Sf&&this.Sf(),this.If(t))return;if(!this.Vf)return;const i=this.Lf(t);this.Uf(i,this.Hf.Pv),this.Vf=!ls()}vv(t){const i=ks(t.touches,f(this.Bf));if(null===i)return;const n=this.Lf(t,i);this.Wf(n,this.Hf.Rv),this.wf=!0,this.ff=!0}If(t){return t.sourceCapabilities&&void 0!==t.sourceCapabilities.firesTouchEvents?t.sourceCapabilities.firesTouchEvents:Ss(t)<this.Of+500}Wf(t,i){i&&i.call(this.Hf,t)}Uf(t,i){i&&i.call(this.Hf,t)}Lf(t,i){const n=i||t,s=this.Zf.getBoundingClientRect()||{left:0,top:0};return{clientX:n.clientX,clientY:n.clientY,pageX:n.pageX,pageY:n.pageY,screenX:n.screenX,screenY:n.screenY,localX:n.clientX-s.left,localY:n.clientY-s.top,ctrlKey:t.ctrlKey,altKey:t.altKey,shiftKey:t.shiftKey,metaKey:t.metaKey,Dv:!t.type.startsWith("mouse")&&"contextmenu"!==t.type&&"click"!==t.type,Ov:t.type,Bv:n.target,Vv:t.view,Av:()=>{"touchstart"!==t.type&&Ms(t)}}}}function gs(t,i){const n=t.clientX-i.clientX,s=t.clientY-i.clientY;return Math.sqrt(n*n+s*s)}function Ms(t){t.cancelable&&t.preventDefault()}function xs(t){return{nt:t.pageX,st:t.pageY}}function Ss(t){return t.timeStamp||performance.now()}function ks(t,i){for(let n=0;n<t.length;++n)if(t[n].identifier===i)return t[n];return null}function ys(t){return{Hc:t.Hc,zv:{gr:t.Ev.externalId},Iv:t.Ev.cursorStyle}}function Cs(t,i,n){for(const s of t){const t=s.gt();if(null!==t&&t.wr){const e=t.wr(i,n);if(null!==e)return{Vv:s,zv:e}}}return null}function Ts(t,i){return n=>{var s,e,r,h;return(null!==(e=null===(s=n.Dt())||void 0===s?void 0:s.Pa())&&void 0!==e?e:"")!==i?[]:null!==(h=null===(r=n.da)||void 0===r?void 0:r.call(n,t))&&void 0!==h?h:[]}}function Ps(t,i,n,s){if(!t.length)return;let e=0;const r=n/2,h=t[0].At(s,!0);let l=1===i?r-(t[0].Oi()-h/2):t[0].Oi()-h/2-r;l=Math.max(0,l);for(let r=1;r<t.length;r++){const h=t[r],a=t[r-1],o=a.At(s,!1),_=h.Oi(),u=a.Oi();if(1===i?_>u-o:_<u+o){const s=u-o*i;h.Bi(s);const r=s-i*o/2;if((1===i?r<0:r>n)&&l>0){const s=1===i?-1-r:r-n,h=Math.min(s,l);for(let n=e;n<t.length;n++)t[n].Bi(t[n].Oi()+i*h);l-=h}}else e=r,l=1===i?u-o-_:_-(u+o)}}class Rs{constructor(t,i,n,s){this.Ii=null,this.Lv=null,this.Nv=!1,this.Fv=new Jt(200),this.Qr=null,this.Wv=0,this.jv=!1,this.Hv=()=>{this.jv||this.tn.$v().$t().Uh()},this.Uv=()=>{this.jv||this.tn.$v().$t().Uh()},this.tn=t,this.cn=i,this.ko=i.layout,this.Bc=n,this.qv="left"===s,this.Yv=Ts("normal",s),this.Zv=Ts("top",s),this.Xv=Ts("bottom",s),this.Kv=document.createElement("div"),this.Kv.style.height="100%",this.Kv.style.overflow="hidden",this.Kv.style.width="25px",this.Kv.style.left="0",this.Kv.style.position="relative",this.Gv=ds(this.Kv,Jn({width:16,height:16})),this.Gv.subscribeSuggestedBitmapSizeChanged(this.Hv);const e=this.Gv.canvasElement;e.style.position="absolute",e.style.zIndex="1",e.style.left="0",e.style.top="0",this.Jv=ds(this.Kv,Jn({width:16,height:16})),this.Jv.subscribeSuggestedBitmapSizeChanged(this.Uv);const r=this.Jv.canvasElement;r.style.position="absolute",r.style.zIndex="2",r.style.left="0",r.style.top="0";const h={bv:this.Qv.bind(this),pv:this.Qv.bind(this),av:this.tp.bind(this),hv:this.tp.bind(this),wv:this.ip.bind(this),cv:this.np.bind(this),_v:this.np.bind(this),qf:this.sp.bind(this),jf:this.sp.bind(this),Qf:this.ep.bind(this),Pv:this.rp.bind(this)};this.hp=new ws(this.Jv.canvasElement,h,{ev:()=>!this.cn.handleScroll.vertTouchDrag,rv:()=>!0})}S(){this.hp.S(),this.Jv.unsubscribeSuggestedBitmapSizeChanged(this.Uv),fs(this.Jv.canvasElement),this.Jv.dispose(),this.Gv.unsubscribeSuggestedBitmapSizeChanged(this.Hv),fs(this.Gv.canvasElement),this.Gv.dispose(),null!==this.Ii&&this.Ii.Ko().p(this),this.Ii=null}lp(){return this.Kv}P(){return this.ko.fontSize}ap(){const t=this.Bc.W();return this.Qr!==t.R&&(this.Fv.nr(),this.Qr=t.R),t}op(){if(null===this.Ii)return 0;let t=0;const i=this.ap(),n=f(this.Gv.canvasElement.getContext("2d"));n.save();const s=this.Ii.Ha();n.font=this._p(),s.length>0&&(t=Math.max(this.Fv.xi(n,s[0].so),this.Fv.xi(n,s[s.length-1].so)));const e=this.up();for(let i=e.length;i--;){const s=this.Fv.xi(n,e[i].Kt());s>t&&(t=s)}const r=this.Ii.Ct();if(null!==r&&null!==this.Lv&&(2!==(h=this.cn.crosshair).mode&&h.horzLine.visible&&h.horzLine.labelVisible)){const i=this.Ii.pn(1,r),s=this.Ii.pn(this.Lv.height-2,r);t=Math.max(t,this.Fv.xi(n,this.Ii.Fi(Math.floor(Math.min(i,s))+.11111111111111,r)),this.Fv.xi(n,this.Ii.Fi(Math.ceil(Math.max(i,s))-.11111111111111,r)))}var h;n.restore();const l=t||34;return as(Math.ceil(i.C+i.T+i.A+i.I+5+l))}cp(t){null!==this.Lv&&Qn(this.Lv,t)||(this.Lv=t,this.jv=!0,this.Gv.resizeCanvasElement(t),this.Jv.resizeCanvasElement(t),this.jv=!1,this.Kv.style.width=\`\${t.width}px\`,this.Kv.style.height=\`\${t.height}px\`)}dp(){return f(this.Lv).width}Gi(t){this.Ii!==t&&(null!==this.Ii&&this.Ii.Ko().p(this),this.Ii=t,t.Ko().l(this.fo.bind(this),this))}Dt(){return this.Ii}nr(){const t=this.tn.fp();this.tn.$v().$t().L_(t,f(this.Dt()))}vp(t){if(null===this.Lv)return;if(1!==t){this.pp(),this.Gv.applySuggestedBitmapSize();const t=es(this.Gv);null!==t&&(t.useBitmapCoordinateSpace((t=>{this.mp(t),this.ze(t)})),this.tn.bp(t,this.Xv),this.wp(t),this.tn.bp(t,this.Yv),this.gp(t))}this.Jv.applySuggestedBitmapSize();const i=es(this.Jv);null!==i&&(i.useBitmapCoordinateSpace((({context:t,bitmapSize:i})=>{t.clearRect(0,0,i.width,i.height)})),this.Mp(i),this.tn.bp(i,this.Zv))}xp(){return this.Gv.bitmapSize}Sp(t,i,n){const s=this.xp();s.width>0&&s.height>0&&t.drawImage(this.Gv.canvasElement,i,n)}bt(){var t;null===(t=this.Ii)||void 0===t||t.Ha()}Qv(t){if(null===this.Ii||this.Ii.Ni()||!this.cn.handleScale.axisPressedMouseMove.price)return;const i=this.tn.$v().$t(),n=this.tn.fp();this.Nv=!0,i.O_(n,this.Ii,t.localY)}tp(t){if(null===this.Ii||!this.cn.handleScale.axisPressedMouseMove.price)return;const i=this.tn.$v().$t(),n=this.tn.fp(),s=this.Ii;i.B_(n,s,t.localY)}ip(){if(null===this.Ii||!this.cn.handleScale.axisPressedMouseMove.price)return;const t=this.tn.$v().$t(),i=this.tn.fp(),n=this.Ii;this.Nv&&(this.Nv=!1,t.V_(i,n))}np(t){if(null===this.Ii||!this.cn.handleScale.axisPressedMouseMove.price)return;const i=this.tn.$v().$t(),n=this.tn.fp();this.Nv=!1,i.V_(n,this.Ii)}sp(t){this.cn.handleScale.axisDoubleClickReset.price&&this.nr()}ep(t){if(null===this.Ii)return;!this.tn.$v().$t().W().handleScale.axisPressedMouseMove.price||this.Ii.Mh()||this.Ii.Bo()||this.kp(1)}rp(t){this.kp(0)}up(){const t=[],i=null===this.Ii?void 0:this.Ii;return(n=>{for(let s=0;s<n.length;++s){const e=n[s].Rn(this.tn.fp(),i);for(let i=0;i<e.length;i++)t.push(e[i])}})(this.tn.fp().Uo()),t}mp({context:t,bitmapSize:i}){const{width:n,height:s}=i,e=this.tn.fp().$t(),r=e.q(),h=e.bd();r===h?Y(t,0,0,n,s,r):K(t,0,0,n,s,r,h)}ze({context:t,bitmapSize:i,horizontalPixelRatio:n}){if(null===this.Lv||null===this.Ii||!this.Ii.W().borderVisible)return;t.fillStyle=this.Ii.W().borderColor;const s=Math.max(1,Math.floor(this.ap().C*n));let e;e=this.qv?i.width-s:0,t.fillRect(e,0,s,i.height)}wp(t){if(null===this.Lv||null===this.Ii)return;const i=this.Ii.Ha(),n=this.Ii.W(),s=this.ap(),e=this.qv?this.Lv.width-s.T:0;n.borderVisible&&n.ticksVisible&&t.useBitmapCoordinateSpace((({context:t,horizontalPixelRatio:r,verticalPixelRatio:h})=>{t.fillStyle=n.borderColor;const l=Math.max(1,Math.floor(h)),a=Math.floor(.5*h),o=Math.round(s.T*r);t.beginPath();for(const n of i)t.rect(Math.floor(e*r),Math.round(n.La*h)-a,o,l);t.fill()})),t.useMediaCoordinateSpace((({context:t})=>{var r;t.font=this._p(),t.fillStyle=null!==(r=n.textColor)&&void 0!==r?r:this.ko.textColor,t.textAlign=this.qv?"right":"left",t.textBaseline="middle";const h=this.qv?Math.round(e-s.A):Math.round(e+s.T+s.A),l=i.map((i=>this.Fv.Mi(t,i.so)));for(let n=i.length;n--;){const s=i[n];t.fillText(s.so,h,s.La+l[n])}}))}pp(){if(null===this.Lv||null===this.Ii)return;const t=[],i=this.Ii.Uo().slice(),n=this.tn.fp(),s=this.ap();this.Ii===n.pr()&&this.tn.fp().Uo().forEach((t=>{n.vr(t)&&i.push(t)}));const e=this.Ii;i.forEach((i=>{i.Rn(n,e).forEach((i=>{i.Bi(null),i.Vi()&&t.push(i)}))})),t.forEach((t=>t.Bi(t.ki())));this.Ii.W().alignLabels&&this.yp(t,s)}yp(t,i){if(null===this.Lv)return;const n=this.Lv.height/2,s=t.filter((t=>t.ki()<=n)),e=t.filter((t=>t.ki()>n));s.sort(((t,i)=>i.ki()-t.ki())),e.sort(((t,i)=>t.ki()-i.ki()));for(const n of t){const t=Math.floor(n.At(i)/2),s=n.ki();s>-t&&s<t&&n.Bi(t),s>this.Lv.height-t&&s<this.Lv.height+t&&n.Bi(this.Lv.height-t)}Ps(s,1,this.Lv.height,i),Ps(e,-1,this.Lv.height,i)}gp(t){if(null===this.Lv)return;const i=this.up(),n=this.ap(),s=this.qv?"right":"left";i.forEach((i=>{if(i.Ai()){i.gt(f(this.Ii)).X(t,n,this.Fv,s)}}))}Mp(t){if(null===this.Lv||null===this.Ii)return;const i=this.tn.$v().$t(),n=[],s=this.tn.fp(),e=i.Zc().Rn(s,this.Ii);e.length&&n.push(e);const r=this.ap(),h=this.qv?"right":"left";n.forEach((i=>{i.forEach((i=>{i.gt(f(this.Ii)).X(t,r,this.Fv,h)}))}))}kp(t){this.Kv.style.cursor=1===t?"ns-resize":"default"}fo(){const t=this.op();this.Wv<t&&this.tn.$v().$t().Kl(),this.Wv=t}_p(){return E(this.ko.fontSize,this.ko.fontFamily)}}function Ds(t,i){var n,s;return null!==(s=null===(n=t.ua)||void 0===n?void 0:n.call(t,i))&&void 0!==s?s:[]}function Os(t,i){var n,s;return null!==(s=null===(n=t.Pn)||void 0===n?void 0:n.call(t,i))&&void 0!==s?s:[]}function Bs(t,i){var n,s;return null!==(s=null===(n=t.Ji)||void 0===n?void 0:n.call(t,i))&&void 0!==s?s:[]}function Vs(t,i){var n,s;return null!==(s=null===(n=t.aa)||void 0===n?void 0:n.call(t,i))&&void 0!==s?s:[]}class As{constructor(t,i){this.Lv=Jn({width:0,height:0}),this.Cp=null,this.Tp=null,this.Pp=null,this.Rp=null,this.Dp=!1,this.Op=new C,this.Bp=new C,this.Vp=0,this.Ap=!1,this.zp=null,this.Ep=!1,this.Ip=null,this.Lp=null,this.jv=!1,this.Hv=()=>{this.jv||null===this.Np||this.$i().Uh()},this.Uv=()=>{this.jv||null===this.Np||this.$i().Uh()},this.Qd=t,this.Np=i,this.Np.W_().l(this.Fp.bind(this),this,!0),this.Wp=document.createElement("td"),this.Wp.style.padding="0",this.Wp.style.position="relative";const n=document.createElement("div");n.style.width="100%",n.style.height="100%",n.style.position="relative",n.style.overflow="hidden",this.jp=document.createElement("td"),this.jp.style.padding="0",this.Hp=document.createElement("td"),this.Hp.style.padding="0",this.Wp.appendChild(n),this.Gv=ds(n,Jn({width:16,height:16})),this.Gv.subscribeSuggestedBitmapSizeChanged(this.Hv);const s=this.Gv.canvasElement;s.style.position="absolute",s.style.zIndex="1",s.style.left="0",s.style.top="0",this.Jv=ds(n,Jn({width:16,height:16})),this.Jv.subscribeSuggestedBitmapSizeChanged(this.Uv);const e=this.Jv.canvasElement;e.style.position="absolute",e.style.zIndex="2",e.style.left="0",e.style.top="0",this.$p=document.createElement("tr"),this.$p.appendChild(this.jp),this.$p.appendChild(this.Wp),this.$p.appendChild(this.Hp),this.Up(),this.hp=new ws(this.Jv.canvasElement,this,{ev:()=>null===this.zp&&!this.Qd.W().handleScroll.vertTouchDrag,rv:()=>null===this.zp&&!this.Qd.W().handleScroll.horzTouchDrag})}S(){null!==this.Cp&&this.Cp.S(),null!==this.Tp&&this.Tp.S(),this.Pp=null,this.Jv.unsubscribeSuggestedBitmapSizeChanged(this.Uv),fs(this.Jv.canvasElement),this.Jv.dispose(),this.Gv.unsubscribeSuggestedBitmapSizeChanged(this.Hv),fs(this.Gv.canvasElement),this.Gv.dispose(),null!==this.Np&&this.Np.W_().p(this),this.hp.S()}fp(){return f(this.Np)}qp(t){var i,n;null!==this.Np&&this.Np.W_().p(this),this.Np=t,null!==this.Np&&this.Np.W_().l(As.prototype.Fp.bind(this),this,!0),this.Up(),this.Qd.Yp().indexOf(this)===this.Qd.Yp().length-1?(this.Pp=null!==(i=this.Pp)&&void 0!==i?i:new cs(this.Wp,this.Qd),this.Pp.bt()):(null===(n=this.Pp)||void 0===n||n.if(),this.Pp=null)}$v(){return this.Qd}lp(){return this.$p}Up(){if(null!==this.Np&&(this.Zp(),0!==this.$i().wt().length)){if(null!==this.Cp){const t=this.Np.R_();this.Cp.Gi(f(t))}if(null!==this.Tp){const t=this.Np.D_();this.Tp.Gi(f(t))}}}Xp(){null!==this.Cp&&this.Cp.bt(),null!==this.Tp&&this.Tp.bt()}M_(){return null!==this.Np?this.Np.M_():0}x_(t){this.Np&&this.Np.x_(t)}Qf(t){if(!this.Np)return;this.Kp();const i=t.localX,n=t.localY;this.Gp(i,n,t)}bv(t){this.Kp(),this.Jp(),this.Gp(t.localX,t.localY,t)}tv(t){var i;if(!this.Np)return;this.Kp();const n=t.localX,s=t.localY;this.Gp(n,s,t);const e=this.wr(n,s);this.Qd.Qp(null!==(i=null==e?void 0:e.Iv)&&void 0!==i?i:null),this.$i().jc(e&&{Hc:e.Hc,zv:e.zv})}dv(t){null!==this.Np&&(this.Kp(),this.tm(t))}qf(t){null!==this.Np&&this.im(this.Bp,t)}jf(t){this.qf(t)}av(t){this.Kp(),this.nm(t),this.Gp(t.localX,t.localY,t)}cv(t){null!==this.Np&&(this.Kp(),this.Ap=!1,this.sm(t))}uv(t){null!==this.Np&&this.tm(t)}Rv(t){if(this.Ap=!0,null===this.zp){const i={x:t.localX,y:t.localY};this.rm(i,i,t)}}Pv(t){null!==this.Np&&(this.Kp(),this.Np.$t().jc(null),this.hm())}lm(){return this.Op}am(){return this.Bp}xv(){this.Vp=1,this.$i().Un()}Sv(t,i){if(!this.Qd.W().handleScale.pinch)return;const n=5*(i-this.Vp);this.Vp=i,this.$i().Qc(t.nt,n)}pv(t){this.Ap=!1,this.Ep=null!==this.zp,this.Jp();const i=this.$i().Zc();null!==this.zp&&i.yt()&&(this.Ip={x:i.Yt(),y:i.Zt()},this.zp={x:t.localX,y:t.localY})}hv(t){if(null===this.Np)return;const i=t.localX,n=t.localY;if(null===this.zp)this.nm(t);else{this.Ep=!1;const s=f(this.Ip),e=s.x+(i-this.zp.x),r=s.y+(n-this.zp.y);this.Gp(e,r,t)}}_v(t){0===this.$v().W().trackingMode.exitMode&&(this.Ep=!0),this.om(),this.sm(t)}wr(t,i){const n=this.Np;return null===n?null:function(t,i,n){const s=t.Uo(),e=function(t,i,n){var s,e;let r,h;for(const o of t){const t=null!==(e=null===(s=o.va)||void 0===s?void 0:s.call(o,i,n))&&void 0!==e?e:[];for(const i of t)l=i.zOrder,(!(a=null==r?void 0:r.zOrder)||"top"===l&&"top"!==a||"normal"===l&&"bottom"===a)&&(r=i,h=o)}var l,a;return r&&h?{Ev:r,Hc:h}:null}(s,i,n);if("top"===(null==e?void 0:e.Ev.zOrder))return ys(e);for(const r of s){if(e&&e.Hc===r&&"bottom"!==e.Ev.zOrder&&!e.Ev.isBackground)return ys(e);const s=Cs(r.Pn(t),i,n);if(null!==s)return{Hc:r,Vv:s.Vv,zv:s.zv};if(e&&e.Hc===r&&"bottom"!==e.Ev.zOrder&&e.Ev.isBackground)return ys(e)}return(null==e?void 0:e.Ev)?ys(e):null}(n,t,i)}_m(t,i){f("left"===i?this.Cp:this.Tp).cp(Jn({width:t,height:this.Lv.height}))}um(){return this.Lv}cp(t){Qn(this.Lv,t)||(this.Lv=t,this.jv=!0,this.Gv.resizeCanvasElement(t),this.Jv.resizeCanvasElement(t),this.jv=!1,this.Wp.style.width=t.width+"px",this.Wp.style.height=t.height+"px")}dm(){const t=f(this.Np);t.P_(t.R_()),t.P_(t.D_());for(const i of t.Va())if(t.vr(i)){const n=i.Dt();null!==n&&t.P_(n),i.On()}}xp(){return this.Gv.bitmapSize}Sp(t,i,n){const s=this.xp();s.width>0&&s.height>0&&t.drawImage(this.Gv.canvasElement,i,n)}vp(t){if(0===t)return;if(null===this.Np)return;if(t>1&&this.dm(),null!==this.Cp&&this.Cp.vp(t),null!==this.Tp&&this.Tp.vp(t),1!==t){this.Gv.applySuggestedBitmapSize();const t=es(this.Gv);null!==t&&(t.useBitmapCoordinateSpace((t=>{this.mp(t)})),this.Np&&(this.fm(t,Ds),this.vm(t),this.pm(t),this.fm(t,Os),this.fm(t,Bs)))}this.Jv.applySuggestedBitmapSize();const i=es(this.Jv);null!==i&&(i.useBitmapCoordinateSpace((({context:t,bitmapSize:i})=>{t.clearRect(0,0,i.width,i.height)})),this.bm(i),this.fm(i,Vs))}wm(){return this.Cp}gm(){return this.Tp}bp(t,i){this.fm(t,i)}Fp(){null!==this.Np&&this.Np.W_().p(this),this.Np=null}tm(t){this.im(this.Op,t)}im(t,i){const n=i.localX,s=i.localY;t.M()&&t.m(this.$i().St().Nu(n),{x:n,y:s},i)}mp({context:t,bitmapSize:i}){const{width:n,height:s}=i,e=this.$i(),r=e.q(),h=e.bd();r===h?Y(t,0,0,n,s,h):K(t,0,0,n,s,r,h)}vm(t){const i=f(this.Np).j_().qh().gt();null!==i&&i.X(t,!1)}pm(t){const i=this.$i().Yc();this.Mm(t,Os,vs,i),this.Mm(t,Os,ps,i)}bm(t){this.Mm(t,Os,ps,this.$i().Zc())}fm(t,i){const n=f(this.Np).Uo();for(const s of n)this.Mm(t,i,vs,s);for(const s of n)this.Mm(t,i,ps,s)}Mm(t,i,n,s){const e=f(this.Np),r=e.$t().Wc(),h=null!==r&&r.Hc===s,l=null!==r&&h&&void 0!==r.zv?r.zv.Mr:void 0;ms(i,(i=>n(i,t,h,l)),s,e)}Zp(){if(null===this.Np)return;const t=this.Qd,i=this.Np.R_().W().visible,n=this.Np.D_().W().visible;i||null===this.Cp||(this.jp.removeChild(this.Cp.lp()),this.Cp.S(),this.Cp=null),n||null===this.Tp||(this.Hp.removeChild(this.Tp.lp()),this.Tp.S(),this.Tp=null);const s=t.$t().ud();i&&null===this.Cp&&(this.Cp=new Rs(this,t.W(),s,"left"),this.jp.appendChild(this.Cp.lp())),n&&null===this.Tp&&(this.Tp=new Rs(this,t.W(),s,"right"),this.Hp.appendChild(this.Tp.lp()))}xm(t){return t.Dv&&this.Ap||null!==this.zp}Sm(t){return Math.max(0,Math.min(t,this.Lv.width-1))}km(t){return Math.max(0,Math.min(t,this.Lv.height-1))}Gp(t,i,n){this.$i().ld(this.Sm(t),this.km(i),n,f(this.Np))}hm(){this.$i().od()}om(){this.Ep&&(this.zp=null,this.hm())}rm(t,i,n){this.zp=t,this.Ep=!1,this.Gp(i.x,i.y,n);const s=this.$i().Zc();this.Ip={x:s.Yt(),y:s.Zt()}}$i(){return this.Qd.$t()}sm(t){if(!this.Dp)return;const i=this.$i(),n=this.fp();if(i.E_(n,n.vn()),this.Rp=null,this.Dp=!1,i.ed(),null!==this.Lp){const t=performance.now(),n=i.St();this.Lp.Or(n.Hu(),t),this.Lp.Qu(t)||i.Zn(this.Lp)}}Kp(){this.zp=null}Jp(){if(!this.Np)return;if(this.$i().Un(),document.activeElement!==document.body&&document.activeElement!==document.documentElement)f(document.activeElement).blur();else{const t=document.getSelection();null!==t&&t.removeAllRanges()}!this.Np.vn().Ni()&&this.$i().St().Ni()}nm(t){if(null===this.Np)return;const i=this.$i(),n=i.St();if(n.Ni())return;const s=this.Qd.W(),e=s.handleScroll,r=s.kineticScroll;if((!e.pressedMouseMove||t.Dv)&&(!e.horzTouchDrag&&!e.vertTouchDrag||!t.Dv))return;const h=this.Np.vn(),l=performance.now();if(null!==this.Rp||this.xm(t)||(this.Rp={x:t.clientX,y:t.clientY,Bd:l,ym:t.localX,Cm:t.localY}),null!==this.Rp&&!this.Dp&&(this.Rp.x!==t.clientX||this.Rp.y!==t.clientY)){if(t.Dv&&r.touch||!t.Dv&&r.mouse){const t=n.le();this.Lp=new us(.2/t,7/t,.997,15/t),this.Lp.Yd(n.Hu(),this.Rp.Bd)}else this.Lp=null;h.Ni()||i.A_(this.Np,h,t.localY),i.nd(t.localX),this.Dp=!0}this.Dp&&(h.Ni()||i.z_(this.Np,h,t.localY),i.sd(t.localX),null!==this.Lp&&this.Lp.Yd(n.Hu(),l))}}class zs{constructor(t,i,n,s,e){this.ft=!0,this.Lv=Jn({width:0,height:0}),this.Hv=()=>this.vp(3),this.qv="left"===t,this.Bc=n.ud,this.cn=i,this.Tm=s,this.Pm=e,this.Kv=document.createElement("div"),this.Kv.style.width="25px",this.Kv.style.height="100%",this.Kv.style.overflow="hidden",this.Gv=ds(this.Kv,Jn({width:16,height:16})),this.Gv.subscribeSuggestedBitmapSizeChanged(this.Hv)}S(){this.Gv.unsubscribeSuggestedBitmapSizeChanged(this.Hv),fs(this.Gv.canvasElement),this.Gv.dispose()}lp(){return this.Kv}um(){return this.Lv}cp(t){Qn(this.Lv,t)||(this.Lv=t,this.Gv.resizeCanvasElement(t),this.Kv.style.width=\`\${t.width}px\`,this.Kv.style.height=\`\${t.height}px\`,this.ft=!0)}vp(t){if(t<3&&!this.ft)return;if(0===this.Lv.width||0===this.Lv.height)return;this.ft=!1,this.Gv.applySuggestedBitmapSize();const i=es(this.Gv);null!==i&&i.useBitmapCoordinateSpace((t=>{this.mp(t),this.ze(t)}))}xp(){return this.Gv.bitmapSize}Sp(t,i,n){const s=this.xp();s.width>0&&s.height>0&&t.drawImage(this.Gv.canvasElement,i,n)}ze({context:t,bitmapSize:i,horizontalPixelRatio:n,verticalPixelRatio:s}){if(!this.Tm())return;t.fillStyle=this.cn.timeScale.borderColor;const e=Math.floor(this.Bc.W().C*n),r=Math.floor(this.Bc.W().C*s),h=this.qv?i.width-e:0;t.fillRect(h,0,e,r)}mp({context:t,bitmapSize:i}){Y(t,0,0,i.width,i.height,this.Pm())}}function Es(t){return i=>{var n,s;return null!==(s=null===(n=i.fa)||void 0===n?void 0:n.call(i,t))&&void 0!==s?s:[]}}const Is=Es("normal"),Ls=Es("top"),Ns=Es("bottom");class Fs{constructor(t,i){this.Rm=null,this.Dm=null,this.k=null,this.Om=!1,this.Lv=Jn({width:0,height:0}),this.Bm=new C,this.Fv=new Jt(5),this.jv=!1,this.Hv=()=>{this.jv||this.Qd.$t().Uh()},this.Uv=()=>{this.jv||this.Qd.$t().Uh()},this.Qd=t,this.q_=i,this.cn=t.W().layout,this.Xd=document.createElement("tr"),this.Vm=document.createElement("td"),this.Vm.style.padding="0",this.Am=document.createElement("td"),this.Am.style.padding="0",this.Kv=document.createElement("td"),this.Kv.style.height="25px",this.Kv.style.padding="0",this.zm=document.createElement("div"),this.zm.style.width="100%",this.zm.style.height="100%",this.zm.style.position="relative",this.zm.style.overflow="hidden",this.Kv.appendChild(this.zm),this.Gv=ds(this.zm,Jn({width:16,height:16})),this.Gv.subscribeSuggestedBitmapSizeChanged(this.Hv);const n=this.Gv.canvasElement;n.style.position="absolute",n.style.zIndex="1",n.style.left="0",n.style.top="0",this.Jv=ds(this.zm,Jn({width:16,height:16})),this.Jv.subscribeSuggestedBitmapSizeChanged(this.Uv);const s=this.Jv.canvasElement;s.style.position="absolute",s.style.zIndex="2",s.style.left="0",s.style.top="0",this.Xd.appendChild(this.Vm),this.Xd.appendChild(this.Kv),this.Xd.appendChild(this.Am),this.Em(),this.Qd.$t().g_().l(this.Em.bind(this),this),this.hp=new ws(this.Jv.canvasElement,this,{ev:()=>!0,rv:()=>!this.Qd.W().handleScroll.horzTouchDrag})}S(){this.hp.S(),null!==this.Rm&&this.Rm.S(),null!==this.Dm&&this.Dm.S(),this.Jv.unsubscribeSuggestedBitmapSizeChanged(this.Uv),fs(this.Jv.canvasElement),this.Jv.dispose(),this.Gv.unsubscribeSuggestedBitmapSizeChanged(this.Hv),fs(this.Gv.canvasElement),this.Gv.dispose()}lp(){return this.Xd}Im(){return this.Rm}Lm(){return this.Dm}bv(t){if(this.Om)return;this.Om=!0;const i=this.Qd.$t();!i.St().Ni()&&this.Qd.W().handleScale.axisPressedMouseMove.time&&i.Jc(t.localX)}pv(t){this.bv(t)}wv(){const t=this.Qd.$t();!t.St().Ni()&&this.Om&&(this.Om=!1,this.Qd.W().handleScale.axisPressedMouseMove.time&&t.hd())}av(t){const i=this.Qd.$t();!i.St().Ni()&&this.Qd.W().handleScale.axisPressedMouseMove.time&&i.rd(t.localX)}hv(t){this.av(t)}cv(){this.Om=!1;const t=this.Qd.$t();t.St().Ni()&&!this.Qd.W().handleScale.axisPressedMouseMove.time||t.hd()}_v(){this.cv()}qf(){this.Qd.W().handleScale.axisDoubleClickReset.time&&this.Qd.$t().Kn()}jf(){this.qf()}Qf(){this.Qd.$t().W().handleScale.axisPressedMouseMove.time&&this.kp(1)}Pv(){this.kp(0)}um(){return this.Lv}Nm(){return this.Bm}Fm(t,i,n){Qn(this.Lv,t)||(this.Lv=t,this.jv=!0,this.Gv.resizeCanvasElement(t),this.Jv.resizeCanvasElement(t),this.jv=!1,this.Kv.style.width=\`\${t.width}px\`,this.Kv.style.height=\`\${t.height}px\`,this.Bm.m(t)),null!==this.Rm&&this.Rm.cp(Jn({width:i,height:t.height})),null!==this.Dm&&this.Dm.cp(Jn({width:n,height:t.height}))}Wm(){const t=this.jm();return Math.ceil(t.C+t.T+t.P+t.L+t.V+t.Hm)}bt(){this.Qd.$t().St().Ha()}xp(){return this.Gv.bitmapSize}Sp(t,i,n){const s=this.xp();s.width>0&&s.height>0&&t.drawImage(this.Gv.canvasElement,i,n)}vp(t){if(0===t)return;if(1!==t){this.Gv.applySuggestedBitmapSize();const i=es(this.Gv);null!==i&&(i.useBitmapCoordinateSpace((t=>{this.mp(t),this.ze(t),this.$m(i,Ns)})),this.wp(i),this.$m(i,Is)),null!==this.Rm&&this.Rm.vp(t),null!==this.Dm&&this.Dm.vp(t)}this.Jv.applySuggestedBitmapSize();const i=es(this.Jv);null!==i&&(i.useBitmapCoordinateSpace((({context:t,bitmapSize:i})=>{t.clearRect(0,0,i.width,i.height)})),this.Um([...this.Qd.$t().wt(),this.Qd.$t().Zc()],i),this.$m(i,Ls))}$m(t,i){const n=this.Qd.$t().wt();for(const s of n)ms(i,(i=>vs(i,t,!1,void 0)),s,void 0);for(const s of n)ms(i,(i=>ps(i,t,!1,void 0)),s,void 0)}mp({context:t,bitmapSize:i}){Y(t,0,0,i.width,i.height,this.Qd.$t().bd())}ze({context:t,bitmapSize:i,verticalPixelRatio:n}){if(this.Qd.W().timeScale.borderVisible){t.fillStyle=this.qm();const s=Math.max(1,Math.floor(this.jm().C*n));t.fillRect(0,0,i.width,s)}}wp(t){const i=this.Qd.$t().St(),n=i.Ha();if(!n||0===n.length)return;const s=this.q_.maxTickMarkWeight(n),e=this.jm(),r=i.W();r.borderVisible&&r.ticksVisible&&t.useBitmapCoordinateSpace((({context:t,horizontalPixelRatio:i,verticalPixelRatio:s})=>{t.strokeStyle=this.qm(),t.fillStyle=this.qm();const r=Math.max(1,Math.floor(i)),h=Math.floor(.5*i);t.beginPath();const l=Math.round(e.T*s);for(let s=n.length;s--;){const e=Math.round(n[s].coord*i);t.rect(e-h,0,r,l)}t.fill()})),t.useMediaCoordinateSpace((({context:t})=>{const i=e.C+e.T+e.L+e.P/2;t.textAlign="center",t.textBaseline="middle",t.fillStyle=this.$(),t.font=this._p();for(const e of n)if(e.weight<s){const n=e.needAlignCoordinate?this.Ym(t,e.coord,e.label):e.coord;t.fillText(e.label,n,i)}this.Qd.W().timeScale.allowBoldLabels&&(t.font=this.Zm());for(const e of n)if(e.weight>=s){const n=e.needAlignCoordinate?this.Ym(t,e.coord,e.label):e.coord;t.fillText(e.label,n,i)}}))}Ym(t,i,n){const s=this.Fv.xi(t,n),e=s/2,r=Math.floor(i-e)+.5;return r<0?i+=Math.abs(0-r):r+s>this.Lv.width&&(i-=Math.abs(this.Lv.width-(r+s))),i}Um(t,i){const n=this.jm();for(const s of t)for(const t of s.Qi())t.gt().X(i,n)}qm(){return this.Qd.W().timeScale.borderColor}$(){return this.cn.textColor}j(){return this.cn.fontSize}_p(){return E(this.j(),this.cn.fontFamily)}Zm(){return E(this.j(),this.cn.fontFamily,"bold")}jm(){null===this.k&&(this.k={C:1,N:NaN,L:NaN,V:NaN,ji:NaN,T:5,P:NaN,R:"",Wi:new Jt,Hm:0});const t=this.k,i=this._p();if(t.R!==i){const n=this.j();t.P=n,t.R=i,t.L=3*n/12,t.V=3*n/12,t.ji=9*n/12,t.N=0,t.Hm=4*n/12,t.Wi.nr()}return this.k}kp(t){this.Kv.style.cursor=1===t?"ew-resize":"default"}Em(){const t=this.Qd.$t(),i=t.W();i.leftPriceScale.visible||null===this.Rm||(this.Vm.removeChild(this.Rm.lp()),this.Rm.S(),this.Rm=null),i.rightPriceScale.visible||null===this.Dm||(this.Am.removeChild(this.Dm.lp()),this.Dm.S(),this.Dm=null);const n={ud:this.Qd.$t().ud()},s=()=>i.leftPriceScale.borderVisible&&t.St().W().borderVisible,e=()=>t.bd();i.leftPriceScale.visible&&null===this.Rm&&(this.Rm=new zs("left",i,n,s,e),this.Vm.appendChild(this.Rm.lp())),i.rightPriceScale.visible&&null===this.Dm&&(this.Dm=new zs("right",i,n,s,e),this.Am.appendChild(this.Dm.lp()))}}const Ws=!!rs&&!!navigator.userAgentData&&navigator.userAgentData.brands.some((t=>t.brand.includes("Chromium")))&&!!rs&&((null===(js=null===navigator||void 0===navigator?void 0:navigator.userAgentData)||void 0===js?void 0:js.platform)?"Windows"===navigator.userAgentData.platform:navigator.userAgent.toLowerCase().indexOf("win")>=0);var js;class Hs{constructor(t,i,n){var s;this.Xm=[],this.Km=0,this.ho=0,this.__=0,this.Gm=0,this.Jm=0,this.Qm=null,this.tb=!1,this.Op=new C,this.Bp=new C,this.Rc=new C,this.ib=null,this.nb=null,this.Jd=t,this.cn=i,this.q_=n,this.Xd=document.createElement("div"),this.Xd.classList.add("tv-lightweight-charts"),this.Xd.style.overflow="hidden",this.Xd.style.direction="ltr",this.Xd.style.width="100%",this.Xd.style.height="100%",(s=this.Xd).style.userSelect="none",s.style.webkitUserSelect="none",s.style.msUserSelect="none",s.style.MozUserSelect="none",s.style.webkitTapHighlightColor="transparent",this.sb=document.createElement("table"),this.sb.setAttribute("cellspacing","0"),this.Xd.appendChild(this.sb),this.eb=this.rb.bind(this),$s(this.cn)&&this.hb(!0),this.$i=new Vn(this.Oc.bind(this),this.cn,n),this.$t().Xc().l(this.lb.bind(this),this),this.ab=new Fs(this,this.q_),this.sb.appendChild(this.ab.lp());const e=i.autoSize&&this.ob();let r=this.cn.width,h=this.cn.height;if(e||0===r||0===h){const i=t.getBoundingClientRect();r=r||i.width,h=h||i.height}this._b(r,h),this.ub(),t.appendChild(this.Xd),this.cb(),this.$i.St().ec().l(this.$i.Kl.bind(this.$i),this),this.$i.g_().l(this.$i.Kl.bind(this.$i),this)}$t(){return this.$i}W(){return this.cn}Yp(){return this.Xm}fb(){return this.ab}S(){this.hb(!1),0!==this.Km&&window.cancelAnimationFrame(this.Km),this.$i.Xc().p(this),this.$i.St().ec().p(this),this.$i.g_().p(this),this.$i.S();for(const t of this.Xm)this.sb.removeChild(t.lp()),t.lm().p(this),t.am().p(this),t.S();this.Xm=[],f(this.ab).S(),null!==this.Xd.parentElement&&this.Xd.parentElement.removeChild(this.Xd),this.Rc.S(),this.Op.S(),this.Bp.S(),this.pb()}_b(t,i,n=!1){if(this.ho===i&&this.__===t)return;const s=function(t){const i=Math.floor(t.width),n=Math.floor(t.height);return Jn({width:i-i%2,height:n-n%2})}(Jn({width:t,height:i}));this.ho=s.height,this.__=s.width;const e=this.ho+"px",r=this.__+"px";f(this.Xd).style.height=e,f(this.Xd).style.width=r,this.sb.style.height=e,this.sb.style.width=r,n?this.mb(lt.es(),performance.now()):this.$i.Kl()}vp(t){void 0===t&&(t=lt.es());for(let i=0;i<this.Xm.length;i++)this.Xm[i].vp(t.Hn(i).Fn);this.cn.timeScale.visible&&this.ab.vp(t.jn())}$h(t){const i=$s(this.cn);this.$i.$h(t);const n=$s(this.cn);n!==i&&this.hb(n),this.cb(),this.bb(t)}lm(){return this.Op}am(){return this.Bp}Xc(){return this.Rc}wb(){null!==this.Qm&&(this.mb(this.Qm,performance.now()),this.Qm=null);const t=this.gb(null),i=document.createElement("canvas");i.width=t.width,i.height=t.height;const n=f(i.getContext("2d"));return this.gb(n),i}Mb(t){if("left"===t&&!this.xb())return 0;if("right"===t&&!this.Sb())return 0;if(0===this.Xm.length)return 0;return f("left"===t?this.Xm[0].wm():this.Xm[0].gm()).dp()}kb(){return this.cn.autoSize&&null!==this.ib}yb(){return this.Xd}Qp(t){this.nb=t,this.nb?this.yb().style.setProperty("cursor",t):this.yb().style.removeProperty("cursor")}Cb(){return this.nb}Tb(){return d(this.Xm[0]).um()}bb(t){(void 0!==t.autoSize||!this.ib||void 0===t.width&&void 0===t.height)&&(t.autoSize&&!this.ib&&this.ob(),!1===t.autoSize&&null!==this.ib&&this.pb(),t.autoSize||void 0===t.width&&void 0===t.height||this._b(t.width||this.__,t.height||this.ho))}gb(t){let i=0,n=0;const s=this.Xm[0],e=(i,n)=>{let s=0;for(let e=0;e<this.Xm.length;e++){const r=this.Xm[e],h=f("left"===i?r.wm():r.gm()),l=h.xp();null!==t&&h.Sp(t,n,s),s+=l.height}};if(this.xb()){e("left",0);i+=f(s.wm()).xp().width}for(let s=0;s<this.Xm.length;s++){const e=this.Xm[s],r=e.xp();null!==t&&e.Sp(t,i,n),n+=r.height}if(i+=s.xp().width,this.Sb()){e("right",i);i+=f(s.gm()).xp().width}const r=(i,n,s)=>{f("left"===i?this.ab.Im():this.ab.Lm()).Sp(f(t),n,s)};if(this.cn.timeScale.visible){const i=this.ab.xp();if(null!==t){let e=0;this.xb()&&(r("left",e,n),e=f(s.wm()).xp().width),this.ab.Sp(t,e,n),e+=i.width,this.Sb()&&r("right",e,n)}n+=i.height}return Jn({width:i,height:n})}Pb(){let t=0,i=0,n=0;for(const s of this.Xm)this.xb()&&(i=Math.max(i,f(s.wm()).op(),this.cn.leftPriceScale.minimumWidth)),this.Sb()&&(n=Math.max(n,f(s.gm()).op(),this.cn.rightPriceScale.minimumWidth)),t+=s.M_();i=as(i),n=as(n);const s=this.__,e=this.ho,r=Math.max(s-i-n,0),h=this.cn.timeScale.visible;let l=h?Math.max(this.ab.Wm(),this.cn.timeScale.minimumHeight):0;var a;l=(a=l)+a%2;const o=0+l,_=e<o?0:e-o,u=_/t;let c=0;for(let t=0;t<this.Xm.length;++t){const s=this.Xm[t];s.qp(this.$i.qc()[t]);let e=0,h=0;h=t===this.Xm.length-1?_-c:Math.round(s.M_()*u),e=Math.max(h,2),c+=e,s.cp(Jn({width:r,height:e})),this.xb()&&s._m(i,"left"),this.Sb()&&s._m(n,"right"),s.fp()&&this.$i.Kc(s.fp(),e)}this.ab.Fm(Jn({width:h?r:0,height:l}),h?i:0,h?n:0),this.$i.S_(r),this.Gm!==i&&(this.Gm=i),this.Jm!==n&&(this.Jm=n)}hb(t){t?this.Xd.addEventListener("wheel",this.eb,{passive:!1}):this.Xd.removeEventListener("wheel",this.eb)}Rb(t){switch(t.deltaMode){case t.DOM_DELTA_PAGE:return 120;case t.DOM_DELTA_LINE:return 32}return Ws?1/window.devicePixelRatio:1}rb(t){if(!(0!==t.deltaX&&this.cn.handleScroll.mouseWheel||0!==t.deltaY&&this.cn.handleScale.mouseWheel))return;const i=this.Rb(t),n=i*t.deltaX/100,s=-i*t.deltaY/100;if(t.cancelable&&t.preventDefault(),0!==s&&this.cn.handleScale.mouseWheel){const i=Math.sign(s)*Math.min(1,Math.abs(s)),n=t.clientX-this.Xd.getBoundingClientRect().left;this.$t().Qc(n,i)}0!==n&&this.cn.handleScroll.mouseWheel&&this.$t().td(-80*n)}mb(t,i){var n;const s=t.jn();3===s&&this.Db(),3!==s&&2!==s||(this.Ob(t),this.Bb(t,i),this.ab.bt(),this.Xm.forEach((t=>{t.Xp()})),3===(null===(n=this.Qm)||void 0===n?void 0:n.jn())&&(this.Qm.ts(t),this.Db(),this.Ob(this.Qm),this.Bb(this.Qm,i),t=this.Qm,this.Qm=null)),this.vp(t)}Bb(t,i){for(const n of t.Qn())this.ns(n,i)}Ob(t){const i=this.$i.qc();for(let n=0;n<i.length;n++)t.Hn(n).Wn&&i[n].N_()}ns(t,i){const n=this.$i.St();switch(t.qn){case 0:n.hc();break;case 1:n.lc(t.Ot);break;case 2:n.Gn(t.Ot);break;case 3:n.Jn(t.Ot);break;case 4:n.qu();break;case 5:t.Ot.Qu(i)||n.Jn(t.Ot.tc(i))}}Oc(t){null!==this.Qm?this.Qm.ts(t):this.Qm=t,this.tb||(this.tb=!0,this.Km=window.requestAnimationFrame((t=>{if(this.tb=!1,this.Km=0,null!==this.Qm){const i=this.Qm;this.Qm=null,this.mb(i,t);for(const n of i.Qn())if(5===n.qn&&!n.Ot.Qu(t)){this.$t().Zn(n.Ot);break}}})))}Db(){this.ub()}ub(){const t=this.$i.qc(),i=t.length,n=this.Xm.length;for(let t=i;t<n;t++){const t=d(this.Xm.pop());this.sb.removeChild(t.lp()),t.lm().p(this),t.am().p(this),t.S()}for(let s=n;s<i;s++){const i=new As(this,t[s]);i.lm().l(this.Vb.bind(this),this),i.am().l(this.Ab.bind(this),this),this.Xm.push(i),this.sb.insertBefore(i.lp(),this.ab.lp())}for(let n=0;n<i;n++){const i=t[n],s=this.Xm[n];s.fp()!==i?s.qp(i):s.Up()}this.cb(),this.Pb()}zb(t,i,n){var s;const e=new Map;if(null!==t){this.$i.wt().forEach((i=>{const n=i.zn().ll(t);null!==n&&e.set(i,n)}))}let r;if(null!==t){const i=null===(s=this.$i.St().Ui(t))||void 0===s?void 0:s.originalTime;void 0!==i&&(r=i)}const h=this.$t().Wc(),l=null!==h&&h.Hc instanceof Yi?h.Hc:void 0,a=null!==h&&void 0!==h.zv?h.zv.gr:void 0;return{Eb:r,ee:null!=t?t:void 0,Ib:null!=i?i:void 0,Lb:l,Nb:e,Fb:a,Wb:null!=n?n:void 0}}Vb(t,i,n){this.Op.m((()=>this.zb(t,i,n)))}Ab(t,i,n){this.Bp.m((()=>this.zb(t,i,n)))}lb(t,i,n){this.Rc.m((()=>this.zb(t,i,n)))}cb(){const t=this.cn.timeScale.visible?"":"none";this.ab.lp().style.display=t}xb(){return this.Xm[0].fp().R_().W().visible}Sb(){return this.Xm[0].fp().D_().W().visible}ob(){return"ResizeObserver"in window&&(this.ib=new ResizeObserver((t=>{const i=t.find((t=>t.target===this.Jd));i&&this._b(i.contentRect.width,i.contentRect.height)})),this.ib.observe(this.Jd,{box:"border-box"}),!0)}pb(){null!==this.ib&&this.ib.disconnect(),this.ib=null}}function $s(t){return Boolean(t.handleScroll.mouseWheel||t.handleScale.mouseWheel)}function Us(t){return function(t){return void 0!==t.open}(t)||function(t){return void 0!==t.value}(t)}function qs(t,i){var n={};for(var s in t)Object.prototype.hasOwnProperty.call(t,s)&&i.indexOf(s)<0&&(n[s]=t[s]);if(null!=t&&"function"==typeof Object.getOwnPropertySymbols){var e=0;for(s=Object.getOwnPropertySymbols(t);e<s.length;e++)i.indexOf(s[e])<0&&Object.prototype.propertyIsEnumerable.call(t,s[e])&&(n[s[e]]=t[s[e]])}return n}function Ys(t,i,n,s){const e=n.value,r={ee:i,ot:t,Ot:[e,e,e,e],Eb:s};return void 0!==n.color&&(r.O=n.color),r}function Zs(t,i,n,s){const e=n.value,r={ee:i,ot:t,Ot:[e,e,e,e],Eb:s};return void 0!==n.lineColor&&(r.lt=n.lineColor),void 0!==n.topColor&&(r.Ps=n.topColor),void 0!==n.bottomColor&&(r.Rs=n.bottomColor),r}function Xs(t,i,n,s){const e=n.value,r={ee:i,ot:t,Ot:[e,e,e,e],Eb:s};return void 0!==n.topLineColor&&(r.Re=n.topLineColor),void 0!==n.bottomLineColor&&(r.De=n.bottomLineColor),void 0!==n.topFillColor1&&(r.ke=n.topFillColor1),void 0!==n.topFillColor2&&(r.ye=n.topFillColor2),void 0!==n.bottomFillColor1&&(r.Ce=n.bottomFillColor1),void 0!==n.bottomFillColor2&&(r.Te=n.bottomFillColor2),r}function Ks(t,i,n,s){const e={ee:i,ot:t,Ot:[n.open,n.high,n.low,n.close],Eb:s};return void 0!==n.color&&(e.O=n.color),e}function Gs(t,i,n,s){const e={ee:i,ot:t,Ot:[n.open,n.high,n.low,n.close],Eb:s};return void 0!==n.color&&(e.O=n.color),void 0!==n.borderColor&&(e.Bt=n.borderColor),void 0!==n.wickColor&&(e.Xh=n.wickColor),e}function Js(t,i,n,s,e){const r=d(e)(n),h=Math.max(...r),l=Math.min(...r),a=r[r.length-1],o=[a,h,l,a],_=n,{time:u,color:c}=_;return{ee:i,ot:t,Ot:o,Eb:s,$e:qs(_,["time","color"]),O:c}}function Qs(t){return void 0!==t.Ot}function te(t,i){return void 0!==i.customValues&&(t.jb=i.customValues),t}function ie(t){return(i,n,s,e,r,h)=>function(t,i){return i?i(t):void 0===(n=t).open&&void 0===n.value;var n}(s,h)?te({ot:i,ee:n,Eb:e},s):te(t(i,n,s,e,r),s)}function ne(t){return{Candlestick:ie(Gs),Bar:ie(Ks),Area:ie(Zs),Baseline:ie(Xs),Histogram:ie(Ys),Line:ie(Ys),Custom:ie(Js)}[t]}function se(t){return{ee:0,Hb:new Map,la:t}}function ee(t,i){if(void 0!==t&&0!==t.length)return{$b:i.key(t[0].ot),Ub:i.key(t[t.length-1].ot)}}function re(t){let i;return t.forEach((t=>{void 0===i&&(i=t.Eb)})),d(i)}class he{constructor(t){this.qb=new Map,this.Yb=new Map,this.Zb=new Map,this.Xb=[],this.q_=t}S(){this.qb.clear(),this.Yb.clear(),this.Zb.clear(),this.Xb=[]}Kb(t,i){let n=0!==this.qb.size,s=!1;const e=this.Yb.get(t);if(void 0!==e)if(1===this.Yb.size)n=!1,s=!0,this.qb.clear();else for(const i of this.Xb)i.pointData.Hb.delete(t)&&(s=!0);let r=[];if(0!==i.length){const n=i.map((t=>t.time)),e=this.q_.createConverterToInternalObj(i),h=ne(t.Qh()),l=t.Ca(),a=t.Ta();r=i.map(((i,r)=>{const o=e(i.time),_=this.q_.key(o);let u=this.qb.get(_);void 0===u&&(u=se(o),this.qb.set(_,u),s=!0);const c=h(o,u.ee,i,n[r],l,a);return u.Hb.set(t,c),c}))}n&&this.Gb(),this.Jb(t,r);let h=-1;if(s){const t=[];this.qb.forEach((i=>{t.push({timeWeight:0,time:i.la,pointData:i,originalTime:re(i.Hb)})})),t.sort(((t,i)=>this.q_.key(t.time)-this.q_.key(i.time))),h=this.Qb(t)}return this.tw(t,h,function(t,i,n){const s=ee(t,n),e=ee(i,n);if(void 0!==s&&void 0!==e)return{ta:s.Ub>=e.Ub&&s.$b>=e.$b}}(this.Yb.get(t),e,this.q_))}vd(t){return this.Kb(t,[])}iw(t,i){const n=i;!function(t){void 0===t.Eb&&(t.Eb=t.time)}(n),this.q_.preprocessData(i);const s=this.q_.createConverterToInternalObj([i])(i.time),e=this.Zb.get(t);if(void 0!==e&&this.q_.key(s)<this.q_.key(e))throw new Error(\`Cannot update oldest data, last time=\${e}, new time=\${s}\`);let r=this.qb.get(this.q_.key(s));const h=void 0===r;void 0===r&&(r=se(s),this.qb.set(this.q_.key(s),r));const l=ne(t.Qh()),a=t.Ca(),o=t.Ta(),_=l(s,r.ee,i,n.Eb,a,o);r.Hb.set(t,_),this.nw(t,_);const u={ta:Qs(_)};if(!h)return this.tw(t,-1,u);const c={timeWeight:0,time:r.la,pointData:r,originalTime:re(r.Hb)},d=Rt(this.Xb,this.q_.key(c.time),((t,i)=>this.q_.key(t.time)<i));this.Xb.splice(d,0,c);for(let t=d;t<this.Xb.length;++t)le(this.Xb[t].pointData,t);return this.q_.fillWeightsForPoints(this.Xb,d),this.tw(t,d,u)}nw(t,i){let n=this.Yb.get(t);void 0===n&&(n=[],this.Yb.set(t,n));const s=0!==n.length?n[n.length-1]:null;null===s||this.q_.key(i.ot)>this.q_.key(s.ot)?Qs(i)&&n.push(i):Qs(i)?n[n.length-1]=i:n.splice(-1,1),this.Zb.set(t,i.ot)}Jb(t,i){0!==i.length?(this.Yb.set(t,i.filter(Qs)),this.Zb.set(t,i[i.length-1].ot)):(this.Yb.delete(t),this.Zb.delete(t))}Gb(){for(const t of this.Xb)0===t.pointData.Hb.size&&this.qb.delete(this.q_.key(t.time))}Qb(t){let i=-1;for(let n=0;n<this.Xb.length&&n<t.length;++n){const s=this.Xb[n],e=t[n];if(this.q_.key(s.time)!==this.q_.key(e.time)){i=n;break}e.timeWeight=s.timeWeight,le(e.pointData,n)}if(-1===i&&this.Xb.length!==t.length&&(i=Math.min(this.Xb.length,t.length)),-1===i)return-1;for(let n=i;n<t.length;++n)le(t[n].pointData,n);return this.q_.fillWeightsForPoints(t,i),this.Xb=t,i}sw(){if(0===this.Yb.size)return null;let t=0;return this.Yb.forEach((i=>{0!==i.length&&(t=Math.max(t,i[i.length-1].ee))})),t}tw(t,i,n){const s={ew:new Map,St:{Lu:this.sw()}};if(-1!==i)this.Yb.forEach(((i,e)=>{s.ew.set(e,{$e:i,rw:e===t?n:void 0})})),this.Yb.has(t)||s.ew.set(t,{$e:[],rw:n}),s.St.hw=this.Xb,s.St.lw=i;else{const i=this.Yb.get(t);s.ew.set(t,{$e:i||[],rw:n})}return s}}function le(t,i){t.ee=i,t.Hb.forEach((t=>{t.ee=i}))}function ae(t){const i={value:t.Ot[3],time:t.Eb};return void 0!==t.jb&&(i.customValues=t.jb),i}function oe(t){const i=ae(t);return void 0!==t.O&&(i.color=t.O),i}function _e(t){const i=ae(t);return void 0!==t.lt&&(i.lineColor=t.lt),void 0!==t.Ps&&(i.topColor=t.Ps),void 0!==t.Rs&&(i.bottomColor=t.Rs),i}function ue(t){const i=ae(t);return void 0!==t.Re&&(i.topLineColor=t.Re),void 0!==t.De&&(i.bottomLineColor=t.De),void 0!==t.ke&&(i.topFillColor1=t.ke),void 0!==t.ye&&(i.topFillColor2=t.ye),void 0!==t.Ce&&(i.bottomFillColor1=t.Ce),void 0!==t.Te&&(i.bottomFillColor2=t.Te),i}function ce(t){const i={open:t.Ot[0],high:t.Ot[1],low:t.Ot[2],close:t.Ot[3],time:t.Eb};return void 0!==t.jb&&(i.customValues=t.jb),i}function de(t){const i=ce(t);return void 0!==t.O&&(i.color=t.O),i}function fe(t){const i=ce(t),{O:n,Bt:s,Xh:e}=t;return void 0!==n&&(i.color=n),void 0!==s&&(i.borderColor=s),void 0!==e&&(i.wickColor=e),i}function ve(t){return{Area:_e,Line:oe,Baseline:ue,Histogram:oe,Bar:de,Candlestick:fe,Custom:pe}[t]}function pe(t){const i=t.Eb;return Object.assign(Object.assign({},t.$e),{time:i})}const me={vertLine:{color:"#9598A1",width:1,style:3,visible:!0,labelVisible:!0,labelBackgroundColor:"#131722"},horzLine:{color:"#9598A1",width:1,style:3,visible:!0,labelVisible:!0,labelBackgroundColor:"#131722"},mode:1},be={vertLines:{color:"#D6DCDE",style:0,visible:!0},horzLines:{color:"#D6DCDE",style:0,visible:!0}},we={background:{type:"solid",color:"#FFFFFF"},textColor:"#191919",fontSize:12,fontFamily:z,attributionLogo:!0},ge={autoScale:!0,mode:0,invertScale:!1,alignLabels:!0,borderVisible:!0,borderColor:"#2B2B43",entireTextOnly:!1,visible:!1,ticksVisible:!1,scaleMargins:{bottom:.1,top:.2},minimumWidth:0},Me={rightOffset:0,barSpacing:6,minBarSpacing:.5,fixLeftEdge:!1,fixRightEdge:!1,lockVisibleTimeRangeOnResize:!1,rightBarStaysOnScroll:!1,borderVisible:!0,borderColor:"#2B2B43",visible:!0,timeVisible:!1,secondsVisible:!0,shiftVisibleRangeOnNewBar:!0,allowShiftVisibleRangeOnWhitespaceReplacement:!1,ticksVisible:!1,uniformDistribution:!1,minimumHeight:0,allowBoldLabels:!0},xe={color:"rgba(0, 0, 0, 0)",visible:!1,fontSize:48,fontFamily:z,fontStyle:"",text:"",horzAlign:"center",vertAlign:"center"};function Se(){return{width:0,height:0,autoSize:!1,layout:we,crosshair:me,grid:be,overlayPriceScales:Object.assign({},ge),leftPriceScale:Object.assign(Object.assign({},ge),{visible:!1}),rightPriceScale:Object.assign(Object.assign({},ge),{visible:!0}),timeScale:Me,watermark:xe,localization:{locale:rs?navigator.language:"",dateFormat:"dd MMM 'yy"},handleScroll:{mouseWheel:!0,pressedMouseMove:!0,horzTouchDrag:!0,vertTouchDrag:!0},handleScale:{axisPressedMouseMove:{time:!0,price:!0},axisDoubleClickReset:{time:!0,price:!0},mouseWheel:!0,pinch:!0},kineticScroll:{mouse:!1,touch:!0},trackingMode:{exitMode:1}}}class ke{constructor(t,i){this.aw=t,this.ow=i}applyOptions(t){this.aw.$t().$c(this.ow,t)}options(){return this.Ii().W()}width(){return ht(this.ow)?this.aw.Mb(this.ow):0}Ii(){return f(this.aw.$t().Uc(this.ow)).Dt}}function ye(t,i,n){const s=qs(t,["time","originalTime"]),e=Object.assign({time:i},s);return void 0!==n&&(e.originalTime=n),e}const Ce={color:"#FF0000",price:0,lineStyle:2,lineWidth:1,lineVisible:!0,axisLabelVisible:!0,title:"",axisLabelColor:"",axisLabelTextColor:""};class Te{constructor(t){this.Nh=t}applyOptions(t){this.Nh.$h(t)}options(){return this.Nh.W()}_w(){return this.Nh}}class Pe{constructor(t,i,n,s,e){this.uw=new C,this.Ls=t,this.cw=i,this.dw=n,this.q_=e,this.fw=s}S(){this.uw.S()}priceFormatter(){return this.Ls.ba()}priceToCoordinate(t){const i=this.Ls.Ct();return null===i?null:this.Ls.Dt().Rt(t,i.Ot)}coordinateToPrice(t){const i=this.Ls.Ct();return null===i?null:this.Ls.Dt().pn(t,i.Ot)}barsInLogicalRange(t){if(null===t)return null;const i=new Mn(new bn(t.from,t.to)).lu(),n=this.Ls.zn();if(n.Ni())return null;const s=n.ll(i.Bs(),1),e=n.ll(i.ui(),-1),r=f(n.el()),h=f(n.An());if(null!==s&&null!==e&&s.ee>e.ee)return{barsBefore:t.from-r,barsAfter:h-t.to};const l={barsBefore:null===s||s.ee===r?t.from-r:s.ee-r,barsAfter:null===e||e.ee===h?h-t.to:h-e.ee};return null!==s&&null!==e&&(l.from=s.Eb,l.to=e.Eb),l}setData(t){this.q_,this.Ls.Qh(),this.cw.pw(this.Ls,t),this.mw("full")}update(t){this.Ls.Qh(),this.cw.bw(this.Ls,t),this.mw("update")}dataByIndex(t,i){const n=this.Ls.zn().ll(t,i);if(null===n)return null;return ve(this.seriesType())(n)}data(){const t=ve(this.seriesType());return this.Ls.zn().ne().map((i=>t(i)))}subscribeDataChanged(t){this.uw.l(t)}unsubscribeDataChanged(t){this.uw.v(t)}setMarkers(t){this.q_;const i=t.map((t=>ye(t,this.q_.convertHorzItemToInternal(t.time),t.time)));this.Ls.na(i)}markers(){return this.Ls.sa().map((t=>ye(t,t.originalTime,void 0)))}applyOptions(t){this.Ls.$h(t)}options(){return B(this.Ls.W())}priceScale(){return this.dw.priceScale(this.Ls.Dt().Pa())}createPriceLine(t){const i=T(B(Ce),t),n=this.Ls.ea(i);return new Te(n)}removePriceLine(t){this.Ls.ra(t._w())}seriesType(){return this.Ls.Qh()}attachPrimitive(t){this.Ls.ka(t),t.attached&&t.attached({chart:this.fw,series:this,requestUpdate:()=>this.Ls.$t().Kl()})}detachPrimitive(t){this.Ls.ya(t),t.detached&&t.detached()}mw(t){this.uw.M()&&this.uw.m(t)}}class Re{constructor(t,i,n){this.ww=new C,this.mu=new C,this.Bm=new C,this.$i=t,this.yl=t.St(),this.ab=i,this.yl.nc().l(this.gw.bind(this)),this.yl.sc().l(this.Mw.bind(this)),this.ab.Nm().l(this.xw.bind(this)),this.q_=n}S(){this.yl.nc().p(this),this.yl.sc().p(this),this.ab.Nm().p(this),this.ww.S(),this.mu.S(),this.Bm.S()}scrollPosition(){return this.yl.Hu()}scrollToPosition(t,i){i?this.yl.Ju(t,1e3):this.$i.Jn(t)}scrollToRealTime(){this.yl.Gu()}getVisibleRange(){const t=this.yl.Ou();return null===t?null:{from:t.from.originalTime,to:t.to.originalTime}}setVisibleRange(t){const i={from:this.q_.convertHorzItemToInternal(t.from),to:this.q_.convertHorzItemToInternal(t.to)},n=this.yl.zu(i);this.$i.pd(n)}getVisibleLogicalRange(){const t=this.yl.Du();return null===t?null:{from:t.Bs(),to:t.ui()}}setVisibleLogicalRange(t){c(t.from<=t.to,"The from index cannot be after the to index."),this.$i.pd(t)}resetTimeScale(){this.$i.Kn()}fitContent(){this.$i.hc()}logicalToCoordinate(t){const i=this.$i.St();return i.Ni()?null:i.zt(t)}coordinateToLogical(t){return this.yl.Ni()?null:this.yl.Nu(t)}timeToCoordinate(t){const i=this.q_.convertHorzItemToInternal(t),n=this.yl.Oa(i,!1);return null===n?null:this.yl.zt(n)}coordinateToTime(t){const i=this.$i.St(),n=i.Nu(t),s=i.Ui(n);return null===s?null:s.originalTime}width(){return this.ab.um().width}height(){return this.ab.um().height}subscribeVisibleTimeRangeChange(t){this.ww.l(t)}unsubscribeVisibleTimeRangeChange(t){this.ww.v(t)}subscribeVisibleLogicalRangeChange(t){this.mu.l(t)}unsubscribeVisibleLogicalRangeChange(t){this.mu.v(t)}subscribeSizeChange(t){this.Bm.l(t)}unsubscribeSizeChange(t){this.Bm.v(t)}applyOptions(t){this.yl.$h(t)}options(){return Object.assign(Object.assign({},B(this.yl.W())),{barSpacing:this.yl.le()})}gw(){this.ww.M()&&this.ww.m(this.getVisibleRange())}Mw(){this.mu.M()&&this.mu.m(this.getVisibleLogicalRange())}xw(t){this.Bm.m(t.width,t.height)}}function De(t){if(void 0===t||"custom"===t.type)return;const i=t;void 0!==i.minMove&&void 0===i.precision&&(i.precision=function(t){if(t>=1)return 0;let i=0;for(;i<8;i++){const n=Math.round(t);if(Math.abs(n-t)<1e-8)return i;t*=10}return i}(i.minMove))}function Oe(t){return function(t){if(O(t.handleScale)){const i=t.handleScale;t.handleScale={axisDoubleClickReset:{time:i,price:i},axisPressedMouseMove:{time:i,price:i},mouseWheel:i,pinch:i}}else if(void 0!==t.handleScale){const{axisPressedMouseMove:i,axisDoubleClickReset:n}=t.handleScale;O(i)&&(t.handleScale.axisPressedMouseMove={time:i,price:i}),O(n)&&(t.handleScale.axisDoubleClickReset={time:n,price:n})}const i=t.handleScroll;O(i)&&(t.handleScroll={horzTouchDrag:i,vertTouchDrag:i,mouseWheel:i,pressedMouseMove:i})}(t),t}class Be{constructor(t,i,n){this.Sw=new Map,this.kw=new Map,this.yw=new C,this.Cw=new C,this.Tw=new C,this.Pw=new he(i);const s=void 0===n?B(Se()):T(B(Se()),Oe(n));this.q_=i,this.aw=new Hs(t,s,i),this.aw.lm().l((t=>{this.yw.M()&&this.yw.m(this.Rw(t()))}),this),this.aw.am().l((t=>{this.Cw.M()&&this.Cw.m(this.Rw(t()))}),this),this.aw.Xc().l((t=>{this.Tw.M()&&this.Tw.m(this.Rw(t()))}),this);const e=this.aw.$t();this.Dw=new Re(e,this.aw.fb(),this.q_)}remove(){this.aw.lm().p(this),this.aw.am().p(this),this.aw.Xc().p(this),this.Dw.S(),this.aw.S(),this.Sw.clear(),this.kw.clear(),this.yw.S(),this.Cw.S(),this.Tw.S(),this.Pw.S()}resize(t,i,n){this.autoSizeActive()||this.aw._b(t,i,n)}addCustomSeries(t,i){const n=v(t),s=Object.assign(Object.assign({},h),n.defaultOptions());return this.Ow("Custom",s,i,n)}addAreaSeries(t){return this.Ow("Area",s,t)}addBaselineSeries(t){return this.Ow("Baseline",e,t)}addBarSeries(t){return this.Ow("Bar",i,t)}addCandlestickSeries(i={}){return function(t){void 0!==t.borderColor&&(t.borderUpColor=t.borderColor,t.borderDownColor=t.borderColor),void 0!==t.wickColor&&(t.wickUpColor=t.wickColor,t.wickDownColor=t.wickColor)}(i),this.Ow("Candlestick",t,i)}addHistogramSeries(t){return this.Ow("Histogram",r,t)}addLineSeries(t){return this.Ow("Line",n,t)}removeSeries(t){const i=d(this.Sw.get(t)),n=this.Pw.vd(i);this.aw.$t().vd(i),this.Bw(n),this.Sw.delete(t),this.kw.delete(i)}pw(t,i){this.Bw(this.Pw.Kb(t,i))}bw(t,i){this.Bw(this.Pw.iw(t,i))}subscribeClick(t){this.yw.l(t)}unsubscribeClick(t){this.yw.v(t)}subscribeCrosshairMove(t){this.Tw.l(t)}unsubscribeCrosshairMove(t){this.Tw.v(t)}subscribeDblClick(t){this.Cw.l(t)}unsubscribeDblClick(t){this.Cw.v(t)}priceScale(t){return new ke(this.aw,t)}timeScale(){return this.Dw}applyOptions(t){this.aw.$h(Oe(t))}options(){return this.aw.W()}takeScreenshot(){return this.aw.wb()}autoSizeActive(){return this.aw.kb()}chartElement(){return this.aw.yb()}paneSize(){const t=this.aw.Tb();return{height:t.height,width:t.width}}setCrosshairPosition(t,i,n){const s=this.Sw.get(n);if(void 0===s)return;const e=this.aw.$t().dr(s);null!==e&&this.aw.$t().ad(t,i,e)}clearCrosshairPosition(){this.aw.$t().od(!0)}Ow(t,i,n={},s){De(n.priceFormat);const e=T(B(l),B(i),n),r=this.aw.$t().dd(t,e,s),h=new Pe(r,this,this,this,this.q_);return this.Sw.set(h,r),this.kw.set(r,h),h}Bw(t){const i=this.aw.$t();i._d(t.St.Lu,t.St.hw,t.St.lw),t.ew.forEach(((t,i)=>i.J(t.$e,t.rw))),i.Wu()}Vw(t){return d(this.kw.get(t))}Rw(t){const i=new Map;t.Nb.forEach(((t,n)=>{const s=n.Qh(),e=ve(s)(t);if("Custom"!==s)c(Us(e));else{const t=n.Ta();c(!t||!1===t(e))}i.set(this.Vw(n),e)}));const n=void 0!==t.Lb&&this.kw.has(t.Lb)?this.Vw(t.Lb):void 0;return{time:t.Eb,logical:t.ee,point:t.Ib,hoveredSeries:n,hoveredObjectId:t.Fb,seriesData:i,sourceEvent:t.Wb}}}function Ve(t,i,n){let s;if(D(t)){const i=document.getElementById(t);c(null!==i,\`Cannot find element in DOM with id=\${t}\`),s=i}else s=t;const e=new Be(s,i,n);return i.setOptions(e.options()),e}const Ae=Object.assign(Object.assign({},l),h);var ze=Object.freeze({__proto__:null,get ColorType(){return On},get CrosshairMode(){return et},get LastPriceAnimationMode(){return Rn},get LineStyle(){return o},get LineType(){return a},get MismatchDirection(){return Vi},get PriceLineSource(){return Dn},get PriceScaleMode(){return cn},get TickMarkType(){return Bn},get TrackingModeExitMode(){return Pn},createChart:function(t,i){return Ve(t,new Gn,Gn.zd(i))},createChartEx:Ve,customSeriesDefaultOptions:Ae,defaultHorzScaleBehavior:function(){return Gn},isBusinessDay:An,isUTCTimestamp:zn,version:function(){return"4.2.3"}});window.LightweightCharts=ze}();

(function () {
  'use strict';

  var DATA = null;
  var TG_USER = null;

  /* ---------- initData from 3 channels (Telegram API, hash, query) ---------- */
  function decodeSafe(v) { try { return decodeURIComponent(v.split('+').join(' ')); } catch (e) { return v; } }

  function readInitData() {
    var tg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
    if (tg && tg.initData) return tg.initData;
    var h = location.hash || '';
    if (h.indexOf('tgWebAppData=') >= 0) {
      var m = h.match(/tgWebAppData=([^&]+)/);
      if (m && m[1]) return decodeSafe(m[1]);
    }
    var q = location.search || '';
    if (q.indexOf('tgWebAppData=') >= 0) {
      var m2 = q.match(/tgWebAppData=([^&]+)/);
      if (m2 && m2[1]) return decodeSafe(m2[1]);
    }
    return '';
  }

  var INIT_DATA = readInitData();

  function fail(message) {
    var box = document.getElementById('fail-box');
    box.style.display = 'block';
    box.innerHTML = '<b>\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632</b><p style="margin-top:10px;">' + message + '</p>'
      + '<p class="mini-note" style="margin-top:12px;">\u0645\u0646\u0627\u0628\u0639: \u0641\u06CC\u062F \u0627\u06CC\u0631\u0627\u0646 \xB7 tgju \xB7 CoinGecko \xB7 Kraken \xB7 \u06CC\u0627\u0647\u0648 \xB7 alternative.me</p>';
    document.getElementById('head-meta').textContent = '\u0646\u0627\u0645\u0648\u0641\u0642';
  }

  if (!INIT_DATA) {
    fail('\u0627\u06CC\u0646 \u0635\u0641\u062D\u0647 \u0628\u0627\u06CC\u062F \u0627\u0632 \u062F\u06A9\u0645\u0647\u0654 \xAB\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632\xBB \u062F\u0627\u062E\u0644 \u062E\u0648\u062F \u0631\u0628\u0627\u062A \u062A\u0644\u06AF\u0631\u0627\u0645 \u0628\u0627\u0632 \u0634\u0648\u062F\u060C \u0646\u0647 \u0627\u0632 \u0644\u06CC\u0646\u06A9 \u0645\u0633\u062A\u0642\u06CC\u0645 \u062F\u0631 \u0645\u0631\u0648\u0631\u06AF\u0631. \u0627\u06AF\u0631 \u0627\u0632 \u062F\u0627\u062E\u0644 \u062A\u0644\u06AF\u0631\u0627\u0645 \u0628\u0627\u0632 \u06A9\u0631\u062F\u06CC\u062F\u060C \u06CC\u06A9 \u0628\u0627\u0631 \u0628\u0628\u0646\u062F\u06CC\u062F \u0648 \u062F\u0648\u0628\u0627\u0631\u0647 \u0627\u0632 \u0647\u0645\u0627\u0646 \u062F\u06A9\u0645\u0647 \u0628\u0627\u0632 \u06A9\u0646\u06CC\u062F.');
    return;
  }

  /* ------------------------------ helpers ------------------------------ */
  function fmtNum(v) { return Number.isFinite(v) ? Math.round(v).toLocaleString('en-US') : '\u2014'; }
function numberToPersianWords(value) {
  var n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return '';
  var ones = ['', '\u06CC\u06A9', '\u062F\u0648', '\u0633\u0647', '\u0686\u0647\u0627\u0631', '\u067E\u0646\u062C', '\u0634\u0634', '\u0647\u0641\u062A', '\u0647\u0634\u062A', '\u0646\u0647'];
  var teens = ['\u062F\u0647', '\u06CC\u0627\u0632\u062F\u0647', '\u062F\u0648\u0627\u0632\u062F\u0647', '\u0633\u06CC\u0632\u062F\u0647', '\u0686\u0647\u0627\u0631\u062F\u0647', '\u067E\u0627\u0646\u0632\u062F\u0647', '\u0634\u0627\u0646\u0632\u062F\u0647', '\u0647\u0641\u062F\u0647', '\u0647\u062C\u062F\u0647', '\u0646\u0648\u0632\u062F\u0647'];
  var tens = ['', '', '\u0628\u06CC\u0633\u062A', '\u0633\u06CC', '\u0686\u0647\u0644', '\u067E\u0646\u062C\u0627\u0647', '\u0634\u0635\u062A', '\u0647\u0641\u062A\u0627\u062F', '\u0647\u0634\u062A\u0627\u062F', '\u0646\u0648\u062F'];
  var hundreds = ['', '\u0635\u062F', '\u062F\u0648\u06CC\u0633\u062A', '\u0633\u06CC\u0635\u062F', '\u0686\u0647\u0627\u0631\u0635\u062F', '\u067E\u0627\u0646\u0635\u062F', '\u0634\u0634\u0635\u062F', '\u0647\u0641\u062A\u0635\u062F', '\u0647\u0634\u062A\u0635\u062F', '\u0646\u0647\u0635\u062F'];
  var scales = ['', '\u0647\u0632\u0627\u0631', '\u0645\u06CC\u0644\u06CC\u0648\u0646', '\u0645\u06CC\u0644\u06CC\u0627\u0631\u062F', '\u062A\u0631\u06CC\u0644\u06CC\u0648\u0646'];
  function three(num) {
    var parts = [];
    var h = Math.floor(num / 100);
    var t = Math.floor((num % 100) / 10);
    var o = num % 10;
    if (h) parts.push(hundreds[h]);
    if (t === 1) parts.push(teens[o]);
    else {
      if (t) parts.push(tens[t]);
      if (o) parts.push(ones[o]);
    }
    return parts.join(' \u0648 ');
  }
  var out = [];
  var scale = 0;
  var num = n;
  while (num > 0 && scale < scales.length) {
    var chunk = num % 1000;
    if (chunk) {
      var words = three(chunk);
      // 1000 is \xAB\u0647\u0632\u0627\u0631\xBB, not \xAB\u06CC\u06A9 \u0647\u0632\u0627\u0631\xBB (banking convention).
      if (words === '\u06CC\u06A9' && scale === 1) out.unshift(scales[scale]);
      else out.unshift(scales[scale] ? words + ' ' + scales[scale] : words);
    }
    num = Math.floor(num / 1000);
    scale++;
  }
  return out.join(' \u0648 ');
}
  function fmtPct(v) {
    if (!Number.isFinite(v)) return '\u2014';
    var s = v > 0 ? '+' : (v < 0 ? '-' : '');
    return s + Math.abs(v).toFixed(1) + '%';
  }
  function chgCls(v) {
    if (!Number.isFinite(v) || Math.abs(v) < 0.05) return 'flat';
    return v > 0 ? 'up' : 'down';
  }
  // Keep "12.5%" readable inside RTL sentences (bidi would render "%12.5").
  function wrapPct(str) {
    return String(str).replace(/([+-]?[0-9][0-9.,]*%)/g, '<span class="num">$1</span>');
  }
  function unitFa(u) { return u === 'toman' ? '\u062A\u0648\u0645\u0627\u0646' : (u === 'usd' ? '\u062F\u0644\u0627\u0631' : ''); }
  function priceText(m) {
    if (!m || !m.available) return '\u0645\u0648\u0642\u062A\u0627\u064B \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A';
    return fmtNum(m.price) + (unitFa(m.unit) ? ' ' + unitFa(m.unit) : '');
  }
  function metricById(id) {
    if (!DATA || !DATA.metrics) return null;
    for (var i = 0; i < DATA.metrics.length; i++) if (DATA.metrics[i].id === id) return DATA.metrics[i];
    return null;
  }
  function esc(s) {
    return String(s).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;');
  }

  /* ------------------------------ API ------------------------------ */
  function api(path, body, done) {
    var opts = { method: body ? 'POST' : 'GET', headers: { 'X-Telegram-Init-Data': INIT_DATA } };
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    fetch(path, opts).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.error === 'BAD_INITDATA') {
        fail('\u0627\u0639\u062A\u0628\u0627\u0631\u0633\u0646\u062C\u06CC \u0647\u0648\u06CC\u062A \u0646\u0627\u0645\u0648\u0641\u0642 \u0628\u0648\u062F. \u0635\u0641\u062D\u0647 \u0631\u0627 \u0627\u0632 \u062F\u06A9\u0645\u0647\u0654 \xAB\u0628\u0627\u0632\u0627\u0631 \u0627\u0645\u0631\u0648\u0632\xBB \u062F\u0627\u062E\u0644 \u0631\u0628\u0627\u062A \u062F\u0648\u0628\u0627\u0631\u0647 \u0628\u0627\u0632 \u06A9\u0646\u06CC\u062F.');
        return;
      }
      if (j && j.error === 'FORBIDDEN') {
        fail('\u062F\u0633\u062A\u0631\u0633\u06CC \u0634\u0645\u0627 \u0628\u0647 \u0631\u0628\u0627\u062A \u0628\u0627\u0632 \u0646\u06CC\u0633\u062A. \u0634\u0646\u0627\u0633\u0647\u0654 \u062E\u0648\u062F \u0631\u0627 \u0628\u0647 \u0645\u062F\u06CC\u0631 \u0628\u062F\u0647\u06CC\u062F.');
        return;
      }
      done(j);
    }).catch(function () {
      fail('\u062E\u0637\u0627\u06CC \u0634\u0628\u06A9\u0647. \u0627\u06CC\u0646\u062A\u0631\u0646\u062A \u062E\u0648\u062F \u0631\u0627 \u0628\u0631\u0631\u0633\u06CC \u06A9\u0646\u06CC\u062F \u0648 \u062F\u0648\u0628\u0627\u0631\u0647 \u062A\u0644\u0627\u0634 \u06A9\u0646\u06CC\u062F.');
    });
  }

  function userAction(payload) {
    api('/api/user', payload, function (res) {
      if (res && res.ok && res.user) { DATA.user = res.user; renderAll(); }
    });
  }

  /* ------------------------------ render: market ------------------------------ */
  function renderMarket() {
    var fng = DATA.fear_greed || {};
    var dom = DATA.dominance || {};
    var fngColor = fng.available && Number(fng.value) <= 25 ? 'var(--down)' : (Number(fng.value) >= 55 ? 'var(--up)' : 'var(--gold)');
    var fngArc = fng.available ? Math.max(4, Math.min(96, Number(fng.value))) : 0;
    document.getElementById('fng-card').innerHTML =
      '<div class="gauge-wrap">'
      + '<svg width="112" height="66" viewBox="0 0 112 66">'
      + '<path d="M9 58 A47 47 0 0 1 103 58" fill="none" stroke="var(--chip)" stroke-width="10" stroke-linecap="round"/>'
      + '<path d="M9 58 A47 47 0 0 1 ' + (56 - 47 * Math.cos(Math.PI * fngArc / 100)).toFixed(1) + ' ' + (58 - 47 * Math.sin(Math.PI * fngArc / 100)).toFixed(1) + '" fill="none" stroke="' + fngColor + '" stroke-width="10" stroke-linecap="round"/>'
      + '<text x="56" y="55" text-anchor="middle" font-size="20" font-weight="700" fill="var(--ink)" direction="ltr">' + (fng.available ? fmtNum(Number(fng.value)) : '\u2014') + '</text>'
      + '</svg>'
      + '<div>'
      + '<div style="font-size:12.5px; font-weight:700;">\u062A\u0631\u0633 \u0648 \u0637\u0645\u0639 \u2014 ' + esc(fng.label || '\u2014') + '</div>'
      + '<div class="mini-note">\u062F\u0627\u0645\u06CC\u0646\u0646\u0633 \u0628\u06CC\u062A\u200C\u06A9\u0648\u06CC\u0646: ' + (dom.available ? '<span class="num">' + Number(dom.value).toFixed(1) + '%</span>' : '\u0645\u0648\u0642\u062A\u0627\u064B \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A') + '</div>'
      + '<div class="mini-note">\u0645\u0646\u0627\u0628\u0639: alternative.me \xB7 CoinGecko</div>'
      + '</div></div>';

    var grid = '';
    for (var i = 0; i < DATA.metrics.length; i++) {
      var m = DATA.metrics[i];
      grid += '<div class="card" data-metric="' + esc(m.id) + '" style="cursor:pointer;">'
        + '<div class="name">' + esc(m.label) + '</div>'
        + '<div class="val">' + (m.available ? fmtNum(m.price) + ' <small>' + esc(m.unit_fa || '') + '</small>' : '<small>\u0645\u0648\u0642\u062A\u0627\u064B \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A</small>') + '</div>'
        + '<span class="chg ' + chgCls(m.change_pct) + '">' + fmtPct(m.change_pct) + '</span>'
        + '</div>';
    }
    document.getElementById('metrics-grid').innerHTML = grid;
    var cards = document.querySelectorAll('#metrics-grid [data-metric]');
    for (var ci = 0; ci < cards.length; ci++) {
      cards[ci].onclick = function () { openChart(this.getAttribute('data-metric')); };
    }

    // Flat-vs-last-session hint: when most Iran symbols show ~zero change the
    // market is closed (weekend/holiday) \u2014 say so instead of a wall of 0.0%.
    var iranIds = ['USD_IRR_FREE', 'EUR_IRR', 'AED_IRR', 'GOLD_18K_IRR', 'MESGHAL_IRR',
      'COIN_EMAMI_IRR', 'COIN_NIM_IRR', 'COIN_ROB_IRR', 'COIN_GERAMI_IRR'];
    var flatCount = 0;
    for (var fi = 0; fi < iranIds.length; fi++) {
      var fm = metricById(iranIds[fi]);
      if (fm && Number.isFinite(fm.change_pct) && Math.abs(fm.change_pct) < 0.05) flatCount += 1;
    }
    var closedNote = document.getElementById('market-closed-note');
    if (closedNote) closedNote.style.display = flatCount >= 7 ? 'block' : 'none';

    var analyses = DATA.analyses || [];
    var coinAnalysis = null;
    for (var j = 0; j < analyses.length; j++) if (analyses[j].id === 'COIN_EMAMI_IRR') coinAnalysis = analyses[j];
    if (coinAnalysis) {
      document.getElementById('scenario-chip').textContent = coinAnalysis.scenario || '\u2014';
      var an = '<div class="row"><span>\u0633\u06A9\u0647 \u0627\u0645\u0627\u0645\u06CC</span><span class="chip">' + esc(coinAnalysis.scenario || '\u2014') + '</span></div>';
      if (Number.isFinite(coinAnalysis.rsi14)) an += '<div class="mini-note">RSI: ' + coinAnalysis.rsi14.toFixed(0) + ' | SMA20: ' + fmtNum(coinAnalysis.sma20) + '</div>';
      for (var k = 0; k < (coinAnalysis.reasons || []).length; k++) an += '<div class="mini-note">\u2022 ' + wrapPct(esc(coinAnalysis.reasons[k])) + '</div>';
      document.getElementById('analyses-card').innerHTML = an;
    }

    var mv = DATA.movers || {};
    var mvHtml = '';
    if (mv.top) mvHtml += '<div class="row"><span>\u0628\u06CC\u0634\u062A\u0631\u06CC\u0646 \u0631\u0634\u062F</span><span><span class="num">' + esc(mv.top.label) + '</span> <span class="chg up">' + fmtPct(mv.top.change_pct) + '</span></span></div>';
    if (mv.bottom) mvHtml += '<div class="row"><span>\u0628\u06CC\u0634\u062A\u0631\u06CC\u0646 \u0627\u0641\u062A</span><span><span class="num">' + esc(mv.bottom.label) + '</span> <span class="chg down">' + fmtPct(mv.bottom.change_pct) + '</span></span></div>';
    if (!mvHtml) mvHtml = '<div class="mini-note">\u062F\u0627\u062F\u0647\u0654 \u062A\u063A\u06CC\u06CC\u0631\u0627\u062A \u0631\u0648\u0632\u0627\u0646\u0647 \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A.</div>';
    document.getElementById('movers-card').innerHTML = mvHtml;

    document.getElementById('chart-card').innerHTML = renderSpark(DATA.chart || []);
  }

  function renderSpark(points) {
    if (!points.length) return '<div class="mini-note">\u062A\u0627\u0631\u06CC\u062E\u0686\u0647\u200C\u0627\u06CC \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A</div>';
    var vals = [];
    for (var i = 0; i < points.length; i++) vals.push(Number(points[i].v));
    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    var span = (max - min) || 1;
    var W = 340, H = 110;
    var coords = [];
    for (var i2 = 0; i2 < vals.length; i2++) {
      var x = vals.length > 1 ? (i2 / (vals.length - 1)) * W : 0;
      var y = H - 8 - ((vals[i2] - min) / span) * (H - 22);
      coords.push(x.toFixed(1) + ',' + y.toFixed(1));
    }
    var poly = coords.join(' ');
    return '<svg width="100%" height="110" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">'
      + '<polyline points="' + poly + '" fill="none" stroke="var(--accent)" stroke-width="2.5"/>'
      + '<polygon points="' + poly + ' ' + W + ',' + H + ' 0,' + H + '" fill="var(--accent)" opacity="0.10"/>'
      + '</svg>'
      + '<div class="mini-note">\u0627\u0632 ' + fmtNum(min) + ' \u062A\u0627 ' + fmtNum(max) + ' \u062A\u0648\u0645\u0627\u0646 \u2014 \u0645\u0646\u0628\u0639: iran-market/history</div>';
  }

  /* ------------------------------ render: watch ------------------------------ */
  function renderWatch() {
    var user = DATA.user || {};
    var watch = user.watch || [];
    document.getElementById('watch-count').textContent = watch.length + ' \u0646\u0645\u0627\u062F';
    var html = '';
    for (var i = 0; i < watch.length; i++) {
      var m = metricById(watch[i].symbol);
      html += '<div class="row"><span>' + esc(m ? m.label : watch[i].symbol) + '</span>'
        + '<span class="num">' + (m ? priceText(m) : '\u2014') + '</span>'
        + '<span class="chg ' + chgCls(m ? m.change_pct : 0) + '">' + (m ? fmtPct(m.change_pct) : '\u2014') + '</span>'
        + '<span class="del" data-watch-del="' + esc(watch[i].symbol) + '">\u2715</span></div>';
    }
    if (!html) html = '<div class="mini-note">\u0648\u0627\u0686\u200C\u0644\u06CC\u0633\u062A \u0634\u0645\u0627 \u062E\u0627\u0644\u06CC \u0627\u0633\u062A. \u0627\u0632 \u067E\u0627\u06CC\u06CC\u0646 \u0646\u0645\u0627\u062F \u0627\u0636\u0627\u0641\u0647 \u06A9\u0646\u06CC\u062F.</div>';
    document.getElementById('watch-card').innerHTML = html;

    fillSymbolSelect(document.getElementById('watch-symbol'));
  }

  function fillSymbolSelect(sel) {
    if (!sel || sel.dataset.filled === '1') return;
    var html = '';
    for (var i = 0; i < DATA.metrics.length; i++) {
      html += '<option value="' + esc(DATA.metrics[i].id) + '">' + esc(DATA.metrics[i].label) + '</option>';
    }
    sel.innerHTML = html;
    sel.dataset.filled = '1';
  }

  /* ------------------------------ render: alerts ------------------------------ */
  function renderAlerts() {
    var user = DATA.user || {};
    var alerts = user.alerts || [];
    var settings = user.settings || {};
    var sw = document.getElementById('auto-jump-switch');
    sw.className = 'switch' + (Number(settings.auto_jump_alerts) === 1 ? ' on' : '');
    var active = 0;
    var html = '';
    for (var i = 0; i < alerts.length; i++) {
      var a = alerts[i];
      if (Number(a.active) === 1) active++;
      var m = metricById(a.symbol);
      var dirText = a.direction === 'above' ? '\u0628\u0627\u0644\u0627\u06CC' : '\u0632\u06CC\u0631';
      html += '<div class="row"><span>' + esc(m ? m.label : a.symbol) + ' \u2014 ' + dirText + ' <span class="num">' + fmtNum(Number(a.target_price)) + '</span></span>'
        + (Number(a.active) === 1 ? '<span class="chip ok">\u0641\u0639\u0627\u0644</span>' : '<span class="chip">\u0641\u0639\u0627\u0644\u200C\u0634\u062F\u0647</span>')
        + '<span class="del" data-alert-del="' + a.id + '">\u2715</span></div>';
    }
    if (!html) html = '<div class="mini-note">\u0647\u0646\u0648\u0632 \u0647\u0634\u062F\u0627\u0631\u06CC \u062B\u0628\u062A \u0646\u06A9\u0631\u062F\u0647\u200C\u0627\u06CC\u062F.</div>';
    document.getElementById('alerts-card').innerHTML = html;
    document.getElementById('alert-count').textContent = active + ' \u0641\u0639\u0627\u0644';
    fillSymbolSelect(document.getElementById('alert-symbol'));
  }

  /* ------------------------------ render: portfolio ------------------------------ */
  function renderPortfolio() {
    var user = DATA.user || {};
    var items = user.portfolio || [];
    var usd = metricById('USD_IRR_FREE');
    var usdPrice = usd && usd.available ? usd.price : null;

    var total = 0, invested = 0, valid = 0;
    var rows = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var m = metricById(it.symbol);
      if (!m || !m.available) { rows.push({ it: it, m: m, value: null, pl: null }); continue; }
      var fx = m.unit === 'usd' ? (Number.isFinite(usdPrice) ? usdPrice : 0) : 1;
      var value = Number(it.amount) * m.price * fx;
      var cost = Number(it.amount) * Number(it.avg_buy_price) * fx;
      total += value; invested += cost; valid++;
      rows.push({ it: it, m: m, value: value, pl: value - cost });
    }

    var plPct = invested > 0 ? ((total - invested) / invested) * 100 : null;
    var hero = '<div class="name" style="font-size:11.3px;">\u0627\u0631\u0632\u0634 \u06A9\u0644 \u067E\u0631\u062A\u0641\u0648\u06CC</div>'
      + '<div class="total num">' + (items.length && valid ? fmtNum(total) + ' <small>\u062A\u0648\u0645\u0627\u0646</small>' : '\u2014') + '</div>'
      + '<div class="pf-stats">'
      + '<div class="pf-stat"><div class="lbl">\u0633\u0648\u062F/\u0632\u06CC\u0627\u0646 \u06A9\u0644</div><div class="v" style="color:' + (total - invested >= 0 ? 'var(--up)' : 'var(--down)') + ';">' + (items.length && valid ? fmtNum(total - invested) : '\u2014') + '</div>'
      + '<div class="mini-note num" style="direction:ltr; text-align:right;">' + fmtPct(plPct) + '</div></div>'
      + '<div class="pf-stat"><div class="lbl">\u062A\u0639\u062F\u0627\u062F \u062F\u0627\u0631\u0627\u06CC\u06CC</div><div class="v num">' + items.length + '</div>'
      + '<div class="mini-note">\u0628\u0631 \u0627\u0633\u0627\u0633 \u0642\u06CC\u0645\u062A \u0627\u0645\u0631\u0648\u0632</div></div>'
      + '</div>';
    document.getElementById('pf-hero').innerHTML = hero;

    var html = '';
    for (var j = 0; j < rows.length; j++) {
      var r = rows[j];
      var plTxt = r.pl === null ? '\u2014' : fmtNum(r.pl);
      var plPctItem = r.pl !== null && Number(r.it.avg_buy_price) > 0
        ? ((r.m.price - Number(r.it.avg_buy_price)) / Number(r.it.avg_buy_price)) * 100 : null;
      html += '<div class="holding"><div class="top"><div class="nm">' + esc(r.m ? r.m.label : r.it.symbol)
        + ' <span class="chip">' + fmtNum(Number(r.it.amount)) + '</span></div>'
        + '<span class="chg ' + chgCls(plPctItem || 0) + '">' + fmtPct(plPctItem) + '</span>'
        + '<span class="del" data-pf-del="' + r.it.id + '">\u2715</span></div>'
        + '<div class="cols">'
        + '<div class="col"><span class="lbl">\u0645\u06CC\u0627\u0646\u06AF\u06CC\u0646 \u062E\u0631\u06CC\u062F</span><span class="v">' + fmtNum(Number(r.it.avg_buy_price)) + '</span></div>'
        + '<div class="col"><span class="lbl">\u0642\u06CC\u0645\u062A \u0627\u0645\u0631\u0648\u0632</span><span class="v">' + (r.m && r.m.available ? fmtNum(r.m.price) : '\u2014') + '</span></div>'
        + '<div class="col"><span class="lbl">\u0627\u0631\u0632\u0634 \u0641\u0639\u0644\u06CC</span><span class="v">' + (r.value === null ? '\u2014' : fmtNum(r.value)) + '</span></div>'
        + '<div class="col"><span class="lbl">\u0633\u0648\u062F/\u0632\u06CC\u0627\u0646</span><span class="v" style="color:' + (r.pl >= 0 ? 'var(--up)' : 'var(--down)') + ';">' + plTxt + '</span></div>'
        + '</div></div>';
    }
    if (!html) html = '<div class="card"><div class="mini-note">\u0647\u0646\u0648\u0632 \u062F\u0627\u0631\u0627\u06CC\u06CC \u062B\u0628\u062A \u0646\u06A9\u0631\u062F\u0647\u200C\u0627\u06CC\u062F.</div></div>';
    document.getElementById('pf-items').innerHTML = html;
    fillSymbolSelect(document.getElementById('pf-symbol'));
  }

  /* ------------------------------ render: tools ------------------------------ */
  function renderTools() {
    // converter
    fillSymbolSelect(document.getElementById('cv-from'));
    var cvFrom = document.getElementById('cv-from');
    cvFrom.onchange = convert;
    document.getElementById('cv-amount').oninput = convert;
    convert();

    // levels
    var levels = DATA.levels || {};
    var lvHtml = '';
    var lvl = levels.COIN_EMAMI_IRR || {};
    var coin = metricById('COIN_EMAMI_IRR');
    lvHtml += '<div class="row"><span>\u0633\u06A9\u0647 \u0627\u0645\u0627\u0645\u06CC \u2014 \u0642\u06CC\u0645\u062A \u0641\u0639\u0644\u06CC</span><span class="num" style="font-weight:700;">' + (coin ? fmtNum(coin.price) : '\u2014') + '</span></div>';
    var res = lvl.resistances || [], sup = lvl.supports || [];
    for (var i = 0; i < res.length; i++) lvHtml += '<div class="row"><span>\u0645\u0642\u0627\u0648\u0645\u062A ' + (i + 1) + '</span><span class="num">' + fmtNum(res[i]) + '</span></div>';
    for (var j = 0; j < sup.length; j++) lvHtml += '<div class="row"><span>\u062D\u0645\u0627\u06CC\u062A ' + (j + 1) + '</span><span class="num">' + fmtNum(sup[j]) + '</span></div>';
    if (!lvl.computed) lvHtml += '<div class="mini-note">\u0628\u0631\u0627\u06CC \u0645\u062D\u0627\u0633\u0628\u0647\u0654 \u0633\u0637\u0648\u062D\u060C \u062A\u0627\u0631\u06CC\u062E\u0686\u0647\u0654 \u06A9\u0627\u0641\u06CC \u062F\u0631 \u062F\u0633\u062A\u0631\u0633 \u0646\u06CC\u0633\u062A.</div>';
    lvHtml += '<div class="mini-note">\u0645\u062D\u0627\u0633\u0628\u0647 \u0627\u0632 \u0642\u0644\u0647\u200C\u0647\u0627 \u0648 \u062F\u0631\u0647\u200C\u0647\u0627\u06CC \u062A\u0627\u0631\u06CC\u062E\u0686\u0647\u0654 \u0631\u0648\u0632\u0627\u0646\u0647</div>';
    document.getElementById('levels-card').innerHTML = lvHtml;

    // bubbles
    var bubbles = DATA.bubbles || [];
    var bHtml = '';
    for (var k = 0; k < bubbles.length; k++) {
      var b = bubbles[k];
      var w = Math.min(100, Math.abs(Number(b.bubble_pct)) * 7);
      bHtml += '<div class="row" style="display:block;"><div style="display:flex; justify-content:space-between;">' + esc(b.label)
        + ' <span class="num">' + fmtPct(Number(b.bubble_pct)) + '</span></div>'
        + '<div class="bar-track"><div class="bar-fill" style="width:' + w.toFixed(0) + '%; background:' + (b.bubble_pct >= 0 ? 'var(--down)' : 'var(--up)') + ';"></div></div>'
        + '<div class="mini-note">\u0627\u0631\u0632\u0634 \u0630\u0627\u062A\u06CC: ' + fmtNum(Number(b.intrinsic_toman)) + ' \u062A\u0648\u0645\u0627\u0646</div></div>';
    }
    if (!bHtml) bHtml = '<div class="mini-note">\u062F\u0627\u062F\u0647\u200C\u0627\u06CC \u0628\u0631\u0627\u06CC \u0645\u062D\u0627\u0633\u0628\u0647\u0654 \u062D\u0628\u0627\u0628 \u0646\u06CC\u0633\u062A.</div>';
    document.getElementById('bubbles-card').innerHTML = bHtml;

    // report settings
    var settings = (DATA.user && DATA.user.settings) || {};
    var rsw = document.getElementById('report-switch');
    rsw.className = 'switch' + (Number(settings.report_active) === 1 ? ' on' : '');
    var hourSel = document.getElementById('report-hour');
    if (hourSel.dataset.filled !== '1') {
      var hHtml = '';
      for (var h = 0; h < 24; h++) {
        hHtml += '<option value="' + h + '">' + (h < 10 ? '0' + h : h) + ':00</option>';
      }
      hourSel.innerHTML = hHtml;
      hourSel.dataset.filled = '1';
    }
    hourSel.value = String(Number(settings.report_hour) || 20);

    // sources
    var sources = DATA.sources || {};
    var okCount = 0, totalCount = 0;
    var sHtml = '';
    for (var key in sources) {
      if (!Object.prototype.hasOwnProperty.call(sources, key)) continue;
      var st = sources[key];
      totalCount++;
      if (st.ok) okCount++;
      sHtml += '<div class="row"><span>' + esc(st.title || key) + '</span>'
        + (st.ok ? '<span class="chip ok">\u0633\u0627\u0644\u0645</span>' : '<span class="chip warn">\u0646\u0627\u0645\u0648\u0641\u0642</span>') + '</div>';
    }
    sHtml += '<div class="mini-note">' + okCount + ' \u0627\u0632 ' + totalCount + ' \u0645\u0646\u0628\u0639 \u0633\u0627\u0644\u0645 \u2014 \u0647\u0631 \u0634\u0627\u062E\u0635 \u0686\u0646\u062F \u0645\u0646\u0628\u0639 \u067E\u0634\u062A\u06CC\u0628\u0627\u0646 \u062F\u0627\u0631\u062F.</div>';
    document.getElementById('sources-card').innerHTML = sHtml;

    renderAdmin();
  }

  function wordsWithUnit(value, unit) {
    if (!Number.isFinite(value) || value <= 0) return '';
    var words = numberToPersianWords(value);
    if (!words) words = '\u06A9\u0645\u062A\u0631 \u0627\u0632 \u06CC\u06A9';
    return words + (unit ? ' ' + unit : '');
  }

  function convert() {
    var amount = parseFloat(document.getElementById('cv-amount').value) || 0;
    var id = document.getElementById('cv-from').value;
    var m = metricById(id);
    var cw = document.getElementById('cv-words');
    var rw = document.getElementById('cv-result-words');
    cw.textContent = wordsWithUnit(amount, '');
    if (!m || !m.available) {
      document.getElementById('cv-result').textContent = '\u2014';
      rw.textContent = '';
      return;
    }
    var fx = m.unit === 'usd'
      ? (function () { var u = metricById('USD_IRR_FREE'); return u && u.available ? u.price : null; })()
      : 1;
    if (!Number.isFinite(fx)) {
      document.getElementById('cv-result').textContent = '\u2014';
      rw.textContent = '';
      return;
    }
    var result = amount * m.price * fx;
    document.getElementById('cv-result').textContent = fmtNum(result);
    rw.textContent = wordsWithUnit(result, '\u062A\u0648\u0645\u0627\u0646');
  }

  /* ------------------------------ admin panel ------------------------------ */
  function renderAdmin() {
    var host = document.getElementById('admin-section');
    if (!DATA.is_admin || !DATA.admin) { host.innerHTML = ''; return; }
    var admin = DATA.admin;
    var allowed = String(admin.allowed_ids || '').split(/[\\s,;]+/).filter(Boolean);
    var html = '<div class="section-title"><span>\u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A</span><span class="chip">' + esc(admin.mode === 'private' ? '\u062E\u0635\u0648\u0635\u06CC' : '\u0639\u0645\u0648\u0645\u06CC') + '</span></div>'
      + '<div class="card">'
      + '<div class="row" style="border:none;"><div><div style="font-size:12.8px; font-weight:700;">\u062D\u0627\u0644\u062A \u0631\u0628\u0627\u062A</div>'
      + '<div class="mini-note">\u062F\u0631 \u062D\u0627\u0644\u062A \u062E\u0635\u0648\u0635\u06CC \u0641\u0642\u0637 \u06A9\u0627\u0631\u0628\u0631\u0627\u0646 \u0645\u062C\u0627\u0632 \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u0645\u06CC\u200C\u06A9\u0646\u0646\u062F</div></div>'
      + '<button class="btn ghost" id="admin-mode" style="width:auto; margin:0; padding:7px 14px;">'
      + (admin.mode === 'private' ? '\u0628\u0627\u0632 \u06A9\u0631\u062F\u0646 (\u0639\u0645\u0648\u0645\u06CC)' : '\u0642\u0641\u0644 \u06A9\u0631\u062F\u0646 (\u062E\u0635\u0648\u0635\u06CC)') + '</button></div>'
      + '<div class="field"><input class="num" id="admin-user" placeholder="\u0634\u0646\u0627\u0633\u0647 \u0639\u062F\u062F\u06CC \u06A9\u0627\u0631\u0628\u0631" inputmode="numeric"></div>'
      + '<div style="display:flex; gap:8px;">'
      + '<button class="btn" id="admin-add" style="margin:4px 0;">\u0627\u0641\u0632\u0648\u062F\u0646</button>'
      + '<button class="btn danger" id="admin-remove" style="margin:4px 0;">\u062D\u0630\u0641</button>'
      + '</div>'
      + '<div class="mini-note">\u06A9\u0627\u0631\u0628\u0631\u0627\u0646 \u0645\u062C\u0627\u0632: ' + (allowed.length ? esc(allowed.join('\u060C ')) : '\u2014') + '</div>'
      + '</div>';
    host.innerHTML = html;

    document.getElementById('admin-mode').onclick = function () {
      api('/api/admin', { action: 'set_mode', value: admin.mode === 'private' ? 'public' : 'private' }, function (res) {
        if (res && res.ok) { DATA.admin = res.admin; renderAdmin(); }
      });
    };
    function manage(action) {
      var v = document.getElementById('admin-user').value.trim();
      if (!/^\\d{1,15}$/.test(v)) { document.getElementById('admin-user').focus(); return; }
      api('/api/admin', { action: action, value: v }, function (res) {
        if (res && res.ok) { DATA.admin = res.admin; renderAdmin(); }
      });
    }
    document.getElementById('admin-add').onclick = function () { manage('add_user'); };
    document.getElementById('admin-remove').onclick = function () { manage('remove_user'); };
  }

  /* ------------------------------ events ------------------------------ */
  function bindEvents() {
    function bindWords(inputId, wordsId, suffixFn) {
      var input = document.getElementById(inputId);
      var out = document.getElementById(wordsId);
      function refresh() {
        out.textContent = wordsWithUnit(parseFloat(input.value), suffixFn ? suffixFn() : '');
      }
      input.addEventListener('input', refresh);
      input._refreshWords = refresh;
      return refresh;
    }
    var unitOf = function (selectId) {
      var m = metricById(document.getElementById(selectId).value);
      return m ? unitFa(m.unit) : '';
    };
    var refreshAlertWords = bindWords('alert-target', 'alert-target-words', function () {
      return unitOf('alert-symbol');
    });
    bindWords('pf-amount', 'pf-amount-words', function () { return ''; });
    bindWords('pf-avg', 'pf-avg-words', function () {
      return unitOf('pf-symbol');
    });
    document.getElementById('alert-symbol').addEventListener('change', refreshAlertWords);
    document.getElementById('pf-symbol').addEventListener('change', function () {
      var el = document.getElementById('pf-avg');
      if (el._refreshWords) el._refreshWords();
    });

    document.getElementById('theme-btn').onclick = function () {
      document.documentElement.classList.toggle('dark');
    };
    document.getElementById('refresh-btn').onclick = load;

    var tabs = document.querySelectorAll('.tabbar button');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].onclick = function () {
        for (var j = 0; j < tabs.length; j++) tabs[j].classList.remove('on');
        this.classList.add('on');
        var panes = document.querySelectorAll('.tabpane');
        for (var k = 0; k < panes.length; k++) panes[k].classList.remove('on');
        document.getElementById('tab-' + this.getAttribute('data-tab')).classList.add('on');
      };
    }

    document.getElementById('watch-add').onclick = function () {
      userAction({ type: 'watch', action: 'add', symbol: document.getElementById('watch-symbol').value });
    };
    document.getElementById('alert-add').onclick = function () {
      var target = parseFloat(document.getElementById('alert-target').value);
      if (!Number.isFinite(target) || target <= 0) { document.getElementById('alert-target').focus(); return; }
      userAction({
        type: 'alert', action: 'add',
        symbol: document.getElementById('alert-symbol').value,
        direction: document.getElementById('alert-direction').value,
        target_price: target,
      });
      var at = document.getElementById('alert-target');
      at.value = '';
      if (at._refreshWords) at._refreshWords();
    };
    document.getElementById('pf-add').onclick = function () {
      var amount = parseFloat(document.getElementById('pf-amount').value);
      var avg = parseFloat(document.getElementById('pf-avg').value);
      if (!Number.isFinite(amount) || amount <= 0) { document.getElementById('pf-amount').focus(); return; }
      if (!Number.isFinite(avg) || avg <= 0) { document.getElementById('pf-avg').focus(); return; }
      userAction({
        type: 'portfolio', action: 'add',
        symbol: document.getElementById('pf-symbol').value,
        amount: amount, avg_buy_price: avg,
      });
      var pa = document.getElementById('pf-amount');
      var pv = document.getElementById('pf-avg');
      pa.value = '';
      pv.value = '';
      if (pa._refreshWords) pa._refreshWords();
      if (pv._refreshWords) pv._refreshWords();
    };

    document.getElementById('auto-jump-switch').onclick = function () {
      var cur = this.className.indexOf(' on') >= 0;
      userAction({ type: 'settings', auto_jump_alerts: cur ? 0 : 1 });
    };
    document.getElementById('report-switch').onclick = function () {
      var cur = this.className.indexOf(' on') >= 0;
      userAction({ type: 'settings', report_active: cur ? 0 : 1 });
    };
    document.getElementById('report-hour').onchange = function () {
      userAction({ type: 'settings', report_hour: Number(this.value) });
    };

    // delegate deletes
    document.getElementById('content').addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.getAttribute) return;
      var w = t.getAttribute('data-watch-del');
      if (w) { userAction({ type: 'watch', action: 'remove', symbol: w }); return; }
      var a = t.getAttribute('data-alert-del');
      if (a) { userAction({ type: 'alert', action: 'remove', id: Number(a) }); return; }
      var p = t.getAttribute('data-pf-del');
      if (p) { userAction({ type: 'portfolio', action: 'remove', id: Number(p) }); }
    });
  }

  /* ------------------------------ boot ------------------------------ */
  function renderAll() {
    renderMarket();
    renderWatch();
    renderAlerts();
    renderPortfolio();
    renderTools();
  }

  function load() {
    document.getElementById('head-meta').textContent = '\u062F\u0631 \u062D\u0627\u0644 \u0628\u0627\u0631\u06AF\u0630\u0627\u0631\u06CC...';
    api('/api/overview', null, function (j) {
      if (!j || j.error) { fail('\u062E\u0637\u0627 \u062F\u0631 \u062F\u0631\u06CC\u0627\u0641\u062A \u062F\u0627\u062F\u0647\u200C\u0647\u0627. \u062F\u0648\u0628\u0627\u0631\u0647 \u062A\u0644\u0627\u0634 \u06A9\u0646\u06CC\u062F.'); return; }
      DATA = j;
      var d = new Date(j.generated_at);
      var sh = new Date(d.getTime() + 3.5 * 3600 * 1000);
      var hh = sh.getUTCHours(); var mm = sh.getUTCMinutes();
      document.getElementById('head-meta').textContent =
        '\u0628\u0647\u200C\u0631\u0648\u0632\u0631\u0633\u0627\u0646\u06CC ' + (hh < 10 ? '0' + hh : hh) + ':' + (mm < 10 ? '0' + mm : mm) + ' \u062A\u0647\u0631\u0627\u0646';
      renderAll();
    });
  }

  /* ------------------------------ chart (phase 3) ------------------------------ */
  var chartState = {
    chart: null, rsiChart: null, candleSeries: null, lineSeries: null,
    sma20: null, sma50: null, rsiLine: null, priceLines: [],
    symbol: null, tf: '1h', data: null, toggles: { candles: true, sma20: true, sma50: true, levels: true, alerts: true, rsi: true },
  };

  function cssVar(name, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return v && v.trim() ? v.trim() : fallback;
  }

  function openChart(symbolId) {
    chartState.symbol = symbolId;
    var m = metricById(symbolId);
    document.getElementById('chart-title').textContent = m ? m.label : symbolId;
    document.getElementById('chart-price').textContent = m && m.available
      ? fmtNum(m.price) + (unitFa(m.unit) ? ' ' + unitFa(m.unit) : '') : '\u2014';
    var chg = document.getElementById('chart-change');
    chg.textContent = m ? fmtPct(m.change_pct) : '\u2014';
    chg.className = 'chg ' + chgCls(m ? m.change_pct : null);
    document.getElementById('chart-note').textContent = '';
    document.getElementById('chart-screen').style.display = 'block';
    loadChart();
  }

  function loadChart() {
    var note = document.getElementById('chart-note');
    note.textContent = '\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u062F\u0627\u062F\u0647\u200C\u0647\u0627\u2026';
    api('/api/history?symbol=' + encodeURIComponent(chartState.symbol) + '&tf=' + chartState.tf + '&limit=400', null, function (res) {
      if (!res || !res.ok) {
        note.textContent = '\u062E\u0637\u0627 \u062F\u0631 \u062F\u0631\u06CC\u0627\u0641\u062A \u062F\u0627\u062F\u0647\u200C\u0647\u0627\u06CC \u0646\u0645\u0648\u062F\u0627\u0631.';
        return;
      }
      note.textContent = '';
      renderChart(res);
    });
  }

  function renderChart(res) {
    if (chartState.chart) { chartState.chart.remove(); chartState.chart = null; }
    if (chartState.rsiChart) { chartState.rsiChart.remove(); chartState.rsiChart = null; }
    chartState.priceLines = [];
    var candles = res.candles || [];
    if (candles.length < 2 || !window.LightweightCharts) {
      document.getElementById('chart-note').textContent =
        candles.length < 2
          ? '\u0647\u0646\u0648\u0632 \u062F\u0627\u062F\u0647\u200C\u0627\u06CC \u0628\u0631\u0627\u06CC \u0627\u06CC\u0646 \u0646\u0645\u0627\u062F \u062B\u0628\u062A \u0646\u0634\u062F\u0647 \u0627\u0633\u062A (\u0647\u0631 30 \u062F\u0642\u06CC\u0642\u0647 \u06CC\u06A9 \u062F\u0627\u062F\u0647 \u062B\u0628\u062A \u0645\u06CC\u200C\u0634\u0648\u062F).'
          : '\u06A9\u062A\u0627\u0628\u062E\u0627\u0646\u0647\u0654 \u0686\u0627\u0631\u062A \u0628\u0627\u0631\u06AF\u0630\u0627\u0631\u06CC \u0646\u0634\u062F.';
      return;
    }
    var LC = window.LightweightCharts;
    var gridColor = 'rgba(120,130,125,0.10)';
    var chart = LC.createChart(document.getElementById('lw-chart'), {
      autoSize: true,
      layout: { background: { type: 'solid', color: 'transparent' }, textColor: cssVar('--muted', '#66766d'), fontFamily: 'Vazirmatn, Tahoma, sans-serif', attributionLogo: false },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      rightPriceScale: { borderColor: gridColor },
      timeScale: { borderColor: gridColor, timeVisible: true, secondsVisible: false },
      crosshair: { mode: 0 },
      localization: { locale: 'en-US' },
    });
    chartState.chart = chart;
    var up = cssVar('--up', '#37c98b'), down = cssVar('--down', '#ff6a5e');
    var cSeries = chart.addCandlestickSeries({
      upColor: up, downColor: down, borderUpColor: up, borderDownColor: down,
      wickUpColor: up, wickDownColor: down, priceLineColor: cssVar('--muted', '#66766d'),
    });
    cSeries.applyOptions({ priceFormat: { type: 'price', precision: 0, minMove: 1 } });
    cSeries.setData(candles);
    chartState.candleSeries = cSeries;

    var lineSeries = chart.addLineSeries({
      color: cssVar('--accent', '#37c98b'), lineWidth: 2,
      priceLineVisible: false, lastValueVisible: false, visible: false,
    });
    lineSeries.applyOptions({ priceFormat: { type: 'price', precision: 0, minMove: 1 } });
    lineSeries.setData(candles.map(function (c) { return { time: c.time, value: c.close }; }));
    chartState.lineSeries = lineSeries;

    chartState.sma20 = chart.addLineSeries({ color: '#e8b64c', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    chartState.sma20.applyOptions({ priceFormat: { type: 'price', precision: 0, minMove: 1 } });
    chartState.sma20.setData(res.sma20 || []);
    chartState.sma50 = chart.addLineSeries({ color: '#5aa9e6', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    chartState.sma50.applyOptions({ priceFormat: { type: 'price', precision: 0, minMove: 1 } });
    chartState.sma50.setData(res.sma50 || []);

    // price lines: user alerts + support/resistance
    var addLine = function (price, color, title) {
      chartState.priceLines.push(cSeries.createPriceLine({
        price: price, color: color, lineWidth: 1, lineStyle: LC.LineStyle.Dashed,
        axisLabelVisible: true, title: title,
      }));
    };
    var alerts = (DATA.user && DATA.user.alerts) || [];
    for (var ai = 0; ai < alerts.length; ai++) {
      if (alerts[ai].symbol === chartState.symbol && alerts[ai].active) {
        addLine(alerts[ai].target_price, '#e8b64c', '\u0647\u0634\u062F\u0627\u0631');
      }
    }
    var lv = (DATA.levels || {})[chartState.symbol] || {};
    var ri, si;
    for (ri = 0; ri < (lv.resistances || []).length; ri++) addLine(lv.resistances[ri], down, 'R' + (ri + 1));
    for (si = 0; si < (lv.supports || []).length; si++) addLine(lv.supports[si], up, 'S' + (si + 1));

    chart.timeScale().fitContent();

    // RSI subchart (separate chart, synced)
    var rsiChart = LC.createChart(document.getElementById('lw-rsi'), {
      autoSize: true,
      layout: { background: { type: 'solid', color: 'transparent' }, textColor: cssVar('--muted', '#66766d'), fontFamily: 'Vazirmatn, Tahoma, sans-serif', attributionLogo: false },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      rightPriceScale: { borderColor: gridColor },
      timeScale: { borderColor: gridColor, timeVisible: true, secondsVisible: false, visible: false },
      crosshair: { mode: 0 },
      localization: { locale: 'en-US' },
    });
    chartState.rsiChart = rsiChart;
    var rsiLine = rsiChart.addLineSeries({ color: '#5aa9e6', lineWidth: 2, priceLineVisible: false });
    rsiLine.setData(res.rsi || []);
    rsiLine.createPriceLine({ price: 70, color: gridColor, lineWidth: 1, lineStyle: LC.LineStyle.Dashed, title: '70' });
    rsiLine.createPriceLine({ price: 30, color: gridColor, lineWidth: 1, lineStyle: LC.LineStyle.Dashed, title: '30' });
    chartState.rsiLine = rsiLine;
    chart.timeScale().subscribeVisibleLogicalRangeChange(function (range) {
      if (range && chartState.rsiChart) chartState.rsiChart.timeScale().setVisibleLogicalRange(range);
    });

    applyChartToggles();
  }

  function applyChartToggles() {
    var t = chartState.toggles;
    if (chartState.candleSeries) chartState.candleSeries.applyOptions({ visible: t.candles });
    if (chartState.lineSeries) chartState.lineSeries.applyOptions({ visible: !t.candles });
    if (chartState.sma20) chartState.sma20.applyOptions({ visible: t.sma20 });
    if (chartState.sma50) chartState.sma50.applyOptions({ visible: t.sma50 });
    document.getElementById('rsi-box').style.display = t.rsi ? 'block' : 'none';
    // levels/alerts toggles rebuild price lines
    if (chartState.candleSeries) {
      var LC = window.LightweightCharts;
      var i;
      for (i = 0; i < chartState.priceLines.length; i++) {
        chartState.candleSeries.removePriceLine(chartState.priceLines[i]);
      }
      chartState.priceLines = [];
      if (t.alerts || t.levels) {
        var alerts = (DATA.user && DATA.user.alerts) || [];
        if (t.alerts) {
          for (i = 0; i < alerts.length; i++) {
            if (alerts[i].symbol === chartState.symbol && alerts[i].active) {
              chartState.priceLines.push(chartState.candleSeries.createPriceLine({
                price: alerts[i].target_price, color: '#e8b64c', lineWidth: 1,
                lineStyle: LC.LineStyle.Dashed, axisLabelVisible: true, title: '\u0647\u0634\u062F\u0627\u0631',
              }));
            }
          }
        }
        if (t.levels) {
          var lv = (DATA.levels || {})[chartState.symbol] || {};
          var up = cssVar('--up', '#37c98b'), down = cssVar('--down', '#ff6a5e');
          var j;
          for (j = 0; j < (lv.resistances || []).length; j++) {
            chartState.priceLines.push(chartState.candleSeries.createPriceLine({
              price: lv.resistances[j], color: down, lineWidth: 1,
              lineStyle: LC.LineStyle.Dashed, axisLabelVisible: true, title: 'R' + (j + 1),
            }));
          }
          for (j = 0; j < (lv.supports || []).length; j++) {
            chartState.priceLines.push(chartState.candleSeries.createPriceLine({
              price: lv.supports[j], color: up, lineWidth: 1,
              lineStyle: LC.LineStyle.Dashed, axisLabelVisible: true, title: 'S' + (j + 1),
            }));
          }
        }
      }
    }
  }

  function bindChartUi() {
    document.getElementById('chart-back').onclick = function () {
      document.getElementById('chart-screen').style.display = 'none';
    };
    var tfBtns = document.querySelectorAll('#chart-tf button');
    for (var i = 0; i < tfBtns.length; i++) {
      tfBtns[i].onclick = function () {
        for (var j = 0; j < tfBtns.length; j++) tfBtns[j].classList.remove('on');
        this.classList.add('on');
        chartState.tf = this.getAttribute('data-tf');
        loadChart();
      };
    }
    var tgBtns = document.querySelectorAll('.chart-toggles .tg');
    for (var k = 0; k < tgBtns.length; k++) {
      tgBtns[k].onclick = function () {
        var key = this.getAttribute('data-k');
        var on = this.className.indexOf(' on') >= 0;
        if (on) this.classList.remove('on'); else this.classList.add('on');
        chartState.toggles[key] = !on;
        applyChartToggles();
      };
    }
  }

  bindEvents();
  bindChartUi();
  load();
})();
<\/script>
</body>
</html>
`;

// src/calc/candles.js
var TIMEFRAMES = {
  "30m": 30 * 60 * 1e3,
  "1h": 60 * 60 * 1e3,
  "4h": 4 * 60 * 60 * 1e3,
  "1d": 24 * 60 * 60 * 1e3
};
function buildCandles(samples, bucketMs, limit = 400) {
  const buckets = /* @__PURE__ */ new Map();
  for (const s of samples) {
    if (!s || !Number.isFinite(s.ts) || !Number.isFinite(s.value)) continue;
    const key = Math.floor(s.ts / bucketMs) * bucketMs;
    let b = buckets.get(key);
    if (!b) {
      b = { time: Math.round(key / 1e3), open: s.value, high: s.value, low: s.value, close: s.value, firstTs: s.ts, lastTs: s.ts };
      buckets.set(key, b);
    } else {
      if (s.ts < b.firstTs) {
        b.firstTs = s.ts;
        b.open = s.value;
      }
      if (s.ts > b.lastTs) {
        b.lastTs = s.ts;
        b.close = s.value;
      }
      if (s.value > b.high) b.high = s.value;
      if (s.value < b.low) b.low = s.value;
    }
  }
  const out = [...buckets.values()].sort((a, b) => a.time - b.time).map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
  return out.slice(-limit);
}
function smaSeries(candles, period) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) out.push({ time: candles[i].time, value: sum / period });
  }
  return out;
}
function rsiSeries(candles, period = 14) {
  const out = [];
  if (candles.length < period + 1) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  out.push({ time: candles[period].time, value: 100 - 100 / (1 + rs) });
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const rs2 = avgLoss === 0 ? 100 : avgGain / avgLoss;
    out.push({ time: candles[i].time, value: 100 - 100 / (1 + rs2) });
  }
  return out;
}

// src/build.js
var BUILD = "2026-12-17.2";

// src/index.js
var MAX_WEBHOOK_BODY = 65536;
function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}
function htmlPage(body) {
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" }
  });
}
async function runDiagnostics(env) {
  const fetchImpl = env.FETCH || globalThis.fetch;
  const token = await getSecret(env, "BOT_TOKEN");
  const out = { time: (/* @__PURE__ */ new Date()).toISOString() };
  try {
    const r = await fetchImpl(`https://api.telegram.org/bot${token}/getMe`, {
      headers: { "User-Agent": "marketbot/1.0" }
    });
    const j = await r.json();
    out.telegram_token_ok = !!(j.ok && j.result && j.result.username);
    out.bot_username = j.ok && j.result && j.result.username || null;
  } catch {
    out.telegram_token_ok = false;
    out.bot_username = null;
  }
  try {
    const r = await fetchImpl(`https://api.telegram.org/bot${token}/getWebhookInfo`, {
      headers: { "User-Agent": "marketbot/1.0" }
    });
    const j = await r.json();
    const w = j.ok && j.result || {};
    out.webhook_url = w.url || null;
    out.webhook_pending = typeof w.pending_update_count === "number" ? w.pending_update_count : null;
    out.webhook_last_error = w.last_error_message || null;
    out.webhook_last_error_date = w.last_error_date || null;
  } catch {
    out.webhook_url = null;
    out.webhook_last_error = "getWebhookInfo failed";
  }
  try {
    await env.DB.prepare("SELECT COUNT(*) AS c FROM users").first();
    out.d1_ok = true;
    out.d1_error = null;
  } catch (e) {
    out.d1_ok = false;
    out.d1_error = String(e && e.message || e).slice(0, 160);
  }
  try {
    await env.CACHE.put("diag", "1", { expirationTtl: 60 });
    out.kv_ok = true;
  } catch {
    out.kv_ok = false;
  }
  out.admin_ids = await getSecret(env, "ADMIN_IDS") || "";
  out.build = BUILD;
  return out;
}
async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "GET" && (path === "/" || path === "/index.html")) {
    return htmlPage(MINI_APP_HTML);
  }
  if (request.method === "GET" && path === "/health") {
    const diag = url.searchParams.get("diag");
    if (diag && timingSafeEqualHex(diag, await getSecret(env, "BOT_SECRET"))) {
      return json(await runDiagnostics(env));
    }
    return json({ ok: true, time: (/* @__PURE__ */ new Date()).toISOString() });
  }
  if (request.method === "GET" && path === "/api/overview") {
    const initData = request.headers.get("X-Telegram-Init-Data") || url.searchParams.get("initData") || "";
    const check = await validateInitData(initData, await getSecret(env, "BOT_TOKEN"));
    if (!check.valid) {
      return json({ error: "BAD_INITDATA", reason: check.reason }, 403);
    }
    const userId = check.user ? check.user.id : null;
    if (await accessBlocked(env, userId)) {
      return json({ error: "FORBIDDEN" }, 403);
    }
    const data = await buildOverview(env, {}, userId);
    const admins = await getSecret(env, "ADMIN_IDS");
    data.is_admin = isUserInList(userId, admins);
    if (data.is_admin) {
      data.admin = {
        mode: await getSecret(env, "BOT_MODE") || "public",
        allowed_ids: await getSecret(env, "ALLOWED_IDS"),
        admin_ids: admins
      };
    }
    return json(data);
  }
  if (request.method === "POST" && path === "/api/user") {
    const initData = request.headers.get("X-Telegram-Init-Data") || url.searchParams.get("initData") || "";
    const check = await validateInitData(initData, await getSecret(env, "BOT_TOKEN"));
    if (!check.valid) {
      return json({ error: "BAD_INITDATA", reason: check.reason }, 403);
    }
    const userId = check.user ? check.user.id : null;
    if (userId === null || await accessBlocked(env, userId)) {
      return json({ error: "FORBIDDEN" }, 403);
    }
    let body = null;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return json({ error: "BAD_JSON" }, 400);
    }
    const type = body && body.type;
    const action = body && body.action;
    const now = Date.now();
    try {
      await ensureUserSchema(env.DB);
      if (type === "watch") {
        const symbol = String(body.symbol || "");
        if (!SYMBOLS[symbol]) return json({ error: "BAD_VALUE" }, 400);
        if (action === "add") await addWatch(env.DB, userId, symbol, now);
        else if (action === "remove") await removeWatch(env.DB, userId, symbol);
        else return json({ error: "BAD_ACTION" }, 400);
      } else if (type === "alert") {
        if (action === "add") {
          const symbol = String(body.symbol || "");
          const direction = body.direction;
          const target = Number(body.target_price);
          if (!SYMBOLS[symbol] || direction !== "above" && direction !== "below" || !Number.isFinite(target) || target <= 0 || target > 1e15) {
            return json({ error: "BAD_VALUE" }, 400);
          }
          await addAlert(env.DB, { userId, symbol, direction, targetPrice: target, now });
        } else if (action === "remove") {
          await removeAlert(env.DB, userId, body.id);
        } else return json({ error: "BAD_ACTION" }, 400);
      } else if (type === "portfolio") {
        if (action === "add") {
          const symbol = String(body.symbol || "");
          const amount = Number(body.amount);
          const avg = Number(body.avg_buy_price);
          if (!SYMBOLS[symbol] || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(avg) || avg <= 0) {
            return json({ error: "BAD_VALUE" }, 400);
          }
          await addPortfolioItem(env.DB, {
            userId,
            symbol,
            amount,
            avgBuyPrice: avg,
            now
          });
        } else if (action === "remove") {
          await removePortfolioItem(env.DB, userId, body.id);
        } else return json({ error: "BAD_ACTION" }, 400);
      } else if (type === "settings") {
        await updateSettings(env.DB, userId, body);
      } else {
        return json({ error: "BAD_TYPE" }, 400);
      }
    } catch (err) {
      console.error("api/user error", err);
      return json({ error: "DB_ERROR" }, 500);
    }
    const [watch, alerts, portfolio, settings] = await Promise.all([
      listWatch(env.DB, userId),
      listAlerts(env.DB, userId),
      listPortfolio(env.DB, userId),
      getSettings(env.DB, userId)
    ]);
    return json({ ok: true, user: { watch, alerts, portfolio, settings } });
  }
  if (request.method === "GET" && path === "/api/history") {
    const initData = request.headers.get("X-Telegram-Init-Data") || url.searchParams.get("initData") || "";
    const check = await validateInitData(initData, await getSecret(env, "BOT_TOKEN"));
    if (!check.valid) {
      return json({ error: "BAD_INITDATA", reason: check.reason }, 403);
    }
    const symbol = url.searchParams.get("symbol") || "";
    const tf = url.searchParams.get("tf") || "1h";
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 300, 10), 1e3);
    if (!SYMBOLS[symbol] || !TIMEFRAMES[tf]) {
      return json({ error: "BAD_VALUE" }, 400);
    }
    try {
      const rows = await env.DB.prepare("SELECT symbol, source, value, ts FROM prices WHERE symbol = ?1 ORDER BY ts DESC LIMIT ?2").bind(symbol, Math.min(limit * 8, 8e3)).all();
      const samples = (rows.results || []).map((r) => ({ ts: r.ts, value: r.value }));
      const candles = buildCandles(samples, TIMEFRAMES[tf], limit);
      return json({
        ok: true,
        symbol,
        tf,
        candles,
        sma20: smaSeries(candles, 20),
        sma50: smaSeries(candles, 50),
        rsi: rsiSeries(candles, 14)
      });
    } catch (err) {
      console.error("api/history error", err);
      return json({ error: "DB_ERROR" }, 500);
    }
  }
  if (request.method === "POST" && path === "/api/admin") {
    const initData = request.headers.get("X-Telegram-Init-Data") || url.searchParams.get("initData") || "";
    const check = await validateInitData(initData, await getSecret(env, "BOT_TOKEN"));
    if (!check.valid) {
      return json({ error: "BAD_INITDATA", reason: check.reason }, 403);
    }
    const userId = check.user ? check.user.id : null;
    const admins = await getSecret(env, "ADMIN_IDS");
    if (!isUserInList(userId, admins)) {
      return json({ error: "FORBIDDEN" }, 403);
    }
    let body = null;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return json({ error: "BAD_JSON" }, 400);
    }
    const action = body && body.action;
    const value = body && body.value !== void 0 ? String(body.value).trim() : "";
    if (action === "set_mode") {
      if (value !== "public" && value !== "private") {
        return json({ error: "BAD_VALUE" }, 400);
      }
      await setMeta(env.DB, "BOT_MODE", value);
    } else if (action === "add_user" || action === "remove_user") {
      if (!/^\d{1,15}$/.test(value)) {
        return json({ error: "BAD_VALUE" }, 400);
      }
      const list = parseAllowedIds(await getSecret(env, "ALLOWED_IDS"));
      const idNum = Number(value);
      const next = action === "add_user" ? Array.from(/* @__PURE__ */ new Set([...list, idNum])) : list.filter((x) => x !== idNum);
      await setMeta(env.DB, "ALLOWED_IDS", next.join(","));
    } else {
      return json({ error: "BAD_ACTION" }, 400);
    }
    return json({
      ok: true,
      admin: {
        mode: await getSecret(env, "BOT_MODE") || "public",
        allowed_ids: await getSecret(env, "ALLOWED_IDS"),
        admin_ids: admins
      }
    });
  }
  if (request.method === "POST" && path === "/webhook") {
    const secretHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (!checkWebhookSecret(secretHeader, await getSecret(env, "BOT_SECRET"))) {
      return json({ error: "BAD_SECRET" }, 401);
    }
    const body = await request.text();
    if (body.length > MAX_WEBHOOK_BODY) {
      return json({ error: "TOO_LARGE" }, 413);
    }
    let update = null;
    try {
      update = JSON.parse(body);
    } catch {
      return json({ error: "BAD_JSON" }, 400);
    }
    await dispatch(env, update);
    return json({ ok: true });
  }
  return json({ error: "NOT_FOUND" }, 404);
}
var index_default = {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env);
    } catch (err) {
      console.log("route error:", err && err.message ? err.message : String(err));
      return json({ error: "INTERNAL" }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    try {
      await handleScheduled(env);
    } catch (err) {
      console.log("scheduled error:", err && err.message ? err.message : String(err));
    }
  }
};
export {
  index_default as default
};
