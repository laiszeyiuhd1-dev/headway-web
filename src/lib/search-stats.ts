import { queryAll, queryOne } from "./db";
import { hkDateDaysAgo, hkMonthStart, hkToday, hkWeekStart } from "./time";

export interface SearchPeriodSummary {
  start_date: string;
  end_date: string;
  member_searches: number;
  admin_searches: number;
  total_searches: number;
  unique_members: number;
}

export interface SearchPeriodBucket {
  period: string;
  label: string;
  member_searches: number;
  admin_searches: number;
  total_searches: number;
  unique_members: number;
}

export interface SearchVolumeStats {
  today: SearchPeriodSummary;
  this_week: SearchPeriodSummary;
  this_month: SearchPeriodSummary;
  daily: SearchPeriodBucket[];
  weekly: SearchPeriodBucket[];
  monthly: SearchPeriodBucket[];
}

function toSummary(
  startDate: string,
  endDate: string,
  row: Record<string, unknown> | null,
  prefix: string
): SearchPeriodSummary {
  return {
    start_date: startDate,
    end_date: endDate,
    member_searches: Number(row?.[`${prefix}_member`] ?? 0),
    admin_searches: Number(row?.[`${prefix}_admin`] ?? 0),
    total_searches: Number(row?.[`${prefix}_total`] ?? 0),
    unique_members: Number(row?.[`${prefix}_users`] ?? 0),
  };
}

function mapBuckets(
  rows: Record<string, unknown>[],
  labelBuilder: (row: Record<string, unknown>) => string
): SearchPeriodBucket[] {
  return rows.map((r) => ({
    period: String(r.period),
    label: labelBuilder(r),
    member_searches: Number(r.member_searches ?? 0),
    admin_searches: Number(r.admin_searches ?? 0),
    total_searches: Number(r.total_searches ?? 0),
    unique_members: Number(r.unique_members ?? 0),
  }));
}

export async function getSearchVolumeStats(todayStr?: string): Promise<SearchVolumeStats> {
  const today = todayStr || hkToday();
  const weekStart = hkWeekStart(today);
  const monthStart = hkMonthStart(today);
  const minAnchor = weekStart < monthStart ? weekStart : monthStart;
  const dailySince = hkDateDaysAgo(29, today);
  const weeklySince = hkWeekStart(hkDateDaysAgo(83, today));

  const [summaryRow, dailyRows, weeklyRows, monthlyRows] = await Promise.all([
    queryOne<Record<string, unknown>>(
      `SELECT
         COALESCE(SUM(CASE WHEN usage_date = ? AND is_admin = 0 AND counted = 1 THEN 1 ELSE 0 END), 0) AS today_member,
         COALESCE(SUM(CASE WHEN usage_date = ? AND is_admin = 1 THEN 1 ELSE 0 END), 0) AS today_admin,
         COALESCE(SUM(CASE WHEN usage_date = ? THEN 1 ELSE 0 END), 0) AS today_total,
         COUNT(DISTINCT CASE WHEN usage_date = ? AND is_admin = 0 AND counted = 1 THEN user_id END) AS today_users,

         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1 THEN 1 ELSE 0 END), 0) AS week_member,
         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? AND is_admin = 1 THEN 1 ELSE 0 END), 0) AS week_admin,
         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? THEN 1 ELSE 0 END), 0) AS week_total,
         COUNT(DISTINCT CASE WHEN usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1 THEN user_id END) AS week_users,

         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1 THEN 1 ELSE 0 END), 0) AS month_member,
         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? AND is_admin = 1 THEN 1 ELSE 0 END), 0) AS month_admin,
         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? THEN 1 ELSE 0 END), 0) AS month_total,
         COUNT(DISTINCT CASE WHEN usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1 THEN user_id END) AS month_users
       FROM search_usage_logs
       WHERE usage_date >= ? AND usage_date <= ?`,
      [
        today, today, today, today,
        weekStart, today, weekStart, today, weekStart, today, weekStart, today,
        monthStart, today, monthStart, today, monthStart, today, monthStart, today,
        minAnchor, today,
      ]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT
         usage_date AS period,
         COALESCE(SUM(CASE WHEN is_admin = 0 AND counted = 1 THEN 1 ELSE 0 END), 0) AS member_searches,
         COALESCE(SUM(CASE WHEN is_admin = 1 THEN 1 ELSE 0 END), 0) AS admin_searches,
         COUNT(*) AS total_searches,
         COUNT(DISTINCT CASE WHEN is_admin = 0 AND counted = 1 THEN user_id END) AS unique_members
       FROM search_usage_logs
       WHERE usage_date >= ? AND usage_date <= ?
       GROUP BY usage_date
       ORDER BY usage_date DESC`,
      [dailySince, today]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT
         date(usage_date, '-' || ((CAST(strftime('%w', usage_date) AS INTEGER) + 6) % 7) || ' days') AS period,
         date(date(usage_date, '-' || ((CAST(strftime('%w', usage_date) AS INTEGER) + 6) % 7) || ' days'), '+6 days') AS period_end,
         COALESCE(SUM(CASE WHEN is_admin = 0 AND counted = 1 THEN 1 ELSE 0 END), 0) AS member_searches,
         COALESCE(SUM(CASE WHEN is_admin = 1 THEN 1 ELSE 0 END), 0) AS admin_searches,
         COUNT(*) AS total_searches,
         COUNT(DISTINCT CASE WHEN is_admin = 0 AND counted = 1 THEN user_id END) AS unique_members
       FROM search_usage_logs
       WHERE usage_date >= ? AND usage_date <= ?
       GROUP BY period
       ORDER BY period DESC`,
      [weeklySince, today]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT
         substr(usage_date, 1, 7) AS period,
         COALESCE(SUM(CASE WHEN is_admin = 0 AND counted = 1 THEN 1 ELSE 0 END), 0) AS member_searches,
         COALESCE(SUM(CASE WHEN is_admin = 1 THEN 1 ELSE 0 END), 0) AS admin_searches,
         COUNT(*) AS total_searches,
         COUNT(DISTINCT CASE WHEN is_admin = 0 AND counted = 1 THEN user_id END) AS unique_members
       FROM search_usage_logs
       WHERE usage_date <= ?
       GROUP BY period
       ORDER BY period DESC
       LIMIT 12`,
      [today]
    ),
  ]);

  return {
    today: toSummary(today, today, summaryRow, "today"),
    this_week: toSummary(weekStart, today, summaryRow, "week"),
    this_month: toSummary(monthStart, today, summaryRow, "month"),
    daily: mapBuckets(dailyRows, (r) => String(r.period)),
    weekly: mapBuckets(weeklyRows, (r) => `${r.period} ~ ${r.period_end}`),
    monthly: mapBuckets(monthlyRows, (r) => String(r.period)),
  };
}
