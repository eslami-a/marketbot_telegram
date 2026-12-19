/**
 * Scheduled job (cron every 30 minutes): fetch every source, persist prices
 * to D1, compute analyses and cache the generated text.
 * A failing source is recorded in meta and never aborts the run.
 */

import { getFetch } from './sources/common.js';
import { collectMarketData, analyzeAll, analyzeSymbol, marketMetrics } from './market.js';
import { getAnalysisText } from './llm.js';
import { recordPrice, recordAnalysis, setMeta, getMeta, getSecret } from './db.js';
import { sendMessage } from './bot/telegram.js';
import * as ud from './userdata.js';
import * as f from './bot/format.js';
import { formatJalali } from './jalali.js';

export async function handleScheduled(env) {
  const fetchImpl = getFetch(env);
  const ts = Date.now();
  const errors = [];

  let market;
  try {
    market = await collectMarketData(env, { fetchImpl });
  } catch (err) {
    try {
      await setMeta(env.DB, 'last_cron_errors', 'collect:' + (err && err.message ? err.message : 'error'));
    } catch { /* non-fatal */ }
    return { ts, errors: ['collect'] };
  }

  // 1) Persist price observations (never fatal; per-item isolation).
  try {
    const obs = await recordObservations(env, market, ts);
    if (obs.failed > 0) errors.push('prices');
  } catch {
    errors.push('prices');
  }

  // 1b) Queue-style retention for our own samples (oldest fall off first).
  try {
    await ud.pruneHistory(env.DB, ts);
  } catch {
    errors.push('prune');
  }

  // 2) Analyses for the three Iran symbols (facts + scenario + text).
  for (const analysis of analyzeAll(market)) {
    try {
      const textLayer = await getAnalysisText(env, analysis.symbol, analysis.facts, { fetchImpl });
      const json = JSON.stringify({
        ...analysis.facts,
        scenario: analysis.scenario,
        text: textLayer.text,
        text_via: textLayer.via,
        generated_at: new Date(ts).toISOString(),
      });
      await recordAnalysis(env.DB, { symbol: analysis.symbol, ts, json });
    } catch {
      errors.push(`analysis:${analysis.symbol}`);
    }
  }

  // 3) Meta: last successful run + per-source status.
  try {
    await setMeta(env.DB, 'last_cron_ok', new Date(ts).toISOString());
    await setMeta(env.DB, 'source_status', JSON.stringify(market.sources));
    await setMeta(env.DB, 'last_cron_errors', errors.join(','));
  } catch {
    errors.push('meta');
  }

  // 4) User notifications: target alerts, daily jumps, daily reports.
  try {
    await runNotifications(env, market, ts, fetchImpl);
  } catch {
    errors.push('notifications');
  }

  return { ts, errors };
}

/**
 * Phase 1 notification engine. Telegram is used as a push channel only:
 * - target alerts: «خبرم کن وقتی قیمت از X گذشت»
 * - auto jump: any metric moving >= 5% in a day (one notification per day)
 * - daily report: compact digest at the user's chosen hour (Tehran time)
 */
export async function runNotifications(env, market, ts, fetchImpl = undefined) {
  const token = await getSecret(env, 'BOT_TOKEN');
  if (!token) return { fired: 0, jumped: 0, reported: 0 };
  await ud.ensureUserSchema(env.DB);

  const metrics = marketMetrics(market);
  const byId = new Map(metrics.map((m) => [m.id, m]));

  // Tehran = UTC+3:30 — shift once and read UTC fields.
  const shifted = new Date(ts + 3.5 * 3600 * 1000);
  const hour = shifted.getUTCHours();
  const today = shifted.toISOString().slice(0, 10);
  let fired = 0;
  let jumped = 0;
  let reported = 0;

  // 4a) Target alerts. Send FIRST and deactivate only after a confirmed send:
  // a transient Telegram failure must never swallow an alert (retry next run).
  const alerts = await ud.listAllActiveAlerts(env.DB);
  for (const alert of alerts) {
    try {
      const m = byId.get(alert.symbol);
      if (!m || !Number.isFinite(m.price)) continue;
      const target = Number(alert.target_price);
      const crossed = (alert.direction === 'above' && m.price >= target)
        || (alert.direction === 'below' && m.price <= target);
      if (!crossed) continue;
      const res = await sendMessage(token, alert.user_id, f.alertFiredMessage({
        label: m.label, price: m.price, unit: m.unit,
        direction: alert.direction, target,
      }), { fetchImpl, parseMode: 'HTML' });
      if (res && res.ok) {
        await ud.markAlertFired(env.DB, alert.id, ts);
        fired += 1;
        await bumpAlertCount(env.DB, today, alert.user_id);
      }
    } catch {
      // Isolated: one bad alert row never blocks the rest.
    }
  }

  // 4b) Automatic jump alerts (|change| >= 5%), deduped per user/metric/day.
  const jumps = metrics.filter((m) => Number.isFinite(m.change_pct) && Math.abs(m.change_pct) >= 5);
  if (jumps.length) {
    const jumpUsers = await ud.listAutoJumpUserIds(env.DB);
    for (const uid of jumpUsers) {
      for (const m of jumps) {
        try {
          const key = `autojump:${today}:${uid}:${m.id}`;
          if (await getMeta(env.DB, key)) continue;
          const res = await sendMessage(token, uid, f.jumpAlertMessage({
            label: m.label, price: m.price, unit: m.unit, change: m.change_pct,
          }), { fetchImpl, parseMode: 'HTML' });
          if (res && res.ok) {
            await ud.markAutoJumpSent(env.DB, key, ts);
            jumped += 1;
            await bumpAlertCount(env.DB, today, uid);
          }
        } catch {
          // Isolated.
        }
      }
    }
  }

  // 4c) Daily reports at the user's chosen hour.
  const due = await ud.listDueReportUsers(env.DB, hour, today);
  for (const uid of due) {
    try {
    const lines = [];
    for (const id of ['USD_IRR_FREE', 'GOLD_18K_IRR', 'COIN_EMAMI_IRR', 'BTC']) {
      const m = byId.get(id);
      if (!m) continue;
      const price = m.available ? f.formatPrice(m.price, m.unit) : f.UNAVAILABLE;
      const chg = Number.isFinite(m.change_pct) ? ` (${f.formatPct(m.change_pct)})` : '';
      lines.push(`${m.label}: ${price}${chg}`);
    }
    const coin = analyzeSymbol(market, 'COIN_EMAMI_IRR');
    if (Number.isFinite(coin.bubblePct)) lines.push(`حباب سکه: ${f.formatPct(coin.bubblePct)}`);
    if (market.fngValue !== null) lines.push(`ترس و طمع: ${market.fngValue} (${market.fngLabel})`);
    const dayTotal = Number(await getMeta(env.DB, `alertcount:${today}:${uid}`)) || 0;
    const res = await sendMessage(token, uid, f.dailyReportMessage({
      dateJalali: formatJalali(new Date(ts)),
      lines,
      firedCount: dayTotal,
    }), { fetchImpl, parseMode: 'HTML' });
    if (res && res.ok) {
      await ud.updateSettings(env.DB, uid, { last_report_date: today });
      reported += 1;
    }
    } catch {
      // Isolated: one failing user never blocks the others.
    }
  }

  return { fired, jumped, reported };
}

/** Per-user daily alert counter (target + jump) for the daily report. */
async function bumpAlertCount(db, today, userId) {
  try {
    const key = `alertcount:${today}:${userId}`;
    const cur = Number(await getMeta(db, key)) || 0;
    await setMeta(db, key, String(cur + 1));
  } catch {
    // Non-fatal.
  }
}

/**
 * Persist one price sample per symbol into `prices` (the candle chart source).
 * Numbers only — a source gap is skipped, never faked. Per-item isolation:
 * one failing insert never aborts the rest. `minIntervalMs` throttles
 * high-frequency callers (mini-app opens) so user traffic also densifies
 * history without flooding D1 writes.
 * @returns {Promise<{written:number, failed:number, skipped:boolean}>}
 */
export async function recordObservations(env, market, ts, { minIntervalMs = 0 } = {}) {
  const out = { written: 0, failed: 0, skipped: false };
  if (!env || !env.DB || !market) return out;
  if (minIntervalMs > 0) {
    try {
      const last = Number(await getMeta(env.DB, 'obs_last_ts'));
      if (Number.isFinite(last) && ts - last < minIntervalMs) {
        out.skipped = true;
        return out;
      }
    } catch {
      // On doubt, record.
    }
  }
  const observations = [
    ['USD_IRR_FREE', market.usdSource, market.usdToman],
    ['GOLD_18K_IRR', 'iran-market/popular', market.gold18Toman],
    ['COIN_EMAMI_IRR', 'iran-market/popular', market.coinToman],
    ['USDT_IRR', 'iran-market/popular', market.usdtToman],
    ['BTC', 'coingecko', market.btcUsd],
    ['ETH', 'coingecko', market.ethUsd],
    ['GOLD_OUNCE_USD', 'yahoo/gold', market.ounceUsd],
    ['FEAR_GREED', 'alternative.me/fng', market.fngValue],
    ['BTC_DOMINANCE', 'coingecko/global', market.btcDominance],
    ['EUR_IRR', 'tgju/ajax', market.eurToman],
    ['AED_IRR', 'tgju/ajax', market.aedToman],
    ['MESGHAL_IRR', 'tgju/ajax', market.mesghalToman],
    ['COIN_NIM_IRR', 'tgju/ajax', market.nimToman],
    ['COIN_ROB_IRR', 'tgju/ajax', market.robToman],
    ['COIN_GERAMI_IRR', 'tgju/ajax', market.geramiToman],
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
      await setMeta(env.DB, 'obs_last_ts', String(ts));
    } catch {
      // Non-fatal.
    }
  }
  return out;
}
