-- TradGod Research Engine — PostgreSQL Schema v1
-- Run: node src/infrastructure/migrate.js

-- Migration tracking
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Market data: OHLCV candles
CREATE TABLE IF NOT EXISTS ohlcv (
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  ts BIGINT NOT NULL,
  open DECIMAL(20,8) NOT NULL,
  high DECIMAL(20,8) NOT NULL,
  low DECIMAL(20,8) NOT NULL,
  close DECIMAL(20,8) NOT NULL,
  volume DECIMAL(20,8) NOT NULL,
  PRIMARY KEY (symbol, timeframe, ts)
);

-- Funding rates
CREATE TABLE IF NOT EXISTS funding (
  symbol TEXT NOT NULL,
  ts BIGINT NOT NULL,
  rate DECIMAL(20,10) NOT NULL,
  PRIMARY KEY (symbol, ts)
);

-- Open interest
CREATE TABLE IF NOT EXISTS open_interest (
  symbol TEXT NOT NULL,
  ts BIGINT NOT NULL,
  value DECIMAL(20,8) NOT NULL,
  PRIMARY KEY (symbol, ts)
);

-- Liquidations
CREATE TABLE IF NOT EXISTS liquidations (
  symbol TEXT NOT NULL,
  ts BIGINT NOT NULL,
  side TEXT NOT NULL,
  qty DECIMAL(20,8) NOT NULL,
  price DECIMAL(20,8) NOT NULL,
  PRIMARY KEY (symbol, ts, side)
);

-- Taker volume (buy/sell)
CREATE TABLE IF NOT EXISTS taker_volume (
  symbol TEXT NOT NULL,
  ts BIGINT NOT NULL,
  buy_volume DECIMAL(20,8) NOT NULL,
  sell_volume DECIMAL(20,8) NOT NULL,
  PRIMARY KEY (symbol, ts)
);

-- Pre-computed features per bar
CREATE TABLE IF NOT EXISTS features (
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  ts BIGINT NOT NULL,
  payload JSONB NOT NULL,
  PRIMARY KEY (symbol, timeframe, ts)
);

-- Strategies discovered by the engine
CREATE TABLE IF NOT EXISTS strategies (
  id TEXT PRIMARY KEY,
  template TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  params JSONB NOT NULL,
  regime TEXT NOT NULL DEFAULT 'unknown',
  metrics JSONB NOT NULL,
  score DECIMAL(10,4) DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'candidate',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  validated_at TIMESTAMPTZ,
  frozen_at TIMESTAMPTZ,
  replaced_by TEXT
);

-- Research runs audit trail
CREATE TABLE IF NOT EXISTS research_runs (
  id BIGSERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  symbols JSONB NOT NULL,
  total_strategies INTEGER DEFAULT 0,
  validated_strategies INTEGER DEFAULT 0,
  notes TEXT
);

-- Configuration stored in DB
CREATE TABLE IF NOT EXISTS system_config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for performance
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
