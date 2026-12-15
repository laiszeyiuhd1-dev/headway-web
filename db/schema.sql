-- ============================================================================
-- KMB Headway Monitor — Turso (libSQL / SQLite) Schema
-- All dates/hours use Hong Kong Time (Asia/Hong_Kong, UTC+8).
-- ============================================================================

PRAGMA foreign_keys = ON;

-- 1. Route catalog & hourly headway summaries (synced from VPS)
CREATE TABLE IF NOT EXISTS route_directions (
  route_id           TEXT PRIMARY KEY,
  route              TEXT NOT NULL,
  bound              TEXT NOT NULL,
  service_type       TEXT NOT NULL,
  origin_tc          TEXT NOT NULL DEFAULT '',
  destination_tc     TEXT NOT NULL DEFAULT '',
  terminal_stop_id   TEXT NOT NULL DEFAULT '',
  terminal_seq       INTEGER NOT NULL DEFAULT 1,
  enabled            INTEGER NOT NULL DEFAULT 1,
  catalog_updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_route_directions_route
  ON route_directions(route, service_type);
CREATE INDEX IF NOT EXISTS idx_route_directions_enabled
  ON route_directions(enabled, route, bound, service_type);

CREATE TABLE IF NOT EXISTS hourly_summaries (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  route_id           TEXT NOT NULL REFERENCES route_directions(route_id) ON DELETE CASCADE,
  hour_start         TEXT NOT NULL,
  min_headway        REAL,
  max_headway        REAL,
  avg_headway        REAL,
  sample_count       INTEGER NOT NULL DEFAULT 0,
  observation_count  INTEGER NOT NULL DEFAULT 0,
  no_eta_count       INTEGER NOT NULL DEFAULT 0,
  api_error_count       INTEGER NOT NULL DEFAULT 0,
  no_headway_count      INTEGER NOT NULL DEFAULT 0,
  single_departure_time TEXT,
  created_at            TEXT NOT NULL,
  UNIQUE(route_id, hour_start)
);

CREATE INDEX IF NOT EXISTS idx_hourly_summaries_route_time
  ON hourly_summaries(route_id, hour_start DESC);
CREATE INDEX IF NOT EXISTS idx_hourly_summaries_hour_start
  ON hourly_summaries(hour_start);


-- 2. Dynamic membership tiers & global site settings
CREATE TABLE IF NOT EXISTS tier_configs (
  tier_key            TEXT PRIMARY KEY,
  display_name        TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  is_default          INTEGER NOT NULL DEFAULT 0,
  is_active           INTEGER NOT NULL DEFAULT 1,
  sort_order          INTEGER NOT NULL DEFAULT 0,
  -- JSON array: ["headway_range","avg_headway","sample_count","observation_count","no_eta_count","api_error_count","no_headway_count"]
  visible_columns     TEXT NOT NULL DEFAULT '["headway_range"]',
  allow_csv_export    INTEGER NOT NULL DEFAULT 0,
  allow_14d_overview  INTEGER NOT NULL DEFAULT 0,
  max_lookback_days   INTEGER NOT NULL DEFAULT 14 CHECK (max_lookback_days BETWEEN 1 AND 14),
  -- JSON object: {"mon":5,"tue":5,"wed":5,"thu":5,"fri":5,"sat":5,"sun":5}, null means unlimited
  weekly_limits       TEXT NOT NULL DEFAULT '{"mon":5,"tue":5,"wed":5,"thu":5,"fri":5,"sat":5,"sun":5}',
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tier_configs_single_default
  ON tier_configs(is_default)
  WHERE is_default = 1;

CREATE TABLE IF NOT EXISTS site_settings (
  id                                 INTEGER PRIMARY KEY CHECK (id = 1),
  is_public                          INTEGER NOT NULL DEFAULT 1,
  registration_enabled               INTEGER NOT NULL DEFAULT 1,
  deduplicate_daily_search           INTEGER NOT NULL DEFAULT 1,
  show_popular_routes                INTEGER NOT NULL DEFAULT 1,
  demo_route_id                      TEXT REFERENCES route_directions(route_id) ON DELETE SET NULL,
  demo_visible_columns               TEXT NOT NULL DEFAULT '["headway_range","avg_headway","sample_count"]',
  anomaly_same_ip_accounts_threshold INTEGER NOT NULL DEFAULT 2 CHECK (anomaly_same_ip_accounts_threshold >= 2),
  anomaly_user_ips_daily_threshold   INTEGER NOT NULL DEFAULT 3 CHECK (anomaly_user_ips_daily_threshold >= 2),
  updated_at                         TEXT NOT NULL
);


-- 3. Users, invites, search usage logs, IP/device login logs, sync logs
CREATE TABLE IF NOT EXISTS users (
  id                  TEXT PRIMARY KEY,
  email               TEXT NOT NULL UNIQUE,
  password_hash       TEXT,
  google_sub          TEXT UNIQUE,
  role                TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  tier_key            TEXT NOT NULL REFERENCES tier_configs(tier_key) ON UPDATE CASCADE,
  fallback_tier_key   TEXT REFERENCES tier_configs(tier_key) ON UPDATE CASCADE,
  tier_expires_at     TEXT,
  allow_when_private  INTEGER NOT NULL DEFAULT 0,
  is_active           INTEGER NOT NULL DEFAULT 1,
  created_by          TEXT NOT NULL DEFAULT 'self' CHECK (created_by IN ('self', 'admin')),
  quota_reset_at      TEXT,
  last_login_at       TEXT,
  last_login_ip       TEXT,
  last_login_device   TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_tier_expiry
  ON users(tier_expires_at)
  WHERE tier_expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS invited_emails (
  email               TEXT PRIMARY KEY,
  invite_token        TEXT NOT NULL UNIQUE,
  tier_key            TEXT REFERENCES tier_configs(tier_key) ON UPDATE CASCADE,
  fallback_tier_key   TEXT REFERENCES tier_configs(tier_key) ON UPDATE CASCADE,
  tier_expires_at     TEXT,
  allow_when_private  INTEGER NOT NULL DEFAULT 0,
  invited_at          TEXT NOT NULL,
  notes               TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS search_usage_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date   TEXT NOT NULL, -- HKT YYYY-MM-DD
  route_id     TEXT NOT NULL REFERENCES route_directions(route_id) ON DELETE CASCADE,
  target_date  TEXT NOT NULL, -- 'YYYY-MM-DD' or '14d'
  is_admin     INTEGER NOT NULL DEFAULT 0,
  counted      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_search_usage_user_date
  ON search_usage_logs(user_id, usage_date, created_at);
CREATE INDEX IF NOT EXISTS idx_search_usage_popular
  ON search_usage_logs(usage_date, route_id)
  WHERE is_admin = 0 AND counted = 1;
CREATE INDEX IF NOT EXISTS idx_search_usage_created_at
  ON search_usage_logs(created_at);

CREATE TABLE IF NOT EXISTS login_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  ip_address    TEXT NOT NULL,
  device_label  TEXT NOT NULL DEFAULT 'Unknown',
  device_type   TEXT NOT NULL DEFAULT 'unknown',
  os_name       TEXT NOT NULL DEFAULT 'Unknown',
  browser_name  TEXT NOT NULL DEFAULT 'Unknown',
  user_agent    TEXT NOT NULL DEFAULT '',
  login_method  TEXT NOT NULL DEFAULT 'session',
  created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_logs_ip_time
  ON login_logs(ip_address, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_logs_user_time
  ON login_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_logs_created_at
  ON login_logs(created_at);

CREATE TABLE IF NOT EXISTS ignored_ip_anomalies (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  anomaly_type  TEXT NOT NULL CHECK (anomaly_type IN ('same_ip_multi_account', 'multi_ip_single_account')),
  subject_key   TEXT NOT NULL,
  note          TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  UNIQUE(anomaly_type, subject_key)
);

CREATE TABLE IF NOT EXISTS sync_logs (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  sync_date          TEXT NOT NULL,
  directions_synced  INTEGER NOT NULL DEFAULT 0,
  summaries_synced   INTEGER NOT NULL DEFAULT 0,
  summaries_pruned   INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL CHECK (status IN ('ok', 'error')),
  detail             TEXT,
  duration_ms        INTEGER,
  created_at         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_created_at
  ON sync_logs(created_at DESC);


-- 4. Initial seed data (idempotent)
INSERT OR IGNORE INTO tier_configs (
  tier_key, display_name, description, is_default, is_active, sort_order,
  visible_columns, allow_csv_export, allow_14d_overview, max_lookback_days,
  weekly_limits, created_at, updated_at
) VALUES
(
  'basic',
  '基本版',
  '一般會員預設等級',
  1,
  1,
  1,
  '["headway_range"]',
  0,
  0,
  14,
  '{"mon":5,"tue":5,"wed":5,"thu":5,"fri":5,"sat":5,"sun":5}',
  strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
),
(
  'pro',
  '加強版',
  '開放完整欄位、14天總覽及 CSV 匯出',
  0,
  1,
  2,
  '["headway_range","avg_headway","sample_count","observation_count","no_eta_count","api_error_count","no_headway_count"]',
  1,
  1,
  14,
  '{"mon":null,"tue":null,"wed":null,"thu":null,"fri":null,"sat":null,"sun":null}',
  strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
);

INSERT OR IGNORE INTO site_settings (
  id, is_public, registration_enabled, deduplicate_daily_search, show_popular_routes,
  demo_route_id, demo_visible_columns, anomaly_same_ip_accounts_threshold,
  anomaly_user_ips_daily_threshold, updated_at
) VALUES (
  1, 1, 1, 1, 1,
  NULL, '["headway_range","avg_headway","sample_count"]', 2, 3,
  strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
);
