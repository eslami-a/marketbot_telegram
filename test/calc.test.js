/**
 * Calculation tests with the project's control numbers:
 * ounce 3731.24 USD, dollar 287,200 toman → gold18 intrinsic ≈ 25.8M toman;
 * market 25,059,800 → bubble ≈ −3%.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { gold18IntrinsicToman, bubblePct, GRAMS_PER_OUNCE, GOLD18_PURITY } from '../src/calc/gold.js';
import { coinIntrinsicToman, COIN_GRAMS_18K_EQUIV } from '../src/calc/coin.js';
import { sma, rsi, computeIndicators, MIN_POINTS } from '../src/calc/indicators.js';
import { buildScenario, classify, fallbackLine } from '../src/calc/scenario.js';

const OUNCE = 3731.24;
const USD_TOMAN = 287200;
const GOLD18_MARKET = 25059800;

test('gold intrinsic: control numbers', () => {
  const intrinsic = gold18IntrinsicToman(OUNCE, USD_TOMAN);
  // ≈ 25.8 million toman per gram of 18k gold (project control value).
  assert.ok(Math.abs(intrinsic - 25_800_000) < 100_000, `intrinsic ${intrinsic}`);
  // Exact formula check.
  assert.ok(Math.abs(intrinsic - (OUNCE * USD_TOMAN / GRAMS_PER_OUNCE * GOLD18_PURITY)) < 1e-6);
});

test('bubble: control numbers', () => {
  const intrinsic = gold18IntrinsicToman(OUNCE, USD_TOMAN);
  const bubble = bubblePct(GOLD18_MARKET, intrinsic);
  assert.ok(Math.abs(bubble - -3.0) < 0.15, `bubble ${bubble}`);
  // Exact formula check.
  assert.ok(Math.abs(bubble - (GOLD18_MARKET - intrinsic) / intrinsic * 100) < 1e-9);
});

test('gold input validation', () => {
  assert.throws(() => gold18IntrinsicToman(NaN, 1), TypeError);
  assert.throws(() => gold18IntrinsicToman(1, -5), TypeError);
  assert.throws(() => bubblePct(0, 1), TypeError);
});

test('coin intrinsic is 9.76 × gold18 intrinsic', () => {
  const gold18 = gold18IntrinsicToman(OUNCE, USD_TOMAN);
  const coin = coinIntrinsicToman(gold18);
  assert.ok(Math.abs(coin / gold18 - COIN_GRAMS_18K_EQUIV) < 1e-9);
  assert.ok(Math.abs(coin - 252_200_000) < 2_000_000, `coin ${coin}`);
  // Bubble with a market price below intrinsic is negative.
  const bubble = bubblePct(gold18 * 9.5, coin);
  assert.ok(bubble < -2 && bubble > -3, `bubble ${bubble}`);
});

test('sma basics', () => {
  assert.equal(sma([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5), 8);
  assert.equal(sma([2, 4, 6, 8], 2), 7);
  assert.equal(sma([1, 2], 5), null);
  assert.equal(sma([], 1), null);
});

test('rsi basics', () => {
  const up = Array.from({ length: 20 }, (_, i) => 100 + i);
  assert.equal(rsi(up, 14), 100);
  const down = Array.from({ length: 20 }, (_, i) => 120 - i);
  assert.equal(rsi(down, 14), 0);
  // Constant series → no gains, no losses → RSI 50.
  const flat = Array.from({ length: 20 }, () => 100);
  assert.equal(rsi(flat, 14), 50);
  // Alternating ±1 changes stay near the middle of the range.
  const zigzag = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 101));
  const value = rsi(zigzag, 14);
  assert.ok(value > 40 && value < 60, `rsi ${value}`);
  assert.equal(rsi([1, 2, 3], 14), null);
});

test('computeIndicators over fixture-like series', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 271000 + i * 500);
  const ind = computeIndicators(closes);
  assert.equal(ind.points, 30);
  assert.ok(Math.abs(ind.sma20 - sma(closes, 20)) < 1e-9);
  assert.ok(ind.rsi14 > 90); // steadily rising
  assert.equal(ind.last, 271000 + 29 * 500);

  const short = computeIndicators([1, 2, 3]);
  assert.equal(short.sma20, null);
  assert.equal(short.rsi14, null);
  assert.equal(MIN_POINTS, 15);
});

test('classify buckets', () => {
  assert.equal(classify({ price: 110, sma20: 100, rsi14: 55, bubblePct: 2 }).trend, 'up');
  assert.equal(classify({ price: 90, sma20: 100, rsi14: 55, bubblePct: 2 }).trend, 'down');
  assert.equal(classify({ price: 100, sma20: 100, rsi14: 55, bubblePct: 2 }).trend, 'flat');
  assert.equal(classify({ price: null, sma20: null, rsi14: null, bubblePct: null }).trend, 'unknown');
  assert.equal(classify({ price: 1, sma20: 1, rsi14: 29, bubblePct: 0 }).momentum, 'oversold');
  assert.equal(classify({ price: 1, sma20: 1, rsi14: 71, bubblePct: 0 }).momentum, 'overbought');
  assert.equal(classify({ price: 1, sma20: 1, rsi14: 50, bubblePct: 12 }).bubble, 'high');
  assert.equal(classify({ price: 1, sma20: 1, rsi14: 50, bubblePct: -12 }).bubble, 'low');
  assert.equal(classify({ price: 1, sma20: 1, rsi14: 50, bubblePct: 3 }).bubble, 'normal');
});

test('scenario scoring', () => {
  // trend up (+1) + oversold (+1) = 2 → صعودی
  const bull = buildScenario({ price: 110, sma20: 100, rsi14: 25, bubblePct: 5 });
  assert.equal(bull.scenario, 'صعودی');
  assert.equal(bull.trend, 'up');
  assert.equal(bull.momentum, 'oversold');
  assert.ok(bull.reasons.length >= 3);
  assert.ok(bull.risks.length >= 2);

  // trend down (−1) + overbought (−1) + high bubble (−1) = −3 → نزولی
  const bear = buildScenario({ price: 90, sma20: 100, rsi14: 75, bubblePct: 12 });
  assert.equal(bear.scenario, 'نزولی');

  // neutral
  const flat = buildScenario({ price: 100, sma20: 100, rsi14: 50, bubblePct: 0 });
  assert.equal(flat.scenario, 'خنثی');

  // trend down (−1) + low bubble (+1) = 0 → خنثی
  const mixed = buildScenario({ price: 90, sma20: 100, rsi14: 50, bubblePct: -12 });
  assert.equal(mixed.scenario, 'خنثی');

  // unknown facts → still a full object
  const unknown = buildScenario({ price: null, sma20: null, rsi14: null, bubblePct: null });
  assert.equal(unknown.trend, 'unknown');
  assert.equal(unknown.scenario, 'خنثی');
  assert.ok(unknown.risks.length >= 1);
});

test('stale flag adds a risk', () => {
  const sc = buildScenario({ price: 100, sma20: 100, rsi14: 50, bubblePct: 0, stale: true });
  assert.ok(sc.risks.some((r) => r.includes('تازه')));
});

test('fallback line uses facts (Latin digits)', () => {
  const line = fallbackLine({
    price: 287200, price_unit: 'تومان', bubble_pct: -3, scenario: 'نزولی',
  });
  assert.ok(line.includes('قیمت'));
  assert.ok(line.includes('287,200'));
  assert.ok(line.includes('روند نزولی'));
  const noBubble = fallbackLine({ price: null, scenario: 'خنثی' });
  assert.ok(noBubble.includes('حباب —'));
});
