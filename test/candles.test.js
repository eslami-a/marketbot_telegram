import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCandles, smaSeries, rsiSeries, TIMEFRAMES } from '../src/calc/candles.js';

const m = (min) => min * 60 * 1000;

test('buildCandles aggregates real OHLC per bucket', () => {
  const samples = [
    { ts: m(95), value: 12 }, // bucket 90 (90-120)
    { ts: m(35), value: 10 }, // bucket 30
    { ts: m(5), value: 100 }, // bucket 0
    { ts: m(25), value: 80 }, // bucket 0
    { ts: m(15), value: 90 }, // bucket 0
    { ts: m(110), value: 15 }, // bucket 90
    { ts: m(100), value: 9 }, // bucket 90
  ];
  const candles = buildCandles(samples, TIMEFRAMES['1h']);
  // 1h buckets: minutes 5/15/25/35 land in bucket 0 (3600s), 95/100/110 in bucket 3600.
  assert.equal(candles.length, 2);
  // bucket 0: first ts=5 (open 100), last ts=35 (close 10), high 100, low 10
  assert.deepEqual(candles[0], { time: 0, open: 100, high: 100, low: 10, close: 10 });
  // bucket 3600: first ts=95 (open 12), last ts=110 (close 15), high 15, low 9
  assert.deepEqual(candles[1], { time: 3600, open: 12, high: 15, low: 9, close: 15 });
});

test('buildCandles: limit keeps the newest buckets', () => {
  const samples = [];
  for (let i = 0; i < 10; i++) samples.push({ ts: m(i * 60), value: i + 1 });
  const candles = buildCandles(samples, TIMEFRAMES['1h'], 3);
  assert.equal(candles.length, 3);
  assert.equal(candles[0].open, 8); // newest 3 buckets: values 8,9,10
  assert.equal(candles[2].close, 10);
});

test('buildCandles ignores invalid samples and keeps order', () => {
  const candles = buildCandles(
    [{ ts: m(5), value: 1 }, { ts: NaN, value: 2 }, null, { ts: m(200), value: 3 }],
    TIMEFRAMES['1h'],
  );
  assert.equal(candles.length, 2);
  assert.ok(candles[0].time < candles[1].time);
});

test('smaSeries matches the real simple moving average', () => {
  const candles = [10, 20, 30, 40].map((v, i) => ({ time: i * 60, open: v, high: v, low: v, close: v }));
  const sma2 = smaSeries(candles, 2);
  assert.deepEqual(sma2, [
    { time: 60, value: 15 },
    { time: 120, value: 25 },
    { time: 180, value: 35 },
  ]);
});

test('rsiSeries: all gains approaches 100, stays in 0..100', () => {
  const candles = [];
  for (let i = 0; i < 20; i++) candles.push({ time: i * 60, open: i, high: i, low: i, close: 100 + i * 5 });
  const rsi = rsiSeries(candles, 14);
  assert.equal(rsi.length, 20 - 14);
  for (const p of rsi) {
    assert.ok(p.value > 90 && p.value <= 100);
    assert.ok(Number.isFinite(p.value));
  }
});

test('rsiSeries: mixed moves stay within bounds', () => {
  const closes = [100, 102, 101, 105, 104, 108, 107, 110, 109, 112, 111, 115, 114, 118, 117, 120, 119, 122, 121, 125];
  const candles = closes.map((v, i) => ({ time: i * 60, open: v, high: v, low: v, close: v }));
  const rsi = rsiSeries(candles, 14);
  for (const p of rsi) assert.ok(p.value >= 0 && p.value <= 100);
});
