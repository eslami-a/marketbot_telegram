/**
 * CoinPaprika /v1/global: BTC market-cap dominance.
 * Fallback for when the CoinGecko global endpoint fails.
 */

import { httpGetJson, parseLooseNumber, failure } from './common.js';

export const SOURCE_NAME = 'coinpaprika/global';
export const URL = 'https://api.coinpaprika.com/v1/global';

/** @returns {{ok:boolean, source:string, ts:number, btcDominance:number}} */
export async function fetchDominance({ fetchImpl } = {}) {
  const res = await httpGetJson(URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  // Real shape: top-level `bitcoin_dominance_percentage`; keep legacy
  // shapes working too (older `market_cap_dominance.btc`).
  const pct = payload && (payload.bitcoin_dominance_percentage
    ?? payload.bitcoin_dominance
    ?? (payload.market_cap_dominance && payload.market_cap_dominance.btc));
  const btcDominance = parseLooseNumber(pct);
  if (btcDominance === null) return failure(SOURCE_NAME, 'MISSING dominance');

  return { ok: true, source: SOURCE_NAME, ts: Date.now(), btcDominance };
}
