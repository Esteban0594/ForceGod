-- TradGod Research Engine — SQLite Schema v1

CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ohlcv (
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  ts INTEGER NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume REAL NOT NULL,
  PRIMARY KEY (symbol, timeframe, ts)
);

CREATE TABLE IF NOT EXISTS funding (
  symbol TEXT NOT NULL,
  ts INTEGER NOT NULL,
  rate REAL NOT NULL,
  PRIMARY KEY (symbol, ts)
);

CREATE TABLE IF NOT EXISTS open_interest (
  symbol TEXT NOT NULL,
  ts INTEGER NOT NULL,
  value REAL NOT NULL,
  PRIMARY KEY (symbol, ts)
);

CREATE TABLE IF NOT EXISTS liquidations (
  symbol TEXT NOT NULL,
  ts INTEGER NOT NULL,
  side TEXT NOT NULL,
  qty REAL NOT NULL,
  price REAL NOT NULL,
  PRIMARY KEY (symbol, ts, side)
);

CREATE TABLE IF NOT EXISTS taker_volume (
  symbol TEXT NOT NULL,
  ts INTEGER NOT NULL,
  buy_volume REAL NOT NULL,
  sell_volume REAL NOT NULL,
  PRIMARY KEY (symbol, ts)
);

CREATE TABLE IF NOT EXISTS features (
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  ts INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (symbol, timeframe, ts)
);

CREATE TABLE IF NOT EXISTS strategies (
  id TEXT PRIMARY KEY,
  template TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  params TEXT NOT NULL,
  regime TEXT NOT NULL DEFAULT 'unknown',
  metrics TEXT NOT NULL,
  score REAL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'candidate',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  validated_at TEXT,
  frozen_at TEXT,
  replaced_by TEXT
);

CREATE TABLE IF NOT EXISTS research_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  symbols TEXT NOT NULL,
  total_strategies INTEGER DEFAULT 0,
  validated_strategies INTEGER DEFAULT 0,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS system_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ohlcv_symbol_tf_ts ON ohlcv(symbol, timeframe, ts);
CREATE INDEX IF NOT EXISTS idx_funding_symbol_ts ON funding(symbol, ts);
CREATE INDEX IF NOT EXISTS idx_oi_symbol_ts ON open_interest(symbol, ts);
CREATE INDEX IF NOT EXISTS idx_liq_symbol_ts ON liquidations(symbol, ts);
CREATE INDEX IF NOT EXISTS idx_taker_symbol_ts ON taker_volume(symbol, ts);
CREATE INDEX IF NOT EXISTS idx_features_symbol_tf_ts ON features(symbol, timeframe, ts);
CREATE INDEX IF NOT EXISTS idx_strategies_template ON strategies(template);
CREATE INDEX IF NOT EXISTS idx_strategies_symbol_tf ON strategies(symbol, timeframe);
CREATE INDEX IF NOT EXISTS idx_strategies_regime ON strategies(regime);
CREATE INDEX IF NOT EXISTS idx_strategies_status ON strategies(status);
CREATE INDEX IF NOT EXISTS idx_strategies_score ON strategies(score DESC);
