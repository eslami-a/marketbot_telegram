/**
 * Iran popular symbols (USD, gold 18k, Emami coin, USDT) — unofficial
 * community feed: https://iran-market.github.io/data/popular.json
 */

import { httpGetJson, parseLooseNumber, failure } from './common.js';

export const SOURCE_NAME = 'iran-market/popular';
export const URL = 'https://iran-market.github.io/data/popular.json';

/** Symbols this feed provides, mapped to the project's canonical ids. */
export const POPULAR_SYMBOLS = ['USD_IRR_FREE', 'GOLD_18K_IRR', 'COIN_EMAMI_IRR', 'USDT_IRR'];

/**
 * @returns {{ok:boolean, source:string, ts:number, updatedAt:?string,
 *   publishedAt:?string, items:Array<{symbol:string, price:number,
 *   stale:boolean, source:string}>}}
 */
export async function fetchPopular({ fetchImpl } = {}) {
  const res = await httpGetJson(URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) {
    return failure(SOURCE_NAME, 'NON_JSON_SHAPE');
  }

  const items = [];
  for (const row of payload.data) {
    if (!row || typeof row !== 'object') continue;
    const symbol = String(row.symbol || '');
    if (!POPULAR_SYMBOLS.includes(symbol)) continue;
    const price = parseLooseNumber(row.price);
    if (price === null) continue;
    items.push({
      symbol,
      price,
      stale: Boolean(row.stale),
      source: String(row.source || SOURCE_NAME),
    });
  }

  if (items.length === 0) return failure(SOURCE_NAME, 'EMPTY_ITEMS');

  const meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
  return {
    ok: true,
    source: SOURCE_NAME,
    ts: Date.now(),
    updatedAt: meta.updated_at ? String(meta.updated_at) : null,
    publishedAt: meta.published_at ? String(meta.published_at) : null,
    items,
  };
}
