/**
 * Technical indicators over a series of closing prices: SMA and RSI.
 * Pure functions; no dependencies.
 */

/** Simple moving average of the last `period` values, or null if too few. */
export function sma(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return null;
  const window = values.slice(-period);
  return window.reduce((acc, v) => acc + v, 0) / period;
}

/**
 * Wilder's RSI (Relative Strength Index) on the last `period` changes.
 * Returns 0..100, or null when the series is shorter than period + 1.
 */
export function rsi(values, period = 14) {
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

/**
 * Compute the standard indicator set over closing prices.
 * MIN_POINTS (15) is the project's minimum for a meaningful analysis.
 */
export const MIN_POINTS = 15;
export const SMA_PERIOD = 20;
export const RSI_PERIOD = 14;

export function computeIndicators(closes) {
  const clean = (Array.isArray(closes) ? closes : [])
    .map(Number)
    .filter((v) => Number.isFinite(v) && v > 0);
  return {
    points: clean.length,
    sma20: sma(clean, SMA_PERIOD),
    rsi14: rsi(clean, RSI_PERIOD),
    last: clean.length ? clean[clean.length - 1] : null,
  };
}
