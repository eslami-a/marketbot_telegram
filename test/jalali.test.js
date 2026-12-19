/** Jalali calendar, digit helpers and Tehran time. */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gregorianToJalali,
  jalaliToGregorian,
  isLeapJalaaliYear,
  jalaaliMonthLength,
  formatJalali,
  todayJalali,
  toPersianDigits,
  faNumber,
  tehranTime,
} from '../src/jalali.js';

test('gregorianToJalali known dates', () => {
  assert.deepEqual(gregorianToJalali(1970, 1, 1), { year: 1348, month: 10, day: 11 });
  // Nowruz 1379 was 20 March 2000 (equinox before noon Tehran).
  assert.deepEqual(gregorianToJalali(2000, 3, 21), { year: 1379, month: 1, day: 2 });
  assert.deepEqual(gregorianToJalali(2000, 3, 20), { year: 1379, month: 1, day: 1 });
  // 22 Bahman 1357 — the Islamic Revolution date.
  assert.deepEqual(gregorianToJalali(1979, 2, 11), { year: 1357, month: 11, day: 22 });
  assert.deepEqual(gregorianToJalali(2026, 12, 15), { year: 1405, month: 9, day: 24 });
  // Nowruz 1375 was 20 March 1996.
  assert.deepEqual(gregorianToJalali(1996, 3, 21), { year: 1375, month: 1, day: 2 });
  assert.deepEqual(gregorianToJalali(1996, 3, 20), { year: 1375, month: 1, day: 1 });
});

test('jalaliToGregorian round trips', () => {
  const cases = [
    [1357, 11, 22], [1405, 9, 24], [1375, 1, 1], [1403, 12, 30], [1400, 6, 31],
  ];
  for (const j of cases) {
    const g = jalaliToGregorian(...j);
    const back = gregorianToJalali(g.year, g.month, g.day);
    assert.deepEqual(back, { year: j[0], month: j[1], day: j[2] });
  }
});

test('leap years and month lengths', () => {
  assert.equal(isLeapJalaaliYear(1403), true);
  assert.equal(isLeapJalaaliYear(1404), false);
  assert.equal(isLeapJalaaliYear(1408), true);
  assert.equal(jalaaliMonthLength(1403, 12), 30);
  assert.equal(jalaaliMonthLength(1404, 12), 29);
  assert.equal(jalaaliMonthLength(1404, 1), 31);
  assert.equal(jalaaliMonthLength(1404, 7), 30);
});

test('format helpers', () => {
  const d = new Date('2026-12-15T12:00:00Z');
  assert.equal(formatJalali(d), '1405/09/24');
  assert.equal(formatJalali(d, { long: true }), '24 آذر 1405');
  assert.equal(toPersianDigits('1405/09/24'), '۱۴۰۵/۰۹/۲۴');
  assert.equal(faNumber(2872000), '۲۸۷۲۰۰۰');
  assert.equal(faNumber(3.14159, 2), '۳.۱۴');
  assert.equal(faNumber(NaN), '—');
  // Tehran = UTC+3:30
  assert.equal(tehranTime(new Date('2026-12-15T00:00:00Z')), '03:30');
  assert.equal(tehranTime(new Date('2026-12-15T20:30:00Z')), '00:00');
});

test('todayJalali returns a sane date', () => {
  const j = todayJalali(new Date('2026-12-15T12:00:00Z'));
  assert.equal(j.year, 1405);
  assert.equal(j.month, 9);
  assert.equal(j.day, 24);
});
