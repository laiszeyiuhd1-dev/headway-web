import { ensureSchema, getDb } from "./db";
import { getDefaultTierKey } from "./settings";
import { hkDateDaysAgo, hkNowIso } from "./time";

export async function runDailyMaintenance() {
  await ensureSchema();
  const db = getDb();
  const nowIso = hkNowIso();
  const defaultTier = await getDefaultTierKey();
  const summaryCutoffDate = hkDateDaysAgo(14);
  const logCutoffIso = hkDateDaysAgo(30) + "T00:00:00+08:00";
  const usageLogCutoffIso = hkDateDaysAgo(365) + "T00:00:00+08:00";

  const results = await db.batch(
    [
      {
        sql: `UPDATE users
              SET tier_key = COALESCE(fallback_tier_key, ?, tier_key),
                  fallback_tier_key = NULL,
                  tier_expires_at = NULL,
                  updated_at = ?
              WHERE tier_expires_at IS NOT NULL AND tier_expires_at <= ?`,
        args: [defaultTier, nowIso, nowIso],
      },
      {
        sql: "DELETE FROM hourly_summaries WHERE substr(hour_start, 1, 10) < ?",
        args: [summaryCutoffDate],
      },
      {
        sql: "DELETE FROM search_usage_logs WHERE created_at < ?",
        args: [usageLogCutoffIso],
      },
      {
        sql: "DELETE FROM login_logs WHERE created_at < ?",
        args: [logCutoffIso],
      },
      {
        sql: "DELETE FROM sync_logs WHERE created_at < ?",
        args: [logCutoffIso],
      },
    ],
    "write"
  );

  return {
    expired_tiers_reverted: results[0]?.rowsAffected ?? 0,
    deleted_summaries: results[1]?.rowsAffected ?? 0,
    deleted_usage_logs: results[2]?.rowsAffected ?? 0,
    deleted_login_logs: results[3]?.rowsAffected ?? 0,
    deleted_sync_logs: results[4]?.rowsAffected ?? 0,
  };
}
