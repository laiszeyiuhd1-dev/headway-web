"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

function RegisterForm() {
  const router = useRouter();
  const params = useSearchParams();
  const inviteToken = params.get("invite") || "";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [homeInfo, setHomeInfo] = useState<{
    registration_enabled: boolean;
    google_enabled: boolean;
    loaded: boolean;
  }>({ registration_enabled: true, google_enabled: false, loaded: false });

  useEffect(() => {
    fetch("/api/public/home")
      .then((r) => r.json())
      .then((d) =>
        setHomeInfo({
          registration_enabled: Boolean(d.registration_enabled),
          google_enabled: Boolean(d.google_enabled),
          loaded: true,
        })
      )
      .catch(() => setHomeInfo((s) => ({ ...s, loaded: true })));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== confirm) {
      setError("兩次輸入的密碼不一致");
      return;
    }
    setLoading(true);
    try {
      const resp = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, inviteToken }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || "註冊失敗");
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

  const registrationClosed = homeInfo.loaded && !homeInfo.registration_enabled && !inviteToken;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-5">
          <Link href="/" className="text-xs font-medium text-sky-700 hover:underline">
            ← 返回首頁
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">註冊會員帳號</h1>
          {inviteToken && (
            <div className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">
              你正使用管理員邀請連結進行註冊，請填寫獲邀的電郵地址。
            </div>
          )}
        </div>

        {registrationClosed ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              目前暫停註冊
            </div>
            <p className="text-sm text-slate-600">
              如需開通帳號，請聯絡系統管理員協助建立或發送邀請。已有帳號者可直接前往登入。
            </p>
            <Link
              href="/login"
              className="block w-full rounded-lg bg-sky-700 py-2.5 text-center text-sm font-semibold text-white hover:bg-sky-800"
            >
              前往會員登入
            </Link>
          </div>
        ) : (
          <>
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
                <label className="mb-1 block text-sm font-medium text-slate-700">設定密碼（最少 8 字元）</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-600"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">確認密碼</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-600"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-sky-700 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-60"
              >
                {loading ? "正在建立帳號…" : "建立帳號"}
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
                  href={`/api/auth/google${inviteToken ? `?invite=${encodeURIComponent(inviteToken)}` : ""}`}
                  className="flex w-full items-center justify-center rounded-lg border border-slate-300 bg-white py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  使用 Google 帳號註冊／登入
                </a>
              </>
            )}

            <p className="mt-5 text-center text-sm text-slate-600">
              已經有帳號？{" "}
              <Link href="/login" className="font-semibold text-sky-700 hover:underline">
                返回登入
              </Link>
            </p>
          </>
        )}
      </div>
    </main>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">載入中…</div>}>
      <RegisterForm />
    </Suspense>
  );
}
