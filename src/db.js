/**
 * D1 data access layer. All SQL lives here so the schema stays in one place.
 * Tables: prices, analyses, users, meta (see migrations/0001_init.sql).
 */

export const RATE_LIMIT = 20; // requests per user per hour (project spec)
export const RATE_WINDOW_SEC = 3600;

/** Insert one price observation. */
export async function recordPrice(db, { symbol, source, value, ts }) {
  await db
    .prepare('INSERT INTO prices (symbol, source, value, ts) VALUES (?, ?, ?, ?)')
    .bind(symbol, source, value, ts)
    .run();
}

/** Insert one analysis snapshot (JSON string). */
export async function recordAnalysis(db, { symbol, ts, json }) {
  await db
    .prepare('INSERT INTO analyses (symbol, ts, json) VALUES (?, ?, ?)')
    .bind(symbol, ts, json)
    .run();
}

/** Latest analysis JSON string (or null) for a symbol. */
export async function latestAnalysis(db, symbol) {
  const row = await db
    .prepare('SELECT json, ts FROM analyses WHERE symbol = ? ORDER BY ts DESC LIMIT 1')
    .bind(symbol)
    .first();
  return row || null;
}

/** Latest price rows for a symbol, newest first. */
export async function latestPrices(db, symbol, limit = 10) {
  const res = await db
    .prepare('SELECT symbol, source, value, ts FROM prices WHERE symbol = ? ORDER BY ts DESC LIMIT ?')
    .bind(symbol, limit)
    .all();
  return (res && res.results) || [];
}

/** Newest row per symbol across all prices (for /منبع). */
export async function latestPricePerSymbol(db) {
  const res = await db
    .prepare('SELECT symbol, source, value, ts FROM prices ORDER BY ts DESC')
    .all();
  const rows = (res && res.results) || [];
  const bySymbol = new Map();
  for (const row of rows) {
    if (!bySymbol.has(row.symbol)) bySymbol.set(row.symbol, row);
  }
  return [...bySymbol.values()];
}

/** User row or null. */
export async function getUser(db, tgId) {
  return db
    .prepare('SELECT tg_id, username, first_seen, last_seen, req_count, req_hour_ts FROM users WHERE tg_id = ?')
    .bind(tgId)
    .first();
}

/** Create or refresh a user row (does not touch rate counters). */
export async function upsertUser(db, tgId, username, nowSec) {
  await db
    .prepare(
      `INSERT INTO users (tg_id, username, first_seen, last_seen, req_count, req_hour_ts)
       VALUES (?, ?, ?, ?, 0, 0)
       ON CONFLICT(tg_id) DO UPDATE SET username = excluded.username, last_seen = excluded.last_seen`,
    )
    .bind(tgId, username || '', nowSec, nowSec)
    .run();
}

/**
 * Enforce 20 requests/hour per user.
 * @returns {{allowed:boolean, count:number, retryAfterSec:number}}
 */
export async function checkAndUpdateRateLimit(db, tgId, username, nowSec) {
  const user = await getUser(db, tgId);
  if (!user) {
    await upsertUser(db, tgId, username, nowSec);
    await db
      .prepare('UPDATE users SET req_count = 1, req_hour_ts = ?, last_seen = ? WHERE tg_id = ?')
      .bind(nowSec, nowSec, tgId)
      .run();
    return { allowed: true, count: 1, retryAfterSec: 0 };
  }

  const windowStart = Number(user.req_hour_ts) || 0;
  if (nowSec - windowStart >= RATE_WINDOW_SEC) {
    await db
      .prepare('UPDATE users SET req_count = 1, req_hour_ts = ?, last_seen = ? WHERE tg_id = ?')
      .bind(nowSec, nowSec, tgId)
      .run();
    return { allowed: true, count: 1, retryAfterSec: 0 };
  }

  const count = Number(user.req_count) || 0;
  if (count >= RATE_LIMIT) {
    return { allowed: false, count, retryAfterSec: RATE_WINDOW_SEC - (nowSec - windowStart) };
  }

  await db
    .prepare('UPDATE users SET req_count = req_count + 1, last_seen = ? WHERE tg_id = ?')
    .bind(nowSec, tgId)
    .run();
  return { allowed: true, count: count + 1, retryAfterSec: 0 };
}

/** meta key/value store. */
export async function setMeta(db, key, value) {
  await db
    .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, String(value))
    .run();
}

/** meta value (or null). */
export async function getMeta(db, key) {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}

/**
 * Secret/config lookup: env binding first, then the D1 `meta` table.
 * The fallback keeps the bot running when dashboard variables never
 * reach the runtime (values are then stored with the D1 console).
 */
export async function getSecret(env, name) {
  const v = env[name];
  if (v !== undefined && v !== null && String(v) !== '') return String(v);
  try {
    return (await getMeta(env.DB, name)) || '';
  } catch {
    return '';
  }
}
