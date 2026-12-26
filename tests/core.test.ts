import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { createClient } from "@libsql/client";
import {
  authenticateWithEmail,
  loginOrRegisterGoogle,
  registerMemberWithEmail,
  resolveExpiredTier,
  getUserById,
} from "../src/lib/auth";
import { ensureSchema, execSql, queryOne, setDbForTest } from "../src/lib/db";
import { extractClientIp, parseUserAgent } from "../src/lib/device";
import {
  buildHourlyCsv,
  filterHourlyRow,
  formatHeadwayRange,
  formatHeadwaySequence,
  formatHeadwaySequenceRange,
  sanitizeColumns,
} from "../src/lib/headway";
import { consumeSearchQuota } from "../src/lib/quota";
import { compareBusRoute } from "../src/lib/route-sort";
import { getSearchVolumeStats } from "../src/lib/search-stats";
import { getAllTiers, updateTierConfig } from "../src/lib/settings";
import { hkMonthStart, hkToday, hkWeekdayKey, hkWeekStart, hkYesterday } from "../src/lib/time";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kmb-web-tests-"));
let testCounter = 0;
let client: ReturnType<typeof createClient> | null = null;

beforeEach(async () => {
  testCounter += 1;
  const dbPath = path.join(tmpRoot, `test_${testCounter}.sqlite3`);
  client = createClient({ url: `file:${dbPath}` });
  setDbForTest(client);
  await ensureSchema();
  await execSql(
    `INSERT INTO route_directions (route_id, route, bound, service_type, origin_tc, destination_tc, enabled, catalog_updated_at)
     VALUES ('1A__O__1', '1A', 'O', '1', '中秀茂坪', '尖沙咀碼頭', 1, '2026-12-08T00:00:00+08:00'),
            ('2A__O__1', '2A', 'O', '1', '樂華', '美孚', 1, '2026-12-08T00:00:00+08:00')`
  );
});

afterEach(() => {
  if (client) {
    client.close();
    client = null;
  }
  setDbForTest(null);
});

after(() => {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    // ignore Windows file lock on cleanup
  }
});

describe("Headway formatting & column filtering", () => {
  it("formats min/max integers, collapses equal min/max, and shows departure time for single departure", () => {
    assert.equal(formatHeadwayRange(14.6, 20.1), "15-20");
    assert.equal(formatHeadwayRange(15.2, 14.8), "15");
    assert.equal(formatHeadwayRange(null, null, "07:30"), "07:30");
    assert.equal(formatHeadwayRange(null, 15, null), "—");
    assert.equal(formatHeadwaySequence("[15,20,5,15]"), "15 → 20 → 5 → 15");
    assert.equal(formatHeadwaySequence("[25]"), "25");
    assert.equal(formatHeadwaySequence(null), "—");
    assert.equal(formatHeadwaySequenceRange("[15,20,5,15]"), "5-20");
    assert.equal(formatHeadwaySequenceRange("[25,25]"), "25");
    assert.equal(formatHeadwaySequenceRange("[45]"), "45");
    assert.equal(formatHeadwaySequenceRange(null), "—");
  });

  it("normalizes visible columns into canonical display order and omits disallowed columns", () => {
    assert.deepEqual(
      sanitizeColumns(["headway_sequence", "avg_headway", "headway_sequence_range", "headway_range"]),
      ["headway_range", "avg_headway", "headway_sequence_range", "headway_sequence"]
    );

    const filtered = filterHourlyRow(
      {
        hour_start: "2026-12-08T08:00:00+08:00",
        min_headway: 14.8,
        max_headway: 19.7,
        avg_headway: 17.2,
        sample_count: 12,
        observation_count: 15,
        no_eta_count: 1,
        api_error_count: 0,
        no_headway_count: 2,
        headway_sequence: "[15,20,5,15]",
      },
      ["headway_range"]
    );
    assert.equal(filtered.headway_range, "15-20");
    assert.equal("headway_sequence_range" in filtered, false);
    assert.equal("headway_sequence" in filtered, false);
    assert.equal("avg_headway" in filtered, false);
    assert.equal("sample_count" in filtered, false);

    const withSeq = filterHourlyRow(
      {
        hour_start: "2026-12-08T08:00:00+08:00",
        min_headway: 5,
        max_headway: 20,
        avg_headway: 13.8,
        sample_count: 4,
        observation_count: 60,
        no_eta_count: 0,
        api_error_count: 0,
        no_headway_count: 0,
        headway_sequence: "[15,20,5,15]",
      },
      ["headway_range", "avg_headway", "headway_sequence_range", "headway_sequence"]
    );
    assert.equal(withSeq.headway_sequence_range, "5-20");
    assert.equal(withSeq.headway_sequence, "15 → 20 → 5 → 15");
  });

  it("builds UTF-8 BOM CSV with only visible columns", () => {
    const csv = buildHourlyCsv(
      [
        {
          date: "2026-12-08",
          hour: "08:00",
          hour_label: "08:00–09:00",
          hour_start: "2026-12-08T08:00:00+08:00",
          headway_range: "15-20",
          avg_headway: 13.8,
          headway_sequence_range: "5-20",
          headway_sequence: "15 → 20 → 5 → 15",
        },
      ],
      ["headway_range", "avg_headway", "headway_sequence_range", "headway_sequence"],
      { route: "1A", bound: "O", service_type: "1", origin_tc: "起點", destination_tc: "終點" }
    );
    assert.ok(csv.startsWith("\ufeff"));
    assert.ok(csv.includes("等候範圍（分鐘）,平均間距（分鐘）,班次變化間距（分鐘）,班次變化次序（分鐘）"));
    assert.ok(!csv.includes("有效樣本"));
  });
});

describe("Device & IP extraction", () => {
  it("prioritizes Netlify x-nf-client-connection-ip and parses iPhone Safari", () => {
    const headers = new Headers({
      "x-nf-client-connection-ip": "203.186.10.25",
      "x-forwarded-for": "1.2.3.4, 5.6.7.8",
      "user-agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    });
    assert.equal(extractClientIp(headers), "203.186.10.25");
    const parsed = parseUserAgent(headers.get("user-agent"));
    assert.equal(parsed.deviceLabel, "iPhone · Safari");
    assert.equal(parsed.deviceType, "mobile");
  });
});

describe("Registration toggle, Google OAuth, private mode & whitelist", () => {
  it("blocks self-registration and new Google accounts when registration is closed", async () => {
    await execSql("UPDATE site_settings SET registration_enabled = 0 WHERE id = 1");
    const headers = new Headers({ "x-nf-client-connection-ip": "113.255.1.1" });

    const reg = await registerMemberWithEmail({
      email: "newuser@example.com",
      password: "Password123!",
      headers,
    });
    assert.equal(reg.error, "目前暫停註冊");

    const googleRes = await loginOrRegisterGoogle({
      sub: "google-sub-1",
      email: "newgoogle@example.com",
      emailVerified: true,
      headers,
    });
    assert.equal(googleRes.error, "目前暫停註冊");
  });

  it("allows self-registration when registration is open even in private mode, while blocking data access without whitelist", async () => {
    await execSql("UPDATE site_settings SET registration_enabled = 1, is_public = 0 WHERE id = 1");
    const headers = new Headers({ "x-nf-client-connection-ip": "113.255.2.2" });

    const selfReg = await registerMemberWithEmail({
      email: "queued@example.com",
      password: "Password123!",
      headers,
    });
    assert.ok(selfReg.user);
    const quotaBlocked = await consumeSearchQuota({
      user: selfReg.user,
      routeId: "1A__O__1",
      targetDate: hkYesterday(),
    });
    assert.equal(quotaBlocked.allowed, false);
    assert.equal(quotaBlocked.reason, "SITE_PRIVATE");

    await execSql("UPDATE site_settings SET registration_enabled = 0, is_public = 0 WHERE id = 1");
    await execSql(
      `INSERT INTO invited_emails (email, invite_token, tier_key, allow_when_private, invited_at)
       VALUES ('vip@example.com', 'tok-123', 'pro', 1, '2026-12-08T00:00:00+08:00')`
    );

    const vipGoogle = await loginOrRegisterGoogle({
      sub: "sub-vip",
      email: "vip@example.com",
      emailVerified: true,
      headers,
    });
    assert.ok(vipGoogle.user);
    assert.equal(vipGoogle.user.tier_key, "pro");
    assert.equal(vipGoogle.user.allow_when_private, true);
    const vipAllowed = await consumeSearchQuota({
      user: vipGoogle.user,
      routeId: "1A__O__1",
      targetDate: hkYesterday(),
    });
    assert.equal(vipAllowed.allowed, true);
  });
});

describe("Search quota, deduplication, CSV, 14d & tier expiry", () => {
  it("enforces daily limit, deduplicates (route_id + date), blocks new CSV at limit, and reverts expired tiers", async () => {
    const headers = new Headers({ "x-nf-client-connection-ip": "10.20.30.40" });
    const reg = await registerMemberWithEmail({
      email: "member@example.com",
      password: "Password123!",
      headers,
    });
    assert.ok(reg.user);

    // Set today's basic limit to 2
    const wd = hkWeekdayKey();
    await execSql("UPDATE tier_configs SET weekly_limits = ? WHERE tier_key = 'basic'", [
      JSON.stringify({ mon: 2, tue: 2, wed: 2, thu: 2, fri: 2, sat: 2, sun: 2, [wd]: 2 }),
    ]);

    const yday = hkYesterday();
    const twoDaysAgo = new Date(`${yday}T12:00:00+08:00`);
    twoDaysAgo.setUTCDate(twoDaysAgo.getUTCDate() - 1);
    const d2 = twoDaysAgo.toISOString().slice(0, 10);

    // Basic cannot access 14d or CSV
    const denied14d = await consumeSearchQuota({ user: reg.user, routeId: "1A__O__1", targetDate: "14d" });
    assert.equal(denied14d.allowed, false);
    assert.equal(denied14d.reason, "FEATURE_NOT_ALLOWED");

    // 1st search (1A + yday) -> deducts 1 (even with 0 summary rows)
    const q1 = await consumeSearchQuota({ user: reg.user, routeId: "1A__O__1", targetDate: yday });
    assert.equal(q1.allowed, true);
    assert.equal(q1.deduplicated, false);

    // Repeat (1A + yday) -> deduplicated, no deduction
    const q1Repeat = await consumeSearchQuota({ user: reg.user, routeId: "1A__O__1", targetDate: yday });
    assert.equal(q1Repeat.allowed, true);
    assert.equal(q1Repeat.deduplicated, true);

    // Switch date for same route (1A + d2) -> deducts 2nd quota
    const q2 = await consumeSearchQuota({ user: reg.user, routeId: "1A__O__1", targetDate: d2 });
    assert.equal(q2.allowed, true);
    assert.equal(q2.deduplicated, false);

    // 3rd distinct (2A + yday) -> DAILY_LIMIT_REACHED
    const q3 = await consumeSearchQuota({ user: reg.user, routeId: "2A__O__1", targetDate: yday });
    assert.equal(q3.allowed, false);
    assert.equal(q3.reason, "DAILY_LIMIT_REACHED");

    // Upgrade to pro with an already-expired timestamp -> should lazily revert back to basic
    await execSql(
      `UPDATE users SET tier_key = 'pro', fallback_tier_key = 'basic', tier_expires_at = '2020-01-01T23:59:59+08:00' WHERE id = ?`,
      [reg.user.id]
    );
    const resolved = await resolveExpiredTier((await getUserById(reg.user.id))!);
    assert.equal(resolved.tier_key, "basic");
    assert.equal(resolved.tier_expires_at, null);

    // Upgrade to active pro -> 14d & CSV allowed, and verify CSV on new route at limit when limited
    await execSql(
      `UPDATE users SET tier_key = 'pro', fallback_tier_key = 'basic', tier_expires_at = '2099-12-31T23:59:59+08:00' WHERE id = ?`,
      [reg.user.id]
    );
    await execSql("UPDATE tier_configs SET weekly_limits = ? WHERE tier_key = 'pro'", [
      JSON.stringify({ mon: 2, tue: 2, wed: 2, thu: 2, fri: 2, sat: 2, sun: 2, [wd]: 2 }),
    ]);

    const proUser = (await getUserById(reg.user.id))!;
    // Already used 2 today, so CSV on already-unlocked (1A__O__1 + yday) is allowed
    const csvUnlocked = await consumeSearchQuota({
      user: proUser,
      routeId: "1A__O__1",
      targetDate: yday,
      forCsv: true,
    });
    assert.equal(csvUnlocked.allowed, true);

    // CSV on brand new unsearched route (2A__O__1 + yday) at limit is blocked
    const csvNew = await consumeSearchQuota({
      user: proUser,
      routeId: "2A__O__1",
      targetDate: yday,
      forCsv: true,
    });
    assert.equal(csvNew.allowed, false);
    assert.equal(csvNew.reason, "DAILY_LIMIT_REACHED");

    const loginCount = await queryOne<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM login_logs WHERE user_id = ?", [
      reg.user.id,
    ]);
    assert.ok(Number(loginCount?.cnt || 0) >= 1);
  });
});

describe("Bus route numeric sorting", () => {
  it("sorts routes naturally (1, 1A, 2, 10, 101, A31)", () => {
    const input = [
      { route: "101", bound: "O", service_type: "1" },
      { route: "2", bound: "O", service_type: "1" },
      { route: "1A", bound: "I", service_type: "1" },
      { route: "1A", bound: "O", service_type: "1" },
      { route: "A31", bound: "O", service_type: "1" },
      { route: "10", bound: "O", service_type: "1" },
      { route: "1", bound: "O", service_type: "1" },
    ];
    input.sort(compareBusRoute);
    assert.deepEqual(
      input.map((r) => `${r.route}:${r.bound}`),
      ["1:O", "1A:O", "1A:I", "2:O", "10:O", "101:O", "A31:O"]
    );
  });
});

describe("Admin daily / weekly / monthly search volume stats", () => {
  it("computes HKT week/month anchors and aggregates daily, weekly, and monthly searches", async () => {
    // 2026-12-19 is a Saturday; Monday of that week is 2026-12-14.
    assert.equal(hkWeekStart("2026-12-19"), "2026-12-14");
    assert.equal(hkWeekStart("2026-12-20"), "2026-12-14");
    assert.equal(hkWeekStart("2026-12-14"), "2026-12-14");
    assert.equal(hkMonthStart("2026-12-19"), "2026-12-01");

    const headers = new Headers({ "x-nf-client-connection-ip": "10.0.0.1" });
    const u1 = (await registerMemberWithEmail({ email: "s1@example.com", password: "Password123!", headers })).user!;
    const u2 = (await registerMemberWithEmail({ email: "s2@example.com", password: "Password123!", headers })).user!;
    const adm = (await registerMemberWithEmail({ email: "adm@example.com", password: "Password123!", headers })).user!;

    // Seed historical searches across 2025-06 (archived later), 2026-11-28, 2026-12-05, 2026-12-15, and 2026-12-19
    const rows: [string, string, string, string, number, number][] = [
      [u1.id, "2026-12-19", "1A__O__1", "2026-12-18", 0, 1],
      [u1.id, "2026-12-19", "2A__O__1", "2026-12-18", 0, 1],
      [adm.id, "2026-12-19", "1A__O__1", "2026-12-18", 1, 0],
      [u1.id, "2026-12-15", "1A__O__1", "2026-12-14", 0, 1],
      [u2.id, "2026-12-15", "2A__O__1", "2026-12-14", 0, 1],
      [u2.id, "2026-12-05", "1A__O__1", "2026-12-04", 0, 1],
      [u1.id, "2026-11-28", "1A__O__1", "2026-11-27", 0, 1],
      [u1.id, "2025-06-10", "1A__O__1", "2025-06-09", 0, 1],
    ];
    for (const [uid, usageDate, routeId, targetDate, isAdmin, counted] of rows) {
      await execSql(
        `INSERT INTO search_usage_logs (user_id, usage_date, route_id, target_date, is_admin, counted, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [uid, usageDate, routeId, targetDate, isAdmin, counted, `${usageDate}T10:00:00+08:00`]
      );
    }

    // Re-run ensureSchema migration to backfill historical search_usage_logs into search_usage_daily_stats
    setDbForTest(client);
    await ensureSchema();

    const stats = await getSearchVolumeStats("2026-12-19");
    assert.equal(stats.today.member_searches, 2);
    assert.equal(stats.today.admin_searches, 1);
    assert.equal(stats.today.total_searches, 3);
    assert.equal(stats.today.unique_members, 1);

    assert.equal(stats.this_week.start_date, "2026-12-14");
    assert.equal(stats.this_week.member_searches, 4);
    assert.equal(stats.this_week.unique_members, 2);

    assert.equal(stats.this_month.start_date, "2026-12-01");
    assert.equal(stats.this_month.member_searches, 5);
    assert.equal(stats.this_month.unique_members, 2);

    assert.equal(stats.all_time.start_date, "2025-06-10");
    assert.equal(stats.all_time.member_searches, 7);
    assert.equal(stats.all_time.admin_searches, 1);
    assert.equal(stats.all_time.total_searches, 8);

    assert.deepEqual(
      stats.daily.map((d) => [d.period, d.member_searches]),
      [
        ["2026-12-19", 2],
        ["2026-12-15", 2],
        ["2026-12-05", 1],
        ["2026-11-28", 1],
      ]
    );
    assert.deepEqual(
      stats.weekly.map((w) => [w.label, w.member_searches, w.unique_members]),
      [
        ["2026-12-14 ~ 2026-12-20", 4, 2],
        ["2026-11-30 ~ 2026-12-06", 1, 1],
        ["2026-11-23 ~ 2026-11-29", 1, 1],
      ]
    );

    // Simulate >365d raw log pruning: 2025-06 raw log is gone, yet permanent monthly & all-time counts stay intact
    await execSql("DELETE FROM search_usage_logs WHERE usage_date < '2025-12-20'");
    const afterPrune = await getSearchVolumeStats("2026-12-19");
    assert.equal(afterPrune.all_time.member_searches, 7);
    assert.deepEqual(
      afterPrune.monthly.map((m) => [m.period, m.member_searches, m.unique_members]),
      [
        ["2026-12", 5, 2],
        ["2026-11", 1, 1],
        ["2025-06", 1, null],
      ]
    );

    // Live search via consumeSearchQuota atomically updates search_usage_daily_stats
    const todayLive = hkToday();
    const qLive = await consumeSearchQuota({ user: u1, routeId: "1A__O__1", targetDate: hkYesterday() });
    assert.equal(qLive.allowed, true);
    const liveDailyRow = await queryOne<{ member_searches: number; total_searches: number }>(
      "SELECT member_searches, total_searches FROM search_usage_daily_stats WHERE usage_date = ?",
      [todayLive]
    );
    assert.ok(Number(liveDailyRow?.member_searches ?? 0) >= 1);
    assert.ok(Number(liveDailyRow?.total_searches ?? 0) >= 1);
  });
});

describe("Tier key renaming & cascade updates", () => {
  it("renames basic and pro tier keys, cascades users/invites, rejects duplicates, and does not re-seed on cold start", async () => {
    const reg = await registerMemberWithEmail({
      email: "tierrename@example.com",
      password: "Password123!",
      headers: new Headers(),
    });
    assert.ok(reg.user);
    const u1 = reg.user!.id;
    await execSql("UPDATE users SET tier_key = 'pro', fallback_tier_key = 'basic' WHERE id = ?", [u1]);
    await execSql(
      `INSERT INTO invited_emails (email, invite_token, tier_key, fallback_tier_key, invited_at)
       VALUES ('vip_invite@example.com', 'tok-rename-1', 'pro', 'basic', '2026-12-26T00:00:00+08:00')`
    );

    const bad = await updateTierConfig("basic", { new_tier_key: "中文代碼" });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.status, 400);

    const dup = await updateTierConfig("basic", { new_tier_key: "pro" });
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.equal(dup.status, 409);

    const r1 = await updateTierConfig("basic", { new_tier_key: "free", display_name: "免費版" });
    assert.equal(r1.ok, true);
    const r2 = await updateTierConfig("pro", { new_tier_key: "vip", display_name: "尊貴版" });
    assert.equal(r2.ok, true);

    const tiers = await getAllTiers();
    assert.deepEqual(
      tiers.map((t) => [t.tier_key, t.display_name]),
      [
        ["free", "免費版"],
        ["vip", "尊貴版"],
      ]
    );

    const userRow = await queryOne<{ tier_key: string; fallback_tier_key: string }>(
      "SELECT tier_key, fallback_tier_key FROM users WHERE id = ?",
      [u1]
    );
    assert.equal(userRow?.tier_key, "vip");
    assert.equal(userRow?.fallback_tier_key, "free");

    const invRow = await queryOne<{ tier_key: string; fallback_tier_key: string }>(
      "SELECT tier_key, fallback_tier_key FROM invited_emails WHERE email = ?",
      ["vip_invite@example.com"]
    );
    assert.equal(invRow?.tier_key, "vip");
    assert.equal(invRow?.fallback_tier_key, "free");

    // Simulate cold start schema check: must NOT re-insert deleted/renamed basic or pro
    setDbForTest(client);
    await ensureSchema();
    const afterColdStart = await getAllTiers();
    assert.deepEqual(afterColdStart.map((t) => t.tier_key), ["free", "vip"]);
  });
});
