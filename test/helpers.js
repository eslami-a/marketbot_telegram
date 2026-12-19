/**
 * Test doubles: fixture loader, fetch stub (URL → response), fake D1 and
 * fake KV. No network access is needed by the test suite.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** Load a JSON fixture from test/fixtures. */
export function fixture(name) {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, name), 'utf8'));
}

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Build a fetch stub. `routes` maps a URL substring to a handler
 * (url, init) => Response | object (object → 200 JSON). Calls are recorded.
 */
export function makeFetchStub(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const urlStr = String(url);
    calls.push({
      url: urlStr,
      init,
      body: typeof init.body === 'string' ? init.body : null,
    });
    for (const [pattern, handler] of Object.entries(routes)) {
      if (urlStr.includes(pattern)) {
        const result = typeof handler === 'function' ? handler(urlStr, init) : handler;
        return result instanceof Response ? result : jsonResponse(result);
      }
    }
    return jsonResponse({ ok: false, error: `unrouted ${urlStr}` }, 404);
  };
  return { fetchImpl, calls };
}

/** Standard data-source routes backed by fixtures (overridable). */
export function dataRoutes(overrides = {}) {
  return {
    'iran-market.github.io/data/popular.json': () => fixture('popular.json'),
    'iran-market.github.io/data/history/USD_IRR_FREE.json': () => fixture('history_usd.json'),
    'iran-market.github.io/data/history/GOLD_18K_IRR.json': () => ({ data: [] }),
    'iran-market.github.io/data/history/COIN_EMAMI_IRR.json': () => ({ data: [] }),
    'call1.tgju.org/ajax.json': () => fixture('tgju.json'),
    'api.coingecko.com/api/v3/simple/price': () => fixture('coingecko_price.json'),
    'api.coingecko.com/api/v3/global': () => fixture('coingecko_global.json'),
    'api.alternative.me/fng/': () => fixture('fng.json'),
    'query1.finance.yahoo.com': () => fixture('yahoo.json'),
    ...overrides,
  };
}

/** In-memory D1 double implementing the handful of statements used in src/db.js. */
export function makeFakeDb() {
  const prices = [];
  const analyses = [];
  const users = new Map();
  const meta = new Map();
  const alerts = [];
  const watchlist = [];
  const portfolio = [];
  const settings = new Map();
  let alertSeq = 1;
  let pfSeq = 1;
  const ddl = [];

  const db = {
    prepare(sql) {
      const stmt = {
        sql,
        _args: [],
        bind(...args) {
          stmt._args = args;
          return stmt;
        },
        async run() {
          const a = stmt._args;
          if (sql.startsWith('CREATE TABLE') || sql.startsWith('CREATE INDEX')) {
            ddl.push(sql.split('(')[0].trim());
            return { success: true };
          }
          if (sql.startsWith('DELETE FROM prices WHERE ts <')) {
            const minTs = a[0];
            for (let i = prices.length - 1; i >= 0; i--) if (prices[i].ts < minTs) prices.splice(i, 1);
            return { success: true };
          }
          if (sql.startsWith('DELETE FROM prices WHERE rowid IN')) {
            const cap = a[0];
            const by = new Map();
            for (const row of prices) {
              const list = by.get(row.symbol) || [];
              list.push(row);
              by.set(row.symbol, list);
            }
            for (const [, list] of by) {
              list.sort((x, y) => y.ts - x.ts);
              for (const row of list.slice(cap)) {
                const idx = prices.indexOf(row);
                if (idx >= 0) prices.splice(idx, 1);
              }
            }
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO prices')) {
            prices.push({ symbol: a[0], source: a[1], value: a[2], ts: a[3] });
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO analyses')) {
            analyses.push({ symbol: a[0], ts: a[1], json: a[2] });
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO users')) {
            const existing = users.get(a[0]);
            if (!existing) {
              users.set(a[0], {
                tg_id: a[0], username: a[1], first_seen: a[2], last_seen: a[3],
                req_count: 0, req_hour_ts: 0,
              });
            } else {
              existing.username = a[1];
              existing.last_seen = a[3];
            }
            return { success: true };
          }
          if (sql.startsWith('UPDATE users SET req_count = 1')) {
            const u = users.get(a[2]);
            if (u) {
              u.req_count = 1;
              u.req_hour_ts = a[0];
              u.last_seen = a[1];
            }
            return { success: true };
          }
          if (sql.startsWith('UPDATE users SET req_count = req_count + 1')) {
            const u = users.get(a[1]);
            if (u) {
              u.req_count += 1;
              u.last_seen = a[0];
            }
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO meta')) {
            if (!sql.includes('DO NOTHING') || !meta.has(a[0])) meta.set(a[0], String(a[1]));
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO alerts')) {
            alerts.push({
              id: alertSeq++, user_id: a[0], symbol: a[1], direction: a[2],
              target_price: a[3], active: 1, created_at: a[4], fired_at: null, last_notified_at: null,
            });
            return { success: true };
          }
          if (sql.startsWith('DELETE FROM alerts')) {
            const id = a[0]; const uid = a[1];
            for (let i = alerts.length - 1; i >= 0; i -= 1) {
              if (alerts[i].id === id && alerts[i].user_id === uid) alerts.splice(i, 1);
            }
            return { success: true };
          }
          if (sql.startsWith('UPDATE alerts SET active = 0')) {
            for (const al of alerts) if (al.id === a[2]) { al.active = 0; al.fired_at = a[0]; al.last_notified_at = a[1]; }
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO watchlist')) {
            if (!watchlist.some((w) => w.user_id === a[0] && w.symbol === a[1])) {
              watchlist.push({ user_id: a[0], symbol: a[1], added_at: a[2] });
            }
            return { success: true };
          }
          if (sql.startsWith('DELETE FROM watchlist')) {
            for (let i = watchlist.length - 1; i >= 0; i -= 1) {
              if (watchlist[i].user_id === a[0] && watchlist[i].symbol === a[1]) watchlist.splice(i, 1);
            }
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO portfolio_items')) {
            portfolio.push({
              id: pfSeq++, user_id: a[0], symbol: a[1], amount: a[2], avg_buy_price: a[3], created_at: a[4],
            });
            return { success: true };
          }
          if (sql.startsWith('DELETE FROM portfolio_items')) {
            for (let i = portfolio.length - 1; i >= 0; i -= 1) {
              if (portfolio[i].id === a[0] && portfolio[i].user_id === a[1]) portfolio.splice(i, 1);
            }
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO user_settings')) {
            settings.set(a[0], {
              user_id: a[0], report_hour: a[1], report_active: a[2],
              auto_jump_alerts: a[3], last_report_date: a[4],
            });
            return { success: true };
          }
          throw new Error(`fake db: unhandled run SQL: ${sql}`);
        },
        async first() {
          const a = stmt._args;
          if (sql.includes('COUNT(*)') && sql.includes('users')) {
            return { c: users.size };
          }
          if (sql.startsWith('SELECT json, ts FROM analyses')) {
            const rows = analyses.filter((r) => r.symbol === a[0]).sort((x, y) => y.ts - x.ts);
            return rows.length ? rows[0] : null;
          }
          if (sql.startsWith('SELECT tg_id')) {
            return users.get(a[0]) || null;
          }
          if (sql.startsWith('SELECT value FROM meta')) {
            return meta.has(a[0]) ? { value: meta.get(a[0]) } : null;
          }
          if (sql.startsWith('SELECT * FROM user_settings')) {
            return settings.get(a[0]) || null;
          }
          throw new Error(`fake db: unhandled first SQL: ${sql}`);
        },
        async all() {
          const a = stmt._args;
          if (sql.startsWith('SELECT symbol, value, ts FROM prices WHERE ts BETWEEN')) {
            return {
              results: prices
                .filter((r) => r.ts >= a[0] && r.ts <= a[1])
                .map((r) => ({ symbol: r.symbol, value: r.value, ts: r.ts })),
            };
          }
          if (sql.startsWith('SELECT symbol, source, value, ts FROM prices WHERE symbol')) {
            return {
              results: prices.filter((r) => r.symbol === a[0]).sort((x, y) => y.ts - x.ts).slice(0, a[1]),
            };
          }
          if (sql.startsWith('SELECT symbol, source, value, ts FROM prices ORDER BY ts DESC')) {
            return { results: [...prices].sort((x, y) => y.ts - x.ts) };
          }
          if (sql.startsWith('SELECT * FROM alerts WHERE user_id')) {
            let rows = alerts.filter((r) => r.user_id === a[0]);
            if (sql.includes('active = 1')) rows = rows.filter((r) => r.active === 1);
            rows = rows.slice().sort((x, y) => y.created_at - x.created_at);
            return { results: rows.map((r) => ({ ...r })) };
          }
          if (sql.startsWith('SELECT * FROM alerts WHERE active = 1')) {
            return { results: alerts.filter((r) => r.active === 1).map((r) => ({ ...r })) };
          }
          if (sql.startsWith('SELECT symbol, added_at FROM watchlist')) {
            return { results: watchlist.filter((r) => r.user_id === a[0]).map((r) => ({ ...r })) };
          }
          if (sql.startsWith('SELECT * FROM portfolio_items WHERE user_id')) {
            return { results: portfolio.filter((r) => r.user_id === a[0]).map((r) => ({ ...r })) };
          }
          if (sql.startsWith('SELECT DISTINCT user_id FROM portfolio_items')) {
            const seen = new Set();
            for (const r of portfolio) seen.add(r.user_id);
            return { results: [...seen].map((u) => ({ user_id: u })) };
          }
          if (sql.includes('report_active = 1')) {
            const rows = [...settings.values()].filter((r) => r.report_active === 1
              && r.report_hour === a[0] && (r.last_report_date === null || r.last_report_date !== a[1]));
            return { results: rows.map((r) => ({ user_id: r.user_id })) };
          }
          if (sql.includes('auto_jump_alerts = 1')) {
            return { results: [...settings.values()].filter((r) => r.auto_jump_alerts === 1)
              .map((r) => ({ user_id: r.user_id })) };
          }
          throw new Error(`fake db: unhandled all SQL: ${sql}`);
        },
      };
      return stmt;
    },
    __state: { prices, analyses, users, meta, alerts, watchlist, portfolio, settings, ddl },
  };
  return db;
}

/** In-memory KV double (get/put with json type support). */
export function makeFakeKv() {
  const store = new Map();
  return {
    async get(key, type) {
      if (!store.has(key)) return null;
      return type === 'json' ? JSON.parse(store.get(key)) : store.get(key);
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    __store: store,
  };
}

/** A Telegram update with a text message from a fixed user. */
export function textUpdate(text, { chatId = 100, userId = 100, username = 'tester' } = {}) {
  return {
    update_id: 1,
    message: {
      message_id: 10,
      from: { id: userId, username },
      chat: { id: chatId },
      text,
    },
  };
}
