import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { queryAll } from "@/lib/db";
import { compareBusRoute } from "@/lib/route-sort";

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req.headers);
    if (!ctx) {
      return NextResponse.json({ error: "請先登入" }, { status: 401 });
    }
    if (ctx.blockedByPrivateMode) {
      return NextResponse.json({ error: "網站目前內部測試中，暫不對外開放" }, { status: 403 });
    }

    const q = (req.nextUrl.searchParams.get("q") || "").trim().toUpperCase();
    const rows = q
      ? await queryAll<{
          route_id: string;
          route: string;
          bound: string;
          service_type: string;
          origin_tc: string;
          destination_tc: string;
          is_joint: number;
        }>(
          `SELECT route_id, route, bound, service_type, origin_tc, destination_tc, is_joint
           FROM route_directions
           WHERE enabled = 1 AND UPPER(route) = ?`,
          [q]
        )
      : await queryAll<{
          route_id: string;
          route: string;
          bound: string;
          service_type: string;
          origin_tc: string;
          destination_tc: string;
          is_joint: number;
        }>(
          `SELECT route_id, route, bound, service_type, origin_tc, destination_tc, is_joint
           FROM route_directions
           WHERE enabled = 1`
        );

    rows.sort(compareBusRoute);
    return NextResponse.json({ routes: rows });
  } catch (err) {
    console.error("GET /api/routes error:", err);
    return NextResponse.json({ error: "讀取路線失敗" }, { status: 500 });
  }
}
