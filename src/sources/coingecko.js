/**
 * CoinGecko: BTC/ETH spot prices (USD) and BTC market-cap dominance.
 */

import { httpGetJson, parseLooseNumber, failure } from './common.js';

export const SOURCE_NAME = 'coingecko';
const PRICE_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true';
const GLOBAL_URL = 'https://api.coingecko.com/api/v3/global';


/** @returns {{ok:boolean, source:string, ts:number, btcUsd:number, ethUsd:number,
 *   btcChange24h:?number, ethChange24h:?number}} */
export async function fetchPrices({ fetchImpl } = {}) {
  const res = await httpGetJson(PRICE_URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  if (!payload || typeof payload !== 'object') return failure(SOURCE_NAME, 'NON_JSON_SHAPE');

  const btcUsd = parseLooseNumber(payload.bitcoin && payload.bitcoin.usd);
  const ethUsd = parseLooseNumber(payload.ethereum && payload.ethereum.usd);
  if (btcUsd === null || ethUsd === null) return failure(SOURCE_NAME, 'MISSING prices');

  return {
    ok: true,
    source: SOURCE_NAME,
    ts: Date.now(),
    btcUsd,
    ethUsd,
    btcChange24h: parseLooseNumber(payload.bitcoin && payload.bitcoin.usd_24h_change),
    ethChange24h: parseLooseNumber(payload.ethereum && payload.ethereum.usd_24h_change),
  };
}

/** @returns {{ok:boolean, source:string, ts:number, btcDominance:number}} */
export async function fetchDominance({ fetchImpl } = {}) {
  const res = await httpGetJson(GLOBAL_URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  const pct = payload && payload.data && payload.data.market_cap_percentage;
  const btcDominance = parseLooseNumber(pct && pct.btc);
  if (btcDominance === null) return failure(SOURCE_NAME, 'MISSING dominance');

  return { ok: true, source: SOURCE_NAME, ts: Date.now(), btcDominance };
}

const PAXG_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=pax-gold&vs_currencies=usd';

/**
 * PAXG is a gold-backed token trading near the XAUUSD spot price.
 * Last-resort fallback for the ounce when Yahoo and Stooq fail.
 * @returns {{ok:boolean, source:string, ts:number, ounceUsd:number}}
 */
export async function fetchPaxg({ fetchImpl } = {}) {
  const res = await httpGetJson(PAXG_URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME + '/paxg', res.error);

  const payload = res.json;
  const ounceUsd = parseLooseNumber(payload && payload['pax-gold'] && payload['pax-gold'].usd);
  if (ounceUsd === null) return failure(SOURCE_NAME + '/paxg', 'MISSING paxg price');

  return { ok: true, source: SOURCE_NAME + '/paxg', ts: Date.now(), ounceUsd };
}
