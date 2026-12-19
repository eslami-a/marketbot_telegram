import test from 'node:test';
import assert from 'node:assert/strict';

import { makeFakeDb, makeFakeKv } from './helpers.js';
import { runNotifications } from '../src/cron.js';
import * as ud from '../src/userdata.js';
import { getMeta } from '../src/db.js';

/** Build a minimal market snapshot accepted by marketMetrics. */
function fakeMarket(overrides = {}) {
  return {
    ts: Date.now(),
    usdToman: 285000,
    gold18Toman: 25300000,
    coinToman: 255000000,
    usdtToman: 293000,
    eurToman: 309000,
    aedToman: 78500,
    mesghalToman: 109400000,
    nimToman: 133000000,
    robToman: 72000000,
    geramiToman: 36000000,
    btcUsd: 44000,
    ethUsd: 1380,
    btcChange24h: -6.2,
    ethChange24h: 1.1,
    ounceUsd: 3680,
    btcDominance: 53.1,
    fngValue: 6,
    fngLabel: 'ترس شدید',
    usdSource: 'فید ایران',
    itemSources: {},
    stale: {},
    histories: { USD_IRR_FREE: [], GOLD_18K_IRR: [], COIN_EMAMI_IRR: [], USDT_IRR: [] },
    via: {},
    sources: {},
    popularUpdatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function capturingFetch(sent) {
  return async (url, init = {}) => {
    const u = String(url);
    if (u.includes('api.telegram.org') && u.includes('sendMessage')) {
      const body = JSON.parse(init.body);
      sent.push(body);
      return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };
}

test('target alerts fire once and send a Telegram message', async () => {
  const db = makeFakeDb();
  db.__state.meta.set('BOT_TOKEN', 'TOK');
  const sent = [];

  await ud.addAlert(db, { userId: 'u1', symbol: 'COIN_EMAMI_IRR', direction: 'above', targetPrice: 250000000, now: 1 });
  await ud.addAlert(db, { userId: 'u1', symbol: 'BTC', direction: 'below', targetPrice: 40000, now: 2 });

  const res = await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), Date.now(), capturingFetch(sent));

  // Coin price (255M) is above target → fires. BTC (44k) is not below 40k → stays.
  assert.equal(res.fired, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 'u1');
  assert.ok(sent[0].text.includes('🚨 هشدار قیمت'));
  assert.ok(sent[0].text.includes('🎯 شرط شما'));
  assert.equal(sent[0].parse_mode, 'HTML');

  const active = await ud.listAlerts(db, 'u1', { activeOnly: true });
  assert.equal(active.length, 1);
  assert.equal(active[0].symbol, 'BTC');
});

test('auto jump alerts dedupe per user/metric/day', async () => {
  const db = makeFakeDb();
  db.__state.meta.set('BOT_TOKEN', 'TOK');
  const sent = [];

  await ud.updateSettings(db, 'u1', {});
  await ud.updateSettings(db, 'u2', { auto_jump_alerts: 0 });

  // BTC change -6.2% (>= 5%) triggers; ETH +1.1% does not.
  const r1 = await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), Date.now(), capturingFetch(sent));
  assert.equal(r1.jumped, 1);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].text.includes('🔥 جهش قیمت'));
  assert.ok(sent[0].text.includes('📈 تغییر 24 ساعته'));

  // Second run on the same day: no new notification.
  const r2 = await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), Date.now(), capturingFetch(sent));
  assert.equal(r2.jumped, 0);
  assert.equal(sent.length, 1);

  // u2 disabled → nothing for them.
  assert.ok(!(await getMeta(db, `autojump:${new Date(Date.now() + 3.5 * 3600 * 1000).toISOString().slice(0, 10)}:u2:BTC`)));
});

test('daily report goes only to due users and marks the day sent', async () => {
  const db = makeFakeDb();
  db.__state.meta.set('BOT_TOKEN', 'TOK');
  const sent = [];
  const now = Date.now();
  const shifted = new Date(now + 3.5 * 3600 * 1000);
  const hour = shifted.getUTCHours();
  const today = shifted.toISOString().slice(0, 10);

  await ud.updateSettings(db, 'u1', { report_hour: hour, auto_jump_alerts: 0 });
  await ud.updateSettings(db, 'u2', { report_hour: (hour + 1) % 24, auto_jump_alerts: 0 });

  const res = await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), now, capturingFetch(sent));
  assert.equal(res.reported, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 'u1');
  assert.ok(sent[0].text.includes('📊'));
  assert.ok(sent[0].text.includes('گزارش روزانه بازار'));
  assert.ok(sent[0].text.includes('بیت‌کوین'));

  // Not due again today.
  const res2 = await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), now, capturingFetch(sent));
  assert.equal(res2.reported, 0);
  assert.equal((await ud.getSettings(db, 'u1')).last_report_date, today);
});

test('runNotifications is a no-op without BOT_TOKEN', async () => {
  const db = makeFakeDb();
  const sent = [];
  await ud.addAlert(db, { userId: 'u1', symbol: 'COIN_EMAMI_IRR', direction: 'above', targetPrice: 1, now: 1 });
  const res = await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), Date.now(), capturingFetch(sent));
  assert.equal(res.fired, 0);
  assert.equal(sent.length, 0);
  // Alert stays active (no token → no fire, by design).
  assert.equal((await ud.listAllActiveAlerts(db)).length, 1);
});

test('a failed send keeps the alert active so the next run retries it', async () => {
  const db = makeFakeDb();
  db.__state.meta.set('BOT_TOKEN', 'TOK');
  await ud.addAlert(db, { userId: 'u1', symbol: 'COIN_EMAMI_IRR', direction: 'above', targetPrice: 250000000, now: 1 });

  // Telegram rejects the send (e.g. transient error) → nothing fires, nothing is lost.
  const failing = async () => new Response(JSON.stringify({ ok: false, error_code: 400, description: 'fail' }), { status: 200 });
  const r1 = await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), Date.now(), failing);
  assert.equal(r1.fired, 0);
  assert.equal((await ud.listAlerts(db, 'u1', { activeOnly: true })).length, 1);

  // Next run with a working send → fires and only then deactivates.
  const sent = [];
  const r2 = await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), Date.now(), capturingFetch(sent));
  assert.equal(r2.fired, 1);
  assert.equal(sent.length, 1);
  assert.equal((await ud.listAlerts(db, 'u1', { activeOnly: true })).length, 0);
});

test('recordObservations writes one sample per symbol and throttles callers', async () => {
  const { recordObservations } = await import('../src/cron.js');
  const db = makeFakeDb();
  const market = fakeMarket();
  const ts = 1700000000000;

  const first = await recordObservations({ DB: db }, market, ts, { minIntervalMs: 10 * 60 * 1000 });
  assert.equal(first.written, 15);
  assert.equal(first.skipped, false);

  // A second call inside the window is skipped (mini-app opens must not flood D1).
  const second = await recordObservations({ DB: db }, market, ts + 60 * 1000, { minIntervalMs: 10 * 60 * 1000 });
  assert.equal(second.skipped, true);
  assert.equal(second.written, 0);

  // After the window it records again; the cron path (no throttle) always records.
  const third = await recordObservations({ DB: db }, market, ts + 11 * 60 * 1000, { minIntervalMs: 10 * 60 * 1000 });
  assert.equal(third.written, 15);
  const fourth = await recordObservations({ DB: db }, market, ts + 12 * 60 * 1000);
  assert.equal(fourth.written, 15);
  assert.equal(fourth.skipped, false);

  // Non-numbers are skipped, never faked.
  const fifth = await recordObservations({ DB: db }, fakeMarket({ usdToman: null, eurToman: undefined }), ts + 13 * 60 * 1000);
  assert.equal(fifth.written, 13);
});

test('daily report counts the whole day alerts, not just that run', async () => {
  const db = makeFakeDb();
  db.__state.meta.set('BOT_TOKEN', 'TOK');
  const sent = [];
  const now = Date.now();

  // A target alert fires in an earlier run today.
  await ud.addAlert(db, { userId: 'u1', symbol: 'COIN_EMAMI_IRR', direction: 'above', targetPrice: 250000000, now: 1 });
  await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), now - 3600 * 1000, capturingFetch(sent));
  assert.equal(sent.length, 1);

  // Later the daily report is due — it must see the morning alert.
  const shifted = new Date(now + 3.5 * 3600 * 1000);
  const hour = shifted.getUTCHours();
  await ud.updateSettings(db, 'u1', { report_hour: hour, auto_jump_alerts: 0, last_report_date: '' });
  await runNotifications({ DB: db, CACHE: makeFakeKv() }, fakeMarket(), now, capturingFetch(sent));
  const report = sent[sent.length - 1];
  assert.ok(report.text.includes('📊'));
  assert.ok(report.text.includes('1 هشدار فعال شد'), report.text);
});
