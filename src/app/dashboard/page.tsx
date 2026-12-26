"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ALL_COLUMNS, type ColumnKey } from "@/lib/headway";

interface MeResponse {
  authenticated: boolean;
  blockedByPrivateMode?: boolean;
  user?: {
    id: string;
    email: string;
    role: "member" | "admin";
    tier_key: string;
    tier_name: string;
    tier_expires_date: string | null;
  };
  permissions?: {
    visible_columns: ColumnKey[];
    allow_csv_export: boolean;
    allow_14d_overview: boolean;
    max_lookback_days: number;
  };
}

interface RouteDirection {
  route_id: string;
  route: string;
  bound: string;
  service_type: string;
  origin_tc: string;
  destination_tc: string;
  is_joint?: number | boolean;
}

interface SearchRow {
  date: string;
  hour: string;
  hour_label: string;
  hour_start: string;
  headway_range?: string;
  avg_headway?: number | null;
  headway_sequence_range?: string;
  headway_sequence?: string;
  sample_count?: number;
  observation_count?: number;
  no_eta_count?: number;
  api_error_count?: number;
  no_headway_count?: number;
}

interface UnlockedItem {
  route_id: string;
  route: string;
  bound: string;
  service_type: string;
  is_joint?: number | boolean;
  target_date: string;
}

const COL_LABELS = Object.fromEntries(ALL_COLUMNS.map((c) => [c.key, c.label]));

function hkPastDates(count: number): string[] {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const todayStr = fmt.format(new Date());
  const out: string[] = [];
  for (let i = 1; i <= count; i++) {
    const d = new Date(`${todayStr}T12:00:00+08:00`);
    d.setUTCDate(d.getUTCDate() - i);
    out.push(fmt.format(d));
  }
  return out;
}

export default function DashboardPage() {
  const router = useRouter();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [queryText, setQueryText] = useState("");
  const [routes, setRoutes] = useState<RouteDirection[]>([]);
  const [loadingRoutes, setLoadingRoutes] = useState(false);
  const [hasSearchedRoutes, setHasSearchedRoutes] = useState(false);
  const [routeSearchHint, setRouteSearchHint] = useState("");
  const [selectedRoute, setSelectedRoute] = useState<RouteDirection | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(() => hkPastDates(1)[0]);
  const [viewMode, setViewMode] = useState<"single" | "14d">("single");
  const [layout14d, setLayout14d] = useState<"matrix" | "list">("matrix");

  const [searching, setSearching] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [result, setResult] = useState<{
    route: RouteDirection;
    mode: "single" | "14d";
    target_date: string;
    visible_columns: ColumnKey[];
    column_labels?: Record<string, string>;
    allow_csv_export: boolean;
    rows: SearchRow[];
  } | null>(null);
  const [unlockedToday, setUnlockedToday] = useState<UnlockedItem[]>([]);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((data: MeResponse) => {
        if (!data.authenticated) {
          router.replace("/login");
          return;
        }
        setMe(data);
      })
      .catch(() => router.replace("/login"));
  }, [router]);

  async function handleSearchRoutes(e: React.FormEvent) {
    e.preventDefault();
    if (!me?.authenticated || me.blockedByPrivateMode) return;
    const trimmed = queryText.trim();
    if (!trimmed) {
      setRouteSearchHint("請輸入路線號碼後再按送出");
      setHasSearchedRoutes(false);
      setRoutes([]);
      return;
    }
    setLoadingRoutes(true);
    setRouteSearchHint("");
    try {
      const resp = await fetch(`/api/routes?q=${encodeURIComponent(trimmed)}`);
      const d = await resp.json();
      setRoutes(d.routes || []);
      setHasSearchedRoutes(true);
    } catch {
      setRouteSearchHint("搜尋路線失敗，請重試");
    } finally {
      setLoadingRoutes(false);
    }
  }

  const dateOptions = useMemo(() => {
    const maxDays = me?.permissions?.max_lookback_days || 14;
    return hkPastDates(maxDays);
  }, [me?.permissions?.max_lookback_days]);

  async function executeSearch(route: RouteDirection, targetDate: string) {
    setSearching(true);
    setSearchError("");
    try {
      const resp = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ route_id: route.route_id, date: targetDate }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setSearchError(data.error || "查詢失敗");
        return;
      }
      setResult(data);
      if (Array.isArray(data.unlocked_today)) {
        setUnlockedToday(data.unlocked_today);
      }
    } catch {
      setSearchError("網路連線發生錯誤，請重試");
    } finally {
      setSearching(false);
    }
  }

  async function handleExportCsv() {
    if (!result) return;
    setExporting(true);
    setSearchError("");
    try {
      const url = `/api/export?route_id=${encodeURIComponent(result.route.route_id)}&date=${encodeURIComponent(
        result.target_date
      )}`;
      const resp = await fetch(url);
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        setSearchError(err.error || "匯出 CSV 失敗");
        return;
      }
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `bus_${result.route.route}_${result.route.bound}_${result.target_date}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch {
      setSearchError("匯出失敗，請重試");
    } finally {
      setExporting(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/");
    router.refresh();
  }

  // Build 14-day matrix data (hours x dates)
  const matrixData = useMemo(() => {
    if (!result || result.mode !== "14d") return null;
    const dates = Array.from(new Set(result.rows.map((r) => r.date))).sort();
    const hours = Array.from({ length: 24 }, (_, i) => {
      const start = String(i).padStart(2, "0");
      const end = String((i + 1) % 24).padStart(2, "0");
      return {
        key: `${start}:00`,
        label: `${start}:00–${end}:00`,
      };
    });
    const cellMap = new Map<string, SearchRow>();
    for (const r of result.rows) {
      cellMap.set(`${r.hour}::${r.date}`, r);
    }
    const primaryKey: ColumnKey = result.visible_columns[0] || "headway_range";
    return { dates, hours, cellMap, primaryKey };
  }, [result]);

  if (!me) {
    return <main className="p-8 text-center text-sm text-slate-500">正在驗證身份…</main>;
  }

  if (me.blockedByPrivateMode) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center p-6">
        <div className="w-full rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">網站目前進行內部測試中</h1>
          <p className="mt-2 text-sm text-slate-600">
            目前系統設為不公開，僅限管理員及白名單成員進入。
          </p>
          <button
            onClick={handleLogout}
            className="mt-5 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            登出
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">巴士服務表現查詢</h1>
            <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-700">
              {me.user?.tier_name}
            </span>
            {me.user?.tier_expires_date && (
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                有效至 {me.user.tier_expires_date}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">{me.user?.email}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/"
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            首頁
          </Link>
          {me.user?.role === "admin" && (
            <Link
              href="/admin"
              className="rounded-lg border border-sky-700 px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-50"
            >
              管理後台
            </Link>
          )}
          <button
            onClick={handleLogout}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            登出
          </button>
        </div>
      </header>

      {/* Main 2-Column Layout */}
      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        {/* Left: Route Direction Selector */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-sm font-bold text-slate-900">
            1. 搜尋並選擇路線方向 <span className="text-xs font-normal text-slate-500">*只限九巴</span>
          </h2>
          <form onSubmit={handleSearchRoutes} className="mb-3 flex gap-2">
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="輸入精準路線號碼（如 1、1A、968）"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-600"
            />
            <button
              type="submit"
              disabled={loadingRoutes}
              className="shrink-0 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-60"
            >
              {loadingRoutes ? "搜尋中…" : "送出"}
            </button>
          </form>
          {routeSearchHint && (
            <p className="mb-2 text-xs text-amber-700">{routeSearchHint}</p>
          )}
          {hasSearchedRoutes && (
            <div className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100">
              {routes.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">沒有符合的路線方向</div>
              ) : (
                routes.map((r) => {
                  const active = selectedRoute?.route_id === r.route_id;
                  return (
                    <button
                      key={r.route_id}
                      type="button"
                      onClick={() => {
                        setSelectedRoute(r);
                        const target = viewMode === "14d" ? "14d" : selectedDate;
                        executeSearch(r, target);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition ${
                        active ? "bg-sky-50" : "hover:bg-slate-50"
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-slate-900">{r.route}</span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                            {r.bound === "O" ? "去程" : "回程"} · 服務 {r.service_type}
                          </span>
                          {Boolean(r.is_joint) && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-amber-200/80">
                              聯營・單邊班次
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {r.origin_tc} → {r.destination_tc}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </section>

        {/* Right: Results Panel */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  {selectedRoute
                    ? `${selectedRoute.route} · ${selectedRoute.bound === "O" ? "去程" : "回程"} · 服務 ${selectedRoute.service_type}`
                    : "請從左側選擇一條路線方向"}
                </h2>
                {Boolean(result?.route?.is_joint ?? selectedRoute?.is_joint) && (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                    聯營線・僅統計單邊班次
                  </span>
                )}
              </div>
              {selectedRoute && (
                <p className="text-xs text-slate-500">
                  {selectedRoute.origin_tc} → {selectedRoute.destination_tc}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {me.permissions?.allow_14d_overview && (
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode("single");
                      if (selectedRoute) executeSearch(selectedRoute, selectedDate);
                    }}
                    className={`rounded-md px-3 py-1.5 font-medium ${
                      viewMode === "single" ? "bg-white text-sky-700 shadow-xs" : "text-slate-600"
                    }`}
                  >
                    逐日查看
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode("14d");
                      if (selectedRoute) executeSearch(selectedRoute, "14d");
                    }}
                    className={`rounded-md px-3 py-1.5 font-medium ${
                      viewMode === "14d" ? "bg-white text-sky-700 shadow-xs" : "text-slate-600"
                    }`}
                  >
                    一次睇晒 14 天
                  </button>
                </div>
              )}

              {viewMode === "single" && (
                <select
                  value={selectedDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setSelectedDate(nextDate);
                    if (selectedRoute) executeSearch(selectedRoute, nextDate);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  {dateOptions.map((d, idx) => (
                    <option key={d} value={d}>
                      {d} {idx === 0 ? "（昨日）" : ""}
                    </option>
                  ))}
                </select>
              )}

              {result && result.allow_csv_export && (
                <button
                  type="button"
                  disabled={exporting}
                  onClick={handleExportCsv}
                  className="rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
                >
                  {exporting ? "匯出中…" : "匯出 CSV"}
                </button>
              )}
            </div>
          </div>

          {searchError && (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-800">
              <div className="font-medium">{searchError}</div>
              {unlockedToday.length > 0 && (
                <div className="pt-1 text-xs text-amber-900">
                  <div>你仍可重新查看今日已查詢過的路線及日期：</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {unlockedToday.map((item) => (
                      <button
                        key={`${item.route_id}-${item.target_date}`}
                        type="button"
                        onClick={() => {
                          const targetRoute: RouteDirection = {
                            route_id: item.route_id,
                            route: item.route,
                            bound: item.bound,
                            service_type: item.service_type,
                            origin_tc: "",
                            destination_tc: "",
                            is_joint: item.is_joint,
                          };
                          setSelectedRoute(targetRoute);
                          if (item.target_date === "14d") {
                            setViewMode("14d");
                          } else {
                            setViewMode("single");
                            setSelectedDate(item.target_date);
                          }
                          executeSearch(targetRoute, item.target_date);
                        }}
                        className="rounded-full border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium hover:bg-amber-100"
                      >
                        {item.route} ({item.bound === "O" ? "去" : "回"}) · {item.target_date}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {Boolean(result?.route?.is_joint ?? selectedRoute?.is_joint) && !searchError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900">
              此路線屬聯營路線，下表<span className="font-semibold">僅統計其中一間營運商之班次</span>；顯示「—」或僅顯示開出時間的時段可能由另一聯營公司營運，交替開出時段的實際聯合班次亦會比下表更密。
            </div>
          )}

          {searching ? (
            <div className="py-12 text-center text-sm text-slate-400">正在載入數據…</div>
          ) : !result ? (
            <div className="py-12 text-center text-sm text-slate-400">
              點選左側路線方向即可查看（預設顯示昨日資料）
            </div>
          ) : result.mode === "14d" && matrixData ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs text-slate-500">
                  過去 14 天整合資料（共有 {matrixData.dates.length} 天紀錄）
                </div>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setLayout14d("matrix")}
                    className={`rounded-md px-2.5 py-1 ${
                      layout14d === "matrix" ? "bg-white font-semibold text-sky-700 shadow-xs" : "text-slate-600"
                    }`}
                  >
                    14 天矩陣對照表
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayout14d("list")}
                    className={`rounded-md px-2.5 py-1 ${
                      layout14d === "list" ? "bg-white font-semibold text-sky-700 shadow-xs" : "text-slate-600"
                    }`}
                  >
                    逐筆明細列表
                  </button>
                </div>
              </div>

              <p className="text-xs text-slate-500">內容只供參考,如有疑問,請聯絡巴士公司查詢</p>

              {matrixData.dates.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-400">過去 14 天暫無紀錄</div>
              ) : layout14d === "matrix" ? (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-center text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="sticky left-0 bg-slate-50 px-2.5 py-2 text-left">時段</th>
                        {matrixData.dates.map((d) => (
                          <th key={d} className="whitespace-nowrap px-2.5 py-2">
                            {d.slice(5)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {matrixData.hours.map((hh) => (
                        <tr key={hh.key} className="border-b border-slate-100 hover:bg-slate-50/60">
                          <td className="sticky left-0 whitespace-nowrap bg-white px-2.5 py-1.5 text-left font-medium text-slate-700">
                            {hh.label}
                          </td>
                          {matrixData.dates.map((d) => {
                            const cell = matrixData.cellMap.get(`${hh.key}::${d}`);
                            const val = cell ? cell[matrixData.primaryKey] : null;
                            return (
                              <td key={d} className="whitespace-nowrap px-2.5 py-1.5 text-slate-800">
                                {val === null || val === undefined ? "—" : String(val)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="max-h-[62vh] overflow-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-xs text-slate-600">
                      <tr className="border-b border-slate-200">
                        <th className="px-3 py-2">日期</th>
                        <th className="px-3 py-2">時段（HKT）</th>
                        {result.visible_columns.map((col) => (
                          <th key={col} className="px-3 py-2">
                            {result.column_labels?.[col] || COL_LABELS[col] || col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.rows.map((r) => (
                        <tr key={r.hour_start} className="border-b border-slate-100">
                          <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{r.date}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700">
                            {r.hour_label}
                          </td>
                          {result.visible_columns.map((col) => (
                            <td
                              key={col}
                              className={
                                col === "headway_sequence"
                                  ? "min-w-[140px] max-w-xs whitespace-normal px-3 py-2 text-slate-800"
                                  : "whitespace-nowrap px-3 py-2 text-slate-800"
                              }
                            >
                              {r[col] === null || r[col] === undefined ? "—" : String(r[col])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-slate-500">內容只供參考,如有疑問,請聯絡巴士公司查詢</p>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                      <th className="px-3 py-2.5">時段（HKT）</th>
                      {result.visible_columns.map((col) => (
                        <th key={col} className="px-3 py-2.5">
                          {result.column_labels?.[col] || COL_LABELS[col] || col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={result.visible_columns.length + 1}
                          className="px-3 py-8 text-center text-slate-400"
                        >
                          {result.target_date} 沒有該路線方向的已整合紀錄
                        </td>
                      </tr>
                    ) : (
                      result.rows.map((r) => (
                        <tr key={r.hour_start} className="border-b border-slate-100 hover:bg-slate-50/60">
                          <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700">
                            {r.hour_label}
                          </td>
                          {result.visible_columns.map((col) => (
                            <td
                              key={col}
                              className={
                                col === "headway_sequence"
                                  ? "min-w-[140px] max-w-xs whitespace-normal px-3 py-2 text-slate-800"
                                  : "whitespace-nowrap px-3 py-2 text-slate-800"
                              }
                            >
                              {r[col] === null || r[col] === undefined ? "—" : String(r[col])}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
