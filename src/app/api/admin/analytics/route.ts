import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { queryAll } from "@/lib/db";
import { getSearchVolumeStats } from "@/lib/search-stats";
import { hkDateDaysAgo, hkDateDaysAhead, hkNowIso, hkToday } from "@/lib/time";

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const days = Math.min(30, Math.max(1, Number(req.nextUrl.searchParams.get("days") || 7)));
  const today = hkToday();
  const sinceDate = hkDateDaysAgo(days - 1, today);
  const soonIso = hkDateDaysAhead(3, today) + "T23:59:59+08:00";
  const nowIso = hkNowIso();

  const [
    topRoutes,
    topDirections,
    activeUsers,
    dailyTrend,
    tierBreakdown,
    expiringSoon,
    recentSyncs,
    searchVolume,
  ] = await Promise.all([
    queryAll(
      `SELECT d.route, COUNT(*) AS searches, COUNT(DISTINCT l.user_id) AS unique_users
       FROM search_usage_logs l
       JOIN route_directions d ON d.route_id = l.route_id
       WHERE l.usage_date >= ? AND l.is_admin = 0 AND l.counted = 1
       GROUP BY d.route
       ORDER BY searches DESC, d.route ASC
       LIMIT 15`,
      [sinceDate]
    ),
    queryAll(
      `SELECT l.route_id, d.route, d.bound, d.service_type, d.origin_tc, d.destination_tc,
              COUNT(*) AS searches, COUNT(DISTINCT l.user_id) AS unique_users
       FROM search_usage_logs l
       JOIN route_directions d ON d.route_id = l.route_id
       WHERE l.usage_date >= ? AND l.is_admin = 0 AND l.counted = 1
       GROUP BY l.route_id
       ORDER BY searches DESC
       LIMIT 15`,
      [sinceDate]
    ),
    queryAll(
      `SELECT u.id, u.email, u.tier_key, t.display_name AS tier_name, u.last_login_at,
              u.last_login_ip, u.last_login_device,
              COUNT(l.id) AS searches
       FROM users u
       LEFT JOIN tier_configs t ON t.tier_key = u.tier_key
       LEFT JOIN search_usage_logs l
         ON l.user_id = u.id AND l.usage_date >= ? AND l.counted = 1
       WHERE u.role = 'member'
       GROUP BY u.id
       ORDER BY searches DESC, u.last_login_at DESC
       LIMIT 20`,
      [sinceDate]
    ),
    queryAll(
      `SELECT usage_date, COUNT(*) AS searches, COUNT(DISTINCT user_id) AS active_users
       FROM search_usage_logs
       WHERE usage_date >= ? AND is_admin = 0 AND counted = 1
       GROUP BY usage_date
       ORDER BY usage_date DESC`,
      [hkDateDaysAgo(13, today)]
    ),
    queryAll(
      `SELECT u.tier_key, COALESCE(t.display_name, u.tier_key) AS tier_name, COUNT(*) AS member_count
       FROM users u
       LEFT JOIN tier_configs t ON t.tier_key = u.tier_key
       GROUP BY u.tier_key`
    ),
    queryAll(
      `SELECT id, email, tier_key, fallback_tier_key, tier_expires_at
       FROM users
       WHERE tier_expires_at IS NOT NULL AND tier_expires_at > ? AND tier_expires_at <= ?
       ORDER BY tier_expires_at ASC`,
      [nowIso, soonIso]
    ),
    queryAll(
      `SELECT id, sync_date, directions_synced, summaries_synced, summaries_pruned, status, detail, duration_ms, created_at
       FROM sync_logs
       ORDER BY id DESC
       LIMIT 14`
    ),
    getSearchVolumeStats(today),
  ]);

  return NextResponse.json({
    days,
    today,
    search_volume: searchVolume,
    top_routes: topRoutes,
    top_directions: topDirections,
    active_users: activeUsers,
    daily_trend: dailyTrend,
    tier_breakdown: tierBreakdown,
    expiring_soon: expiringSoon,
    recent_syncs: recentSyncs,
  });
}
