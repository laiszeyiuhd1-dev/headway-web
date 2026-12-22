import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { queryAll, queryOne } from "@/lib/db";
import { ALL_COLUMNS, filterHourlyRow, type RawHourlyRow } from "@/lib/headway";
import { getSiteSettings } from "@/lib/settings";
import { hkToday, hkYesterday } from "@/lib/time";

export async function GET(req: NextRequest) {
  try {
    const settings = await getSiteSettings();
    const ctx = await getAuthContext(req.headers);
    const canViewPrivate = Boolean(
      ctx && (ctx.user.role === "admin" || ctx.user.allow_when_private)
    );

    const googleEnabled = Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
    );

    if (!settings.is_public && !canViewPrivate) {
      return NextResponse.json({
        is_public: false,
        can_access: false,
        registration_enabled: settings.registration_enabled,
        google_enabled: googleEnabled,
        show_popular_routes: false,
        popular_routes: [],
        demo: null,
      });
    }

    const yesterday = hkYesterday();
    const today = hkToday();

    let popularRoutes: { rank: number; route: string }[] = [];
    if (settings.show_popular_routes) {
      const topRows = await queryAll<{ route: string; hits: number }>(
        `SELECT d.route, COUNT(*) AS hits
         FROM search_usage_logs l
         JOIN route_directions d ON d.route_id = l.route_id
         WHERE l.usage_date = ? AND l.is_admin = 0 AND l.counted = 1
         GROUP BY d.route
         ORDER BY hits DESC, d.route ASC
         LIMIT 3`,
        [today]
      );
      popularRoutes = topRows.map((r, idx) => ({ rank: idx + 1, route: String(r.route) }));
    }

    let demo: {
      date: string;
      route: Record<string, unknown>;
      visible_columns: string[];
      column_labels: Record<string, string>;
      rows: ReturnType<typeof filterHourlyRow>[];
    } | null = null;

    if (settings.demo_route_id) {
      const routeRow = await queryOne<Record<string, unknown>>(
        `SELECT route_id, route, bound, service_type, origin_tc, destination_tc, is_joint
         FROM route_directions WHERE route_id = ?`,
        [settings.demo_route_id]
      );
      if (routeRow) {
        const rawRows = await queryAll<RawHourlyRow>(
          `SELECT hour_start, min_headway, max_headway, avg_headway,
                  sample_count, observation_count, no_eta_count, api_error_count,
                  no_headway_count, single_departure_time, headway_sequence
           FROM hourly_summaries
           WHERE route_id = ? AND substr(hour_start, 1, 10) = ?
           ORDER BY hour_start ASC`,
          [settings.demo_route_id, yesterday]
        );
        demo = {
          date: yesterday,
          route: routeRow,
          visible_columns: settings.demo_visible_columns,
          column_labels: Object.fromEntries(ALL_COLUMNS.map((c) => [c.key, c.label])),
          rows: rawRows.map((r) => filterHourlyRow(r, settings.demo_visible_columns)),
        };
      }
    }

    return NextResponse.json({
      is_public: settings.is_public,
      can_access: true,
      registration_enabled: settings.registration_enabled,
      google_enabled: googleEnabled,
      show_popular_routes: settings.show_popular_routes,
      popular_routes: popularRoutes,
      demo,
    });
  } catch (err) {
    console.error("GET /api/public/home error:", err);
    return NextResponse.json({ error: "載入首頁資料失敗" }, { status: 500 });
  }
}
