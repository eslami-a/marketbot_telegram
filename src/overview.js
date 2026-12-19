/**
 * /api/overview payload for the Mini App (Phase 1+2): 13 main metrics,
 * fear & greed, dominance, bubbles, movers, technical levels, USD chart
 * and — when the caller is authenticated — the caller's watchlist, alerts,
 * portfolio and settings.
 */

import { collectMarketData, analyzeSymbol, analyzeAll, marketMetrics, marketMovers } from './market.js';
import { computeLevels } from './calc/levels.js';
import { formatPrice, formatPct } from './bot/format.js';
import { SYMBOLS } from './symbols.js';
import { listWatch, listAlerts, listPortfolio, getSettings } from './userdata.js';
import { recordObservations } from './cron.js';

export const CHART_POINTS = 60;

/** Build the overview payload. */
export async function buildOverview(env, { fetchImpl } = {}, userId = null) {
  const market = await collectMarketData(env, { fetchImpl });

  // Backup sampling: app opens also record history samples (throttled), so the
  // candle chart stays dense even when a cron run is lost. Never fatal.
  try {
    await recordObservations(env, market, Date.now(), { minIntervalMs: 10 * 60 * 1000 });
  } catch { /* non-fatal */ }

  const metrics = marketMetrics(market).map((m) => ({
    ...m,
    price_text: m.available ? formatPrice(m.price, m.unit) : 'موقتاً در دسترس نیست',
    change_text: Number.isFinite(m.change_pct) ? formatPct(m.change_pct) : '—',
    label_fa: m.label,
    unit_fa: m.unit === 'toman' ? 'تومان' : m.unit === 'usd' ? 'دلار' : 'واحد',
  }));

  const movers = marketMovers(metrics);

  // Bubbles (rule-based intrinsic values).
  const bubbles = [];
  for (const id of ['COIN_EMAMI_IRR', 'GOLD_18K_IRR']) {
    const a = analyzeSymbol(market, id);
    if (Number.isFinite(a.bubblePct)) {
      bubbles.push({
        id,
        label: a.label,
        bubble_pct: a.bubblePct,
        intrinsic_toman: a.intrinsicToman,
      });
    }
  }

  // Technical levels for the analysis trio.
  const levels = {};
  for (const id of ['USD_IRR_FREE', 'GOLD_18K_IRR', 'COIN_EMAMI_IRR']) {
    const a = analyzeSymbol(market, id);
    levels[id] = computeLevels(market.histories ? market.histories[id] : [], a.price);
  }

  // Scenario summaries (rule-based + AI text where cached).
  const analyses = analyzeAll(market).map((a) => ({
    id: a.symbol,
    label: a.label,
    scenario: a.scenario ? a.scenario.scenario : '—',
    reasons: a.scenario && a.scenario.reasons ? a.scenario.reasons : [],
    risks: a.scenario && a.scenario.risks ? a.scenario.risks : [],
    sma20: a.indicators ? a.indicators.sma20 : null,
    rsi14: a.indicators ? a.indicators.rsi14 : null,
  }));

  const history = market.histories && market.histories.USD_IRR_FREE
    ? market.histories.USD_IRR_FREE.slice(-CHART_POINTS)
    : [];
  const chart = history.map((row) => ({ d: row.dateJalali || '', v: row.close }));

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
      label: market.fngLabel,
    },
    dominance: {
      available: Number.isFinite(market.btcDominance),
      value: market.btcDominance,
    },
    chart,
    sources: market.sources,
  };

  if (userId !== null && userId !== undefined) {
    try {
      const [watch, alerts, portfolio, settings] = await Promise.all([
        listWatch(env.DB, userId),
        listAlerts(env.DB, userId),
        listPortfolio(env.DB, userId),
        getSettings(env.DB, userId),
      ]);
      payload.user = { watch, alerts, portfolio, settings };
    } catch {
      payload.user = { watch: [], alerts: [], portfolio: [], settings: null };
    }
  }

  return payload;
}
