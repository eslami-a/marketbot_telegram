/**
 * Per-user features data layer (Phase 1): price alerts, watchlist,
 * portfolio holdings and settings. All SQL lives here.
 * Table definitions: migrations/0002_user_features.sql.
 */

/** ------------------------------ alerts ------------------------------ */

export async function addAlert(db, { userId, symbol, direction, targetPrice, now }) {
  await db
    .prepare(
      `INSERT INTO alerts (user_id, symbol, direction, target_price, active, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`,
    )
    .bind(String(userId), symbol, direction, targetPrice, now)
    .run();
}

export async function removeAlert(db, userId, alertId) {
  await db
    .prepare('DELETE FROM alerts WHERE id = ? AND user_id = ?')
    .bind(Number(alertId), String(userId))
    .run();
}


/* ------------------------------------------------------------------ */
/* Self-healing schema + own-history helpers (phase-1/2 hardening)      */
/* ------------------------------------------------------------------ */

/** DDL for the user-feature tables (kept in sync with migrations/0002). */
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('above','below')),
    target_price REAL NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    fired_at INTEGER,
    last_notified_at INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS idx_alerts_user ON alerts(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_alerts_active ON alerts(active)',
  `CREATE TABLE IF NOT EXISTS watchlist (
    user_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, symbol)
  )`,
  `CREATE TABLE IF NOT EXISTS portfolio_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    amount REAL NOT NULL,
    avg_buy_price REAL NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_portfolio_user ON portfolio_items(user_id)',
  `CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    report_hour INTEGER NOT NULL DEFAULT 20,
    report_active INTEGER NOT NULL DEFAULT 1,
    auto_jump_alerts INTEGER NOT NULL DEFAULT 1,
    last_report_date TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS idx_prices_symbol_ts ON prices (symbol, ts)',
];

const ensuredDbs = new WeakSet();

/**
 * Creates user-feature tables when missing (idempotent; once per db handle).
 * Guarantees the bot works even if D1 migrations were never applied remotely.
 */
export async function ensureUserSchema(db) {
  if (ensuredDbs.has(db)) return;
  for (const sql of SCHEMA_STATEMENTS) await db.prepare(sql).run();
  ensuredDbs.add(db);
}

/**
 * Rows near "24h ago" from our own price samples, per symbol.
 * @returns {Promise<Map<string, {value:number, ts:number}>>} symbol -> closest sample
 */
export async function historySamplesNear(db, targetTs, slackMs = 2 * 3600 * 1000) {
  const rows = await db
    .prepare('SELECT symbol, value, ts FROM prices WHERE ts BETWEEN ?1 AND ?2')
    .bind(targetTs - slackMs, targetTs + slackMs)
    .all();
  const best = new Map();
  for (const r of rows.results || []) {
    if (!Number.isFinite(r.value)) continue;
    const prev = best.get(r.symbol);
    if (!prev || Math.abs(r.ts - targetTs) < Math.abs(prev.ts - targetTs)) best.set(r.symbol, r);
  }
  return best;
}

const MAX_SAMPLE_AGE_MS = 90 * 24 * 3600 * 1000; // 90 days
const MAX_SAMPLES_PER_SYMBOL = 4320; // 90 days of 30-minute samples (queue cap)

/**
 * Queue-style retention: oldest samples fall off first.
 * 1) age cap — drop samples older than 90 days
 * 2) queue cap — keep only the newest N samples per symbol
 */
export async function pruneHistory(db, now = Date.now(), caps = RETENTION) {
  await db.prepare('DELETE FROM prices WHERE ts < ?1').bind(now - caps.MAX_SAMPLE_AGE_MS).run();
  await db
    .prepare(
      `DELETE FROM prices WHERE rowid IN (
         SELECT rowid FROM (
           SELECT rowid, ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY ts DESC) AS rn FROM prices
         ) WHERE rn > ?1
       )`
    )
    .bind(caps.MAX_SAMPLES_PER_SYMBOL)
    .run();
}

export const RETENTION = { MAX_SAMPLE_AGE_MS, MAX_SAMPLES_PER_SYMBOL };

export async function listAlerts(db, userId, { activeOnly = false } = {}) {
  const sql = activeOnly
    ? 'SELECT * FROM alerts WHERE user_id = ? AND active = 1 ORDER BY created_at DESC'
    : 'SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC';
  const res = await db.prepare(sql).bind(String(userId)).all();
  return (res && res.results) || [];
}

/** Every active alert across all users (cron). */
export async function listAllActiveAlerts(db) {
  const res = await db.prepare('SELECT * FROM alerts WHERE active = 1').all();
  return (res && res.results) || [];
}

/** Mark an alert fired (deactivated) at `now`. */
export async function markAlertFired(db, id, now) {
  await db
    .prepare('UPDATE alerts SET active = 0, fired_at = ?, last_notified_at = ? WHERE id = ?')
    .bind(now, now, Number(id))
    .run();
}

/** ---------------------------- watchlist ---------------------------- */

export async function addWatch(db, userId, symbol, now) {
  await db
    .prepare(
      'INSERT INTO watchlist (user_id, symbol, added_at) VALUES (?, ?, ?) ON CONFLICT(user_id, symbol) DO NOTHING',
    )
    .bind(String(userId), symbol, now)
    .run();
}

export async function removeWatch(db, userId, symbol) {
  await db
    .prepare('DELETE FROM watchlist WHERE user_id = ? AND symbol = ?')
    .bind(String(userId), symbol)
    .run();
}

export async function listWatch(db, userId) {
  const res = await db
    .prepare('SELECT symbol, added_at FROM watchlist WHERE user_id = ? ORDER BY added_at')
    .bind(String(userId))
    .all();
  return (res && res.results) || [];
}

/** ---------------------------- portfolio ---------------------------- */

export async function addPortfolioItem(db, { userId, symbol, amount, avgBuyPrice, now }) {
  await db
    .prepare(
      `INSERT INTO portfolio_items (user_id, symbol, amount, avg_buy_price, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(String(userId), symbol, amount, avgBuyPrice, now)
    .run();
}

export async function removePortfolioItem(db, userId, itemId) {
  await db
    .prepare('DELETE FROM portfolio_items WHERE id = ? AND user_id = ?')
    .bind(Number(itemId), String(userId))
    .run();
}

export async function listPortfolio(db, userId) {
  const res = await db
    .prepare('SELECT * FROM portfolio_items WHERE user_id = ? ORDER BY created_at')
    .bind(String(userId))
    .all();
  return (res && res.results) || [];
}

/** All users that hold any portfolio item (cron daily report). */
export async function listPortfolioUserIds(db) {
  const res = await db
    .prepare('SELECT DISTINCT user_id FROM portfolio_items')
    .all();
  return ((res && res.results) || []).map((r) => r.user_id);
}

/** ---------------------------- settings ----------------------------- */

const DEFAULT_SETTINGS = {
  report_hour: 20,
  report_active: 1,
  auto_jump_alerts: 1,
  last_report_date: null,
};

export async function getSettings(db, userId) {
  const row = await db
    .prepare('SELECT * FROM user_settings WHERE user_id = ?')
    .bind(String(userId))
    .first();
  return row ? { ...DEFAULT_SETTINGS, ...row } : { ...DEFAULT_SETTINGS };
}

export async function updateSettings(db, userId, patch) {
  const cur = await getSettings(db, userId);
  const next = {
    report_hour: Number.isFinite(Number(patch.report_hour)) ? Number(patch.report_hour) : cur.report_hour,
    report_active: patch.report_active === undefined ? cur.report_active : (patch.report_active ? 1 : 0),
    auto_jump_alerts: patch.auto_jump_alerts === undefined ? cur.auto_jump_alerts : (patch.auto_jump_alerts ? 1 : 0),
    last_report_date: patch.last_report_date !== undefined ? patch.last_report_date : cur.last_report_date,
  };
  await db
    .prepare(
      `INSERT INTO user_settings (user_id, report_hour, report_active, auto_jump_alerts, last_report_date)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         report_hour = excluded.report_hour,
         report_active = excluded.report_active,
         auto_jump_alerts = excluded.auto_jump_alerts,
         last_report_date = excluded.last_report_date`,
    )
    .bind(String(userId), next.report_hour, next.report_active, next.auto_jump_alerts, next.last_report_date)
    .run();
  return next;
}

/** Users whose daily report is due at `hour` and not yet sent for `today`. */
export async function listDueReportUsers(db, hour, today) {
  const res = await db
    .prepare(
      'SELECT user_id FROM user_settings WHERE report_active = 1 AND report_hour = ? AND (last_report_date IS NULL OR last_report_date != ?)',
    )
    .bind(Number(hour), today)
    .all();
  return ((res && res.results) || []).map((r) => r.user_id);
}

/** Users with auto jump alerts enabled (cron). */
export async function listAutoJumpUserIds(db) {
  const res = await db
    .prepare('SELECT user_id FROM user_settings WHERE auto_jump_alerts = 1')
    .all();
  return ((res && res.results) || []).map((r) => r.user_id);
}

/** Insert (no-op on duplicate) — used for one-per-day jump notification dedupe. */
export async function markAutoJumpSent(db, key, now) {
  await db
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
    )
    .bind(key, String(now))
    .run();
}
