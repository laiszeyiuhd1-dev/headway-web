"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ALL_COLUMNS, type ColumnKey } from "@/lib/headway";

interface HomePayload {
  is_public: boolean;
  can_access: boolean;
  registration_enabled: boolean;
  google_enabled: boolean;
  show_popular_routes: boolean;
  popular_routes: { rank: number; route: string }[];
  demo: {
    date: string;
    route: {
      route_id: string;
      route: string;
      bound: string;
      service_type: string;
      origin_tc: string;
      destination_tc: string;
      is_joint?: number | boolean;
    };
    visible_columns: ColumnKey[];
    column_labels?: Record<string, string>;
    rows: Record<string, string | number | null>[];
  } | null;
}

interface MePayload {
  authenticated: boolean;
  blockedByPrivateMode?: boolean;
  user?: {
    email: string;
    role: "member" | "admin";
  };
}

const COL_LABELS = Object.fromEntries(ALL_COLUMNS.map((c) => [c.key, c.label]));

function BrandBadge() {
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-600 to-cyan-600 text-white shadow-sm shadow-sky-600/20">
      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="4" y="4" width="16" height="14" rx="3" />
        <path d="M4 11h16" />
        <circle cx="8" cy="14.5" r="1" fill="currentColor" />
        <circle cx="16" cy="14.5" r="1" fill="currentColor" />
        <path d="M7 18v2M17 18v2" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-100 text-xs font-bold text-amber-800 ring-1 ring-amber-300">
        1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-700 ring-1 ring-slate-300">
        2
      </span>
    );
  }
  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-orange-100 text-xs font-bold text-orange-800 ring-1 ring-orange-200">
      {rank}
    </span>
  );
}

export default function HomePage() {
  const [home, setHome] = useState<HomePayload | null>(null);
  const [me, setMe] = useState<MePayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch("/api/public/home").then((r) => r.json()),
      fetch("/api/auth/me").then((r) => r.json()),
    ])
      .then(([h, m]) => {
        setHome(h);
        setMe(m);
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.reload();
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50">
        <div className="h-16 border-b border-slate-200 bg-white/80" />
        <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
          <div className="h-56 animate-pulse rounded-3xl bg-slate-200/80" />
          <div className="grid gap-4 md:grid-cols-3">
            <div className="h-36 animate-pulse rounded-2xl bg-white shadow-xs md:col-span-2" />
            <div className="h-36 animate-pulse rounded-2xl bg-white shadow-xs" />
          </div>
          <div className="h-64 animate-pulse rounded-2xl bg-white shadow-xs" />
        </main>
      </div>
    );
  }

  if (home && !home.can_access) {
    return (
      <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-gradient-to-b from-slate-100 via-slate-50 to-sky-50/40 p-6">
        <div className="pointer-events-none absolute -top-24 h-72 w-72 rounded-full bg-sky-200/30 blur-3xl" />
        <div className="relative w-full max-w-lg rounded-3xl border border-slate-200/90 bg-white p-8 text-center shadow-lg shadow-slate-200/60">
          <div className="mx-auto mb-4 flex justify-center">
            <BrandBadge />
          </div>
          <div className="mx-auto mb-3 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200/80">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            系統維護／內部測試中
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">巴士班次間距監察系統</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            {me?.authenticated
              ? "目前網站處於非公開測試模式，請等待管理員將您的帳號加入白名單或網站正式公開。"
              : "網站目前處於非公開測試模式，僅限管理員及指定白名單成員進入。"}
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            {me?.authenticated ? (
              <button
                onClick={handleLogout}
                className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
              >
                登出目前帳號（{me.user?.email || ""}）
              </button>
            ) : (
              <>
                <Link
                  href="/login"
                  className="rounded-xl bg-sky-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm shadow-sky-700/20 transition hover:bg-sky-800"
                >
                  授權帳號登入
                </Link>
                {home.registration_enabled && (
                  <Link
                    href="/register"
                    className="rounded-xl border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    註冊帳號
                  </Link>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-900">
      {/* Top Navbar */}
      <nav className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <BrandBadge />
            <div className="text-sm font-bold tracking-tight text-slate-900 sm:text-base">
              巴士路線表現監察系統
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {me?.authenticated ? (
              <>
                <Link
                  href="/dashboard"
                  className="rounded-xl bg-sky-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-sky-800 sm:text-sm"
                >
                  進入搜尋系統
                </Link>
                {me.user?.role === "admin" && (
                  <Link
                    href="/admin"
                    className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-800 transition hover:bg-sky-100 sm:text-sm"
                  >
                    管理後台
                  </Link>
                )}
                <button
                  onClick={handleLogout}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 sm:text-sm"
                >
                  登出
                </button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="rounded-xl bg-sky-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-sky-800 sm:text-sm"
                >
                  會員登入
                </Link>
                {home?.registration_enabled && (
                  <Link
                    href="/register"
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 sm:text-sm"
                  >
                    註冊帳號
                  </Link>
                )}
              </>
            )}
          </div>
        </div>
      </nav>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {/* Hero Banner */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-sky-950 to-slate-900 px-6 py-8 text-white shadow-lg shadow-slate-900/10 sm:px-10 sm:py-10">
          <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-cyan-400/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-sky-500/15 blur-3xl" />

          <div className="relative flex flex-col justify-between gap-6 md:flex-row md:items-center">
            <div className="space-y-3">
              <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">
                一站式平台，
                <span className="bg-gradient-to-r from-cyan-300 to-sky-200 bg-clip-text text-transparent">
                  監察路線表現
                </span>
              </h1>
              <p className="text-sm text-slate-300 sm:text-base">
                輕鬆掌握及對比各巴士路線服務表現
                <span className="mt-1 block text-xs text-slate-400">*只限九巴</span>
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-3">
              {me?.authenticated ? (
                <Link
                  href="/dashboard"
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-md shadow-cyan-500/20 transition hover:bg-cyan-400"
                >
                  立即查詢路線
                  <span aria-hidden="true">→</span>
                </Link>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-md shadow-cyan-500/20 transition hover:bg-cyan-400"
                  >
                    登入查詢路線
                    <span aria-hidden="true">→</span>
                  </Link>
                  {home?.registration_enabled && (
                    <Link
                      href="/register"
                      className="rounded-xl border border-white/25 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20"
                    >
                      註冊帳號
                    </Link>
                  )}
                </>
              )}
              <a
                href="#demo-section"
                className="rounded-xl border border-white/15 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-white/10"
              >
                示範數據
              </a>
            </div>
          </div>
        </section>

        {/* Popular Routes (optional) */}
        {home?.show_popular_routes && (
          <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">今日熱門搜尋路線</h2>
                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-200/70">
                  Top 3
                </span>
              </div>
              {home.popular_routes.length === 0 ? (
                <span className="text-xs text-slate-400">今日暫未有足夠搜尋紀錄</span>
              ) : (
                <div className="flex flex-wrap items-center gap-2.5">
                  {home.popular_routes.map((item) => (
                    <div
                      key={item.rank}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-1.5"
                    >
                      <RankBadge rank={item.rank} />
                      <span className="font-mono text-sm font-bold text-slate-900">{item.route}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Public Demo Route Yesterday */}
        <section
          id="demo-section"
          className="rounded-3xl border border-slate-200/90 bg-white p-5 shadow-sm sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">示範路線數據（昨日）</h2>
                {home?.demo && (
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                    {home.demo.date}
                  </span>
                )}
              </div>
              {home?.demo ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="inline-flex items-center rounded-lg bg-sky-700 px-2.5 py-0.5 font-mono text-xs font-bold text-white">
                    {home.demo.route.route}
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                    {home.demo.route.bound === "O" ? "去程" : "回程"} · 服務 {home.demo.route.service_type}
                  </span>
                  <span className="font-medium text-slate-700">
                    {home.demo.route.origin_tc} → {home.demo.route.destination_tc}
                  </span>
                  {Boolean(home.demo.route.is_joint) && (
                    <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                      聯營線・僅統計單邊班次
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-400">管理員尚未指定示範路線</p>
              )}
            </div>

            <Link
              href={me?.authenticated ? "/dashboard" : "/login"}
              className="inline-flex items-center gap-1 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-800 transition hover:bg-sky-100"
            >
              {me?.authenticated ? "前往查詢更多路線" : "登入查詢更多路線"}
              <span aria-hidden="true">→</span>
            </Link>
          </div>

          {Boolean(home?.demo?.route?.is_joint) && (
            <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50/75 px-4 py-3 text-xs leading-relaxed text-amber-900">
              此示範路線屬聯營路線，下表<span className="font-semibold">僅統計其中一間營運商之班次</span>；顯示「—」或僅顯示開出時間的時段可能由另一聯營公司營運。
            </div>
          )}

          {home?.demo && home.demo.visible_columns.length > 0 ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <svg className="h-3.5 w-3.5 shrink-0 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v5M12 8h.01" strokeLinecap="round" />
                </svg>
                <span>內容只供參考,如有疑問,請聯絡巴士公司查詢</span>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-200/80">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/90 text-xs font-semibold text-slate-600">
                      <th className="sticky left-0 z-10 bg-slate-50 px-3.5 py-3 whitespace-nowrap">時段（HKT）</th>
                      {home.demo.visible_columns.map((col) => (
                        <th key={col} className="whitespace-nowrap px-3.5 py-3">
                          {home.demo!.column_labels?.[col] || COL_LABELS[col] || col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {home.demo.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={home.demo.visible_columns.length + 1}
                          className="px-4 py-8 text-center text-slate-400"
                        >
                          昨日暫無該示範路線之彙總資料
                        </td>
                      </tr>
                    ) : (
                      home.demo.rows.map((row) => (
                        <tr key={String(row.hour_start)} className="transition hover:bg-sky-50/35">
                          <td className="sticky left-0 whitespace-nowrap bg-white px-3.5 py-2.5 font-mono text-xs font-semibold text-slate-700 sm:text-sm">
                            {row.hour_label}
                          </td>
                          {home.demo!.visible_columns.map((col) => {
                            const rawVal = row[col];
                            const display = rawVal === null || rawVal === undefined ? "—" : String(rawVal);
                            const isEmpty = display === "—";
                            const isRangeCol = col === "headway_range" || col === "headway_sequence_range";
                            return (
                              <td
                                key={col}
                                className={
                                  col === "headway_sequence"
                                    ? "min-w-[160px] max-w-sm whitespace-normal px-3.5 py-2.5 text-slate-800 tabular-nums"
                                    : "whitespace-nowrap px-3.5 py-2.5 text-slate-800 tabular-nums"
                                }
                              >
                                {isEmpty ? (
                                  <span className="text-slate-300">—</span>
                                ) : isRangeCol ? (
                                  <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-800">
                                    {display}
                                  </span>
                                ) : (
                                  display
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 py-10 text-center text-sm text-slate-400">
              目前沒有示範數據可顯示。
            </div>
          )}
        </section>

        <footer className="pb-4 text-center text-xs text-slate-400">
          巴士路線表現監察系統 · 內容只供參考,如有疑問,請聯絡巴士公司查詢
        </footer>
      </main>
    </div>
  );
}
