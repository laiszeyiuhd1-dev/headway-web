import { NextRequest, NextResponse } from "next/server";
import { attachSessionCookie, createSessionToken, registerMemberWithEmail } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const email = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";
    const inviteToken = typeof body.inviteToken === "string" ? body.inviteToken.trim() : null;

    const res = await registerMemberWithEmail({
      email,
      password,
      inviteToken,
      headers: req.headers,
    });
    if (!res.user) {
      return NextResponse.json({ error: res.error || "註冊失敗" }, { status: res.status || 400 });
    }

    const token = await createSessionToken(res.user.id);
    const out = NextResponse.json({
      ok: true,
      role: res.user.role,
    });
    attachSessionCookie(out, token);
    return out;
  } catch (err) {
    console.error("POST /api/auth/register error:", err);
    return NextResponse.json({ error: "伺服器錯誤，請稍後再試" }, { status: 500 });
  }
}
