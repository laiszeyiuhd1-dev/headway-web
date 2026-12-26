"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ALL_COLUMNS, sanitizeColumns } from "@/lib/headway";
import type { SiteSettings, TierConfig, WeekdayKey } from "@/lib/settings";

const WEEKDAYS: { key: WeekdayKey; label: string }[] = [
  { key: "mon", label: "週一" },
  { key: "tue", label: "週二" },
  { key: "wed", label: "週三" },
  { key: "thu", label: "週四" },
  { key: "fri", label: "週五" },
  { key: "sat", label: "週六" },
  { key: "sun", label: "週日" },
];

type TabKey = "analytics" | "settings" | "tiers" | "users" | "ip";

interface AdminUserRow {
  id: string;
  email: string;
  role: "member" | "admin";
  tier_key: string;
  tier_name: string;
  fallback_tier_key: string | null;
  tier_expires_at: string | null;
  allow_when_private: boolean;
  is_active: boolean;
  created_by: string;
  used_today: number;
  daily_limit_today: number | null;
  last_login_at: string | null;
  last_login_ip: string | null;
  last_login_device: string | null;
}

interface InviteRow {
  email: string;
  tier_key: string;
  tier_expires_at: string | null;
  allow_when_private: boolean;
  invite_url: string;
  invited_at: string;
}

export default function AdminPage() {
  const router = useRouter();
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<TabKey>("analytics");
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Analytics state
  const [analyticsDays, setAnalyticsDays] = useState(7);
  const [volumeGranularity, setVolumeGranularity] = useState<"daily" | "weekly" | "monthly">("daily");
  const [analytics, setAnalytics] = useState<Record<string, unknown> | null>(null);

  // Settings state
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [routes, setRoutes] = useState<
    { route_id: string; route: string; bound: string; service_type: string; origin_tc: string; destination_tc: string }[]
  >([]);
  const [demoFilter, setDemoFilter] = useState("");

  // Tiers state
  const [tiers, setTiers] = useState<TierConfig[]>([]);
  const [tierKeyDrafts, setTierKeyDrafts] = useState<Record<string, string>>({});
  const [newTierKey, setNewTierKey] = useState("");
  const [newTierName, setNewTierName] = useState("");

  // Users state
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [userFilter, setUserFilter] = useState("");
  const [createMode, setCreateMode] = useState<"create" | "invite">("create");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newUserTier, setNewUserTier] = useState("basic");
  const [newExpiryMode, setNewExpiryMode] = useState<"permanent" | "days" | "date">("permanent");
  const [newExpiryDays, setNewExpiryDays] = useState(30);
  const [newExpiryDate, setNewExpiryDate] = useState("");
  const [newWhitelist, setNewWhitelist] = useState(false);
  const [latestInviteUrl, setLatestInviteUrl] = useState("");

  // Tier edit modal state for a selected user
  const [editingUser, setEditingUser] = useState<AdminUserRow | null>(null);
  const [editTierKey, setEditTierKey] = useState("pro");
  const [editExpiryMode, setEditExpiryMode] = useState<"permanent" | "days" | "date">("days");
  const [editExpiryDays, setEditExpiryDays] = useState(30);
  const [editExpiryDate, setEditExpiryDate] = useState("");

  // IP Search & Anomalies state
  const [ipQuery, setIpQuery] = useState("");
  const [ipData, setIpData] = useState<Record<string, unknown> | null>(null);

  function showMsg(type: "ok" | "err", text: string) {
    setNotice({ type, text });
  }

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => {
        if (!d.authenticated || d.user?.role !== "admin") {
          router.replace("/login");
          return;
        }
        setAuthChecked(true);
      })
      .catch(() => router.replace("/login"));
  }, [router]);

  const loadAnalytics = useCallback(async (days = analyticsDays) => {
    const r = await fetch(`/api/admin/analytics?days=${days}`);
    if (r.ok) setAnalytics(await r.json());
  }, [analyticsDays]);

  const loadSettings = useCallback(async () => {
    const r = await fetch("/api/admin/settings");
    if (r.ok) {
      const d = await r.json();
      setSettings(d.settings);
      setRoutes(d.routes || []);
    }
  }, []);

  const syncTierDropdownDefaults = useCallback((nextTiers: TierConfig[], oldKey?: string, newKey?: string) => {
    if (nextTiers.length === 0) return;
    const keys = new Set(nextTiers.map((t) => t.tier_key));
    const fallbackDefault = nextTiers.find((t) => t.is_default)?.tier_key || nextTiers[0].tier_key;
    setNewUserTier((prev) => {
      if (oldKey && newKey && prev === oldKey && keys.has(newKey)) return newKey;
      return keys.has(prev) ? prev : fallbackDefault;
    });
    setEditTierKey((prev) => {
      if (oldKey && newKey && prev === oldKey && keys.has(newKey)) return newKey;
      return keys.has(prev) ? prev : (nextTiers[1]?.tier_key || nextTiers[0].tier_key);
    });
  }, []);

  const loadTiers = useCallback(async () => {
    const r = await fetch("/api/admin/tiers");
    if (r.ok) {
      const d = await r.json();
      const loaded: TierConfig[] = d.tiers || [];
      setTiers(loaded);
      syncTierDropdownDefaults(loaded);
    }
  }, [syncTierDropdownDefaults]);

  const loadUsers = useCallback(async () => {
    const r = await fetch("/api/admin/users");
    if (r.ok) {
      const d = await r.json();
      setUsers(d.users || []);
      setInvites(d.invites || []);
      if (d.tiers) {
        setTiers(d.tiers);
        syncTierDropdownDefaults(d.tiers);
      }
    }
  }, [syncTierDropdownDefaults]);

  const loadIpAnomalies = useCallback(async (q = ipQuery) => {
    const r = await fetch(`/api/admin/ip-anomalies?q=${encodeURIComponent(q)}`);
    if (r.ok) setIpData(await r.json());
  }, [ipQuery]);

  useEffect(() => {
    if (!authChecked) return;
    if (tab === "analytics") loadAnalytics();
    if (tab === "settings") loadSettings();
    if (tab === "tiers") loadTiers();
    if (tab === "users") loadUsers();
    if (tab === "ip") loadIpAnomalies();
  }, [authChecked, tab, loadAnalytics, loadSettings, loadTiers, loadUsers, loadIpAnomalies]);

  const filteredRoutes = useMemo(() => {
    const q = demoFilter.trim().toUpperCase();
    const list = q
      ? routes.filter((r) => r.route.trim().toUpperCase() === q)
      : routes;
    return list.slice(0, 200);
  }, [routes, demoFilter]);

  const filteredUsers = useMemo(() => {
    const q = userFilter.trim().toLowerCase();
    return q ? users.filter((u) => u.email.toLowerCase().includes(q)) : users;
  }, [users, userFilter]);

  async function saveSettings(nextSettings: SiteSettings) {
    setNotice(null);
    const r = await fetch("/api/admin/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(nextSettings),
    });
    const d = await r.json();
    if (!r.ok) return showMsg("err", d.error || "儲存失敗");
    setSettings(d.settings);
    showMsg("ok", "系統設定已儲存");
  }

  async function saveTier(tier: TierConfig) {
    setNotice(null);
    const oldKey = tier.tier_key;
    const nextKey = (tierKeyDrafts[oldKey] ?? oldKey).trim().toLowerCase();
    const r = await fetch("/api/admin/tiers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...tier, tier_key: oldKey, new_tier_key: nextKey }),
    });
    const d = await r.json();
    if (!r.ok) return showMsg("err", d.error || "更新 Tier 失敗");
    const updatedTiers: TierConfig[] = d.tiers || [];
    setTiers(updatedTiers);
    setTierKeyDrafts((prev) => {
      const copy = { ...prev };
      delete copy[oldKey];
      return copy;
    });
    syncTierDropdownDefaults(updatedTiers, oldKey, nextKey);
    showMsg("ok", `已儲存方案「${tier.display_name}」`);
  }

  async function createTier(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const r = await fetch("/api/admin/tiers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier_key: newTierKey, display_name: newTierName }),
    });
    const d = await r.json();
    if (!r.ok) return showMsg("err", d.error || "新增 Tier 失敗");
    setTiers(d.tiers);
    setNewTierKey("");
    setNewTierName("");
    showMsg("ok", "已新增方案");
  }

  async function deleteTier(tierKey: string) {
    if (!confirm(`確定要刪除方案 ${tierKey}？`)) return;
    const r = await fetch(`/api/admin/tiers?tier_key=${encodeURIComponent(tierKey)}`, {
      method: "DELETE",
    });
    const d = await r.json();
    if (!r.ok) return showMsg("err", d.error || "刪除失敗");
    setTiers(d.tiers);
    showMsg("ok", "已刪除方案");
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setLatestInviteUrl("");
    const r = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: createMode,
        email: newEmail,
        password: newPassword,
        tier_key: newUserTier,
        expiry_mode: newExpiryMode,
        expiry_days: newExpiryDays,
        expiry_date: newExpiryDate,
        allow_when_private: newWhitelist,
      }),
    });
    const d = await r.json();
    if (!r.ok) return showMsg("err", d.error || "建立失敗");
    setNewEmail("");
    setNewPassword("");
    if (d.invite_url) {
      setLatestInviteUrl(d.invite_url);
      showMsg("ok", d.email_sent ? "已寄出邀請信並產生邀請連結" : "已產生邀請連結，請複製傳送給對方");
    } else {
      showMsg("ok", "已直接建立會員帳號");
    }
    loadUsers();
  }

  async function patchUser(payload: Record<string, unknown>, okText: string) {
    setNotice(null);
    const r = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (!r.ok) return showMsg("err", d.error || "操作失敗");
    showMsg("ok", okText);
    if (tab === "users") loadUsers();
    if (tab === "ip") loadIpAnomalies();
  }

  async function handleMaintenanceRun() {
    const r = await fetch("/api/cron/daily", { method: "POST" });
    const d = await r.json();
    if (!r.ok) return showMsg("err", d.error || "清理失敗");
    showMsg(
      "ok",
      `維護完成：到期降級 ${d.expired_tiers_reverted} 人、清理過期摘要 ${d.deleted_summaries} 筆、30天日誌 ${d.deleted_login_logs + d.deleted_usage_logs} 筆`
    );
    loadAnalytics();
  }

  if (!authChecked) {
    return <main className="p-8 text-center text-sm text-slate-500">正在驗證管理員權限…</main>;
  }

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h1 className="text-xl font-bold text-slate-900">管理員後台控制台</h1>
          <p className="text-xs text-slate-500">管理系統開關、動態 Tier 權限、會員方案限期及 IP 異常偵測</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/dashboard" className="rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white">
            前往搜尋頁
          </Link>
          <Link href="/" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700">
            首頁
          </Link>
          <button
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              router.replace("/");
            }}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700"
          >
            登出
          </button>
        </div>
      </header>

      {/* Tabs */}
      <nav className="flex flex-wrap gap-2">
        {(
          [
            ["analytics", "數據總覽 Dashboard"],
            ["settings", "系統開關與 Demo"],
            ["tiers", "會員方案（動態 Tier）"],
            ["users", "會員管理與邀請"],
            ["ip", "IP Search 與異常偵測"],
          ] as [TabKey, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => {
              setNotice(null);
              setTab(k);
            }}
            className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
              tab === k
                ? "border-sky-700 bg-sky-700 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-sm font-medium ${
            notice.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* TAB 1: ANALYTICS */}
      {tab === "analytics" && analytics && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-semibold text-slate-700">統計範圍：</span>
              {[1, 7, 14, 30].map((d) => (
                <button
                  key={d}
                  onClick={() => {
                    setAnalyticsDays(d);
                    loadAnalytics(d);
                  }}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                    analyticsDays === d ? "bg-sky-700 text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {d === 1 ? "今日" : `近 ${d} 天`}
                </button>
              ))}
            </div>
            <button
              onClick={handleMaintenanceRun}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              立即執行過期降級與資料清理
            </button>
          </div>

          {(() => {
            const sv = analytics.search_volume as
              | {
                  today: { start_date: string; end_date: string; member_searches: number; admin_searches: number; total_searches: number; unique_members: number | null };
                  this_week: { start_date: string; end_date: string; member_searches: number; admin_searches: number; total_searches: number; unique_members: number | null };
                  this_month: { start_date: string; end_date: string; member_searches: number; admin_searches: number; total_searches: number; unique_members: number | null };
                  all_time?: { start_date: string; end_date: string; member_searches: number; admin_searches: number; total_searches: number; unique_members: number | null };
                  daily: { period: string; label: string; member_searches: number; admin_searches: number; total_searches: number; unique_members: number | null }[];
                  weekly: { period: string; label: string; member_searches: number; admin_searches: number; total_searches: number; unique_members: number | null }[];
                  monthly: { period: string; label: string; member_searches: number; admin_searches: number; total_searches: number; unique_members: number | null }[];
                }
              | undefined;
            if (!sv) return null;
            const cards = [
              { title: "今日搜尋次數", data: sv.today, rangeText: sv.today.start_date, isAllTime: false },
              { title: "本週搜尋次數", data: sv.this_week, rangeText: `${sv.this_week.start_date} ~ ${sv.this_week.end_date}`, isAllTime: false },
              { title: "本月搜尋次數", data: sv.this_month, rangeText: `${sv.this_month.start_date} ~ ${sv.this_month.end_date}`, isAllTime: false },
              ...(sv.all_time
                ? [{ title: "開站至今累計搜尋", data: sv.all_time, rangeText: `自 ${sv.all_time.start_date} 起`, isAllTime: true }]
                : []),
            ];
            const volumeRows = sv[volumeGranularity] || [];
            const periodHeading = volumeGranularity === "daily" ? "日期" : volumeGranularity === "weekly" ? "週期（週一至週日）" : "月份";
            return (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {cards.map((c) => (
                    <section key={c.title} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-xs font-semibold text-slate-500">{c.title}</h2>
                        <span className="text-[11px] text-slate-400">{c.rangeText}</span>
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-2xl font-bold text-slate-900">{c.data.member_searches}</span>
                        <span className="text-xs text-slate-500">次會員有效搜尋</span>
                      </div>
                      <div className="mt-1.5 text-[11px] text-slate-500">
                        {c.isAllTime ? "永久累計保留 · " : `活躍會員 ${c.data.unique_members ?? 0} 人 · `}
                        管理員測試 {c.data.admin_searches} 次（合計 {c.data.total_searches} 次）
                      </div>
                    </section>
                  ))}
                </div>

                <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">每日／每週／每月搜尋次數統計</h2>
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                      {(
                        [
                          ["daily", "每日（近 30 天）"],
                          ["weekly", "每週（近 12 週）"],
                          ["monthly", "每月（永久累計）"],
                        ] as ["daily" | "weekly" | "monthly", string][]
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setVolumeGranularity(key)}
                          className={`rounded-md px-3 py-1 font-semibold ${
                            volumeGranularity === key
                              ? "bg-white text-sky-700 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-white">
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2">{periodHeading}</th>
                          <th className="py-2">會員搜尋次數</th>
                          <th className="py-2">管理員測試</th>
                          <th className="py-2">合計查詢</th>
                          <th className="py-2">獨立活躍會員</th>
                        </tr>
                      </thead>
                      <tbody>
                        {volumeRows.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-slate-400">
                              暫無搜尋紀錄
                            </td>
                          </tr>
                        ) : (
                          volumeRows.map((row) => (
                            <tr key={row.period} className="border-b border-slate-100">
                              <td className="py-2 font-semibold text-slate-800">{row.label}</td>
                              <td className="py-2 font-bold text-sky-700">{row.member_searches}</td>
                              <td className="py-2 text-slate-500">{row.admin_searches}</td>
                              <td className="py-2">{row.total_searches}</td>
                              <td className="py-2">{row.unique_members === null ? "—" : row.unique_members}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            );
          })()}

          <div className="grid gap-4 md:grid-cols-2">
            {/* Top Routes */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-bold text-slate-900">最多人搜尋路線號碼</h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">路線</th>
                    <th className="py-2">搜尋次數</th>
                    <th className="py-2">獨立會員數</th>
                  </tr>
                </thead>
                <tbody>
                  {((analytics.top_routes as Record<string, unknown>[]) || []).map((r) => (
                    <tr key={String(r.route)} className="border-b border-slate-100">
                      <td className="py-2 font-bold">{String(r.route)}</td>
                      <td className="py-2">{String(r.searches)}</td>
                      <td className="py-2">{String(r.unique_users)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {/* Active Members */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-bold text-slate-900">最活躍會員</h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">電郵</th>
                    <th className="py-2">方案</th>
                    <th className="py-2">搜尋次數</th>
                    <th className="py-2">最近 IP</th>
                  </tr>
                </thead>
                <tbody>
                  {((analytics.active_users as Record<string, unknown>[]) || []).map((u) => (
                    <tr key={String(u.id)} className="border-b border-slate-100">
                      <td className="py-2">{String(u.email)}</td>
                      <td className="py-2">{String(u.tier_name)}</td>
                      <td className="py-2 font-semibold">{String(u.searches)}</td>
                      <td className="py-2 text-slate-500">{String(u.last_login_ip || "—")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {/* Expiring Soon + Tier Distribution */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-bold text-slate-900">方案人數與 3 日內到期提醒</h2>
              <div className="mb-3 flex flex-wrap gap-2">
                {((analytics.tier_breakdown as Record<string, unknown>[]) || []).map((t) => (
                  <span key={String(t.tier_key)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold">
                    {String(t.tier_name)}：{String(t.member_count)} 人
                  </span>
                ))}
              </div>
              <div className="space-y-1.5 text-xs">
                {((analytics.expiring_soon as Record<string, unknown>[]) || []).length === 0 ? (
                  <p className="text-slate-400">未來 3 天內沒有即將到期的會員方案</p>
                ) : (
                  ((analytics.expiring_soon as Record<string, unknown>[]) || []).map((u) => (
                    <div key={String(u.id)} className="flex justify-between rounded bg-amber-50 px-3 py-2 text-amber-900">
                      <span>{String(u.email)}（{String(u.tier_key)}）</span>
                      <span>到期：{String(u.tier_expires_at).slice(0, 10)}</span>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* VPS Sync Logs */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-bold text-slate-900">VPS 日終同步 Turso 紀錄</h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">日期</th>
                    <th className="py-2">狀態</th>
                    <th className="py-2">彙總筆數</th>
                    <th className="py-2">同步時間</th>
                  </tr>
                </thead>
                <tbody>
                  {((analytics.recent_syncs as Record<string, unknown>[]) || []).map((s) => (
                    <tr key={String(s.id)} className="border-b border-slate-100">
                      <td className="py-2">{String(s.sync_date)}</td>
                      <td className="py-2">
                        <span className={s.status === "ok" ? "text-emerald-700 font-semibold" : "text-red-700 font-semibold"}>
                          {String(s.status)}
                        </span>
                      </td>
                      <td className="py-2">{String(s.summaries_synced)}</td>
                      <td className="py-2 text-slate-500">{String(s.created_at).slice(0, 16).replace("T", " ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: SETTINGS & DEMO */}
      {tab === "settings" && settings && (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">系統總開關</h2>
            {(
              [
                ["is_public", "網站公開開放（關閉後僅管理員與白名單可進入）"],
                ["registration_enabled", "開放新會員自主註冊（關閉後顯示「目前暫停註冊」）"],
                ["deduplicate_daily_search", "同日重複查詢同一路線方向+日期不重複扣次"],
                ["show_popular_routes", "首頁顯示今日熱門搜尋路線 Top 3 排行榜"],
              ] as [keyof SiteSettings, string][]
            ).map(([field, label]) => (
              <label key={field} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3 text-sm">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings[field])}
                  onChange={(e) => setSettings({ ...settings, [field]: e.target.checked })}
                  className="h-4 w-4 accent-sky-700"
                />
              </label>
            ))}

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">同 IP 多帳號警示門檻</label>
                <input
                  type="number"
                  min={2}
                  value={settings.anomaly_same_ip_accounts_threshold}
                  onChange={(e) =>
                    setSettings({ ...settings, anomaly_same_ip_accounts_threshold: Number(e.target.value) })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">單帳號同日多 IP 門檻</label>
                <input
                  type="number"
                  min={2}
                  value={settings.anomaly_user_ips_daily_threshold}
                  onChange={(e) =>
                    setSettings({ ...settings, anomaly_user_ips_daily_threshold: Number(e.target.value) })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            </div>

            <button
              onClick={() => saveSettings(settings)}
              className="w-full rounded-lg bg-sky-700 py-2.5 text-sm font-semibold text-white hover:bg-sky-800"
            >
              儲存系統設定
            </button>
          </section>

          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">首頁昨日示範（Demo）路線與欄位</h2>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">篩選路線選擇器</label>
              <input
                type="text"
                value={demoFilter}
                onChange={(e) => setDemoFilter(e.target.value)}
                placeholder="輸入精準路線號（如 1、1A、968）"
                className="mb-2 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
              <select
                value={settings.demo_route_id || ""}
                onChange={(e) => setSettings({ ...settings, demo_route_id: e.target.value || null })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">（不顯示 Demo 路線）</option>
                {filteredRoutes.map((r) => (
                  <option key={r.route_id} value={r.route_id}>
                    {r.route} ({r.bound === "O" ? "去程" : "回程"} · {r.service_type}) {r.origin_tc} → {r.destination_tc}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium text-slate-600">Demo 允許顯示欄位：</div>
              <div className="grid grid-cols-2 gap-2">
                {ALL_COLUMNS.map((col) => {
                  const checked = settings.demo_visible_columns.includes(col.key);
                  return (
                    <label key={col.key} className="flex items-center gap-2 rounded-lg border border-slate-100 p-2 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const rawNext = e.target.checked
                            ? [...settings.demo_visible_columns, col.key]
                            : settings.demo_visible_columns.filter((k) => k !== col.key);
                          setSettings({ ...settings, demo_visible_columns: sanitizeColumns(rawNext) });
                        }}
                      />
                      <span>{col.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <button
              onClick={() => saveSettings(settings)}
              className="w-full rounded-lg bg-sky-700 py-2.5 text-sm font-semibold text-white hover:bg-sky-800"
            >
              儲存 Demo 設定
            </button>
          </section>
        </div>
      )}

      {/* TAB 3: DYNAMIC TIERS */}
      {tab === "tiers" && (
        <div className="space-y-4">
          <form onSubmit={createTier} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">新增方案代碼（英文數字）</label>
              <input
                type="text"
                required
                value={newTierKey}
                onChange={(e) => setNewTierKey(e.target.value)}
                placeholder="例如 vip"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">顯示名稱</label>
              <input
                type="text"
                required
                value={newTierName}
                onChange={(e) => setNewTierName(e.target.value)}
                placeholder="例如 VIP 版"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <button type="submit" className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white">
              ＋ 新增 Tier
            </button>
          </form>

          <div className="grid gap-4 lg:grid-cols-2">
            {tiers.map((tier, idx) => {
              const updateLocal = (patch: Partial<TierConfig>) => {
                setTiers((prev) => prev.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
              };
              return (
                <section key={tier.tier_key} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-base font-bold text-slate-900">{tier.display_name}</span>
                      <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                        {tier.tier_key}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={tier.is_default}
                          onChange={(e) => updateLocal({ is_default: e.target.checked })}
                        />
                        新註冊預設
                      </label>
                      {!tier.is_default && (
                        <button
                          type="button"
                          onClick={() => deleteTier(tier.tier_key)}
                          className="rounded border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50"
                        >
                          刪除
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-slate-500">方案代碼（英文數字）</label>
                      <input
                        type="text"
                        value={tierKeyDrafts[tier.tier_key] ?? tier.tier_key}
                        onChange={(e) =>
                          setTierKeyDrafts((prev) => ({ ...prev, [tier.tier_key]: e.target.value }))
                        }
                        placeholder="例如 basic"
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">顯示名稱</label>
                      <input
                        type="text"
                        value={tier.display_name}
                        onChange={(e) => updateLocal({ display_name: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-500">最遠查詢天數（1-14）</label>
                      <input
                        type="number"
                        min={1}
                        max={14}
                        value={tier.max_lookback_days}
                        onChange={(e) => updateLocal({ max_lookback_days: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 text-xs">
                    <label className="flex items-center gap-1.5 font-medium">
                      <input
                        type="checkbox"
                        checked={tier.allow_14d_overview}
                        onChange={(e) => updateLocal({ allow_14d_overview: e.target.checked })}
                      />
                      開放「一次睇晒 14 天」
                    </label>
                    <label className="flex items-center gap-1.5 font-medium">
                      <input
                        type="checkbox"
                        checked={tier.allow_csv_export}
                        onChange={(e) => updateLocal({ allow_csv_export: e.target.checked })}
                      />
                      開放「匯出 CSV」
                    </label>
                  </div>

                  <div>
                    <div className="mb-1.5 text-xs font-semibold text-slate-600">可見欄位：</div>
                    <div className="grid grid-cols-2 gap-1.5 text-xs">
                      {ALL_COLUMNS.map((c) => {
                        const checked = tier.visible_columns.includes(c.key);
                        return (
                          <label key={c.key} className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const rawNext = e.target.checked
                                  ? [...tier.visible_columns, c.key]
                                  : tier.visible_columns.filter((k) => k !== c.key);
                                updateLocal({ visible_columns: sanitizeColumns(rawNext) });
                              }}
                            />
                            <span>{c.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 text-xs font-semibold text-slate-600">Mon–Sun 每日搜尋上限：</div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {WEEKDAYS.map(({ key, label }) => {
                        const val = tier.weekly_limits[key];
                        const isUnlimited = val === null;
                        return (
                          <div key={key} className="rounded-lg border border-slate-100 bg-slate-50 p-2 text-xs">
                            <div className="mb-1 flex items-center justify-between">
                              <span className="font-semibold">{label}</span>
                              <label className="flex items-center gap-1 text-[11px] text-slate-600">
                                <input
                                  type="checkbox"
                                  checked={isUnlimited}
                                  onChange={(e) => {
                                    updateLocal({
                                      weekly_limits: {
                                        ...tier.weekly_limits,
                                        [key]: e.target.checked ? null : 5,
                                      },
                                    });
                                  }}
                                />
                                不設限
                              </label>
                            </div>
                            <input
                              type="number"
                              min={0}
                              disabled={isUnlimited}
                              value={isUnlimited ? "" : val}
                              placeholder="無上限"
                              onChange={(e) =>
                                updateLocal({
                                  weekly_limits: {
                                    ...tier.weekly_limits,
                                    [key]: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
                                  },
                                })
                              }
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 disabled:bg-slate-100"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => saveTier(tier)}
                    className="w-full rounded-lg bg-sky-700 py-2 text-sm font-semibold text-white hover:bg-sky-800"
                  >
                    儲存此方案設定
                  </button>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: USERS & INVITES */}
      {tab === "users" && (
        <div className="space-y-4">
          <form onSubmit={handleCreateUser} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">新增會員／發送邀請（關閉註冊時亦可使用）</h2>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setCreateMode("create")}
                  className={`rounded-md px-3 py-1.5 font-semibold ${
                    createMode === "create" ? "bg-white text-sky-700 shadow-xs" : "text-slate-600"
                  }`}
                >
                  直接建立帳號
                </button>
                <button
                  type="button"
                  onClick={() => setCreateMode("invite")}
                  className={`rounded-md px-3 py-1.5 font-semibold ${
                    createMode === "invite" ? "bg-white text-sky-700 shadow-xs" : "text-slate-600"
                  }`}
                >
                  產生邀請連結／寄信
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">電郵地址</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              {createMode === "create" && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">預設密碼（最少 8 字）</label>
                  <input
                    type="text"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">方案（Tier）</label>
                <select
                  value={newUserTier}
                  onChange={(e) => setNewUserTier(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                >
                  {tiers.map((t) => (
                    <option key={t.tier_key} value={t.tier_key}>
                      {t.display_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">方案限期</label>
                <select
                  value={newExpiryMode}
                  onChange={(e) => setNewExpiryMode(e.target.value as "permanent" | "days" | "date")}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                >
                  <option value="permanent">永久有效</option>
                  <option value="days">指定有效天數</option>
                  <option value="date">指定到期日</option>
                </select>
              </div>
              {newExpiryMode === "days" && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">天數（自然日完結）</label>
                  <input
                    type="number"
                    min={1}
                    value={newExpiryDays}
                    onChange={(e) => setNewExpiryDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              )}
              {newExpiryMode === "date" && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">到期日期</label>
                  <input
                    type="date"
                    required
                    value={newExpiryDate}
                    onChange={(e) => setNewExpiryDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={newWhitelist}
                  onChange={(e) => setNewWhitelist(e.target.checked)}
                />
                加入不公開測試白名單
              </label>
              <button type="submit" className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white">
                {createMode === "create" ? "建立會員帳號" : "建立邀請"}
              </button>
            </div>

            {latestInviteUrl && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs">
                <span className="truncate font-mono text-sky-900">{latestInviteUrl}</span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(latestInviteUrl)}
                  className="rounded bg-sky-700 px-2.5 py-1 font-semibold text-white"
                >
                  複製連結
                </button>
              </div>
            )}
          </form>

          {invites.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-2 text-sm font-bold text-slate-900">待註冊邀請名單（{invites.length}）</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2">電郵</th>
                      <th className="py-2">方案</th>
                      <th className="py-2">白名單</th>
                      <th className="py-2">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invites.map((inv) => (
                      <tr key={inv.email} className="border-b border-slate-100">
                        <td className="py-2">{inv.email}</td>
                        <td className="py-2">{inv.tier_key}</td>
                        <td className="py-2">{inv.allow_when_private ? "是" : "否"}</td>
                        <td className="flex gap-2 py-2">
                          <button
                            onClick={() => navigator.clipboard.writeText(inv.invite_url)}
                            className="rounded border border-slate-300 px-2 py-1"
                          >
                            複製連結
                          </button>
                          <button
                            onClick={() => patchUser({ action: "revoke_invite", email: inv.email }, "已撤銷邀請")}
                            className="rounded border border-red-200 px-2 py-1 text-red-600"
                          >
                            撤銷
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">會員列表（{filteredUsers.length}）</h3>
              <input
                type="text"
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                placeholder="搜尋電郵…"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="px-2 py-2">電郵／角色</th>
                    <th className="px-2 py-2">方案與到期</th>
                    <th className="px-2 py-2">今日已用 / 上限</th>
                    <th className="px-2 py-2">最近登入 IP／裝置</th>
                    <th className="px-2 py-2">不公開白名單</th>
                    <th className="px-2 py-2">狀態</th>
                    <th className="px-2 py-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="border-b border-slate-100">
                      <td className="px-2 py-2">
                        <div className="font-semibold text-slate-900">{u.email}</div>
                        <div className="text-[11px] text-slate-500">{u.role === "admin" ? "管理員" : "會員"}</div>
                      </td>
                      <td className="px-2 py-2">
                        <span className="rounded bg-sky-50 px-2 py-0.5 font-semibold text-sky-700">
                          {u.tier_name}
                        </span>
                        {u.tier_expires_at && (
                          <div className="mt-0.5 text-[11px] text-amber-700">
                            至 {u.tier_expires_at.slice(0, 10)}（原：{u.fallback_tier_key || "基本"}）
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-2 font-medium">
                        {u.role === "admin"
                          ? "管理員無限制"
                          : `${u.used_today} / ${u.daily_limit_today === null ? "不設限" : u.daily_limit_today}`}
                      </td>
                      <td className="px-2 py-2 text-[11px] text-slate-600">
                        <div>{u.last_login_ip || "—"}</div>
                        <div>{u.last_login_device || "—"}</div>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          checked={u.allow_when_private}
                          onChange={(e) =>
                            patchUser(
                              { action: "toggle_whitelist", user_id: u.id, allow_when_private: e.target.checked },
                              "已更新白名單設定"
                            )
                          }
                        />
                      </td>
                      <td className="px-2 py-2">
                        <button
                          onClick={() =>
                            patchUser(
                              { action: "toggle_active", user_id: u.id, is_active: !u.is_active },
                              u.is_active ? "已停用帳號" : "已重新啟用帳號"
                            )
                          }
                          className={`rounded px-2 py-1 font-semibold ${
                            u.is_active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                          }`}
                        >
                          {u.is_active ? "正常" : "已停用"}
                        </button>
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap gap-1">
                          <button
                            onClick={() => {
                              setEditingUser(u);
                              setEditTierKey(u.tier_key);
                              setEditExpiryMode(u.tier_expires_at ? "days" : "permanent");
                            }}
                            className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-50"
                          >
                            改方案／設限期
                          </button>
                          {u.tier_expires_at && (
                            <>
                              <button
                                onClick={() =>
                                  patchUser({ action: "extend_tier", user_id: u.id, extend_days: 30 }, "已延續 30 天")
                                }
                                className="rounded border border-sky-300 px-2 py-1 text-sky-700 hover:bg-sky-50"
                              >
                                +30天
                              </button>
                              <button
                                onClick={() =>
                                  patchUser({ action: "revert_tier", user_id: u.id }, "已降回原方案")
                                }
                                className="rounded border border-amber-300 px-2 py-1 text-amber-700 hover:bg-amber-50"
                              >
                                退回原級
                              </button>
                            </>
                          )}
                          <button
                            onClick={() =>
                              patchUser({ action: "reset_quota", user_id: u.id }, "已重設該會員今日搜尋次數")
                            }
                            className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-50"
                          >
                            重設今日次數
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {editingUser && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-lg">
                <h3 className="text-base font-bold text-slate-900">
                  調整方案：{editingUser.email}
                </h3>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">目標方案</label>
                  <select
                    value={editTierKey}
                    onChange={(e) => setEditTierKey(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {tiers.map((t) => (
                      <option key={t.tier_key} value={t.tier_key}>
                        {t.display_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">限期設定</label>
                  <select
                    value={editExpiryMode}
                    onChange={(e) => setEditExpiryMode(e.target.value as "permanent" | "days" | "date")}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="permanent">永久有效</option>
                    <option value="days">有效 N 天（到期自動退回原級）</option>
                    <option value="date">指定到期日期</option>
                  </select>
                </div>
                {editExpiryMode === "days" && (
                  <input
                    type="number"
                    min={1}
                    value={editExpiryDays}
                    onChange={(e) => setEditExpiryDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                )}
                {editExpiryMode === "date" && (
                  <input
                    type="date"
                    value={editExpiryDate}
                    onChange={(e) => setEditExpiryDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    onClick={() => setEditingUser(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm"
                  >
                    取消
                  </button>
                  <button
                    onClick={async () => {
                      await patchUser(
                        {
                          action: "update_tier",
                          user_id: editingUser.id,
                          tier_key: editTierKey,
                          expiry_mode: editExpiryMode,
                          expiry_days: editExpiryDays,
                          expiry_date: editExpiryDate,
                        },
                        "已更新會員方案與限期"
                      );
                      setEditingUser(null);
                    }}
                    className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white"
                  >
                    確定儲存
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: IP SEARCH & ANOMALIES */}
      {tab === "ip" && ipData && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadIpAnomalies(ipQuery);
            }}
            className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <input
              type="text"
              value={ipQuery}
              onChange={(e) => setIpQuery(e.target.value)}
              placeholder="輸入 IP 位址（如 203.186...）或會員電郵反查過去 30 天登入紀錄"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button type="submit" className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white">
              IP / 會員反查
            </button>
          </form>

          {((ipData.search_results as Record<string, unknown>[]) || []).length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-2 text-sm font-bold text-slate-900">搜尋結果（最近 200 筆）</h3>
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2">時間</th>
                      <th className="py-2">電郵</th>
                      <th className="py-2">IP 位址</th>
                      <th className="py-2">裝置／瀏覽器</th>
                      <th className="py-2">方式</th>
                    </tr>
                  </thead>
                  <tbody>
                    {((ipData.search_results as Record<string, unknown>[]) || []).map((r) => (
                      <tr key={String(r.id)} className="border-b border-slate-100">
                        <td className="py-1.5 text-slate-500">{String(r.created_at).slice(0, 19).replace("T", " ")}</td>
                        <td className="py-1.5 font-medium">{String(r.email)}</td>
                        <td className="py-1.5 font-mono">{String(r.ip_address)}</td>
                        <td className="py-1.5">{String(r.device_label)}</td>
                        <td className="py-1.5 text-slate-500">{String(r.login_method)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            {/* Same IP multi-account */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-sm font-bold text-slate-900">自動偵測：同 IP 多帳號（過去 30 天）</h3>
              <div className="space-y-3">
                {(((ipData.anomalies as Record<string, unknown>)?.same_ip_multi_account as Record<string, unknown>[]) || []).length === 0 ? (
                  <p className="text-xs text-slate-400">目前未發現同 IP 多帳號異常</p>
                ) : (
                  (((ipData.anomalies as Record<string, unknown>)?.same_ip_multi_account as Record<string, unknown>[]) || []).map((a) => (
                    <div key={String(a.ip_address)} className="rounded-xl border border-slate-200 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span
                            className={`mr-2 rounded px-2 py-0.5 font-bold ${
                              a.risk_level === "high" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {a.risk_level === "high" ? "高風險（疑同裝置分身）" : "中風險（不同裝置）"}
                          </span>
                          <span className="font-mono font-semibold">{String(a.ip_address)}</span>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            onClick={() => {
                              setIpQuery(String(a.ip_address));
                              loadIpAnomalies(String(a.ip_address));
                            }}
                            className="rounded border border-slate-300 px-2 py-1"
                          >
                            查明細
                          </button>
                          <button
                            onClick={async () => {
                              await fetch("/api/admin/ip-anomalies", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  action: "ignore",
                                  anomaly_type: "same_ip_multi_account",
                                  subject_key: String(a.ip_address),
                                }),
                              });
                              loadIpAnomalies();
                            }}
                            className="rounded border border-slate-300 px-2 py-1 text-slate-600"
                          >
                            忽略
                          </button>
                        </div>
                      </div>
                      <ul className="mt-2 space-y-1">
                        {((a.accounts as Record<string, unknown>[]) || []).map((acc) => (
                          <li key={String(acc.user_id)} className="flex items-center justify-between rounded bg-slate-50 px-2 py-1">
                            <span>
                              {String(acc.email)}（{String(acc.tier_key)}）·{" "}
                              <span className="text-slate-500">{((acc.devices as string[]) || []).join(", ")}</span>
                            </span>
                            {Boolean(acc.is_active) && (
                              <button
                                onClick={() =>
                                  patchUser({ action: "toggle_active", user_id: acc.user_id, is_active: false }, "已停用該帳號")
                                }
                                className="text-red-600 hover:underline"
                              >
                                停用
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Single account multi-IP */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-sm font-bold text-slate-900">自動偵測：單帳號單日多 IP／多裝置</h3>
              <div className="space-y-3">
                {(((ipData.anomalies as Record<string, unknown>)?.multi_ip_single_account as Record<string, unknown>[]) || []).length === 0 ? (
                  <p className="text-xs text-slate-400">目前未發現疑似多人共用帳號異常</p>
                ) : (
                  (((ipData.anomalies as Record<string, unknown>)?.multi_ip_single_account as Record<string, unknown>[]) || []).map((a) => (
                    <div key={`${a.user_id}-${a.hk_day}`} className="rounded-xl border border-slate-200 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span
                            className={`mr-2 rounded px-2 py-0.5 font-bold ${
                              a.risk_level === "high" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {a.risk_level === "high" ? "高風險（多裝置共用）" : "中風險"}
                          </span>
                          <span className="font-semibold">{String(a.email)}</span>
                        </div>
                        <button
                          onClick={async () => {
                            await fetch("/api/admin/ip-anomalies", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                action: "ignore",
                                anomaly_type: "multi_ip_single_account",
                                subject_key: String(a.user_id),
                              }),
                            });
                            loadIpAnomalies();
                          }}
                          className="rounded border border-slate-300 px-2 py-1 text-slate-600"
                        >
                          忽略
                        </button>
                      </div>
                      <div className="mt-1.5 text-slate-600">
                        日期：{String(a.hk_day)} · {String(a.distinct_ips)} 個 IP · {String(a.distinct_devices)} 種裝置
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500">
                        {((a.ips as string[]) || []).join(", ")}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
