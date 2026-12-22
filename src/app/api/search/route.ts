import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { queryAll, queryOne } from "@/lib/db";
import { ALL_COLUMNS, filterHourlyRow, type RawHourlyRow } from "@/lib/headway";
import { consumeSearchQuota } from "@/lib/quota";
import { hkDateDaysAgo, hkToday, hkYesterday } from "@/lib/time";

export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req.headers);
    if (!ctx) {
      return NextResponse.json({ error: "請先登入" }, { status: 401 });
    }
    if (ctx.blockedByPrivateMode) {
      return NextResponse.json({ error: "網站目前內部測試中，暫不對外開放" }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const routeId = typeof body.route_id === "string" ? body.route_id.trim() : "";
    const targetDate = typeof body.date === "string" && body.date.trim()
      ? body.date.trim()
      : hkYesterday();

    if (!routeId) {
      return NextResponse.json({ error: "請選擇路線方向" }, { status: 400 });
    }

    const quota = await consumeSearchQuota({
      user: ctx.user,
      routeId,
      targetDate,
      forCsv: false,
    });

    if (!quota.allowed) {
      if (quota.reason === "DAILY_LIMIT_REACHED") {
        return NextResponse.json(
          {
            error: "已達今日搜尋上限，請於香港時間明日 00:00 後再試。",
            code: "DAILY_LIMIT_REACHED",
            deduplicate_enabled: ctx.settings.deduplicate_daily_search,
          },
          { status: 429 }
        );
      }
      if (quota.reason === "FEATURE_NOT_ALLOWED") {
        return NextResponse.json(
          { error: "目前方案未開放此功能", code: "FEATURE_NOT_ALLOWED" },
          { status: 403 }
        );
      }
      if (quota.reason === "INVALID_DATE") {
        return NextResponse.json(
          { error: "查詢日期超出可搜尋範圍（最多過去 14 天）", code: "INVALID_DATE" },
          { status: 400 }
        );
      }
      if (quota.reason === "ROUTE_NOT_FOUND") {
        return NextResponse.json(
          { error: "找不到指定路線方向", code: "ROUTE_NOT_FOUND" },
          { status: 404 }
        );
      }
      return NextResponse.json({ error: "無法進行查詢" }, { status: 403 });
    }

    const routeInfo = await queryOne<Record<string, unknown>>(
      `SELECT route_id, route, bound, service_type, origin_tc, destination_tc, is_joint
       FROM route_directions WHERE route_id = ?`,
      [routeId]
    );

    const lookbackDays = quota.tier?.max_lookback_days || 14;
    let rawRows: RawHourlyRow[] = [];
    if (targetDate === "14d") {
      const minDate = hkDateDaysAgo(lookbackDays);
      rawRows = await queryAll<RawHourlyRow>(
        `SELECT hour_start, min_headway, max_headway, avg_headway,
                sample_count, observation_count, no_eta_count, api_error_count,
                no_headway_count, single_departure_time, headway_sequence
         FROM hourly_summaries
         WHERE route_id = ? AND substr(hour_start, 1, 10) >= ?
         ORDER BY hour_start ASC`,
        [routeId, minDate]
      );
    } else {
      rawRows = await queryAll<RawHourlyRow>(
        `SELECT hour_start, min_headway, max_headway, avg_headway,
                sample_count, observation_count, no_eta_count, api_error_count,
                no_headway_count, single_departure_time, headway_sequence
         FROM hourly_summaries
         WHERE route_id = ? AND substr(hour_start, 1, 10) = ?
         ORDER BY hour_start ASC`,
        [routeId, targetDate]
      );
    }

    const visibleColumns =
      ctx.user.role === "admin"
        ? ALL_COLUMNS.map((c) => c.key)
        : quota.tier!.visible_columns;
    const columnLabels = Object.fromEntries(ALL_COLUMNS.map((c) => [c.key, c.label]));

    const rows = rawRows.map((r) => filterHourlyRow(r, visibleColumns));

    let unlockedToday: { route_id: string; route: string; bound: string; service_type: string; is_joint: number; target_date: string }[] = [];
    if (ctx.settings.deduplicate_daily_search && ctx.user.role !== "admin") {
      unlockedToday = await queryAll(
        `SELECT DISTINCT l.route_id, d.route, d.bound, d.service_type, d.is_joint, l.target_date
         FROM search_usage_logs l
         JOIN route_directions d ON d.route_id = l.route_id
         WHERE l.user_id = ? AND l.usage_date = ? AND l.created_at >= ?
         ORDER BY l.created_at DESC
         LIMIT 20`,
        [ctx.user.id, hkToday(), ctx.user.quota_reset_at || ""]
      );
    }

    return NextResponse.json({
      route: routeInfo,
      mode: targetDate === "14d" ? "14d" : "single",
      target_date: targetDate,
      visible_columns: visibleColumns,
      column_labels: columnLabels,
      allow_csv_export: ctx.user.role === "admin" ? true : quota.tier!.allow_csv_export,
      rows,
      unlocked_today: unlockedToday,
    });
  } catch (err) {
    console.error("POST /api/search error:", err);
    return NextResponse.json({ error: "搜尋資料失敗" }, { status: 500 });
  }
}
