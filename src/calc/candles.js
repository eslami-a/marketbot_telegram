/**
 * Candle builder for the Phase-3 trader chart.
 * Input: raw price samples ({ts, value}) from the `prices` table (the cron
 * records one sample every 30 minutes). Output: real OHLC candles — never
 * synthetic: open = first sample in the bucket, close = last, high/low from
 * the actual sample values.
 */

/** Timeframe label → bucket size in milliseconds. */
export const TIMEFRAMES = {
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
};

/**
 * @param {Array<{ts:number, value:number}>} samples
 * @param {number} bucketMs bucket size in ms
 * @param {number} limit max candles (newest kept)
 * @returns {Array<{time:number, open:number, high:number, low:number, close:number}>}
 *   ascending by time; `time` is the bucket start in UNIX SECONDS (chart-ready).
 */
export function buildCandles(samples, bucketMs, limit = 400) {
  const buckets = new Map();
  for (const s of samples) {
    if (!s || !Number.isFinite(s.ts) || !Number.isFinite(s.value)) continue;
    const key = Math.floor(s.ts / bucketMs) * bucketMs;
    let b = buckets.get(key);
    if (!b) {
      b = { time: Math.round(key / 1000), open: s.value, high: s.value, low: s.value, close: s.value, firstTs: s.ts, lastTs: s.ts };
      buckets.set(key, b);
    } else {
      if (s.ts < b.firstTs) { b.firstTs = s.ts; b.open = s.value; }
      if (s.ts > b.lastTs) { b.lastTs = s.ts; b.close = s.value; }
      if (s.value > b.high) b.high = s.value;
      if (s.value < b.low) b.low = s.value;
    }
  }
  const out = [...buckets.values()]
    .sort((a, b) => a.time - b.time)
    .map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
  return out.slice(-limit);
}

/**
 * SMA over candle closes (real formula). Returns points aligned to the
 * candles that have a full window ({time, value}).
 */
export function smaSeries(candles, period) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) out.push({ time: candles[i].time, value: sum / period });
  }
  return out;
}

/**
 * RSI14 — Wilder smoothing over candle closes.
 * Returns {time, value} points (null until the first full window).
 */
export function rsiSeries(candles, period = 14) {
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
