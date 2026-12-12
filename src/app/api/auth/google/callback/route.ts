import { NextRequest, NextResponse } from "next/server";
import { attachSessionCookie, createSessionToken, loginOrRegisterGoogle } from "@/lib/auth";

function getBaseUrl(req: NextRequest): string {
  const configured = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || "https";
  if (host) return `${proto}://${host}`;
  return req.nextUrl.origin;
}

function redirectError(req: NextRequest, message: string) {
  const url = new URL("/login", getBaseUrl(req));
  url.searchParams.set("error", message);
  const res = NextResponse.redirect(url);
  res.cookies.delete("kmb_oauth_nonce");
  return res;
}

export async function GET(req: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return redirectError(req, "Google 登入尚未設定");
  }

  const errParam = req.nextUrl.searchParams.get("error");
  if (errParam) {
    return redirectError(req, "Google 授權已取消或失敗");
  }

  const code = req.nextUrl.searchParams.get("code");
  const stateRaw = req.nextUrl.searchParams.get("state");
  const cookieNonce = req.cookies.get("kmb_oauth_nonce")?.value;

  if (!code || !stateRaw || !cookieNonce) {
    return redirectError(req, "登入驗證已逾時，請重試");
  }

  let parsedState: { nonce?: string; inviteToken?: string } = {};
  try {
    parsedState = JSON.parse(Buffer.from(stateRaw, "base64url").toString("utf8"));
  } catch {
    return redirectError(req, "無效的登入狀態");
  }
  if (!parsedState.nonce || parsedState.nonce !== cookieNonce) {
    return redirectError(req, "登入狀態驗證失敗，請重試");
  }

  const baseUrl = getBaseUrl(req);
  const redirectUri = `${baseUrl}/api/auth/google/callback`;

  try {
    const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenResp.ok) {
      return redirectError(req, "Google 驗證失敗，請稍後再試");
    }

    const tokenJson = (await tokenResp.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return redirectError(req, "無法取得 Google 授權憑證");
    }

    const profileResp = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (!profileResp.ok) {
      return redirectError(req, "無法讀取 Google 帳號資訊");
    }

    const profile = (await profileResp.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
    };

    if (!profile.sub || !profile.email) {
      return redirectError(req, "無法取得 Google 電郵地址");
    }

    const authRes = await loginOrRegisterGoogle({
      sub: profile.sub,
      email: profile.email,
      emailVerified: Boolean(profile.email_verified),
      inviteToken: parsedState.inviteToken || null,
      headers: req.headers,
    });

    if (!authRes.user) {
      return redirectError(req, authRes.error || "登入失敗");
    }

    const sessionToken = await createSessionToken(authRes.user.id);
    const dest = authRes.user.role === "admin" ? "/admin" : "/dashboard";
    const res = NextResponse.redirect(new URL(dest, baseUrl));
    res.cookies.delete("kmb_oauth_nonce");
    attachSessionCookie(res, sessionToken);
    return res;
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    return redirectError(req, "Google 登入發生錯誤，請重試");
  }
}
