# KMB Headway Monitor Web (Next.js + Turso + Netlify)

## 1. 建立 Turso 資料庫
1. 用你的新 GitHub 帳號登入 [Turso](https://turso.tech/)。
2. 建立一個資料庫（Region 建議選 Tokyo `nrt`）。
3. 取得：
   - `TURSO_DATABASE_URL`（例如 `libsql://kmb-headway-yourname.turso.io`）
   - `TURSO_AUTH_TOKEN`（Read/Write Token）
4. （可選）在 Turso SQL Shell 執行 `db/schema.sql`，或者網站首次收到請求時也會自動建立所有資料表與預設方案（`basic` / `pro`）。

## 2. 本機測試
1. 複製 `.env.example` 為 `.env`，填入 Turso 設定與隨機 `AUTH_SESSION_SECRET`（至少 32 字元），並設定 `BOOTSTRAP_ADMIN_EMAIL`。
2. 執行：
   ```bash
   npm install
   npm run typecheck
   npm test
   npm run dev
   ```
3. 以 `BOOTSTRAP_ADMIN_EMAIL` 註冊或登入，該帳號會自動成為管理員（`role = admin`），登入後可直接進入 `/admin`。

## 3. 上載至 GitHub 並部署至 Netlify
1. 將 `kmb-web/` 推上你的新 GitHub Private Repository。
2. 登入新 Netlify 帳號 → **Add new site → Import an existing project** → 選擇該 GitHub Repo。
3. 在 Netlify **Site configuration → Environment variables** 填入 `.env.example` 中的環境變數（`APP_BASE_URL` 設為你的 Netlify 網址，如 `https://your-site.netlify.app`）。
4. **Google 登入設定**：在 Google Cloud Console 建立 OAuth 2.0 Client ID，Authorized redirect URI 填入：
   `https://your-site.netlify.app/api/auth/google/callback`
   再將 `GOOGLE_CLIENT_ID` 與 `GOOGLE_CLIENT_SECRET` 填入 Netlify 環境變數並重新部署。

## 4. VPS 每日同步
在本地／VPS 的 `KMB_Headway_Database_Monitor_Fix/.env` 填入同一組 `TURSO_DATABASE_URL` 與 `TURSO_AUTH_TOKEN`，VPS 每日午夜完成整合後會自動同步 `route_directions` 與 `hourly_summaries`，並自動清理超過 14 天的彙總及 30 天的登入／查詢紀錄。
