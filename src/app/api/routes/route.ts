import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { queryAll } from "@/lib/db";

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req.headers);
    if (!ctx) {
      return NextResponse.json({ error: "請先登入" }, { status: 401 });
    }
    if (ctx.blockedByPrivateMode) {
      return NextResponse.json({ error: "網站目前內部測試中，暫不對外開放" }, { status: 403 });
    }

    const q = (req.nextUrl.searchParams.get("q") || "").trim();
    const like = `%${q}%`;
    const rows = await queryAll<Record<string, unknown>>(
      `SELECT route_id, route, bound, service_type, origin_tc, destination_tc
       FROM route_directions
       WHERE enabled = 1
         AND (route LIKE ? OR origin_tc LIKE ? OR destination_tc LIKE ?)
       ORDER BY route ASC, bound ASC, service_type ASC
       LIMIT 300`,
      [like, like, like]
    );

    return NextResponse.json({ routes: rows });
  } catch (err) {
    console.error("GET /api/routes error:", err);
    return NextResponse.json({ error: "讀取路線失敗" }, { status: 500 });
  }
}
