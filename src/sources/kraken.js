/**
 * Kraken public ticker: BTC/ETH spot (USD). Replaces Binance, which
 * answers HTTP 451 (blocked) from several regions.
 */

import { httpGetJson, parseLooseNumber, failure } from './common.js';

export const SOURCE_NAME = 'kraken';
export const URL = 'https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD';

/** @returns {{ok:boolean, source:string, ts:number, btcUsd:number, ethUsd:number}} */
export async function fetchBtcEth({ fetchImpl } = {}) {
  const res = await httpGetJson(URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  const result = payload && typeof payload === 'object' ? payload.result : null;
  const btcUsd = parseLooseNumber(result && result.XXBTZUSD && result.XXBTZUSD.c
    && result.XXBTZUSD.c[0]);
  const ethUsd = parseLooseNumber(result && result.XETHZUSD && result.XETHZUSD.c
    && result.XETHZUSD.c[0]);
  if (btcUsd === null && ethUsd === null) return failure(SOURCE_NAME, 'MISSING prices');

  return { ok: true, source: SOURCE_NAME, ts: Date.now(), btcUsd, ethUsd };
}
