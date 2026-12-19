import test from 'node:test';
import assert from 'node:assert/strict';

import { computeLevels } from '../src/calc/levels.js';

function rowsFrom(closes) {
  return closes.map((c, i) => ({ t: i * 86400000, close: c }));
}

test('computeLevels finds pivot supports and resistances', () => {
  // Zigzag with clear peaks/valleys around price 100.
  const closes = [];
  for (let i = 0; i < 60; i += 1) {
    closes.push(90 + 10 * Math.sin(i / 4));
  }
  const rows = rowsFrom(closes);
  const out = computeLevels(rows, 100);
  assert.equal(out.computed, true);
  assert.ok(out.resistances.every((r) => r > 100));
  assert.ok(out.supports.every((s) => s < 100));
  assert.ok(out.resistances.length <= 2);
  assert.ok(out.supports.length <= 2);
});

test('computeLevels requires enough data and a finite price', () => {
  assert.equal(computeLevels(rowsFrom([1, 2, 3]), 2).computed, false);
  assert.equal(computeLevels(rowsFrom([]), 1).computed, false);
  const closes = [];
  for (let i = 0; i < 60; i += 1) closes.push(100 + Math.sin(i / 4) * 5);
  assert.equal(computeLevels(rowsFrom(closes), NaN).computed, false);
});

test('levels are sorted by proximity to the current price', () => {
  const closes = [];
  for (let i = 0; i < 90; i += 1) closes.push(50 + 20 * Math.sin(i / 5));
  const out = computeLevels(rowsFrom(closes), 55);
  if (out.resistances.length === 2) assert.ok(out.resistances[0] < out.resistances[1]);
  if (out.supports.length === 2) assert.ok(out.supports[0] > out.supports[1]);
});
