/**
 * Iranian fallback source (unofficial): TGJU ajax endpoint.
 * Used only when the primary Iran feed fails; results are marked WARN
 * level in the analysis layer because the source is unofficial.
 */

import { httpGetJson, parseLooseNumber, failure } from './common.js';

export const SOURCE_NAME = 'tgju/ajax';
export const URL = 'https://call1.tgju.org/ajax.json';

/**
 * @returns {{ok:boolean, source:string, ts:number, priceToman:number,
 *   priceRial:number, gold18Toman:?number, coinToman:?number, ounceUsd:?number,
 *   eurToman:?number, aedToman:?number, mesghalToman:?number, nimToman:?number,
 *   robToman:?number, geramiToman:?number, publishedAt:?string}}
 * `current['price_dollar_rl'].p` is a comma-separated RIAL string.
 * Optional rows `gold_18` (per gram) and `sekee` (emami coin) extend the
 * fallback to gold and coin when the primary Iran feed is down.
 */
export async function fetchTgju({ fetchImpl } = {}) {
  const res = await httpGetJson(URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  if (!payload || typeof payload !== 'object' || !payload.current
    || typeof payload.current !== 'object') {
    return failure(SOURCE_NAME, 'NON_JSON_SHAPE');
  }

  const entry = payload.current.price_dollar_rl;
  if (!entry || typeof entry !== 'object') return failure(SOURCE_NAME, 'MISSING price_dollar_rl');

  const priceRial = parseLooseNumber(entry.p);
  if (priceRial === null) return failure(SOURCE_NAME, 'BAD price');

  // Optional rows: gold 18k per gram and emami coin (rial), ounce (usd).
  // Live API uses `geram18`; older fixtures used `gold_18`.
  const goldEntry = payload.current.geram18 || payload.current.gold_18
    || payload.current.tgju_gold_irg18;
  const goldRial = goldEntry ? parseLooseNumber(goldEntry.p) : null;
  const coinEntry = payload.current.sekee;
  const coinRial = coinEntry ? parseLooseNumber(coinEntry.p) : null;
  const ounceEntry = payload.current.ons;
  const ounceUsd = ounceEntry ? parseLooseNumber(ounceEntry.p) : null;

  // Extra Iran rows (rial): currencies and the smaller coins.
  const rialToToman = (key) => {
    const e = payload.current[key];
    const r = e ? parseLooseNumber(e.p) : null;
    return r === null ? null : r / 10;
  };

  return {
    ok: true,
    source: SOURCE_NAME,
    ts: Date.now(),
    priceRial,
    priceToman: priceRial / 10,
    gold18Toman: goldRial === null ? null : goldRial / 10,
    coinToman: coinRial === null ? null : coinRial / 10,
    ounceUsd,
    eurToman: rialToToman('price_eur'),
    aedToman: rialToToman('price_aed'),
    mesghalToman: rialToToman('mesghal'),
    nimToman: rialToToman('nim'),
    robToman: rialToToman('rob'),
    geramiToman: rialToToman('gerami'),
    publishedAt: entry.ts ? String(entry.ts) : (payload.ts ? String(payload.ts) : null),
  };
}
