import { getDb } from './index.js';

const MIGRATIONS = [
  {
    id: '001_core',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- OHLCV candles (1h, 4h, 1d)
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

      -- Funding rates
      CREATE TABLE IF NOT EXISTS funding (
        symbol TEXT NOT NULL,
        ts INTEGER NOT NULL,
        rate REAL NOT NULL,
        PRIMARY KEY (symbol, ts)
      );

      -- Open Interest
      CREATE TABLE IF NOT EXISTS open_interest (
        symbol TEXT NOT NULL,
        ts INTEGER NOT NULL,
        value REAL NOT NULL,
        PRIMARY KEY (symbol, ts)
      );

      -- Liquidations
      CREATE TABLE IF NOT EXISTS liquidations (
        symbol TEXT NOT NULL,
        ts INTEGER NOT NULL,
        side TEXT NOT NULL,
        qty REAL NOT NULL,
        price REAL NOT NULL,
        PRIMARY KEY (symbol, ts, side)
      );

      -- Aggregated trades (taker buy/sell volume)
      CREATE TABLE IF NOT EXISTS taker_volume (
        symbol TEXT NOT NULL,
        ts INTEGER NOT NULL,
        buy_volume REAL NOT NULL,
        sell_volume REAL NOT NULL,
        PRIMARY KEY (symbol, ts)
      );

      -- Features (computed per symbol/timeframe)
      CREATE TABLE IF NOT EXISTS features (
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        ts INTEGER NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (symbol, timeframe, ts)
      );

      -- Strategies discovered
      CREATE TABLE IF NOT EXISTS strategies (
        id TEXT PRIMARY KEY,
        params TEXT NOT NULL,
        regime TEXT NOT NULL,
        metrics TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'candidate',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        validated_at TEXT,
        frozen_at TEXT,
        replaced_by TEXT
      );

      -- Research runs (auditoría)
      CREATE TABLE IF NOT EXISTS research_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at TEXT NOT NULL DEFAULT (datetime('now')),
        ended_at TEXT,
        symbols TEXT NOT NULL,
        total_strategies INTEGER DEFAULT 0,
        validated_strategies INTEGER DEFAULT 0,
        notes TEXT
      );

      -- Indexes
      CREATE INDEX IF NOT EXISTS idx_ohlcv_symbol_ts ON ohlcv(symbol, timeframe, ts);
      CREATE INDEX IF NOT EXISTS idx_funding_symbol_ts ON funding(symbol, ts);
      CREATE INDEX IF NOT EXISTS idx_oi_symbol_ts ON open_interest(symbol, ts);
      CREATE INDEX IF NOT EXISTS idx_liq_symbol_ts ON liquidations(symbol, ts);
      CREATE INDEX IF NOT EXISTS idx_taker_symbol_ts ON taker_volume(symbol, ts);
      CREATE INDEX IF NOT EXISTS idx_features_symbol_ts ON features(symbol, timeframe, ts);
      CREATE INDEX IF NOT EXISTS idx_strategies_regime ON strategies(regime);
      CREATE INDEX IF NOT EXISTS idx_strategies_status ON strategies(status);
    `,
  },
];

export function runMigrations() {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  );`);
  const applied = new Set(
    db.prepare('SELECT id FROM schema_migrations').all().map((r) => r.id)
  );
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    db.exec('BEGIN');
    try {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (id) VALUES (?)').run(m.id);
      db.exec('COMMIT');
      console.log(`[migrate] aplicada ${m.id}`);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  console.log('[migrate] OK');
}

import { pathToFileURL } from 'node:url';
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  runMigrations();
}