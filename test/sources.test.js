/** Source adapters over fixture payloads (no network). */

import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFetchStub, makeFakeKv, jsonResponse, fixture } from './helpers.js';
import { fetchPopular, POPULAR_SYMBOLS } from '../src/sources/popular.js';
import { fetchHistory, HISTORY_SYMBOLS } from '../src/sources/history.js';
import { fetchTgju } from '../src/sources/tgju.js';
import { fetchPrices, fetchDominance } from '../src/sources/coingecko.js';
import { fetchFng, fngLabel } from '../src/sources/fng.js';
import { fetchGoldOunce } from '../src/sources/yahoo.js';
import { parseLooseNumber, httpGetJson, USER_AGENT } from '../src/sources/common.js';

test('parseLooseNumber handles commas, Persian digits and junk', () => {
  assert.equal(parseLooseNumber('2,872,000'), 2872000);
  assert.equal(parseLooseNumber('۵'), 5);
  assert.equal(parseLooseNumber('3.5'), 3.5);
  assert.equal(parseLooseNumber(42), 42);
  assert.equal(parseLooseNumber('abc'), null);
  assert.equal(parseLooseNumber(true), null);
  assert.equal(parseLooseNumber(null), null);
});

test('fetchPopular parses the fixture feed', async () => {
  const { fetchImpl } = makeFetchStub({
    'iran-market.github.io/data/popular.json': () => ({ data: [
      { symbol: 'USD_IRR_FREE', price: 287200, stale: false, source: 'iran-market' },
      { symbol: 'GOLD_18K_IRR', price: 25059800, stale: false, source: 'iran-market' },
    ], meta: { updated_at: '2026-12-14T10:30:00+03:30' } }),
  });
  const res = await fetchPopular({ fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].price, 287200);
  assert.equal(res.updatedAt, '2026-12-14T10:30:00+03:30');
  assert.ok(POPULAR_SYMBOLS.includes('USDT_IRR'));
});

test('fetchPopular coerces string prices and skips unknown symbols', async () => {
  const { fetchImpl } = makeFetchStub({
    'iran-market.github.io/data/popular.json': () => ({ data: [
      { symbol: 'USD_IRR_FREE', price: '287,200', stale: false, source: 'x' },
      { symbol: 'NOT_A_SYMBOL', price: 1, stale: false, source: 'x' },
    ], meta: {} }),
  });
  const res = await fetchPopular({ fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].price, 287200);
});

test('fetchPopular failure shapes never throw', async () => {
  const badShape = makeFetchStub({ 'popular.json': () => ({ data: {} }) });
  assert.equal((await fetchPopular({ fetchImpl: badShape.fetchImpl })).ok, false);

  const httpErr = makeFetchStub({ 'popular.json': () => jsonResponse({ error: 'x' }, 500) });
  const res = await fetchPopular({ fetchImpl: httpErr.fetchImpl });
  assert.equal(res.ok, false);
  assert.ok(res.error.includes('HTTP 500'));

  const empty = makeFetchStub({ 'popular.json': () => ({ data: [], meta: {} }) });
  assert.equal((await fetchPopular({ fetchImpl: empty.fetchImpl })).ok, false);
});

test('fetchHistory parses, sorts and rejects unknown symbols', async () => {
  const rows = [
    { t: 200, open: 1, high: 1, low: 1, close: '287,200', date_jalali: '1405/09/23' },
    { t: 100, open: 1, high: 1, low: 1, close: 285900, date_jalali: '1405/09/22' },
    { t: 300, open: 1, high: 1, low: 1, close: 288000, date_jalali: '1405/09/24' },
  ];
  const { fetchImpl } = makeFetchStub({
    'history/USD_IRR_FREE.json': () => ({ data: rows }),
  });
  const res = await fetchHistory('USD_IRR_FREE', { fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.rows.length, 3);
  assert.deepEqual(res.rows.map((r) => r.t), [100, 200, 300]); // sorted old → new
  assert.equal(res.rows[0].close, 285900);
  assert.equal(res.rows[1].close, 287200); // comma-string parsed
  assert.equal(res.rows[0].dateJalali, '1405/09/22');

  // Live feed uses ISO timestamps for t.
  const isoStub = makeFetchStub({
    'history/USD_IRR_FREE.json': () => ({
      data: [
        { t: '2011-11-25T20:30:00.000Z', close: 1000 },
        { t: '2011-11-26T20:30:00.000Z', close: 1010 },
      ],
    }),
  });
  const isoRes = await fetchHistory('USD_IRR_FREE', { fetchImpl: isoStub.fetchImpl });
  assert.equal(isoRes.ok, true);
  assert.ok(isoRes.rows[0].t > 1e12);

  const bad = await fetchHistory('NOT_A_SYMBOL', { fetchImpl });
  assert.equal(bad.ok, false);
  assert.ok(HISTORY_SYMBOLS.includes('GOLD_18K_IRR'));
});

test('fetchTgju converts rial to toman', async () => {
  const { fetchImpl } = makeFetchStub({
    'call1.tgju.org/ajax.json': () => ({
      current: { price_dollar_rl: { p: '2,872,000', ts: '1796500000' } },
    }),
  });
  const res = await fetchTgju({ fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.priceRial, 2872000);
  assert.equal(res.priceToman, 287200);
});

test('fetchTgju missing field is a failure, not a crash', async () => {
  const { fetchImpl } = makeFetchStub({ 'call1.tgju.org/ajax.json': () => ({ current: {} }) });
  assert.equal((await fetchTgju({ fetchImpl })).ok, false);
});

test('coingecko adapters', async () => {
  const { fetchImpl } = makeFetchStub({
    'simple/price': () => ({ bitcoin: { usd: 44556 }, ethereum: { usd: 1376 } }),
    'v3/global': () => ({ data: { market_cap_percentage: { btc: 58.4 } } }),
  });
  const prices = await fetchPrices({ fetchImpl });
  assert.equal(prices.btcUsd, 44556);
  assert.equal(prices.ethUsd, 1376);

  const dom = await fetchDominance({ fetchImpl });
  assert.equal(dom.btcDominance, 58.4);
});

test('fng coerces string values and labels them', async () => {
  const { fetchImpl } = makeFetchStub({
    'alternative.me/fng/': () => ({ data: [{ value: '5' }] }),
  });
  const res = await fetchFng({ fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.value, 5);
  assert.equal(res.label, 'ترس شدید');
  assert.equal(fngLabel(80), 'طمع شدید');
  assert.equal(fngLabel(50), 'خنثی');
});

test('yahoo gold adapter', async () => {
  const { fetchImpl } = makeFetchStub({
    'query1.finance.yahoo.com': () => ({ chart: { result: [{ meta: { regularMarketPrice: 3731.24 } }] } }),
  });
  const res = await fetchGoldOunce({ fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.ounceUsd, 3731.24);

  const bad = makeFetchStub({ 'query1.finance.yahoo.com': () => ({ chart: { result: [{}] } }) });
  assert.equal((await fetchGoldOunce({ fetchImpl: bad.fetchImpl })).ok, false);
});

test('httpGetJson: network errors and non-JSON bodies become failures', async () => {
  const boom = async () => { throw new Error('ECONNREFUSED'); };
  const res = await httpGetJson('https://x.test/', { fetchImpl: boom });
  assert.equal(res.ok, false);
  assert.ok(res.error.includes('ECONNREFUSED'));

  const html = async () => new Response('<html></html>', { status: 200 });
  const res2 = await httpGetJson('https://x.test/', { fetchImpl: html });
  assert.equal(res2.ok, false);
  assert.equal(res2.error, 'NON_JSON');
});

test('requests carry an explicit User-Agent', async () => {
  const { fetchImpl, calls } = makeFetchStub({ 'x.test': () => ({ ok: true }) });
  await httpGetJson('https://x.test/data', { fetchImpl });
  assert.equal(calls[0].init.headers['User-Agent'], USER_AGENT);
});

test('fallback sources: kraken, tgju-ounce, coinpaprika, paxg, yahoo-btc', async () => {
  // Kraken BTC/ETH (Binance replacement - HTTP 451 in some regions).
  {
    const { fetchImpl } = makeFetchStub({
      'api.kraken.com': () => ({
        result: {
          XXBTZUSD: { c: ['45123.45', '0.1'] },
          XETHZUSD: { c: ['2500.10', '0.2'] },
        },
      }),
    });
    const { fetchBtcEth } = await import('../src/sources/kraken.js');
    const res = await fetchBtcEth({ fetchImpl });
    assert.equal(res.ok, true);
    assert.equal(res.btcUsd, 45123.45);
    assert.equal(res.ethUsd, 2500.1);
  }

  // TGJU ounce row (Stooq replacement - 404 upstream).
  {
    const { fetchImpl } = makeFetchStub({
      'call1.tgju.org/ajax.json': () => ({
        current: { price_dollar_rl: { p: '2,872,000' }, ons: { p: '4,125.6' } },
      }),
    });
    const res = await fetchTgju({ fetchImpl });
    assert.equal(res.ok, true);
    assert.equal(res.ounceUsd, 4125.6);
  }

  // CoinPaprika dominance - real API shape (top-level percentage).
  {
    const { fetchImpl } = makeFetchStub({
      'coinpaprika.com': () => ({ bitcoin_dominance_percentage: 54.2 }),
    });
    const { fetchDominance } = await import('../src/sources/coinpaprika.js');
    const res = await fetchDominance({ fetchImpl });
    assert.equal(res.ok, true);
    assert.equal(res.btcDominance, 54.2);
  }

  // CoinPaprika legacy shape still works.
  {
    const { fetchImpl } = makeFetchStub({
      'coinpaprika.com': () => ({ market_cap_dominance: { btc: 51.7 } }),
    });
    const { fetchDominance } = await import('../src/sources/coinpaprika.js');
    const res = await fetchDominance({ fetchImpl });
    assert.equal(res.btcDominance, 51.7);
  }

  // CoinGecko PAXG (ounce fallback).
  {
    const { fetchImpl } = makeFetchStub({
      'pax-gold': () => ({ 'pax-gold': { usd: 4118.9 } }),
    });
    const { fetchPaxg } = await import('../src/sources/coingecko.js');
    const res = await fetchPaxg({ fetchImpl });
    assert.equal(res.ok, true);
    assert.equal(res.ounceUsd, 4118.9);
  }

  // Yahoo BTC.
  {
    const { fetchImpl } = makeFetchStub({
      'chart/BTC-USD': () => ({ chart: { result: [{ meta: { regularMarketPrice: 45200 } }] } }),
    });
    const { fetchBtcUsd } = await import('../src/sources/yahoo.js');
    const res = await fetchBtcUsd({ fetchImpl });
    assert.equal(res.ok, true);
    assert.equal(res.btcUsd, 45200);
  }
});

test('fetchTgju also extracts gold and coin rows', async () => {
  const { fetchImpl } = makeFetchStub({
    'call1.tgju.org': () => fixture('tgju.json'),
  });
  const res = await fetchTgju({ fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.gold18Toman, 25059800);
  assert.equal(res.coinToman, 252495000);
});

test('collectMarketData falls back per metric when primary sources fail', async () => {
  const { fetchImpl } = makeFetchStub({
    // Everything primary fails; only fallbacks answer.
    'iran-market.github.io': () => { throw new Error('down'); },
    'api.coingecko.com/api/v3/simple/price': (url) => {
      if (url.includes('pax-gold')) return { 'pax-gold': { usd: 4118.9 } };
      throw new Error('down');
    },
    'api.coingecko.com/api/v3/global': () => { throw new Error('down'); },
    'query1.finance.yahoo.com': () => { throw new Error('down'); },
    'call1.tgju.org': () => fixture('tgju.json'),
    'api.kraken.com': () => ({
      result: { XXBTZUSD: { c: ['45123.45'] }, XETHZUSD: { c: ['2500.10'] } },
    }),
    'coinpaprika.com': () => ({ bitcoin_dominance_percentage: 54.2 }),
    'alternative.me': () => fixture('fng.json'),
  });
  const { collectMarketData } = await import('../src/market.js');
  const market = await collectMarketData({ CACHE: makeFakeKv() }, { fetchImpl });

  // Iran metrics from the tgju fallback (fixture gold/coin rows).
  assert.equal(market.usdToman, 287200);
  assert.equal(market.gold18Toman, 25059800);
  assert.equal(market.coinToman, 252495000);
  assert.equal(market.via.usd, 'tgju');

  // Crypto/oz/dominance from their fallbacks.
  assert.equal(market.btcUsd, 45123.45);
  assert.equal(market.via.btc, 'Kraken');
  // yahoo is down and the tgju fixture carries the `ons` row → tgju wins.
  assert.equal(market.ounceUsd, 3661.43);
  assert.equal(market.via.ounce, 'tgju');
  assert.equal(market.btcDominance, 54.2);
  assert.equal(market.via.dominance, 'CoinPaprika');
});
