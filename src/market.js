/**
 * Market layer: collect data from all sources (with KV cache) and compute
 * analysis facts per symbol. Used by both the cron job and bot commands.
 *
 * Isolation rule: every source is fetched independently; a failure is
 * reported in `sources` and shows as «موقتاً در دسترس نیست» — it never
 * breaks the rest of the pipeline.
 */

import { cachedJson, DATA_TTL_SECONDS } from './cache.js';
import { fetchPopular } from './sources/popular.js';
import { fetchHistory } from './sources/history.js';
import { fetchTgju } from './sources/tgju.js';
import { fetchPrices, fetchDominance, fetchPaxg } from './sources/coingecko.js';
import { fetchFng } from './sources/fng.js';
import { fetchGoldOunce, fetchBtcUsd as fetchYahooBtc } from './sources/yahoo.js';
import { fetchBtcEth as fetchKraken } from './sources/kraken.js';
import { fetchDominance as fetchPaprikaDominance } from './sources/coinpaprika.js';
import { gold18IntrinsicToman, bubblePct } from './calc/gold.js';
import { historySamplesNear } from './userdata.js';
import { coinIntrinsicToman } from './calc/coin.js';
import { computeIndicators } from './calc/indicators.js';
import { buildScenario } from './calc/scenario.js';
import { SYMBOLS, ANALYSIS_SYMBOLS } from './symbols.js';

/** Fetch a source with 900s cache; failures are never cached. */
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

/**
 * Collect every market data point the product needs.
 * @returns {Promise<object>} market snapshot (see fields below).
 */
export async function collectMarketData(env, { fetchImpl } = {}) {
  const cache = env.CACHE || null;
  const doFetch = fetchImpl || (env && env.FETCH) || globalThis.fetch;

  const [popular, tgju, cgPrices, cgGlobal, fng, yahoo, yahooBtc, kraken, paprika, paxg, histUSD, histGOLD, histCOIN, histUSDT] = await Promise.all([
    loadCached(cache, 'data:popular', () => fetchPopular({ fetchImpl: doFetch })),
    loadCached(cache, 'data:tgju', () => fetchTgju({ fetchImpl: doFetch })),
    loadCached(cache, 'data:coingecko', () => fetchPrices({ fetchImpl: doFetch })),
    loadCached(cache, 'data:coingecko-global', () => fetchDominance({ fetchImpl: doFetch })),
    loadCached(cache, 'data:fng', () => fetchFng({ fetchImpl: doFetch })),
    loadCached(cache, 'data:yahoo-gold', () => fetchGoldOunce({ fetchImpl: doFetch })),
    loadCached(cache, 'data:yahoo-btc', () => fetchYahooBtc({ fetchImpl: doFetch })),
    loadCached(cache, 'data:kraken', () => fetchKraken({ fetchImpl: doFetch })),
    loadCached(cache, 'data:coinpaprika', () => fetchPaprikaDominance({ fetchImpl: doFetch })),
    loadCached(cache, 'data:paxg', () => fetchPaxg({ fetchImpl: doFetch })),
    loadCached(cache, 'data:history:USD_IRR_FREE', () => fetchHistory('USD_IRR_FREE', { fetchImpl: doFetch })),
    loadCached(cache, 'data:history:GOLD_18K_IRR', () => fetchHistory('GOLD_18K_IRR', { fetchImpl: doFetch })),
    loadCached(cache, 'data:history:COIN_EMAMI_IRR', () => fetchHistory('COIN_EMAMI_IRR', { fetchImpl: doFetch })),
    loadCached(cache, 'data:history:USDT_IRR', () => fetchHistory('USDT_IRR', { fetchImpl: doFetch })),
  ]);

  // Index the popular feed by symbol.
  const popularBySymbol = {};
  const itemSources = {};
  if (popular && Array.isArray(popular.items)) {
    for (const item of popular.items) {
      popularBySymbol[item.symbol] = item;
      itemSources[item.symbol] = item.source || 'iran-market/popular';
    }
  }

  // Chain resolution: for every metric the first available source in
  // priority order wins; later sources only fill in on failure.
  const fin = (v) => (Number.isFinite(v) ? v : null);
  const pick = (...pairs) => {
    for (const [value, label] of pairs) {
      if (fin(value) !== null) return { value: fin(value), via: label };
    }
    return { value: null, via: null };
  };

  const usd = pick(
    [popularBySymbol.USD_IRR_FREE ? popularBySymbol.USD_IRR_FREE.price : null, 'فید ایران'],
    [tgju ? tgju.priceToman : null, 'tgju'],
  );
  const gold18 = pick(
    [popularBySymbol.GOLD_18K_IRR ? popularBySymbol.GOLD_18K_IRR.price : null, 'فید ایران'],
    [tgju ? tgju.gold18Toman : null, 'tgju'],
  );
  const coin = pick(
    [popularBySymbol.COIN_EMAMI_IRR ? popularBySymbol.COIN_EMAMI_IRR.price : null, 'فید ایران'],
    [tgju ? tgju.coinToman : null, 'tgju'],
  );
  const btc = pick(
    [cgPrices ? cgPrices.btcUsd : null, 'CoinGecko'],
    [kraken ? kraken.btcUsd : null, 'Kraken'],
    [yahooBtc ? yahooBtc.btcUsd : null, 'یاهو'],
  );
  const eth = pick(
    [cgPrices ? cgPrices.ethUsd : null, 'CoinGecko'],
    [kraken ? kraken.ethUsd : null, 'Kraken'],
  );
  const dominance = pick(
    [cgGlobal ? cgGlobal.btcDominance : null, 'CoinGecko'],
    [paprika ? paprika.btcDominance : null, 'CoinPaprika'],
  );
  const ounce = pick(
    [yahoo ? yahoo.ounceUsd : null, 'یاهو'],
    [tgju && tgju.ounceUsd !== null ? tgju.ounceUsd : null, 'tgju'],
    [paxg ? paxg.ounceUsd : null, 'PAXG'],
  );

  // Fallback sources label the items they provide (analysis footnotes).
  if (gold18.via === 'tgju') itemSources.GOLD_18K_IRR = 'tgju/ajax';
  if (coin.via === 'tgju') itemSources.COIN_EMAMI_IRR = 'tgju/ajax';

  const usdPrimary = popularBySymbol.USD_IRR_FREE || null;

  const data = {
    ts: Date.now(),
    usdToman: usd.value,
    usdSource: usd.via === 'tgju' && tgju ? tgju.source : (usdPrimary ? usdPrimary.source : null),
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
      USDT_IRR: popularBySymbol.USDT_IRR ? popularBySymbol.USDT_IRR.stale : true,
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
      ounce: ounce.via,
    },
    histories: {
      USD_IRR_FREE: histUSD ? histUSD.rows : [],
      GOLD_18K_IRR: histGOLD ? histGOLD.rows : [],
      COIN_EMAMI_IRR: histCOIN ? histCOIN.rows : [],
      USDT_IRR: histUSDT ? histUSDT.rows : [],
    },
    popularUpdatedAt: popular ? popular.updatedAt : null,
    sources: {
      popular: statusOf(popular, 'فید ایران'),
      tgju: statusOf(tgju, 'tgju'),
      coingecko: statusOf(cgPrices, 'coingecko'),
      coingeckoGlobal: statusOf(cgGlobal, 'coingecko/global'),
      kraken: statusOf(kraken, 'kraken'),
      yahooBtc: statusOf(yahooBtc, 'yahoo/btc'),
      coinpaprika: statusOf(paprika, 'coinpaprika'),
      fng: statusOf(fng, 'alternative.me'),
      yahoo: statusOf(yahoo, 'yahoo finance'),
      paxg: statusOf(paxg, 'coingecko/paxg'),
      history_usd: statusOf(histUSD, 'history/USD_IRR_FREE'),
    },
  };

  // 24h change computed from our own samples — covers metrics the sources
  // give no change for (and survives source rate limits).
  data.change24h = {};
  try {
    const samples = await historySamplesNear(env.DB, Date.now() - 24 * 3600 * 1000);
    for (const id of MAIN_METRICS) {
      const sample = samples.get(id);
      const a = analyzeSymbol(data, id);
      if (sample && a.available && sample.value > 0) {
        data.change24h[id] = ((a.price - sample.value) / sample.value) * 100;
      }
    }
  } catch {
    /* history table empty/unavailable — source change is used instead */
  }
  return data;
}

/**
 * Analyze one symbol from a market snapshot (pure function).
 * Returns everything the message layer and the LLM prompt need.
 */
export function analyzeSymbol(market, symbolId) {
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
    case 'USD_IRR_FREE':
      price = market.usdToman;
      source = market.usdSource;
      break;
    case 'GOLD_18K_IRR':
      price = market.gold18Toman;
      source = market.itemSources ? market.itemSources.GOLD_18K_IRR || null : null;
      if (Number.isFinite(market.ounceUsd) && Number.isFinite(market.usdToman)) {
        intrinsicToman = gold18IntrinsicToman(market.ounceUsd, market.usdToman);
        if (Number.isFinite(price)) bubblePctValue = bubblePct(price, intrinsicToman);
      }
      break;
    case 'COIN_EMAMI_IRR':
      price = market.coinToman;
      source = market.itemSources ? market.itemSources.COIN_EMAMI_IRR || null : null;
      if (Number.isFinite(market.ounceUsd) && Number.isFinite(market.usdToman)) {
        const gold18Intrinsic = gold18IntrinsicToman(market.ounceUsd, market.usdToman);
        intrinsicToman = coinIntrinsicToman(gold18Intrinsic);
        if (Number.isFinite(price)) bubblePctValue = bubblePct(price, intrinsicToman);
      }
      break;
    case 'USDT_IRR':
      price = market.usdtToman;
      source = market.itemSources ? market.itemSources.USDT_IRR || null : null;
      break;
    case 'EUR_IRR':
      price = market.eurToman;
      source = price !== null ? 'tgju/ajax' : null;
      break;
    case 'AED_IRR':
      price = market.aedToman;
      source = price !== null ? 'tgju/ajax' : null;
      break;
    case 'MESGHAL_IRR':
      price = market.mesghalToman;
      source = price !== null ? 'tgju/ajax' : null;
      break;
    case 'COIN_NIM_IRR':
      price = market.nimToman;
      source = price !== null ? 'tgju/ajax' : null;
      break;
    case 'COIN_ROB_IRR':
      price = market.robToman;
      source = price !== null ? 'tgju/ajax' : null;
      break;
    case 'COIN_GERAMI_IRR':
      price = market.geramiToman;
      source = price !== null ? 'tgju/ajax' : null;
      break;
    case 'BTC':
      price = market.btcUsd;
      source = market.btcUsd ? 'coingecko' : null;
      break;
    case 'ETH':
      price = market.ethUsd;
      source = market.ethUsd ? 'coingecko' : null;
      break;
    case 'GOLD_OUNCE_USD':
      price = market.ounceUsd;
      source = market.ounceUsd ? 'yahoo/gold' : null;
      break;
    case 'FEAR_GREED':
      price = market.fngValue;
      source = market.fngValue !== null ? 'alternative.me/fng' : null;
      break;
    case 'BTC_DOMINANCE':
      price = market.btcDominance;
      source = market.btcDominance !== null ? 'coingecko/global' : null;
      break;
    default:
      price = null;
  }

  const available = Number.isFinite(price);
  const stale = market.stale ? Boolean(market.stale[symbolId]) : false;

  // Daily change: history-based, else the source's 24h change (crypto).
  let changePct = symbolId === 'BTC' && Number.isFinite(market.btcChange24h)
    ? market.btcChange24h
    : symbolId === 'ETH' && Number.isFinite(market.ethChange24h)
      ? market.ethChange24h
      : null;
  if (changePct === null && closes.length >= 2) {
    const last = closes[closes.length - 1];
    const prev = closes[closes.length - 2];
    if (Number.isFinite(last) && Number.isFinite(prev) && prev > 0) {
      changePct = ((last - prev) / prev) * 100;
    }
  }

  const scenario = buildScenario({
    price: available ? price : null,
    sma20: indicators.sma20,
    rsi14: indicators.rsi14,
    bubblePct: bubblePctValue,
    stale,
  });

  const facts = {
    symbol: symbolId,
    label: meta.label,
    price: available ? price : null,
    price_unit: meta.unit === 'toman' ? 'تومان' : meta.unit === 'usd' ? 'دلار' : 'واحد',
    change_pct: changePct,
    intrinsic_toman: intrinsicToman,
    bubble_pct: bubblePctValue,
    sma20: indicators.sma20,
    rsi14: indicators.rsi14,
    trend: scenario.trend,
    momentum: scenario.momentum,
    bubble: scenario.bubble,
    scenario: scenario.scenario,
  };

  return {
    symbol: symbolId,
    label: meta.label,
    unit: meta.unit,
    available,
    price,
    source,
    sources: [source, Number.isFinite(intrinsicToman) ? 'yahoo/gold + coingecko' : null],
    ts: market.ts,
    stale,
    intrinsicToman,
    bubblePct: bubblePctValue,
    changePct,
    indicators,
    scenario,
    facts,
  };
}

/** Analyze every ANALYSIS_SYMBOLS entry (used by cron). */
export function analyzeAll(market) {
  return ANALYSIS_SYMBOLS.map((id) => analyzeSymbol(market, id));
}

/** The 13 main models shown in the Mini App and /price list. */
export const MAIN_METRICS = [
  'USD_IRR_FREE', 'EUR_IRR', 'AED_IRR',
  'GOLD_18K_IRR', 'MESGHAL_IRR',
  'COIN_EMAMI_IRR', 'COIN_NIM_IRR', 'COIN_ROB_IRR', 'COIN_GERAMI_IRR',
  'USDT_IRR', 'BTC', 'ETH', 'GOLD_OUNCE_USD',
];

/** Metrics array for the Mini App / price list (pure). */
export function marketMetrics(market) {
  return MAIN_METRICS.map((id) => {
    const a = analyzeSymbol(market, id);
    const computed = market.change24h ? market.change24h[id] : undefined;
    return {
      id,
      label: a.label,
      unit: a.unit,
      price: a.available ? a.price : null,
      available: a.available,
      change_pct: Number.isFinite(computed) ? computed : (Number.isFinite(a.changePct) ? a.changePct : null),
      source: a.source,
    };
  });
}

/** Biggest daily gainer / loser among metrics that report a change. */
export function marketMovers(metrics) {
  const withChange = metrics.filter((m) => Number.isFinite(m.change_pct));
  withChange.sort((x, y) => y.change_pct - x.change_pct);
  return {
    top: withChange.length ? withChange[0] : null,
    bottom: withChange.length ? withChange[withChange.length - 1] : null,
  };
}
