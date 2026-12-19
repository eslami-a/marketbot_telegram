/** Command parsing, symbol resolution and Persian message formatting. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, priceRows, sourceStatuses } from '../src/bot/commands.js';
import {
  groupDigits, formatPrice, formatPct, footer, footerFrom,
  welcomeMessage, helpMessage, aboutMessage, rateLimitMessage,
  priceListMessage, analysisMessage, sourcesMessage, quickKeyboard,
  deniedMessage, mainKeyboard, webappButton, webappOpenMessage,
} from '../src/bot/format.js';
import { resolveSymbol, symbolLabel, SYMBOLS, ANALYSIS_SYMBOLS } from '../src/symbols.js';

test('parseCommand recognizes Persian and English commands', () => {
  assert.deepEqual(parseCommand('/start'), { cmd: 'start', arg: '' });
  assert.deepEqual(parseCommand('/قیمت'), { cmd: 'price', arg: '' });
  assert.deepEqual(parseCommand('/price@mybot'), { cmd: 'price', arg: '' });
  assert.deepEqual(parseCommand('/تحلیل دلار'), { cmd: 'analysis', arg: 'دلار' });
  assert.deepEqual(parseCommand('/analysis BTC'), { cmd: 'analysis', arg: 'BTC' });
  assert.deepEqual(parseCommand('/منبع'), { cmd: 'source', arg: '' });
  assert.deepEqual(parseCommand('/help'), { cmd: 'help', arg: '' });
  assert.deepEqual(parseCommand('/درباره'), { cmd: 'about', arg: '' });
  assert.equal(parseCommand('سلام'), null);
  assert.equal(parseCommand('/unknown'), null);
  assert.equal(parseCommand(''), null);
});

test('resolveSymbol maps aliases to ids', () => {
  assert.equal(resolveSymbol('دلار'), 'USD_IRR_FREE');
  assert.equal(resolveSymbol('  btc '), 'BTC');
  assert.equal(resolveSymbol('USDT_IRR'), 'USDT_IRR');
  assert.equal(resolveSymbol('سکه امامی'), 'COIN_EMAMI_IRR');
  assert.equal(resolveSymbol('ناموجود'), null);
  assert.equal(resolveSymbol(''), null);
  assert.equal(symbolLabel('BTC'), 'بیت‌کوین');
  assert.ok(SYMBOLS.GOLD_18K_IRR);
  assert.deepEqual(ANALYSIS_SYMBOLS, ['USD_IRR_FREE', 'GOLD_18K_IRR', 'COIN_EMAMI_IRR']);
});

test('number and price formatting (Latin digits)', () => {
  assert.equal(groupDigits(2872000), '2,872,000');
  assert.equal(groupDigits(-3.6), '-4');
  assert.equal(groupDigits(NaN), '—');
  assert.ok(formatPrice(287200, 'toman').includes('تومان'));
  assert.ok(formatPrice(287200, 'toman').includes('287,200'));
  assert.ok(formatPrice(44556, 'usd').includes('دلار'));
  assert.equal(formatPrice(null, 'toman'), 'موقتاً در دسترس نیست');
  assert.equal(formatPct(-3.02), '-3.0%');
  assert.equal(formatPct(2), '+2.0%');
});

test('footer always carries source, time and disclaimer', () => {
  const f = footer('coingecko', '12:30');
  assert.ok(f.includes('منبع: coingecko'));
  assert.ok(f.includes('به‌روزرسانی: 12:30 تهران'));
  assert.ok(!f.includes('توصیهٔ سرمایه‌گذاری'));

  const f2 = footerFrom(['a', null, 'b'], Date.UTC(2026, 11, 15, 9, 0));
  assert.ok(f2.includes('a + b'));
  assert.ok(f2.includes('12:30')); // Tehran = UTC+3:30
});

test('static messages', () => {
  assert.ok(welcomeMessage(1).includes('قیمت‌ها'));
  assert.ok(helpMessage().includes('تحلیل'));
  assert.ok(!aboutMessage().includes('توصیهٔ سرمایه‌گذاری'));
  assert.ok(rateLimitMessage(600).includes('سهمیه'));
  const kb = quickKeyboard();
  assert.equal(kb.inline_keyboard.length, 2);
  assert.equal(kb.inline_keyboard[0][0].callback_data, 'a:USD_IRR_FREE');
});

test('button-first UX: plain labels parse without slash, main keyboard', () => {
  // Tap labels arrive as plain text (no slash) and must resolve.
  assert.equal(parseCommand('قیمت‌ها').cmd, 'price');
  assert.equal(parseCommand('قیمت').cmd, 'price');
  assert.equal(parseCommand('تحلیل').cmd, 'analysis');
  assert.equal(parseCommand('تحلیل دلار').arg, 'دلار');
  assert.equal(parseCommand('منابع').cmd, 'source');
  assert.equal(parseCommand('درباره').cmd, 'about');
  assert.equal(parseCommand('راهنما').cmd, 'help');
  assert.equal(parseCommand('مدیریت').cmd, 'admin');
  assert.equal(parseCommand('هشدارها').cmd, 'alerts');
  assert.equal(parseCommand('واچ‌لیست').cmd, 'watch');
  assert.equal(parseCommand('پرتفوی من').cmd, 'portfolio');
  assert.equal(parseCommand('گزارش روزانه').cmd, 'report');
  // Slash form still works.
  assert.equal(parseCommand('/قیمت').cmd, 'price');
  assert.equal(parseCommand('/start@mybot').cmd, 'start');
  // Free chat is not a command.
  assert.equal(parseCommand('سلام، حال شما؟'), null);
  assert.equal(parseCommand(''), null);

  // Reply keyboard: 5 rows for users, 6 rows (with «مدیریت») for the admin.
  const userKb = mainKeyboard(false);
  assert.equal(userKb.resize_keyboard, true);
  assert.equal(userKb.keyboard.length, 5);
  assert.equal(userKb.keyboard[0][0].text, 'قیمت‌ها');
  assert.ok(!JSON.stringify(userKb).includes('مدیریت'));
  const adminKb = mainKeyboard(true);
  assert.equal(adminKb.keyboard.length, 6);
  assert.equal(adminKb.keyboard[5][0].text, 'مدیریت');

  // «بازار امروز» on the reply keyboard is a plain text button (web_app
  // keyboard buttons lose initData on some clients); it must map to the
  // webapp command which answers with a proven inline web_app button.
  assert.equal(parseCommand('بازار امروز').cmd, 'webapp');
  const lastRow = userKb.keyboard[userKb.keyboard.length - 1];
  assert.equal(lastRow[lastRow.length - 1].text, 'بازار امروز');
  assert.equal(lastRow[lastRow.length - 1].web_app, undefined);

  // The inline button carries the web_app link.
  const btn = webappButton('https://marketbot.example.workers.dev');
  assert.equal(btn.inline_keyboard[0][0].web_app.url, 'https://marketbot.example.workers.dev');
  const quick = quickKeyboard('https://marketbot.example.workers.dev');
  const quickLast = quick.inline_keyboard[quick.inline_keyboard.length - 1];
  assert.equal(quickLast[0].web_app.url, 'https://marketbot.example.workers.dev');
  assert.equal(quickKeyboard().inline_keyboard.length, 2);
});

test('welcome shows the user id and denied message explains access', () => {
  assert.ok(welcomeMessage(123).includes('شناسهٔ شما: 123'));
  const denied = deniedMessage(555);
  assert.ok(denied.includes('خصوصی'));
  assert.ok(denied.includes('شناسهٔ تلگرام شما: 555'));
});

test('priceListMessage marks unavailable rows', () => {
  const rows = [
    { symbol: 'USD_IRR_FREE', value: 287200, unit: 'toman', source: 'iran-market', updated: '10:30', available: true },
    { symbol: 'BTC', value: null, unit: 'usd', source: null, updated: null, available: false },
  ];
  const msg = priceListMessage(rows);
  assert.ok(msg.includes('دلار آزاد'));
  assert.ok(msg.includes('منبع: iran-market'));
  assert.ok(msg.includes('موقتاً در دسترس نیست'));
  assert.ok(msg.includes('منبع: موقتاً در دسترس نیست'));
});

test('analysisMessage full and unavailable paths', () => {
  const full = analysisMessage({
    symbol: 'USD_IRR_FREE',
    unit: 'toman',
    available: true,
    price: 287200,
    intrinsicToman: 25839828,
    bubblePct: -3,
    changePct: 0.45,
    scenario: {
      trend: 'up', momentum: 'normal', bubble: 'normal', scenario: 'خنثی',
      reasons: ['دلیل یک'], risks: ['ریسک یک'],
    },
    text: 'خلاصهٔ تحلیل.',
    sources: ['iran-market/popular'],
    ts: Date.UTC(2026, 11, 15, 9, 0),
  });
  assert.ok(full.includes('تحلیل دلار آزاد'));
  assert.ok(full.includes('ارزش ذاتی'));
  assert.ok(full.includes('حباب'));
  assert.ok(full.includes('خلاصهٔ تحلیل.'));
  assert.ok(full.includes('دلایل:'));
  assert.ok(full.includes('ریسک‌ها:'));
  assert.ok(!full.includes('توصیهٔ سرمایه‌گذاری'));

  const none = analysisMessage({
    symbol: 'BTC', unit: 'usd', available: false, sources: [], ts: Date.now(),
  });
  assert.ok(none.includes('موقتاً در دسترس نیست'));
});

test('sourcesMessage lists statuses', () => {
  const msg = sourcesMessage([
    { title: 'فید ایران', ok: true, updated: '10:30' },
    { title: 'یاهو', ok: false, updated: null, error: 'HTTP 429' },
  ]);
  assert.ok(msg.includes('✓'));
  assert.ok(msg.includes('✗'));
  assert.ok(msg.includes('موقتاً در دسترس نیست'));
});

test('priceRows and sourceStatuses shape', () => {
  const market = {
    ts: Date.now(),
    popularUpdatedAt: '2026-12-14T10:30:00+03:30',
    usdToman: 287200,
    usdSource: 'iran-market',
    gold18Toman: 25059800,
    coinToman: null,
    usdtToman: 291500,
    btcUsd: 44556,
    btcChange24h: -6.2,
    ethUsd: null,
    ounceUsd: 3731.24,
    fngValue: 5,
    fngLabel: 'ترس شدید',
    btcDominance: 58.4,
    sources: {
      popular: { ok: true, updatedAt: '2026-12-14T10:30:00+03:30', error: null },
      tgju: { ok: false, updatedAt: null, error: 'HTTP 500' },
      coingecko: { ok: true, updatedAt: null, error: null },
      coingeckoGlobal: { ok: true, updatedAt: null, error: null },
      fng: { ok: true, updatedAt: null, error: null },
      yahoo: { ok: true, updatedAt: null, error: null },
      history_usd: { ok: true, updatedAt: null, error: null },
    },
  };
  market.change24h = { USD_IRR_FREE: 1.5 };
  const rows = priceRows(market);
  assert.equal(rows.length, 13);
  // computed-from-own-history wins; source change stays as fallback (btc: -6.2).
  assert.equal(rows.find((r) => r.symbol === 'USD_IRR_FREE').change, 1.5);
  assert.equal(rows.find((r) => r.symbol === 'BTC').change, -6.2);
  const usd = rows.find((r) => r.symbol === 'USD_IRR_FREE');
  assert.equal(usd.available, true);
  // ISO with +03:30 offset → Tehran wall time 10:30.
  assert.equal(usd.updated, '10:30');
  const coin = rows.find((r) => r.symbol === 'COIN_EMAMI_IRR');
  assert.equal(coin.available, false);
  const statuses = sourceStatuses(market);
  assert.equal(statuses.length, 7);
  // Chain rows: ok if ANY source in the chain works (here: popular ok, tgju down).
  assert.equal(statuses[1].ok, true);
  assert.equal(statuses[1].title.includes('tgju'), true);
  assert.equal(statuses[2].title.includes('بیت‌کوین'), true);
});
