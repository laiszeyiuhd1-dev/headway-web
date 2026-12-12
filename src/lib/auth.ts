import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { NextResponse } from "next/server";
import { ensureSchema, execSql, getDb, queryOne } from "./db";
import { extractClientIp, parseUserAgent } from "./device";
import { getDefaultTierKey, getSiteSettings, getTierConfig, type SiteSettings, type TierConfig } from "./settings";
import { hkNowIso } from "./time";

export const SESSION_COOKIE_NAME = "kmb_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14; // 14 days

export interface UserRecord {
  id: string;
  email: string;
  password_hash: string | null;
  google_sub: string | null;
  role: "member" | "admin";
  tier_key: string;
  fallback_tier_key: string | null;
  tier_expires_at: string | null;
  allow_when_private: boolean;
  is_active: boolean;
  created_by: "self" | "admin";
  quota_reset_at: string | null;
  last_login_at: string | null;
  last_login_ip: string | null;
  last_login_device: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthContext {
  user: UserRecord;
  tier: TierConfig;
  settings: SiteSettings;
  blockedByPrivateMode: boolean;
}

function getSecretBytes(): Uint8Array {
  const raw = process.env.AUTH_SESSION_SECRET?.trim();
  if (!raw) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SESSION_SECRET is required in production");
    }
    return new TextEncoder().encode("dev-only-insecure-kmb-secret-change-me");
  }
  return new TextEncoder().encode(raw);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function createSessionToken(userId: string): Promise<string> {
  return new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(getSecretBytes());
}

export async function verifySessionToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretBytes());
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export function attachSessionCookie(res: NextResponse, token: string) {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

function mapUserRow(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    password_hash: row.password_hash ? String(row.password_hash) : null,
    google_sub: row.google_sub ? String(row.google_sub) : null,
    role: row.role === "admin" ? "admin" : "member",
    tier_key: String(row.tier_key),
    fallback_tier_key: row.fallback_tier_key ? String(row.fallback_tier_key) : null,
    tier_expires_at: row.tier_expires_at ? String(row.tier_expires_at) : null,
    allow_when_private: Boolean(Number(row.allow_when_private)),
    is_active: Boolean(Number(row.is_active)),
    created_by: row.created_by === "admin" ? "admin" : "self",
    quota_reset_at: row.quota_reset_at ? String(row.quota_reset_at) : null,
    last_login_at: row.last_login_at ? String(row.last_login_at) : null,
    last_login_ip: row.last_login_ip ? String(row.last_login_ip) : null,
    last_login_device: row.last_login_device ? String(row.last_login_device) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export async function getUserById(userId: string): Promise<UserRecord | null> {
  const row = await queryOne<Record<string, unknown>>("SELECT * FROM users WHERE id = ?", [userId]);
  return row ? mapUserRow(row) : null;
}

export async function getUserByEmail(email: string): Promise<UserRecord | null> {
  const clean = email.trim().toLowerCase();
  const row = await queryOne<Record<string, unknown>>("SELECT * FROM users WHERE email = ?", [clean]);
  return row ? mapUserRow(row) : null;
}

export async function resolveExpiredTier(user: UserRecord): Promise<UserRecord> {
  if (!user.tier_expires_at) return user;
  const expMs = Date.parse(user.tier_expires_at);
  if (Number.isNaN(expMs) || expMs > Date.now()) {
    return user;
  }

  const defaultTier = await getDefaultTierKey();
  const nextTier = user.fallback_tier_key || defaultTier || user.tier_key;
  const now = hkNowIso();
  await execSql(
    `UPDATE users
     SET tier_key = ?, fallback_tier_key = NULL, tier_expires_at = NULL, updated_at = ?
     WHERE id = ? AND tier_expires_at IS NOT NULL`,
    [nextTier, now, user.id]
  );
  const refreshed = await getUserById(user.id);
  return refreshed || { ...user, tier_key: nextTier, fallback_tier_key: null, tier_expires_at: null };
}

export async function recordLoginEvent(
  userId: string,
  email: string,
  headers: Headers,
  method: "email" | "google" | "session_ip_change"
) {
  const ip = extractClientIp(headers);
  const ua = parseUserAgent(headers.get("user-agent"));
  const now = hkNowIso();
  await ensureSchema();
  await getDb().batch(
    [
      {
        sql: `INSERT INTO login_logs
          (user_id, email, ip_address, device_label, device_type, os_name, browser_name, user_agent, login_method, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          userId,
          email.toLowerCase(),
          ip,
          ua.deviceLabel,
          ua.deviceType,
          ua.osName,
          ua.browserName,
          ua.userAgent,
          method,
          now,
        ],
      },
      {
        sql: `UPDATE users
              SET last_login_at = ?, last_login_ip = ?, last_login_device = ?, updated_at = ?
              WHERE id = ?`,
        args: [now, ip, ua.deviceLabel, now, userId],
      },
    ],
    "write"
  );
}

export async function getAuthContext(headersObj?: Headers): Promise<AuthContext | null> {
  const { cookies } = await import("next/headers");
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const userId = await verifySessionToken(token);
  if (!userId) return null;

  let user = await getUserById(userId);
  if (!user || !user.is_active) return null;

  user = await resolveExpiredTier(user);

  if (headersObj) {
    const ip = extractClientIp(headersObj);
    if (ip !== "unknown" && ip !== user.last_login_ip) {
      await recordLoginEvent(user.id, user.email, headersObj, "session_ip_change");
      user = (await getUserById(user.id)) || user;
    }
  }

  const [settings, defaultTier] = await Promise.all([getSiteSettings(), getDefaultTierKey()]);
  const tier = (await getTierConfig(user.tier_key)) || (await getTierConfig(defaultTier));
  if (!tier) return null;

  const blockedByPrivateMode =
    !settings.is_public && user.role !== "admin" && !user.allow_when_private;

  return { user, tier, settings, blockedByPrivateMode };
}

function isBootstrapAdminEmail(email: string): boolean {
  const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  return Boolean(adminEmail && adminEmail === email.trim().toLowerCase());
}

export async function registerMemberWithEmail(params: {
  email: string;
  password: string;
  inviteToken?: string | null;
  headers: Headers;
}): Promise<{ user?: UserRecord; error?: string; status?: number }> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { error: "請輸入有效的電郵地址", status: 400 };
  }
  if (!params.password || params.password.length < 8) {
    return { error: "密碼長度至少需要 8 個字元", status: 400 };
  }

  await ensureSchema();
  const existing = await getUserByEmail(cleanEmail);
  if (existing) {
    return { error: "此電郵已經註冊，請直接登入", status: 409 };
  }

  const settings = await getSiteSettings();
  const invite = await queryOne<Record<string, unknown>>(
    "SELECT * FROM invited_emails WHERE email = ? OR (invite_token = ? AND ? <> '')",
    [cleanEmail, params.inviteToken || "", params.inviteToken || ""]
  );

  if (invite && String(invite.email).toLowerCase() !== cleanEmail) {
    return { error: "邀請連結與輸入的電郵不相符", status: 403 };
  }

  const bootstrapAdmin = isBootstrapAdminEmail(cleanEmail);
  if (!settings.registration_enabled && !invite && !bootstrapAdmin) {
    return { error: "目前暫停註冊", status: 403 };
  }

  const defaultTier = await getDefaultTierKey();
  const tierKey = invite?.tier_key ? String(invite.tier_key) : defaultTier;
  const fallbackTierKey = invite?.fallback_tier_key ? String(invite.fallback_tier_key) : null;
  const tierExpiresAt = invite?.tier_expires_at ? String(invite.tier_expires_at) : null;
  const allowWhenPrivate = invite ? Number(invite.allow_when_private || 0) : 0;
  const createdBy = invite ? "admin" : "self";
  const role = bootstrapAdmin ? "admin" : "member";

  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(params.password);
  const now = hkNowIso();

  const batch: { sql: string; args: (string | number | null)[] }[] = [
    {
      sql: `INSERT INTO users (
        id, email, password_hash, google_sub, role, tier_key, fallback_tier_key,
        tier_expires_at, allow_when_private, is_active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      args: [
        userId,
        cleanEmail,
        passwordHash,
        role,
        tierKey,
        fallbackTierKey,
        tierExpiresAt,
        allowWhenPrivate,
        createdBy,
        now,
        now,
      ],
    },
  ];
  if (invite) {
    batch.push({
      sql: "DELETE FROM invited_emails WHERE email = ?",
      args: [cleanEmail],
    });
  }
  await getDb().batch(batch, "write");

  await recordLoginEvent(userId, cleanEmail, params.headers, "email");
  const user = await getUserById(userId);
  return { user: user! };
}

export async function authenticateWithEmail(params: {
  email: string;
  password: string;
  headers: Headers;
}): Promise<{ user?: UserRecord; error?: string; status?: number }> {
  const cleanEmail = params.email.trim().toLowerCase();
  await ensureSchema();
  let user = await getUserByEmail(cleanEmail);
  if (!user || !user.password_hash) {
    return { error: "電郵或密碼不正確", status: 401 };
  }
  const ok = await verifyPassword(params.password, user.password_hash);
  if (!ok) {
    return { error: "電郵或密碼不正確", status: 401 };
  }
  if (!user.is_active) {
    return { error: "此帳號已被停用，請聯絡管理員", status: 403 };
  }

  user = await resolveExpiredTier(user);
  const settings = await getSiteSettings();
  if (!settings.is_public && user.role !== "admin" && !user.allow_when_private) {
    return { error: "網站目前處於內部測試模式，暫不開放登入", status: 403 };
  }

  await recordLoginEvent(user.id, user.email, params.headers, "email");
  return { user };
}

export async function loginOrRegisterGoogle(params: {
  sub: string;
  email: string;
  emailVerified: boolean;
  inviteToken?: string | null;
  headers: Headers;
}): Promise<{ user?: UserRecord; error?: string; status?: number }> {
  if (!params.emailVerified) {
    return { error: "Google 帳號電郵未完成驗證", status: 403 };
  }
  const cleanEmail = params.email.trim().toLowerCase();
  await ensureSchema();

  let userRow = await queryOne<Record<string, unknown>>(
    "SELECT * FROM users WHERE google_sub = ? OR email = ? LIMIT 1",
    [params.sub, cleanEmail]
  );

  const settings = await getSiteSettings();

  if (userRow) {
    let user = mapUserRow(userRow);
    if (!user.is_active) {
      return { error: "此帳號已被停用，請聯絡管理員", status: 403 };
    }
    if (!user.google_sub) {
      await execSql("UPDATE users SET google_sub = ?, updated_at = ? WHERE id = ?", [
        params.sub,
        hkNowIso(),
        user.id,
      ]);
    }
    user = await resolveExpiredTier(user);
    if (!settings.is_public && user.role !== "admin" && !user.allow_when_private) {
      return { error: "網站目前處於內部測試模式，暫不開放登入", status: 403 };
    }
    await recordLoginEvent(user.id, user.email, params.headers, "google");
    return { user };
  }

  // New Google user: enforce registration_enabled unless invited or bootstrap admin.
  const invite = await queryOne<Record<string, unknown>>(
    "SELECT * FROM invited_emails WHERE email = ? OR (invite_token = ? AND ? <> '')",
    [cleanEmail, params.inviteToken || "", params.inviteToken || ""]
  );
  if (invite && String(invite.email).toLowerCase() !== cleanEmail) {
    return { error: "邀請連結與登入的 Google 電郵不相符", status: 403 };
  }

  const bootstrapAdmin = isBootstrapAdminEmail(cleanEmail);
  if (!settings.registration_enabled && !invite && !bootstrapAdmin) {
    return { error: "目前暫停註冊", status: 403 };
  }

  if (!settings.is_public && !bootstrapAdmin && !(invite && Number(invite.allow_when_private))) {
    return { error: "網站目前處於內部測試模式，暫不開放註冊", status: 403 };
  }

  const defaultTier = await getDefaultTierKey();
  const tierKey = invite?.tier_key ? String(invite.tier_key) : defaultTier;
  const fallbackTierKey = invite?.fallback_tier_key ? String(invite.fallback_tier_key) : null;
  const tierExpiresAt = invite?.tier_expires_at ? String(invite.tier_expires_at) : null;
  const allowWhenPrivate = invite ? Number(invite.allow_when_private || 0) : 0;
  const createdBy = invite ? "admin" : "self";
  const role = bootstrapAdmin ? "admin" : "member";

  const userId = crypto.randomUUID();
  const now = hkNowIso();
  const batch: { sql: string; args: (string | number | null)[] }[] = [
    {
      sql: `INSERT INTO users (
        id, email, password_hash, google_sub, role, tier_key, fallback_tier_key,
        tier_expires_at, allow_when_private, is_active, created_by, created_at, updated_at
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      args: [
        userId,
        cleanEmail,
        params.sub,
        role,
        tierKey,
        fallbackTierKey,
        tierExpiresAt,
        allowWhenPrivate,
        createdBy,
        now,
        now,
      ],
    },
  ];
  if (invite) {
    batch.push({
      sql: "DELETE FROM invited_emails WHERE email = ?",
      args: [cleanEmail],
    });
  }
  await getDb().batch(batch, "write");

  await recordLoginEvent(userId, cleanEmail, params.headers, "google");
  const created = await getUserById(userId);
  return { user: created! };
}
