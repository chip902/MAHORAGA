-- Trading profiles: day-trading, swing, sep-ira, etc.
CREATE TABLE trading_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('autonomous', 'advisory')),
  strategy TEXT NOT NULL CHECK (strategy IN ('day_trading', 'swing', 'long_term')),
  broker TEXT NOT NULL CHECK (broker IN ('alpaca', 'manual')),
  enabled INTEGER NOT NULL DEFAULT 1,
  policy_json TEXT NOT NULL DEFAULT '{}',
  params_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Advisory recommendations (Fidelity IRA, etc.)
CREATE TABLE recommendations (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES trading_profiles(id),
  symbol TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('buy', 'sell', 'hold', 'close')),
  confidence REAL NOT NULL,
  rationale TEXT NOT NULL,
  suggested_qty REAL,
  suggested_entry_price REAL,
  suggested_stop_loss REAL,
  suggested_take_profit REAL,
  order_type TEXT NOT NULL DEFAULT 'market',
  signals_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'executed', 'expired', 'dismissed')),
  executed_at TEXT,
  executed_price REAL
);

CREATE INDEX idx_recommendations_profile_status ON recommendations(profile_id, status);
CREATE INDEX idx_recommendations_symbol ON recommendations(symbol);
CREATE INDEX idx_recommendations_expires ON recommendations(expires_at);

-- Virtual position tags for multi-profile Alpaca
CREATE TABLE position_tags (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  profile_id TEXT NOT NULL REFERENCES trading_profiles(id),
  entry_order_id TEXT NOT NULL,
  qty REAL NOT NULL,
  entry_price REAL NOT NULL,
  opened_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);

CREATE INDEX idx_position_tags_profile ON position_tags(profile_id, closed_at);
CREATE INDEX idx_position_tags_symbol ON position_tags(symbol, profile_id);

-- Add profile_id to existing trades table
ALTER TABLE trades ADD COLUMN profile_id TEXT REFERENCES trading_profiles(id);

-- Seed default profiles
INSERT INTO trading_profiles (id, name, mode, strategy, broker, policy_json, params_json) VALUES
  ('day-trading', 'Day Trading', 'autonomous', 'day_trading', 'alpaca',
   '{"buying_power_pct":0.6,"max_hold_hours":6.5,"options_enabled":false,"crypto_enabled":false}',
   '{"min_analyst_confidence":0.6,"min_sentiment_score":0.3,"analyst_interval_ms":120000}'),
  ('swing', 'Swing Trading', 'autonomous', 'swing', 'alpaca',
   '{"buying_power_pct":0.4,"max_hold_hours":720,"options_enabled":true,"crypto_enabled":true}',
   '{"min_analyst_confidence":0.7,"min_sentiment_score":0.4,"analyst_interval_ms":300000}'),
  ('sep-ira', 'SEP IRA (Fidelity)', 'advisory', 'long_term', 'manual',
   '{}',
   '{"min_analyst_confidence":0.8,"min_sentiment_score":0.5,"analyst_interval_ms":600000}');

-- Backfill existing trades as day-trading
UPDATE trades SET profile_id = 'day-trading' WHERE profile_id IS NULL;
