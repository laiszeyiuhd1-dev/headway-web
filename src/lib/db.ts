import { createClient, type Client, type InArgs, type Row } from "@libsql/client";
import { hkNowIso } from "./time";

let cachedClient: Client | null = null;
let schemaReadyPromise: Promise<void> | null = null;

export function getDb(): Client {
  if (cachedClient) return cachedClient;
  const url = process.env.TURSO_DATABASE_URL?.trim();
  if (!url) {
    throw new Error("TURSO_DATABASE_URL is not configured");
  }
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  cachedClient = createClient({
    url,
    authToken: authToken || undefined,
  });
  return cachedClient;
}

export function setDbForTest(client: Client | null) {
  cachedClient = client;
  schemaReadyPromise = null;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS route_directions (
    route_id           TEXT PRIMARY KEY,
    route              TEXT NOT NULL,
    bound              TEXT NOT NULL,
    service_type       TEXT NOT NULL,
    origin_tc          TEXT NOT NULL DEFAULT '',
    destination_tc     TEXT NOT NULL DEFAULT '',
    terminal_stop_id   TEXT NOT NULL DEFAULT '',
    terminal_seq       INTEGER NOT NULL DEFAULT 1,
    is_joint           INTEGER NOT NULL DEFAULT 0,
    enabled            INTEGER NOT NULL DEFAULT 1,
    catalog_updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_route_directions_route ON route_directions(route, service_type)`,
  `CREATE INDEX IF NOT EXISTS idx_route_directions_enabled ON route_directions(enabled, route, bound, service_type)`,
  `CREATE TABLE IF NOT EXISTS hourly_summaries (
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
    headway_sequence      TEXT,
    created_at            TEXT NOT NULL,
    UNIQUE(route_id, hour_start)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_summaries_route_time ON hourly_summaries(route_id, hour_start DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_summaries_hour_start ON hourly_summaries(hour_start)`,
  `CREATE TABLE IF NOT EXISTS tier_configs (
    tier_key            TEXT PRIMARY KEY,
    display_name        TEXT NOT NULL,
    description         TEXT NOT NULL DEFAULT '',
    is_default          INTEGER NOT NULL DEFAULT 0,
    is_active           INTEGER NOT NULL DEFAULT 1,
    sort_order          INTEGER NOT NULL DEFAULT 0,
    visible_columns     TEXT NOT NULL DEFAULT '["headway_range"]',
    allow_csv_export    INTEGER NOT NULL DEFAULT 0,
    allow_14d_overview  INTEGER NOT NULL DEFAULT 0,
    max_lookback_days   INTEGER NOT NULL DEFAULT 14 CHECK (max_lookback_days BETWEEN 1 AND 14),
    weekly_limits       TEXT NOT NULL DEFAULT '{"mon":5,"tue":5,"wed":5,"thu":5,"fri":5,"sat":5,"sun":5}',
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_tier_configs_single_default ON tier_configs(is_default) WHERE is_default = 1`,
  `CREATE TABLE IF NOT EXISTS site_settings (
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
  )`,
  `CREATE TABLE IF NOT EXISTS users (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_tier_expiry ON users(tier_expires_at) WHERE tier_expires_at IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS invited_emails (
    email               TEXT PRIMARY KEY,
    invite_token        TEXT NOT NULL UNIQUE,
    tier_key            TEXT REFERENCES tier_configs(tier_key) ON UPDATE CASCADE,
    fallback_tier_key   TEXT REFERENCES tier_configs(tier_key) ON UPDATE CASCADE,
    tier_expires_at     TEXT,
    allow_when_private  INTEGER NOT NULL DEFAULT 0,
    invited_at          TEXT NOT NULL,
    notes               TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS search_usage_logs (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    usage_date   TEXT NOT NULL,
    route_id     TEXT NOT NULL REFERENCES route_directions(route_id) ON DELETE CASCADE,
    target_date  TEXT NOT NULL,
    is_admin     INTEGER NOT NULL DEFAULT 0,
    counted      INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_search_usage_user_date ON search_usage_logs(user_id, usage_date, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_search_usage_popular ON search_usage_logs(usage_date, route_id) WHERE is_admin = 0 AND counted = 1`,
  `CREATE INDEX IF NOT EXISTS idx_search_usage_created_at ON search_usage_logs(created_at)`,
  `CREATE TABLE IF NOT EXISTS search_usage_daily_stats (
    usage_date      TEXT PRIMARY KEY,
    member_searches INTEGER NOT NULL DEFAULT 0,
    admin_searches  INTEGER NOT NULL DEFAULT 0,
    total_searches  INTEGER NOT NULL DEFAULT 0,
    updated_at      TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS login_logs (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_logs_ip_time ON login_logs(ip_address, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_login_logs_user_time ON login_logs(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_login_logs_created_at ON login_logs(created_at)`,
  `CREATE TABLE IF NOT EXISTS ignored_ip_anomalies (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    anomaly_type  TEXT NOT NULL CHECK (anomaly_type IN ('same_ip_multi_account', 'multi_ip_single_account')),
    subject_key   TEXT NOT NULL,
    note          TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    UNIQUE(anomaly_type, subject_key)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_logs (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_date          TEXT NOT NULL,
    directions_synced  INTEGER NOT NULL DEFAULT 0,
    summaries_synced   INTEGER NOT NULL DEFAULT 0,
    summaries_pruned   INTEGER NOT NULL DEFAULT 0,
    status             TEXT NOT NULL CHECK (status IN ('ok', 'error')),
    detail             TEXT,
    duration_ms        INTEGER,
    created_at         TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sync_logs_created_at ON sync_logs(created_at DESC)`,
];

export async function ensureSchema(): Promise<void> {
  if (schemaReadyPromise) return schemaReadyPromise;
  schemaReadyPromise = (async () => {
    const db = getDb();
    await db.batch(
      SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
      "write"
    );
    const routeColInfo = await db.execute("PRAGMA table_info(route_directions)");
    const hasIsJoint = routeColInfo.rows.some((r) => String(r.name) === "is_joint");
    if (!hasIsJoint) {
      try {
        await db.execute("ALTER TABLE route_directions ADD COLUMN is_joint INTEGER NOT NULL DEFAULT 0");
      } catch {
        // ignore if already added concurrently
      }
    }
    const colInfo = await db.execute("PRAGMA table_info(hourly_summaries)");
    const hasSingleDep = colInfo.rows.some((r) => String(r.name) === "single_departure_time");
    if (!hasSingleDep) {
      try {
        await db.execute("ALTER TABLE hourly_summaries ADD COLUMN single_departure_time TEXT");
      } catch {
        // ignore if already added concurrently
      }
    }
    const hasHeadwaySeq = colInfo.rows.some((r) => String(r.name) === "headway_sequence");
    if (!hasHeadwaySeq) {
      try {
        await db.execute("ALTER TABLE hourly_summaries ADD COLUMN headway_sequence TEXT");
      } catch {
        // ignore if already added concurrently
      }
    }
    const now = hkNowIso();
    const dailyStatsExists = await db.execute("SELECT 1 FROM search_usage_daily_stats LIMIT 1");
    if (dailyStatsExists.rows.length === 0) {
      await db.execute({
        sql: `INSERT OR IGNORE INTO search_usage_daily_stats (
                usage_date, member_searches, admin_searches, total_searches, updated_at
              )
              SELECT
                usage_date,
                COALESCE(SUM(CASE WHEN is_admin = 0 AND counted = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN is_admin = 1 THEN 1 ELSE 0 END), 0),
                COUNT(*),
                ?
              FROM search_usage_logs
              GROUP BY usage_date`,
        args: [now],
      });
    }
    const tierExists = await db.execute("SELECT 1 FROM tier_configs LIMIT 1");
    if (tierExists.rows.length === 0) {
      await db.batch(
        [
          {
            sql: `INSERT OR IGNORE INTO tier_configs (
              tier_key, display_name, description, is_default, is_active, sort_order,
              visible_columns, allow_csv_export, allow_14d_overview, max_lookback_days,
              weekly_limits, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              "basic",
              "基本版",
              "一般會員預設等級",
              1,
              1,
              1,
              JSON.stringify(["headway_range"]),
              0,
              0,
              14,
              JSON.stringify({ mon: 5, tue: 5, wed: 5, thu: 5, fri: 5, sat: 5, sun: 5 }),
              now,
              now,
            ],
          },
          {
            sql: `INSERT OR IGNORE INTO tier_configs (
              tier_key, display_name, description, is_default, is_active, sort_order,
              visible_columns, allow_csv_export, allow_14d_overview, max_lookback_days,
              weekly_limits, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              "pro",
              "加強版",
              "開放完整欄位、14天總覽及 CSV 匯出",
              0,
              1,
              2,
              JSON.stringify([
                "headway_range",
                "avg_headway",
                "headway_sequence_range",
                "headway_sequence",
                "sample_count",
                "observation_count",
                "no_eta_count",
                "api_error_count",
                "no_headway_count",
              ]),
              1,
              1,
              14,
              JSON.stringify({ mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null }),
              now,
              now,
            ],
          },
        ],
        "write"
      );
    }
    await db.execute({
      sql: `INSERT OR IGNORE INTO site_settings (
        id, is_public, registration_enabled, deduplicate_daily_search, show_popular_routes,
        demo_route_id, demo_visible_columns, anomaly_same_ip_accounts_threshold,
        anomaly_user_ips_daily_threshold, updated_at
      ) VALUES (1, 1, 1, 1, 1, NULL, ?, 2, 3, ?)`,
      args: [JSON.stringify(["headway_range", "avg_headway", "sample_count"]), now],
    });
  })().catch((err) => {
    schemaReadyPromise = null;
    throw err;
  });
  return schemaReadyPromise;
}

export async function queryAll<T = Row>(sql: string, args: InArgs = []): Promise<T[]> {
  await ensureSchema();
  const res = await getDb().execute({ sql, args });
  return res.rows as unknown as T[];
}

export async function queryOne<T = Row>(sql: string, args: InArgs = []): Promise<T | null> {
  const rows = await queryAll<T>(sql, args);
  return rows[0] ?? null;
}

export async function execSql(sql: string, args: InArgs = []) {
  await ensureSchema();
  return getDb().execute({ sql, args });
}
