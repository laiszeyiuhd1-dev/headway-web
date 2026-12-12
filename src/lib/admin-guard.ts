import { NextRequest, NextResponse } from "next/server";
import { getAuthContext, type AuthContext } from "./auth";

export async function requireAdmin(
  req: NextRequest
): Promise<{ ctx: AuthContext; error?: never } | { ctx?: never; error: NextResponse }> {
  const ctx = await getAuthContext(req.headers);
  if (!ctx) {
    return { error: NextResponse.json({ error: "請先登入" }, { status: 401 }) };
  }
  if (ctx.user.role !== "admin") {
    return { error: NextResponse.json({ error: "僅限管理員存取" }, { status: 403 }) };
  }
  return { ctx };
}
