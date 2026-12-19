import test from 'node:test';
import assert from 'node:assert/strict';
import { numberToPersianWords } from '../src/calc/words.js';
import { MINI_APP_HTML } from '../src/miniapp.js';

test('numberToPersianWords: banking-style Persian words', () => {
  assert.equal(numberToPersianWords(0), '');
  assert.equal(numberToPersianWords(-5), '');
  assert.equal(numberToPersianWords(NaN), '');
  assert.equal(numberToPersianWords(1), 'یک');
  assert.equal(numberToPersianWords(13), 'سیزده');
  assert.equal(numberToPersianWords(21), 'بیست و یک');
  assert.equal(numberToPersianWords(100), 'صد');
  assert.equal(numberToPersianWords(125), 'صد و بیست و پنج');
  assert.equal(numberToPersianWords(999), 'نهصد و نود و نه');
  // 1000 is «هزار», not «یک هزار».
  assert.equal(numberToPersianWords(1000), 'هزار');
  assert.equal(numberToPersianWords(1500), 'هزار و پانصد');
  assert.equal(numberToPersianWords(2000), 'دو هزار');
  assert.equal(numberToPersianWords(1000000), 'یک میلیون');
  assert.equal(numberToPersianWords(1000000000), 'یک میلیارد');
  assert.equal(
    numberToPersianWords(1234567),
    'یک میلیون و دویست و سی و چهار هزار و پانصد و شصت و هفت',
  );
  assert.equal(numberToPersianWords(2500000), 'دو میلیون و پانصد هزار');
  // user's exact examples
  assert.equal(numberToPersianWords(1000) + ' تومان', 'هزار تومان');
  assert.equal(numberToPersianWords(1000000) + ' تومان', 'یک میلیون تومان');
  assert.equal(numberToPersianWords(1000000000) + ' تومان', 'یک میلیارد تومان');
});

test('mini app embeds the exact words function (single source of truth)', () => {
  assert.ok(
    MINI_APP_HTML.includes(numberToPersianWords.toString()),
    'page must embed src/calc/words.js source verbatim',
  );
  assert.ok(MINI_APP_HTML.includes('words-line'), 'words line elements present');
  assert.ok(MINI_APP_HTML.includes('alert-target-words'));
  assert.ok(MINI_APP_HTML.includes('pf-avg-words'));
  assert.ok(MINI_APP_HTML.includes('cv-result-words'));
});
