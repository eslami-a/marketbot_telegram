import test from 'node:test';
import assert from 'node:assert/strict';

import { makeFakeDb } from './helpers.js';
import * as ud from '../src/userdata.js';

test('alerts CRUD + fire flow', async () => {
  const db = makeFakeDb();
  const now = 1000;

  await ud.addAlert(db, { userId: 'u1', symbol: 'COIN_EMAMI_IRR', direction: 'above', targetPrice: 260000000, now });
  await ud.addAlert(db, { userId: 'u1', symbol: 'BTC', direction: 'below', targetPrice: 40000, now: now + 1 });
  await ud.addAlert(db, { userId: 'u2', symbol: 'BTC', direction: 'below', targetPrice: 39000, now });

  let rows = await ud.listAlerts(db, 'u1');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].symbol, 'BTC'); // newest first

  const active = await ud.listAllActiveAlerts(db);
  assert.equal(active.length, 3);

  await ud.markAlertFired(db, rows[1].id, now + 5);
  rows = await ud.listAlerts(db, 'u1', { activeOnly: true });
  assert.equal(rows.length, 1);

  await ud.removeAlert(db, 'u1', rows[0].id);
  assert.equal((await ud.listAlerts(db, 'u1')).length, 1);

  // Removing another user's alert must not work.
  await ud.removeAlert(db, 'u2', (await ud.listAlerts(db, 'u1'))[0].id);
  assert.equal((await ud.listAlerts(db, 'u1')).length, 1);
});

test('watchlist add/remove/list (idempotent add)', async () => {
  const db = makeFakeDb();
  await ud.addWatch(db, 'u1', 'BTC', 1);
  await ud.addWatch(db, 'u1', 'BTC', 2);
  await ud.addWatch(db, 'u1', 'USD_IRR_FREE', 3);
  assert.equal((await ud.listWatch(db, 'u1')).length, 2);
  await ud.removeWatch(db, 'u1', 'BTC');
  const rows = await ud.listWatch(db, 'u1');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].symbol, 'USD_IRR_FREE');
});

test('portfolio items CRUD + distinct users', async () => {
  const db = makeFakeDb();
  await ud.addPortfolioItem(db, { userId: 'u1', symbol: 'COIN_EMAMI_IRR', amount: 2, avgBuyPrice: 248000000, now: 1 });
  await ud.addPortfolioItem(db, { userId: 'u1', symbol: 'BTC', amount: 0.05, avgBuyPrice: 51200, now: 2 });
  await ud.addPortfolioItem(db, { userId: 'u2', symbol: 'BTC', amount: 1, avgBuyPrice: 50000, now: 3 });

  assert.equal((await ud.listPortfolio(db, 'u1')).length, 2);
  assert.equal((await ud.listPortfolioUserIds(db)).length, 2);

  const [item] = await ud.listPortfolio(db, 'u1');
  await ud.removePortfolioItem(db, 'u1', item.id);
  assert.equal((await ud.listPortfolio(db, 'u1')).length, 1);
});

test('settings defaults + updates + due reports', async () => {
  const db = makeFakeDb();
  const s0 = await ud.getSettings(db, 'u1');
  assert.equal(s0.report_hour, 20);
  assert.equal(s0.report_active, 1);
  assert.equal(s0.auto_jump_alerts, 1);

  await ud.updateSettings(db, 'u1', { report_hour: 9, auto_jump_alerts: 0 });
  const s1 = await ud.getSettings(db, 'u1');
  assert.equal(s1.report_hour, 9);
  assert.equal(s1.auto_jump_alerts, 0);
  assert.equal(s1.report_active, 1);

  // u1 due at 9 today; u2 due at 20.
  await ud.updateSettings(db, 'u2', { report_hour: 20 });
  assert.deepEqual(await ud.listDueReportUsers(db, 9, '2026-12-16'), ['u1']);
  assert.deepEqual(await ud.listDueReportUsers(db, 20, '2026-12-16'), ['u2']);

  // After sending, no longer due for the same day.
  await ud.updateSettings(db, 'u2', { last_report_date: '2026-12-16' });
  assert.deepEqual(await ud.listDueReportUsers(db, 20, '2026-12-16'), []);

  // Auto jump users exclude disabled ones.
  assert.deepEqual(await ud.listAutoJumpUserIds(db), ['u2']);

  // Dedupe marker.
  await ud.markAutoJumpSent(db, 'autojump:2026-12-16:u2:BTC', 1);
  await ud.markAutoJumpSent(db, 'autojump:2026-12-16:u2:BTC', 2);
  const { getMeta } = await import('../src/db.js');
  assert.ok(await getMeta(db, 'autojump:2026-12-16:u2:BTC'));
});

test('ensureUserSchema creates user tables and is idempotent', async () => {
  const db = makeFakeDb();
  await ud.ensureUserSchema(db);
  await ud.ensureUserSchema(db); // second call must not repeat DDL
  const ddl = db.__state.ddl;
  assert.ok(ddl.some((q) => q.includes('CREATE TABLE IF NOT EXISTS alerts')));
  assert.ok(ddl.some((q) => q.includes('CREATE TABLE IF NOT EXISTS watchlist')));
  assert.ok(ddl.some((q) => q.includes('CREATE TABLE IF NOT EXISTS portfolio_items')));
  assert.ok(ddl.some((q) => q.includes('CREATE TABLE IF NOT EXISTS user_settings')));
  assert.equal(ddl.filter((q) => q.includes('watchlist')).length, 1);
});

test('historySamplesNear returns the sample closest to the target time', async () => {
  const db = makeFakeDb();
  const now = 1_000_000_000_000;
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)')
    .bind('BTC', 'x', 100, now - 26 * 3600 * 1000).run(); // too old
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)')
    .bind('BTC', 'x', 110, now - 25 * 3600 * 1000).run(); // closer to 24h target
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)')
    .bind('BTC', 'x', 120, now - 23.5 * 3600 * 1000).run(); // closest to the 24h target
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)')
    .bind('ETH', 'x', 5, now - 24 * 3600 * 1000).run();
  const samples = await ud.historySamplesNear(db, now - 24 * 3600 * 1000, 2 * 3600 * 1000);
  assert.equal(samples.get('BTC').value, 120); // |23.5h-24h| = 0.5h < |25h-24h| = 1h
  assert.equal(samples.get('ETH').value, 5);
});

test('pruneHistory enforces age cap and per-symbol queue cap', async () => {
  const db = makeFakeDb();
  const now = 1_000_000_000_000;
  const day = 24 * 3600 * 1000;
  // BTC: 3 recent + 1 ancient; ETH: 1 recent
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)').bind('BTC', 'x', 1, now - 100 * day).run();
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)').bind('BTC', 'x', 2, now - 3 * day).run();
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)').bind('BTC', 'x', 3, now - 2 * day).run();
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)').bind('BTC', 'x', 4, now - 1 * day).run();
  await db.prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)').bind('ETH', 'x', 9, now - 1 * day).run();

  await ud.pruneHistory(db, now, { MAX_SAMPLE_AGE_MS: 90 * day, MAX_SAMPLES_PER_SYMBOL: 2 });
  const rows = db.__state.prices;
  // ancient BTC row fell off (age) and the oldest remaining BTC fell off (queue cap=2)
  assert.deepEqual(rows.filter((r) => r.symbol === 'BTC').map((r) => r.value).sort(), [3, 4]);
  assert.equal(rows.filter((r) => r.symbol === 'ETH').length, 1);
});
