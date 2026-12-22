import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { queryAll, queryOne } from "@/lib/db";
import { ALL_COLUMNS, buildHourlyCsv, filterHourlyRow, type RawHourlyRow } from "@/lib/headway";
import { consumeSearchQuota } from "@/lib/quota";
import { hkDateDaysAgo, hkYesterday } from "@/lib/time";

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req.headers);
    if (!ctx) {
      return NextResponse.json({ error: "請先登入" }, { status: 401 });
    }
    if (ctx.blockedByPrivateMode) {
      return NextResponse.json({ error: "網站目前內部測試中，暫不對外開放" }, { status: 403 });
    }

    const routeId = (req.nextUrl.searchParams.get("route_id") || "").trim();
    const targetDate = (req.nextUrl.searchParams.get("date") || hkYesterday()).trim();

    if (!routeId) {
      return NextResponse.json({ error: "請指定路線方向" }, { status: 400 });
    }

    const quota = await consumeSearchQuota({
      user: ctx.user,
      routeId,
      targetDate,
      forCsv: true,
    });

    if (!quota.allowed) {
      if (quota.reason === "DAILY_LIMIT_REACHED") {
        return NextResponse.json(
          { error: "已達今日搜尋上限，無法匯出未查詢過的新路線資料。", code: "DAILY_LIMIT_REACHED" },
          { status: 429 }
        );
      }
      return NextResponse.json({ error: "目前方案未開放匯出 CSV 或無權存取" }, { status: 403 });
    }

    const routeInfo = await queryOne<{
      route: string;
      bound: string;
      service_type: string;
      origin_tc: string;
      destination_tc: string;
    }>(
      "SELECT route, bound, service_type, origin_tc, destination_tc FROM route_directions WHERE route_id = ?",
      [routeId]
    );
    if (!routeInfo) {
      return NextResponse.json({ error: "找不到指定路線" }, { status: 404 });
    }

    const lookbackDays = quota.tier?.max_lookback_days || 14;
    const rawRows =
      targetDate === "14d"
        ? await queryAll<RawHourlyRow>(
            `SELECT hour_start, min_headway, max_headway, avg_headway,
                    sample_count, observation_count, no_eta_count, api_error_count,
                    no_headway_count, single_departure_time, headway_sequence
             FROM hourly_summaries
             WHERE route_id = ? AND substr(hour_start, 1, 10) >= ?
             ORDER BY hour_start ASC`,
            [routeId, hkDateDaysAgo(lookbackDays)]
          )
        : await queryAll<RawHourlyRow>(
            `SELECT hour_start, min_headway, max_headway, avg_headway,
                    sample_count, observation_count, no_eta_count, api_error_count,
                    no_headway_count, single_departure_time, headway_sequence
             FROM hourly_summaries
             WHERE route_id = ? AND substr(hour_start, 1, 10) = ?
             ORDER BY hour_start ASC`,
            [routeId, targetDate]
          );

    const visibleColumns =
      ctx.user.role === "admin"
        ? ALL_COLUMNS.map((c) => c.key)
        : quota.tier!.visible_columns;

    const filtered = rawRows.map((r) => filterHourlyRow(r, visibleColumns));
    const csvContent = buildHourlyCsv(filtered, visibleColumns, routeInfo);
    const filename = `bus_${routeInfo.route}_${routeInfo.bound}_${routeInfo.service_type}_${targetDate}.csv`;

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    console.error("GET /api/export error:", err);
    return NextResponse.json({ error: "匯出 CSV 失敗" }, { status: 500 });
  }
}
