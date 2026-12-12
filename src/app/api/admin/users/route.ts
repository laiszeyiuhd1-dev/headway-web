import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { getUserByEmail, getUserById, hashPassword } from "@/lib/auth";
import { execSql, queryAll, queryOne } from "@/lib/db";
import { getAllTiers, getDefaultTierKey } from "@/lib/settings";
import { hkAddDaysToExpiry, hkDateDaysAhead, hkEndOfDayIso, hkNowIso, hkToday, hkWeekdayKey, isValidIsoDate } from "@/lib/time";

function getBaseUrl(req: NextRequest): string {
  const configured = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || "https";
  if (host) return `${proto}://${host}`;
  return req.nextUrl.origin;
}

async function sendInviteEmailIfConfigured(email: string, inviteUrl: string) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.MAIL_FROM?.trim() || "KMB Headway Monitor <noreply@example.com>";
  if (!apiKey) return { sent: false, reason: "RESEND_API_KEY not configured" };

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "KMB 班次監察系統註冊邀請",
        html: `<p>您好，管理員已為您建立 KMB 班次監察系統的註冊邀請。</p><p>請點擊以下連結完成註冊（或使用相同電郵透過 Google 登入）：</p><p><a href="${inviteUrl}">${inviteUrl}</a></p>`,
      }),
    });
    return { sent: resp.ok, status: resp.status };
  } catch (err) {
    return { sent: false, reason: String(err) };
  }
}

function computeExpiryIso(body: Record<string, unknown>): { expiresAt: string | null; error?: string } {
  const mode = String(body.expiry_mode || "permanent");
  if (mode === "permanent" || !mode) {
    return { expiresAt: null };
  }
  if (mode === "days") {
    const days = Math.floor(Number(body.expiry_days || 0));
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      return { expiresAt: null, error: "有效天數必須介乎 1 至 3650 日" };
    }
    return { expiresAt: hkEndOfDayIso(hkDateDaysAhead(days, hkToday())) };
  }
  if (mode === "date") {
    const dateStr = String(body.expiry_date || "").trim();
    if (!isValidIsoDate(dateStr)) {
      return { expiresAt: null, error: "請選擇有效的到期日期（YYYY-MM-DD）" };
    }
    return { expiresAt: hkEndOfDayIso(dateStr) };
  }
  return { expiresAt: null };
}

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const nowIso = hkNowIso();
  const defaultTier = await getDefaultTierKey();
  // Sweep overdue expirations so Admin always views accurate current tiers.
  await execSql(
    `UPDATE users
     SET tier_key = COALESCE(fallback_tier_key, ?, tier_key),
         fallback_tier_key = NULL,
         tier_expires_at = NULL,
         updated_at = ?
     WHERE tier_expires_at IS NOT NULL AND tier_expires_at <= ?`,
    [defaultTier, nowIso, nowIso]
  );

  const today = hkToday();
  const weekday = hkWeekdayKey();
  const tiers = await getAllTiers();
  const tierMap = new Map(tiers.map((t) => [t.tier_key, t]));

  const users = await queryAll<Record<string, unknown>>(
    `SELECT u.id, u.email, u.role, u.tier_key, u.fallback_tier_key, u.tier_expires_at,
            u.allow_when_private, u.is_active, u.created_by, u.quota_reset_at,
            u.last_login_at, u.last_login_ip, u.last_login_device, u.created_at,
            (
              SELECT COUNT(*)
              FROM search_usage_logs l
              WHERE l.user_id = u.id
                AND l.usage_date = ?
                AND l.counted = 1
                AND l.created_at >= COALESCE(u.quota_reset_at, '')
            ) AS used_today
     FROM users u
     ORDER BY u.created_at DESC`,
    [today]
  );

  const enrichedUsers = users.map((u) => {
    const t = tierMap.get(String(u.tier_key));
    return {
      ...u,
      allow_when_private: Boolean(Number(u.allow_when_private)),
      is_active: Boolean(Number(u.is_active)),
      used_today: Number(u.used_today || 0),
      daily_limit_today: u.role === "admin" ? null : (t ? t.weekly_limits[weekday] : null),
      tier_name: t?.display_name || String(u.tier_key),
    };
  });

  const invites = await queryAll<Record<string, unknown>>(
    "SELECT * FROM invited_emails ORDER BY invited_at DESC"
  );

  return NextResponse.json({
    users: enrichedUsers,
    invites: invites.map((i) => ({
      ...i,
      allow_when_private: Boolean(Number(i.allow_when_private)),
      invite_url: `${getBaseUrl(req)}/register?invite=${encodeURIComponent(String(i.invite_token))}`,
    })),
    tiers,
  });
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const mode = String(body.mode || "create");
  const email = String(body.email || "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "請輸入有效的電郵地址" }, { status: 400 });
  }

  const existing = await getUserByEmail(email);
  if (existing) {
    return NextResponse.json({ error: "此電郵已是會員" }, { status: 409 });
  }

  const defaultTier = await getDefaultTierKey();
  const tierKey = String(body.tier_key || defaultTier).trim();
  const tierExists = await queryOne("SELECT 1 FROM tier_configs WHERE tier_key = ?", [tierKey]);
  if (!tierExists) {
    return NextResponse.json({ error: "指定的 Tier 不存在" }, { status: 400 });
  }

  const expiry = computeExpiryIso(body);
  if (expiry.error) {
    return NextResponse.json({ error: expiry.error }, { status: 400 });
  }
  const fallbackTierKey = expiry.expiresAt ? defaultTier : null;
  const allowWhenPrivate = body.allow_when_private ? 1 : 0;
  const now = hkNowIso();

  if (mode === "invite") {
    const token = crypto.randomBytes(20).toString("hex");
    await execSql(
      `INSERT INTO invited_emails (email, invite_token, tier_key, fallback_tier_key, tier_expires_at, allow_when_private, invited_at, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET
         invite_token = excluded.invite_token,
         tier_key = excluded.tier_key,
         fallback_tier_key = excluded.fallback_tier_key,
         tier_expires_at = excluded.tier_expires_at,
         allow_when_private = excluded.allow_when_private,
         invited_at = excluded.invited_at,
         notes = excluded.notes`,
      [email, token, tierKey, fallbackTierKey, expiry.expiresAt, allowWhenPrivate, now, String(body.notes || "")]
    );
    const inviteUrl = `${getBaseUrl(req)}/register?invite=${encodeURIComponent(token)}`;
    const emailResult = await sendInviteEmailIfConfigured(email, inviteUrl);
    return NextResponse.json({ ok: true, mode: "invite", invite_url: inviteUrl, email_sent: emailResult.sent });
  }

  // Direct creation
  const password = String(body.password || "");
  if (password.length < 8) {
    return NextResponse.json({ error: "預設密碼至少需要 8 個字元" }, { status: 400 });
  }

  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(password);
  const role = body.role === "admin" ? "admin" : "member";

  await execSql(
    `INSERT INTO users (
      id, email, password_hash, google_sub, role, tier_key, fallback_tier_key,
      tier_expires_at, allow_when_private, is_active, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, 'admin', ?, ?)`,
    [
      userId,
      email,
      passwordHash,
      role,
      tierKey,
      fallbackTierKey,
      expiry.expiresAt,
      allowWhenPrivate,
      now,
      now,
    ]
  );

  return NextResponse.json({ ok: true, mode: "create", user_id: userId }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const now = hkNowIso();

  if (action === "revoke_invite") {
    const email = String(body.email || "").trim().toLowerCase();
    await execSql("DELETE FROM invited_emails WHERE email = ?", [email]);
    return NextResponse.json({ ok: true });
  }

  const userId = String(body.user_id || "").trim();
  const user = await getUserById(userId);
  if (!user) {
    return NextResponse.json({ error: "找不到指定會員" }, { status: 404 });
  }

  if (action === "update_tier") {
    const targetTier = String(body.tier_key || "").trim();
    const tierExists = await queryOne("SELECT 1 FROM tier_configs WHERE tier_key = ?", [targetTier]);
    if (!tierExists) {
      return NextResponse.json({ error: "指定的 Tier 不存在" }, { status: 400 });
    }
    const expiry = computeExpiryIso(body);
    if (expiry.error) {
      return NextResponse.json({ error: expiry.error }, { status: 400 });
    }
    const defaultTier = await getDefaultTierKey();
    const fallback = expiry.expiresAt
      ? (user.tier_expires_at ? user.fallback_tier_key : user.tier_key) || defaultTier
      : null;

    await execSql(
      `UPDATE users SET tier_key = ?, fallback_tier_key = ?, tier_expires_at = ?, updated_at = ? WHERE id = ?`,
      [targetTier, fallback, expiry.expiresAt, now, user.id]
    );
    return NextResponse.json({ ok: true });
  }

  if (action === "extend_tier") {
    const addDays = Math.floor(Number(body.extend_days || 0));
    if (!Number.isFinite(addDays) || addDays < 1 || addDays > 3650) {
      return NextResponse.json({ error: "延續天數必須介乎 1 至 3650 日" }, { status: 400 });
    }
    const nextExpiry = hkAddDaysToExpiry(user.tier_expires_at, addDays);
    const defaultTier = await getDefaultTierKey();
    const fallback = user.fallback_tier_key || defaultTier;
    await execSql(
      `UPDATE users SET tier_expires_at = ?, fallback_tier_key = ?, updated_at = ? WHERE id = ?`,
      [nextExpiry, fallback, now, user.id]
    );
    return NextResponse.json({ ok: true, tier_expires_at: nextExpiry });
  }

  if (action === "revert_tier") {
    const defaultTier = await getDefaultTierKey();
    const fallback = user.fallback_tier_key || defaultTier;
    await execSql(
      `UPDATE users SET tier_key = ?, fallback_tier_key = NULL, tier_expires_at = NULL, updated_at = ? WHERE id = ?`,
      [fallback, now, user.id]
    );
    return NextResponse.json({ ok: true });
  }

  if (action === "toggle_whitelist") {
    const nextVal = typeof body.allow_when_private === "boolean" ? body.allow_when_private : !user.allow_when_private;
    await execSql("UPDATE users SET allow_when_private = ?, updated_at = ? WHERE id = ?", [
      nextVal ? 1 : 0,
      now,
      user.id,
    ]);
    return NextResponse.json({ ok: true });
  }

  if (action === "toggle_active") {
    if (user.id === guard.ctx.user.id) {
      return NextResponse.json({ error: "不能停用目前登入中的管理員帳號" }, { status: 400 });
    }
    const nextVal = typeof body.is_active === "boolean" ? body.is_active : !user.is_active;
    await execSql("UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?", [
      nextVal ? 1 : 0,
      now,
      user.id,
    ]);
    return NextResponse.json({ ok: true });
  }

  if (action === "set_role") {
    if (user.id === guard.ctx.user.id) {
      return NextResponse.json({ error: "不能變更自己的管理員權限" }, { status: 400 });
    }
    const nextRole = body.role === "admin" ? "admin" : "member";
    await execSql("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", [nextRole, now, user.id]);
    return NextResponse.json({ ok: true });
  }

  if (action === "reset_quota") {
    await execSql("UPDATE users SET quota_reset_at = ?, updated_at = ? WHERE id = ?", [
      now,
      now,
      user.id,
    ]);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "未知的操作類型" }, { status: 400 });
}
