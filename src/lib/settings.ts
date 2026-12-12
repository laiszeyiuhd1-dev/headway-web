import { queryAll, queryOne } from "./db";
import { sanitizeColumns, type ColumnKey } from "./headway";

export interface SiteSettings {
  is_public: boolean;
  registration_enabled: boolean;
  deduplicate_daily_search: boolean;
  show_popular_routes: boolean;
  demo_route_id: string | null;
  demo_visible_columns: ColumnKey[];
  anomaly_same_ip_accounts_threshold: number;
  anomaly_user_ips_daily_threshold: number;
  updated_at: string;
}

export type WeekdayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type WeeklyLimits = Record<WeekdayKey, number | null>;

export interface TierConfig {
  tier_key: string;
  display_name: string;
  description: string;
  is_default: boolean;
  is_active: boolean;
  sort_order: number;
  visible_columns: ColumnKey[];
  allow_csv_export: boolean;
  allow_14d_overview: boolean;
  max_lookback_days: number;
  weekly_limits: WeeklyLimits;
  created_at: string;
  updated_at: string;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function normalizeWeeklyLimits(raw: unknown): WeeklyLimits {
  const keys: WeekdayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const obj = (typeof raw === "string" ? parseJsonSafe<Record<string, unknown>>(raw, {}) : raw) as Record<
    string,
    unknown
  >;
  const out = {} as WeeklyLimits;
  for (const k of keys) {
    const val = obj?.[k];
    if (val === null || val === undefined || val === "") {
      out[k] = null;
    } else {
      const n = Number(val);
      out[k] = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 5;
    }
  }
  return out;
}

export async function getSiteSettings(): Promise<SiteSettings> {
  const row = await queryOne<Record<string, unknown>>("SELECT * FROM site_settings WHERE id = 1");
  if (!row) {
    return {
      is_public: true,
      registration_enabled: true,
      deduplicate_daily_search: true,
      show_popular_routes: true,
      demo_route_id: null,
      demo_visible_columns: ["headway_range", "avg_headway", "sample_count"],
      anomaly_same_ip_accounts_threshold: 2,
      anomaly_user_ips_daily_threshold: 3,
      updated_at: "",
    };
  }
  return {
    is_public: Boolean(Number(row.is_public)),
    registration_enabled: Boolean(Number(row.registration_enabled)),
    deduplicate_daily_search: Boolean(Number(row.deduplicate_daily_search)),
    show_popular_routes: Boolean(Number(row.show_popular_routes)),
    demo_route_id: row.demo_route_id ? String(row.demo_route_id) : null,
    demo_visible_columns: sanitizeColumns(parseJsonSafe(row.demo_visible_columns, [])),
    anomaly_same_ip_accounts_threshold: Number(row.anomaly_same_ip_accounts_threshold || 2),
    anomaly_user_ips_daily_threshold: Number(row.anomaly_user_ips_daily_threshold || 3),
    updated_at: String(row.updated_at || ""),
  };
}

function mapTierRow(row: Record<string, unknown>): TierConfig {
  return {
    tier_key: String(row.tier_key),
    display_name: String(row.display_name),
    description: String(row.description || ""),
    is_default: Boolean(Number(row.is_default)),
    is_active: Boolean(Number(row.is_active)),
    sort_order: Number(row.sort_order || 0),
    visible_columns: sanitizeColumns(parseJsonSafe(row.visible_columns, [])),
    allow_csv_export: Boolean(Number(row.allow_csv_export)),
    allow_14d_overview: Boolean(Number(row.allow_14d_overview)),
    max_lookback_days: Math.min(14, Math.max(1, Number(row.max_lookback_days || 14))),
    weekly_limits: normalizeWeeklyLimits(row.weekly_limits),
    created_at: String(row.created_at || ""),
    updated_at: String(row.updated_at || ""),
  };
}

export async function getTierConfig(tierKey: string): Promise<TierConfig | null> {
  const row = await queryOne<Record<string, unknown>>(
    "SELECT * FROM tier_configs WHERE tier_key = ?",
    [tierKey]
  );
  return row ? mapTierRow(row) : null;
}

export async function getAllTiers(): Promise<TierConfig[]> {
  const rows = await queryAll<Record<string, unknown>>(
    "SELECT * FROM tier_configs ORDER BY sort_order ASC, tier_key ASC"
  );
  return rows.map(mapTierRow);
}

export async function getDefaultTierKey(): Promise<string> {
  const def = await queryOne<{ tier_key: string }>(
    "SELECT tier_key FROM tier_configs WHERE is_default = 1 LIMIT 1"
  );
  if (def?.tier_key) return def.tier_key;
  const first = await queryOne<{ tier_key: string }>(
    "SELECT tier_key FROM tier_configs WHERE is_active = 1 ORDER BY sort_order ASC, tier_key ASC LIMIT 1"
  );
  return first?.tier_key || "basic";
}
