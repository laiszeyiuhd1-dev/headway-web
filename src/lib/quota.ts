import type { Transaction } from "@libsql/client";
import { resolveExpiredTier, type UserRecord } from "./auth";
import { ensureSchema, getDb } from "./db";
import { getDefaultTierKey, getSiteSettings, getTierConfig, type TierConfig } from "./settings";
import { hkNowIso, hkToday, hkWeekdayKey, isWithinLookback } from "./time";

async function recordSearchUsage(
  tx: Transaction,
  params: {
    userId: string;
    usageDate: string;
    routeId: string;
    targetDate: string;
    isAdmin: boolean;
    nowIso: string;
  }
) {
  const isAdminInt = params.isAdmin ? 1 : 0;
  const countedInt = params.isAdmin ? 0 : 1;
  await tx.execute({
    sql: `INSERT INTO search_usage_logs (user_id, usage_date, route_id, target_date, is_admin, counted, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [params.userId, params.usageDate, params.routeId, params.targetDate, isAdminInt, countedInt, params.nowIso],
  });
  await tx.execute({
    sql: `INSERT INTO search_usage_daily_stats (usage_date, member_searches, admin_searches, total_searches, updated_at)
          VALUES (?, ?, ?, 1, ?)
          ON CONFLICT(usage_date) DO UPDATE SET
            member_searches = member_searches + excluded.member_searches,
            admin_searches = admin_searches + excluded.admin_searches,
            total_searches = total_searches + 1,
            updated_at = excluded.updated_at`,
    args: [params.usageDate, countedInt, isAdminInt, params.nowIso],
  });
}

export type QuotaFailureReason =
  | "ACCOUNT_DISABLED"
  | "SITE_PRIVATE"
  | "ROUTE_NOT_FOUND"
  | "INVALID_DATE"
  | "FEATURE_NOT_ALLOWED"
  | "DAILY_LIMIT_REACHED";

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: QuotaFailureReason;
  deduplicated?: boolean;
  tier?: TierConfig;
}

export async function consumeSearchQuota(params: {
  user: UserRecord;
  routeId: string;
  targetDate: string; // 'YYYY-MM-DD' or '14d'
  forCsv?: boolean;
}): Promise<QuotaCheckResult> {
  await ensureSchema();
  const user = await resolveExpiredTier(params.user);
  if (!user.is_active) {
    return { allowed: false, reason: "ACCOUNT_DISABLED" };
  }

  const settings = await getSiteSettings();
  if (!settings.is_public && user.role !== "admin" && !user.allow_when_private) {
    return { allowed: false, reason: "SITE_PRIVATE" };
  }

  const defaultTier = await getDefaultTierKey();
  const tier = (await getTierConfig(user.tier_key)) || (await getTierConfig(defaultTier));
  if (!tier) {
    return { allowed: false, reason: "FEATURE_NOT_ALLOWED" };
  }

  if (params.targetDate === "14d") {
    if (user.role !== "admin" && !tier.allow_14d_overview) {
      return { allowed: false, reason: "FEATURE_NOT_ALLOWED" };
    }
  } else if (!isWithinLookback(params.targetDate, tier.max_lookback_days)) {
    return { allowed: false, reason: "INVALID_DATE" };
  }

  if (params.forCsv && user.role !== "admin" && !tier.allow_csv_export) {
    return { allowed: false, reason: "FEATURE_NOT_ALLOWED" };
  }

  const db = getDb();
  const todayHk = hkToday();
  const weekday = hkWeekdayKey();
  const nowIso = hkNowIso();

  const tx = await db.transaction("write");
  try {
    const routeCheck = await tx.execute({
      sql: "SELECT 1 FROM route_directions WHERE route_id = ? LIMIT 1",
      args: [params.routeId],
    });
    if (routeCheck.rows.length === 0) {
      await tx.rollback();
      return { allowed: false, reason: "ROUTE_NOT_FOUND" };
    }

    // Admins bypass quota deduction; still log non-CSV queries for audit.
    if (user.role === "admin") {
      if (!params.forCsv) {
        await recordSearchUsage(tx, {
          userId: user.id,
          usageDate: todayHk,
          routeId: params.routeId,
          targetDate: params.targetDate,
          isAdmin: true,
          nowIso,
        });
      }
      await tx.commit();
      return { allowed: true, deduplicated: false, tier };
    }

    const resetFloor = user.quota_reset_at || "";
    const unlockedRes = await tx.execute({
      sql: `SELECT 1 FROM search_usage_logs
            WHERE user_id = ?
              AND usage_date = ?
              AND route_id = ?
              AND created_at >= ?
              AND (target_date = ? OR target_date = '14d')
            LIMIT 1`,
      args: [user.id, todayHk, params.routeId, resetFloor, params.targetDate],
    });
    const alreadyUnlocked = unlockedRes.rows.length > 0;

    // CSV export of an already-unlocked (route_id, target_date) today does not deduct again.
    if (params.forCsv && alreadyUnlocked) {
      await tx.commit();
      return { allowed: true, deduplicated: true, tier };
    }

    // Daily deduplication for normal searches when enabled.
    if (!params.forCsv && settings.deduplicate_daily_search && alreadyUnlocked) {
      await tx.commit();
      return { allowed: true, deduplicated: true, tier };
    }

    const dailyLimit = tier.weekly_limits[weekday];
    if (dailyLimit !== null && dailyLimit !== undefined) {
      const usedRes = await tx.execute({
        sql: `SELECT COUNT(*) AS cnt FROM search_usage_logs
              WHERE user_id = ?
                AND usage_date = ?
                AND counted = 1
                AND created_at >= ?`,
        args: [user.id, todayHk, resetFloor],
      });
      const usedToday = Number(usedRes.rows[0]?.cnt ?? 0);
      if (usedToday >= dailyLimit) {
        await tx.rollback();
        // Intentionally omit numeric limit/used values from member responses.
        return { allowed: false, reason: "DAILY_LIMIT_REACHED" };
      }
    }

    await recordSearchUsage(tx, {
      userId: user.id,
      usageDate: todayHk,
      routeId: params.routeId,
      targetDate: params.targetDate,
      isAdmin: false,
      nowIso,
    });

    await tx.commit();
    return { allowed: true, deduplicated: false, tier };
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}
