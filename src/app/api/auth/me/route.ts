import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { formatIsoToHkDate } from "@/lib/time";

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req.headers);
    if (!ctx) {
      return NextResponse.json({ authenticated: false }, { status: 200 });
    }
    if (ctx.blockedByPrivateMode) {
      return NextResponse.json({
        authenticated: true,
        blockedByPrivateMode: true,
        email: ctx.user.email,
        role: ctx.user.role,
        user: {
          email: ctx.user.email,
          role: ctx.user.role,
        },
      });
    }

    return NextResponse.json({
      authenticated: true,
      blockedByPrivateMode: false,
      user: {
        id: ctx.user.id,
        email: ctx.user.email,
        role: ctx.user.role,
        tier_key: ctx.user.tier_key,
        tier_name: ctx.tier.display_name,
        tier_expires_date: formatIsoToHkDate(ctx.user.tier_expires_at),
        allow_when_private: ctx.user.allow_when_private,
      },
      permissions: {
        visible_columns: ctx.tier.visible_columns,
        allow_csv_export: ctx.user.role === "admin" ? true : ctx.tier.allow_csv_export,
        allow_14d_overview: ctx.user.role === "admin" ? true : ctx.tier.allow_14d_overview,
        max_lookback_days: ctx.tier.max_lookback_days,
      },
    });
  } catch (err) {
    console.error("GET /api/auth/me error:", err);
    return NextResponse.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
