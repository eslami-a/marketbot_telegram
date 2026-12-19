/**
 * Daily history series (for SMA/RSI and the Mini App chart):
 * https://iran-market.github.io/data/history/<SYMBOL>.json
 */

import { httpGetJson, parseLooseNumber, failure } from './common.js';

export const SOURCE_NAME = 'iran-market/history';

/** Symbols with published history files. */
export const HISTORY_SYMBOLS = ['USD_IRR_FREE', 'GOLD_18K_IRR', 'COIN_EMAMI_IRR'];

export function historyUrl(symbol) {
  return `https://iran-market.github.io/data/history/${symbol}.json`;
}

/**
 * @returns {{ok:boolean, source:string, ts:number,
 *   rows:Array<{t:number, open:number, high:number, low:number,
 *   close:number, dateJalali:string}>}} rows ordered old → new.
 */
export async function fetchHistory(symbol, { fetchImpl } = {}) {
  if (!HISTORY_SYMBOLS.includes(symbol)) return failure(SOURCE_NAME, `UNKNOWN_SYMBOL ${symbol}`);

  const res = await httpGetJson(historyUrl(symbol), { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) {
    return failure(SOURCE_NAME, 'NON_JSON_SHAPE');
  }

  const rows = [];
  for (const row of payload.data) {
    if (!row || typeof row !== 'object') continue;
    const close = parseLooseNumber(row.close);
    if (close === null) continue;
    // Live feed uses ISO strings; fixtures use epoch numbers.
    const tNum = typeof row.t === 'string' ? Date.parse(row.t) : parseLooseNumber(row.t);
    rows.push({
      t: Number.isFinite(tNum) ? tNum : 0,
      open: parseLooseNumber(row.open) || close,
      high: parseLooseNumber(row.high) || close,
      low: parseLooseNumber(row.low) || close,
      close,
      dateJalali: row.date_jalali ? String(row.date_jalali) : '',
    });
  }

  if (rows.length === 0) return failure(SOURCE_NAME, 'EMPTY_ROWS');

  // Ensure strictly old → new order regardless of feed order.
  rows.sort((a, b) => a.t - b.t);
  return { ok: true, source: SOURCE_NAME, ts: Date.now(), rows };
}
