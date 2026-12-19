/**
 * Yahoo Finance: gold futures (GC=F) regular market price in USD/ounce.
 * The endpoint is rate-limited aggressively; callers must tolerate errors.
 */

import { httpGetJson, parseLooseNumber, failure } from './common.js';

export const SOURCE_NAME = 'yahoo/gold';
export const URL = 'https://query1.finance.yahoo.com/v8/finance/chart/GC=F?range=1d&interval=1d';

/** @returns {{ok:boolean, source:string, ts:number, ounceUsd:number}} */
export async function fetchGoldOunce({ fetchImpl } = {}) {
  const res = await httpGetJson(URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  const result = payload && payload.chart && Array.isArray(payload.chart.result)
    ? payload.chart.result[0]
    : null;
  const meta = result && result.meta;
  const ounceUsd = parseLooseNumber(meta && meta.regularMarketPrice);
  if (ounceUsd === null) return failure(SOURCE_NAME, 'MISSING regularMarketPrice');

  return { ok: true, source: SOURCE_NAME, ts: Date.now(), ounceUsd };
}

const BTC_URL = 'https://query1.finance.yahoo.com/v8/finance/chart/BTC-USD?range=1d&interval=1d';

/**
 * BTC-USD spot from the same chart endpoint (last fallback for BTC).
 * @returns {{ok:boolean, source:string, ts:number, btcUsd:number}}
 */
export async function fetchBtcUsd({ fetchImpl } = {}) {
  const res = await httpGetJson(BTC_URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME + '/btc', res.error);

  const payload = res.json;
  const result = payload && payload.chart && Array.isArray(payload.chart.result)
    ? payload.chart.result[0]
    : null;
  const meta = result && result.meta;
  const btcUsd = parseLooseNumber(meta && meta.regularMarketPrice);
  if (btcUsd === null) return failure(SOURCE_NAME + '/btc', 'MISSING regularMarketPrice');

  return { ok: true, source: SOURCE_NAME + '/btc', ts: Date.now(), btcUsd };
}
