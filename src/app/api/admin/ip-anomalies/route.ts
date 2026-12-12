import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { execSql, queryAll } from "@/lib/db";
import { getSiteSettings } from "@/lib/settings";
import { hkDateDaysAgo, hkNowIso } from "@/lib/time";

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const q = (req.nextUrl.searchParams.get("q") || "").trim();
  const days = Math.min(30, Math.max(1, Number(req.nextUrl.searchParams.get("days") || 30)));
  const sinceIso = hkDateDaysAgo(days) + "T00:00:00+08:00";
  const settings = await getSiteSettings();

  let searchResults: Record<string, unknown>[] = [];
  if (q) {
    const like = `%${q}%`;
    searchResults = await queryAll(
      `SELECT l.id, l.user_id, l.email, u.tier_key, u.is_active, u.allow_when_private,
              l.ip_address, l.device_label, l.device_type, l.os_name, l.browser_name,
              l.login_method, l.created_at
       FROM login_logs l
       LEFT JOIN users u ON u.id = l.user_id
       WHERE l.created_at >= ?
         AND (l.ip_address LIKE ? OR l.email LIKE ?)
       ORDER BY l.created_at DESC
       LIMIT 200`,
      [sinceIso, like, like]
    );
  }

  // Pull raw logs for last `days` to compute rich anomaly grouping cleanly in TypeScript.
  const [recentLogs, ignoredRows] = await Promise.all([
    queryAll<{
      user_id: string;
      email: string;
      ip_address: string;
      device_label: string;
      login_method: string;
      created_at: string;
      tier_key: string | null;
      is_active: number | null;
    }>(
      `SELECT l.user_id, l.email, l.ip_address, l.device_label, l.login_method, l.created_at,
              u.tier_key, u.is_active
       FROM login_logs l
       LEFT JOIN users u ON u.id = l.user_id
       WHERE l.created_at >= ? AND l.ip_address <> 'unknown' AND l.ip_address <> ''
       ORDER BY l.created_at DESC
       LIMIT 5000`,
      [sinceIso]
    ),
    queryAll<{ anomaly_type: string; subject_key: string; note: string; created_at: string }>(
      "SELECT anomaly_type, subject_key, note, created_at FROM ignored_ip_anomalies ORDER BY created_at DESC"
    ),
  ]);

  const ignoredSameIp = new Set(
    ignoredRows.filter((r) => r.anomaly_type === "same_ip_multi_account").map((r) => r.subject_key)
  );
  const ignoredMultiIp = new Set(
    ignoredRows.filter((r) => r.anomaly_type === "multi_ip_single_account").map((r) => r.subject_key)
  );

  // 1. Group by IP -> accounts
  const byIp = new Map<
    string,
    {
      lastSeen: string;
      accounts: Map<string, { user_id: string; email: string; tier_key: string; is_active: boolean; devices: Set<string>; last_seen: string }>;
      devices: Set<string>;
    }
  >();

  // 2. Group by (user_id + hk_day) -> IPs & devices
  const byUserDay = new Map<
    string,
    {
      user_id: string;
      email: string;
      hk_day: string;
      lastSeen: string;
      ips: Set<string>;
      devices: Set<string>;
    }
  >();

  for (const row of recentLogs) {
    // By IP
    let ipBucket = byIp.get(row.ip_address);
    if (!ipBucket) {
      ipBucket = { lastSeen: row.created_at, accounts: new Map(), devices: new Set() };
      byIp.set(row.ip_address, ipBucket);
    }
    if (row.created_at > ipBucket.lastSeen) ipBucket.lastSeen = row.created_at;
    ipBucket.devices.add(row.device_label);

    let acct = ipBucket.accounts.get(row.user_id);
    if (!acct) {
      acct = {
        user_id: row.user_id,
        email: row.email,
        tier_key: row.tier_key || "basic",
        is_active: Boolean(Number(row.is_active ?? 1)),
        devices: new Set(),
        last_seen: row.created_at,
      };
      ipBucket.accounts.set(row.user_id, acct);
    }
    acct.devices.add(row.device_label);

    // By User + HKT day
    const hkDay = row.created_at.slice(0, 10);
    const key = `${row.user_id}::${hkDay}`;
    let ud = byUserDay.get(key);
    if (!ud) {
      ud = {
        user_id: row.user_id,
        email: row.email,
        hk_day: hkDay,
        lastSeen: row.created_at,
        ips: new Set(),
        devices: new Set(),
      };
      byUserDay.set(key, ud);
    }
    if (row.created_at > ud.lastSeen) ud.lastSeen = row.created_at;
    ud.ips.add(row.ip_address);
    ud.devices.add(row.device_label);
  }

  const sameIpMultiAccount = Array.from(byIp.entries())
    .filter(([ip, bucket]) => !ignoredSameIp.has(ip) && bucket.accounts.size >= settings.anomaly_same_ip_accounts_threshold)
    .map(([ip, bucket]) => {
      const accountCount = bucket.accounts.size;
      const deviceCount = bucket.devices.size;
      const riskLevel = deviceCount < accountCount ? "high" : "medium";
      return {
        ip_address: ip,
        account_count: accountCount,
        device_count: deviceCount,
        risk_level: riskLevel,
        last_seen_at: bucket.lastSeen,
        accounts: Array.from(bucket.accounts.values()).map((a) => ({
          user_id: a.user_id,
          email: a.email,
          tier_key: a.tier_key,
          is_active: a.is_active,
          devices: Array.from(a.devices),
          last_seen: a.last_seen,
        })),
      };
    })
    .sort((a, b) => {
      if (a.risk_level !== b.risk_level) return a.risk_level === "high" ? -1 : 1;
      return b.account_count - a.account_count;
    });

  const multiIpSingleAccount = Array.from(byUserDay.values())
    .filter((ud) => !ignoredMultiIp.has(ud.user_id) && ud.ips.size >= settings.anomaly_user_ips_daily_threshold)
    .map((ud) => ({
      user_id: ud.user_id,
      email: ud.email,
      hk_day: ud.hk_day,
      distinct_ips: ud.ips.size,
      distinct_devices: ud.devices.size,
      risk_level: ud.devices.size >= 2 ? "high" : "medium",
      last_seen_at: ud.lastSeen,
      ips: Array.from(ud.ips),
      devices: Array.from(ud.devices),
    }))
    .sort((a, b) => {
      if (a.risk_level !== b.risk_level) return a.risk_level === "high" ? -1 : 1;
      return b.distinct_ips - a.distinct_ips;
    });

  return NextResponse.json({
    query: q,
    days,
    search_results: searchResults,
    anomalies: {
      same_ip_multi_account: sameIpMultiAccount,
      multi_ip_single_account: multiIpSingleAccount,
    },
    ignored: ignoredRows,
  });
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const anomalyType = String(body.anomaly_type || "");
  const subjectKey = String(body.subject_key || "").trim();

  if (!["same_ip_multi_account", "multi_ip_single_account"].includes(anomalyType) || !subjectKey) {
    return NextResponse.json({ error: "參數不正確" }, { status: 400 });
  }

  if (action === "ignore") {
    await execSql(
      `INSERT INTO ignored_ip_anomalies (anomaly_type, subject_key, note, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(anomaly_type, subject_key) DO UPDATE SET note = excluded.note`,
      [anomalyType, subjectKey, String(body.note || "").trim(), hkNowIso()]
    );
    return NextResponse.json({ ok: true });
  }

  if (action === "unignore") {
    await execSql(
      "DELETE FROM ignored_ip_anomalies WHERE anomaly_type = ? AND subject_key = ?",
      [anomalyType, subjectKey]
    );
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "未知的操作" }, { status: 400 });
}
