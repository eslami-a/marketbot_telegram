-- Market bot: initial schema (project spec)
-- prices: raw price observations (symbol, source, value, ts)
CREATE TABLE IF NOT EXISTS prices (
  symbol TEXT NOT NULL,
  source TEXT NOT NULL,
  value REAL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prices_symbol_ts ON prices (symbol, ts);

-- analyses: computed analysis snapshots (facts + scenario + text)
CREATE TABLE IF NOT EXISTS analyses (
  symbol TEXT NOT NULL,
  ts INTEGER NOT NULL,
  json TEXT
);
CREATE INDEX IF NOT EXISTS idx_analyses_symbol_ts ON analyses (symbol, ts);

-- users: per-user rate limiting (20 requests / hour)
CREATE TABLE IF NOT EXISTS users (
  tg_id INTEGER PRIMARY KEY,
  username TEXT,
  first_seen INTEGER,
  last_seen INTEGER,
  req_count INTEGER,
  req_hour_ts INTEGER
);

-- meta: misc key/value state (last cron run, source status)
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
