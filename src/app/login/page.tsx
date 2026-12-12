"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const urlError = params.get("error") || "";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(urlError);
  const [loading, setLoading] = useState(false);
  const [homeInfo, setHomeInfo] = useState<{
    registration_enabled: boolean;
    google_enabled: boolean;
    is_public: boolean;
  }>({ registration_enabled: true, google_enabled: false, is_public: true });

  useEffect(() => {
    setError(urlError);
  }, [urlError]);

  useEffect(() => {
    fetch("/api/public/home")
      .then((r) => r.json())
      .then((d) =>
        setHomeInfo({
          registration_enabled: Boolean(d.registration_enabled),
          google_enabled: Boolean(d.google_enabled),
          is_public: Boolean(d.is_public),
        })
      )
      .catch(() => {});
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const resp = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || "登入失敗");
        return;
      }
      router.push(data.role === "admin" ? "/admin" : "/dashboard");
      router.refresh();
    } catch {
      setError("連線發生錯誤，請重試");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-5">
          <Link href="/" className="text-xs font-medium text-sky-700 hover:underline">
            ← 返回首頁
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">會員登入</h1>
          <p className="mt-1 text-sm text-slate-500">登入後可按路線方向查詢過去 14 天班次間距</p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">電郵地址</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-600"
              placeholder="name@example.com"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">密碼</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-600"
              placeholder="••••••••"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-sky-700 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-60"
          >
            {loading ? "正在登入…" : "電郵登入"}
          </button>
        </form>

        {homeInfo.google_enabled && (
          <>
            <div className="my-4 flex items-center gap-3 text-xs text-slate-400">
              <div className="h-px flex-1 bg-slate-200" />
              <span>或</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>
            <a
              href="/api/auth/google"
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              使用 Google 帳號登入
            </a>
          </>
        )}

        {homeInfo.is_public && homeInfo.registration_enabled && (
          <p className="mt-5 text-center text-sm text-slate-600">
            未有帳號？{" "}
            <Link href="/register" className="font-semibold text-sky-700 hover:underline">
              立即註冊
            </Link>
          </p>
        )}
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">載入中…</div>}>
      <LoginForm />
    </Suspense>
  );
}
