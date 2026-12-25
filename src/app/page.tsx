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
      <main className="mx-auto max-w-5xl p-6 text-center text-sm text-slate-500">
        正在載入系統資訊…
      </main>
    );
  }

  if (home && !home.can_access) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center p-6">
        <div className="w-full rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-3 inline-flex rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
            系統維護／內部測試中
          </div>
          <h1 className="text-2xl font-bold text-slate-900">巴士班次間距監察系統</h1>
          <p className="mt-3 text-sm text-slate-600">
            {me?.authenticated
              ? "目前網站處於非公開測試模式，請等待管理員將您的帳號加入白名單或網站正式公開。"
              : "網站目前處於非公開測試模式，僅限管理員及指定白名單成員進入。"}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {me?.authenticated ? (
              <button
                onClick={handleLogout}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                登出目前帳號（{me.user?.email || ""}）
              </button>
            ) : (
              <>
                <Link
                  href="/login"
                  className="rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-800"
                >
                  授權帳號登入
                </Link>
                {home.registration_enabled && (
                  <Link
                    href="/register"
                    className="rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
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
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            巴士總站班次間距監察系統
          </h1>
          <p className="mt-1 text-xs text-slate-500 sm:text-sm">
            每日自動收集巴士總站 ETA 預報並按香港時間（UTC+8）整理過去 14 天每小時班次間距統計
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {me?.authenticated ? (
            <>
              <Link
                href="/dashboard"
                className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
              >
                進入搜尋 Dashboard
              </Link>
              {me.user?.role === "admin" && (
                <Link
                  href="/admin"
                  className="rounded-lg border border-sky-700 px-4 py-2 text-sm font-semibold text-sky-700 hover:bg-sky-50"
                >
                  管理後台
                </Link>
              )}
              <button
                onClick={handleLogout}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"
              >
                登出
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
              >
                會員登入
              </Link>
              {home?.registration_enabled && (
                <Link
                  href="/register"
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  註冊帳號
                </Link>
              )}
            </>
          )}
        </div>
      </header>

      {/* Intro + Popular Routes Leaderboard */}
      <section className="grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:col-span-2">
          <h2 className="text-base font-bold text-slate-900">系統簡介與數據說明</h2>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li>• 每天 24 小時定時監察各巴士路線總站之 ETA1 與 ETA2 到站預報時間差。</li>
            <li>• 數據以香港時間自然日為準，每日凌晨完成整合並保留最近 14 天紀錄。</li>
            <li>• 等候範圍與班次變化間距以整數分鐘區間呈現（例如 <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">15-20</code>）；登入會員後可按路線、方向及日期進行查詢。</li>
          </ul>
        </div>

        {home?.show_popular_routes && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">今日熱門搜尋路線</h2>
              <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700">
                Top 3
              </span>
            </div>
            {home.popular_routes.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">今日暫未有足夠搜尋紀錄</p>
            ) : (
              <ol className="mt-3 space-y-2">
                {home.popular_routes.map((item) => (
                  <li
                    key={item.rank}
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5"
                  >
                    <span className="text-xs font-bold text-sky-700">第 {item.rank} 名</span>
                    <span className="text-base font-bold text-slate-900">{item.route}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </section>

      {/* Public Demo Route Yesterday */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">示範路線數據（昨日）</h2>
            {home?.demo ? (
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                <span>
                  路線 {home.demo.route.route} ·{" "}
                  {home.demo.route.bound === "O" ? "去程" : "回程"} · 服務{" "}
                  {home.demo.route.service_type}（{home.demo.route.origin_tc} →{" "}
                  {home.demo.route.destination_tc}）· 日期 {home.demo.date}
                </span>
                {Boolean(home.demo.route.is_joint) && (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
                    聯營線・僅統計單邊班次
                  </span>
                )}
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-slate-400">管理員尚未指定示範路線</p>
            )}
          </div>
          {!me?.authenticated && (
            <Link
              href="/login"
              className="text-xs font-semibold text-sky-700 hover:underline"
            >
              登入查詢更多路線 →
            </Link>
          )}
        </div>

        {Boolean(home?.demo?.route?.is_joint) && (
          <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900">
            此示範路線屬聯營路線，下表<span className="font-semibold">僅統計其中一間營運商之班次</span>；顯示「—」或僅顯示開出時間的時段可能由另一聯營公司營運。
          </div>
        )}

        {home?.demo && home.demo.visible_columns.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs text-slate-500">內容只供參考,如有疑問,請聯絡巴士公司查詢</p>
            <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                  <th className="px-3 py-2.5">時段（HKT）</th>
                  {home.demo.visible_columns.map((col) => (
                    <th key={col} className="px-3 py-2.5">
                      {home.demo!.column_labels?.[col] || COL_LABELS[col] || col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {home.demo.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={home.demo.visible_columns.length + 1}
                      className="px-3 py-6 text-center text-slate-400"
                    >
                      昨日暫無該示範路線之彙總資料
                    </td>
                  </tr>
                ) : (
                  home.demo.rows.map((row) => (
                    <tr key={String(row.hour_start)} className="border-b border-slate-100">
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700">
                        {row.hour_label}
                      </td>
                      {home.demo!.visible_columns.map((col) => (
                        <td
                          key={col}
                          className={
                            col === "headway_sequence"
                              ? "min-w-[140px] max-w-xs whitespace-normal px-3 py-2 text-slate-800"
                              : "whitespace-nowrap px-3 py-2 text-slate-800"
                          }
                        >
                          {row[col] === null || row[col] === undefined ? "—" : String(row[col])}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          </div>
        ) : (
          <div className="py-6 text-center text-sm text-slate-400">
            目前沒有示範數據可顯示。
          </div>
        )}
      </section>
    </main>
  );
}
