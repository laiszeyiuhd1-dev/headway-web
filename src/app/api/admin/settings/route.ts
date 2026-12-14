import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { execSql, queryAll, queryOne } from "@/lib/db";
import { sanitizeColumns } from "@/lib/headway";
import { compareBusRoute } from "@/lib/route-sort";
import { getSiteSettings } from "@/lib/settings";
import { hkNowIso } from "@/lib/time";

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const [settings, routes] = await Promise.all([
    getSiteSettings(),
    queryAll<{
      route_id: string;
      route: string;
      bound: string;
      service_type: string;
      origin_tc: string;
      destination_tc: string;
    }>(
      `SELECT route_id, route, bound, service_type, origin_tc, destination_tc
       FROM route_directions WHERE enabled = 1`
    ),
  ]);

  routes.sort(compareBusRoute);
  return NextResponse.json({ settings, routes });
}

export async function PATCH(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const current = await getSiteSettings();

  const isPublic = typeof body.is_public === "boolean" ? body.is_public : current.is_public;
  const regEnabled =
    typeof body.registration_enabled === "boolean"
      ? body.registration_enabled
      : current.registration_enabled;
  const dedup =
    typeof body.deduplicate_daily_search === "boolean"
      ? body.deduplicate_daily_search
      : current.deduplicate_daily_search;
  const showPopular =
    typeof body.show_popular_routes === "boolean"
      ? body.show_popular_routes
      : current.show_popular_routes;

  let demoRouteId = current.demo_route_id;
  if ("demo_route_id" in body) {
    if (!body.demo_route_id) {
      demoRouteId = null;
    } else {
      const candidate = String(body.demo_route_id).trim();
      const exists = await queryOne("SELECT 1 FROM route_directions WHERE route_id = ?", [candidate]);
      if (!exists) {
        return NextResponse.json({ error: "指定的 Demo 路線方向不存在" }, { status: 400 });
      }
      demoRouteId = candidate;
    }
  }

  const demoCols =
    "demo_visible_columns" in body
      ? sanitizeColumns(body.demo_visible_columns)
      : current.demo_visible_columns;

  const sameIpThreshold =
    typeof body.anomaly_same_ip_accounts_threshold === "number"
      ? Math.max(2, Math.floor(body.anomaly_same_ip_accounts_threshold))
      : current.anomaly_same_ip_accounts_threshold;

  const userIpsThreshold =
    typeof body.anomaly_user_ips_daily_threshold === "number"
      ? Math.max(2, Math.floor(body.anomaly_user_ips_daily_threshold))
      : current.anomaly_user_ips_daily_threshold;

  await execSql(
    `UPDATE site_settings
     SET is_public = ?, registration_enabled = ?, deduplicate_daily_search = ?,
         show_popular_routes = ?, demo_route_id = ?, demo_visible_columns = ?,
         anomaly_same_ip_accounts_threshold = ?, anomaly_user_ips_daily_threshold = ?,
         updated_at = ?
     WHERE id = 1`,
    [
      isPublic ? 1 : 0,
      regEnabled ? 1 : 0,
      dedup ? 1 : 0,
      showPopular ? 1 : 0,
      demoRouteId,
      JSON.stringify(demoCols),
      sameIpThreshold,
      userIpsThreshold,
      hkNowIso(),
    ]
  );

  return NextResponse.json({ ok: true, settings: await getSiteSettings() });
}
