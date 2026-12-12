import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { runDailyMaintenance } from "@/lib/maintenance";

export async function POST(req: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET?.trim();
    const headerSecret = req.headers.get("x-cron-secret")?.trim() ||
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();

    let authorized = Boolean(cronSecret && headerSecret && cronSecret === headerSecret);
    if (!authorized) {
      const ctx = await getAuthContext(req.headers);
      authorized = Boolean(ctx && ctx.user.role === "admin");
    }
    if (!authorized) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const result = await runDailyMaintenance();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("POST /api/cron/daily error:", err);
    return NextResponse.json({ error: "維護工作執行失敗" }, { status: 500 });
  }
}
