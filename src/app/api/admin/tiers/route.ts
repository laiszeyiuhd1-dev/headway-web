import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { execSql, getDb, queryOne } from "@/lib/db";
import { sanitizeColumns } from "@/lib/headway";
import { getAllTiers, normalizeWeeklyLimits } from "@/lib/settings";
import { hkNowIso } from "@/lib/time";

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const tiers = await getAllTiers();
  return NextResponse.json({ tiers });
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const tierKey = String(body.tier_key || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  const displayName = String(body.display_name || "").trim();

  if (!tierKey || !displayName) {
    return NextResponse.json({ error: "請填寫 Tier 代碼（英文數字）及顯示名稱" }, { status: 400 });
  }

  const exists = await queryOne("SELECT 1 FROM tier_configs WHERE tier_key = ?", [tierKey]);
  if (exists) {
    return NextResponse.json({ error: "此 Tier 代碼已存在" }, { status: 409 });
  }

  const now = hkNowIso();
  const visibleColumns = sanitizeColumns(body.visible_columns);
  const weeklyLimits = normalizeWeeklyLimits(body.weekly_limits);
  const isDefault = Boolean(body.is_default);
  const maxLookback = Math.min(14, Math.max(1, Number(body.max_lookback_days || 14)));
  const sortOrder = Number(body.sort_order || 10);

  const stmts: { sql: string; args: (string | number | null)[] }[] = [];
  if (isDefault) {
    stmts.push({ sql: "UPDATE tier_configs SET is_default = 0", args: [] });
  }
  stmts.push({
    sql: `INSERT INTO tier_configs (
      tier_key, display_name, description, is_default, is_active, sort_order,
      visible_columns, allow_csv_export, allow_14d_overview, max_lookback_days,
      weekly_limits, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      tierKey,
      displayName,
      String(body.description || "").trim(),
      isDefault ? 1 : 0,
      sortOrder,
      JSON.stringify(visibleColumns),
      body.allow_csv_export ? 1 : 0,
      body.allow_14d_overview ? 1 : 0,
      maxLookback,
      JSON.stringify(weeklyLimits),
      now,
      now,
    ],
  });

  await getDb().batch(stmts, "write");
  return NextResponse.json({ ok: true, tiers: await getAllTiers() }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const tierKey = String(body.tier_key || "").trim();
  const existing = await queryOne<Record<string, unknown>>(
    "SELECT * FROM tier_configs WHERE tier_key = ?",
    [tierKey]
  );
  if (!existing) {
    return NextResponse.json({ error: "找不到指定 Tier" }, { status: 404 });
  }

  const now = hkNowIso();
  const isDefault =
    typeof body.is_default === "boolean" ? body.is_default : Boolean(Number(existing.is_default));
  const displayName =
    typeof body.display_name === "string" && body.display_name.trim()
      ? body.display_name.trim()
      : String(existing.display_name);
  const description =
    typeof body.description === "string" ? body.description.trim() : String(existing.description || "");
  const isActive =
    typeof body.is_active === "boolean" ? body.is_active : Boolean(Number(existing.is_active));
  const sortOrder =
    typeof body.sort_order === "number" ? Math.floor(body.sort_order) : Number(existing.sort_order || 0);
  const visibleColumns =
    "visible_columns" in body
      ? sanitizeColumns(body.visible_columns)
      : sanitizeColumns(JSON.parse(String(existing.visible_columns || "[]")));
  const allowCsv =
    typeof body.allow_csv_export === "boolean"
      ? body.allow_csv_export
      : Boolean(Number(existing.allow_csv_export));
  const allow14d =
    typeof body.allow_14d_overview === "boolean"
      ? body.allow_14d_overview
      : Boolean(Number(existing.allow_14d_overview));
  const maxLookback =
    typeof body.max_lookback_days === "number"
      ? Math.min(14, Math.max(1, Math.floor(body.max_lookback_days)))
      : Number(existing.max_lookback_days || 14);
  const weeklyLimits =
    "weekly_limits" in body
      ? normalizeWeeklyLimits(body.weekly_limits)
      : normalizeWeeklyLimits(String(existing.weekly_limits || "{}"));

  const stmts: { sql: string; args: (string | number | null)[] }[] = [];
  if (isDefault) {
    stmts.push({ sql: "UPDATE tier_configs SET is_default = 0 WHERE tier_key <> ?", args: [tierKey] });
  }
  stmts.push({
    sql: `UPDATE tier_configs
          SET display_name = ?, description = ?, is_default = ?, is_active = ?,
              sort_order = ?, visible_columns = ?, allow_csv_export = ?,
              allow_14d_overview = ?, max_lookback_days = ?, weekly_limits = ?,
              updated_at = ?
          WHERE tier_key = ?`,
    args: [
      displayName,
      description,
      isDefault ? 1 : 0,
      isActive ? 1 : 0,
      sortOrder,
      JSON.stringify(visibleColumns),
      allowCsv ? 1 : 0,
      allow14d ? 1 : 0,
      maxLookback,
      JSON.stringify(weeklyLimits),
      now,
      tierKey,
    ],
  });

  await getDb().batch(stmts, "write");
  return NextResponse.json({ ok: true, tiers: await getAllTiers() });
}

export async function DELETE(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;

  const tierKey = (req.nextUrl.searchParams.get("tier_key") || "").trim();
  if (!tierKey) {
    return NextResponse.json({ error: "請指定 tier_key" }, { status: 400 });
  }
  const existing = await queryOne<Record<string, unknown>>(
    "SELECT * FROM tier_configs WHERE tier_key = ?",
    [tierKey]
  );
  if (!existing) {
    return NextResponse.json({ error: "找不到指定 Tier" }, { status: 404 });
  }
  if (Number(existing.is_default) === 1) {
    return NextResponse.json({ error: "不能刪除預設 Tier，請先將其他 Tier 設為預設" }, { status: 400 });
  }

  const inUse = await queryOne<{ cnt: number }>(
    "SELECT COUNT(*) AS cnt FROM users WHERE tier_key = ? OR fallback_tier_key = ?",
    [tierKey, tierKey]
  );
  if (Number(inUse?.cnt || 0) > 0) {
    return NextResponse.json(
      { error: "仍有會員使用此 Tier（或以此作為降級目標），請先轉移會員再刪除" },
      { status: 409 }
    );
  }

  await execSql("DELETE FROM tier_configs WHERE tier_key = ?", [tierKey]);
  return NextResponse.json({ ok: true, tiers: await getAllTiers() });
}
