import { queryAll, queryOne } from "./db";
import { hkDateDaysAgo, hkMonthStart, hkToday, hkWeekStart } from "./time";

export interface SearchPeriodSummary {
  start_date: string;
  end_date: string;
  member_searches: number;
  admin_searches: number;
  total_searches: number;
  unique_members: number | null;
}

export interface SearchPeriodBucket {
  period: string;
  label: string;
  member_searches: number;
  admin_searches: number;
  total_searches: number;
  unique_members: number | null;
}

export interface SearchVolumeStats {
  today: SearchPeriodSummary;
  this_week: SearchPeriodSummary;
  this_month: SearchPeriodSummary;
  all_time: SearchPeriodSummary;
  daily: SearchPeriodBucket[];
  weekly: SearchPeriodBucket[];
  monthly: SearchPeriodBucket[];
}

function toSummary(
  startDate: string,
  endDate: string,
  countsRow: Record<string, unknown> | null,
  usersRow: Record<string, unknown> | null,
  prefix: string,
  includeUsers: boolean
): SearchPeriodSummary {
  return {
    start_date: startDate,
    end_date: endDate,
    member_searches: Number(countsRow?.[`${prefix}_member`] ?? 0),
    admin_searches: Number(countsRow?.[`${prefix}_admin`] ?? 0),
    total_searches: Number(countsRow?.[`${prefix}_total`] ?? 0),
    unique_members: includeUsers ? Number(usersRow?.[`${prefix}_users`] ?? 0) : null,
  };
}

function mergeBucketRows(
  countRows: Record<string, unknown>[],
  uniqueRows: Record<string, unknown>[],
  labelBuilder: (row: Record<string, unknown>) => string,
  missingUniqueIsNull: boolean
): SearchPeriodBucket[] {
  const uniqueMap = new Map<string, number>();
  for (const r of uniqueRows) {
    uniqueMap.set(String(r.period), Number(r.unique_members ?? 0));
  }
  return countRows.map((r) => {
    const period = String(r.period);
    const hasUnique = uniqueMap.has(period);
    return {
      period,
      label: labelBuilder(r),
      member_searches: Number(r.member_searches ?? 0),
      admin_searches: Number(r.admin_searches ?? 0),
      total_searches: Number(r.total_searches ?? 0),
      unique_members: hasUnique ? uniqueMap.get(period)! : missingUniqueIsNull ? null : 0,
    };
  });
}

export async function getSearchVolumeStats(todayStr?: string): Promise<SearchVolumeStats> {
  const today = todayStr || hkToday();
  const weekStart = hkWeekStart(today);
  const monthStart = hkMonthStart(today);
  const minAnchor = weekStart < monthStart ? weekStart : monthStart;
  const dailySince = hkDateDaysAgo(29, today);
  const weeklySince = hkWeekStart(hkDateDaysAgo(83, today));
  const recentRawSince = hkDateDaysAgo(365, today);

  const [
    countsSummaryRow,
    usersSummaryRow,
    dailyCountRows,
    dailyUserRows,
    weeklyCountRows,
    weeklyUserRows,
    monthlyCountRows,
    monthlyUserRows,
  ] = await Promise.all([
    queryOne<Record<string, unknown>>(
      `SELECT
         COALESCE(SUM(CASE WHEN usage_date = ? THEN member_searches ELSE 0 END), 0) AS today_member,
         COALESCE(SUM(CASE WHEN usage_date = ? THEN admin_searches ELSE 0 END), 0) AS today_admin,
         COALESCE(SUM(CASE WHEN usage_date = ? THEN total_searches ELSE 0 END), 0) AS today_total,

         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? THEN member_searches ELSE 0 END), 0) AS week_member,
         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? THEN admin_searches ELSE 0 END), 0) AS week_admin,
         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? THEN total_searches ELSE 0 END), 0) AS week_total,

         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? THEN member_searches ELSE 0 END), 0) AS month_member,
         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? THEN admin_searches ELSE 0 END), 0) AS month_admin,
         COALESCE(SUM(CASE WHEN usage_date >= ? AND usage_date <= ? THEN total_searches ELSE 0 END), 0) AS month_total,

         COALESCE(SUM(member_searches), 0) AS all_member,
         COALESCE(SUM(admin_searches), 0) AS all_admin,
         COALESCE(SUM(total_searches), 0) AS all_total,
         MIN(usage_date) AS first_date
       FROM search_usage_daily_stats
       WHERE usage_date <= ?`,
      [
        today, today, today,
        weekStart, today, weekStart, today, weekStart, today,
        monthStart, today, monthStart, today, monthStart, today,
        today,
      ]
    ),
    queryOne<Record<string, unknown>>(
      `SELECT
         COUNT(DISTINCT CASE WHEN usage_date = ? AND is_admin = 0 AND counted = 1 THEN user_id END) AS today_users,
         COUNT(DISTINCT CASE WHEN usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1 THEN user_id END) AS week_users,
         COUNT(DISTINCT CASE WHEN usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1 THEN user_id END) AS month_users
       FROM search_usage_logs
       WHERE usage_date >= ? AND usage_date <= ?`,
      [today, weekStart, today, monthStart, today, minAnchor, today]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT usage_date AS period, member_searches, admin_searches, total_searches
       FROM search_usage_daily_stats
       WHERE usage_date >= ? AND usage_date <= ?
       ORDER BY usage_date DESC`,
      [dailySince, today]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT usage_date AS period, COUNT(DISTINCT user_id) AS unique_members
       FROM search_usage_logs
       WHERE usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1
       GROUP BY usage_date`,
      [dailySince, today]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT
         date(usage_date, '-' || ((CAST(strftime('%w', usage_date) AS INTEGER) + 6) % 7) || ' days') AS period,
         date(date(usage_date, '-' || ((CAST(strftime('%w', usage_date) AS INTEGER) + 6) % 7) || ' days'), '+6 days') AS period_end,
         COALESCE(SUM(member_searches), 0) AS member_searches,
         COALESCE(SUM(admin_searches), 0) AS admin_searches,
         COALESCE(SUM(total_searches), 0) AS total_searches
       FROM search_usage_daily_stats
       WHERE usage_date >= ? AND usage_date <= ?
       GROUP BY period
       ORDER BY period DESC`,
      [weeklySince, today]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT
         date(usage_date, '-' || ((CAST(strftime('%w', usage_date) AS INTEGER) + 6) % 7) || ' days') AS period,
         COUNT(DISTINCT user_id) AS unique_members
       FROM search_usage_logs
       WHERE usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1
       GROUP BY period`,
      [weeklySince, today]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT
         substr(usage_date, 1, 7) AS period,
         COALESCE(SUM(member_searches), 0) AS member_searches,
         COALESCE(SUM(admin_searches), 0) AS admin_searches,
         COALESCE(SUM(total_searches), 0) AS total_searches
       FROM search_usage_daily_stats
       WHERE usage_date <= ?
       GROUP BY period
       ORDER BY period DESC`,
      [today]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT
         substr(usage_date, 1, 7) AS period,
         COUNT(DISTINCT user_id) AS unique_members
       FROM search_usage_logs
       WHERE usage_date >= ? AND usage_date <= ? AND is_admin = 0 AND counted = 1
       GROUP BY period`,
      [recentRawSince, today]
    ),
  ]);

  const firstDate = countsSummaryRow?.first_date ? String(countsSummaryRow.first_date) : today;
  const recentMonthMin = recentRawSince.slice(0, 7);

  const monthlyUniqueFiltered = monthlyUserRows;
  const monthly = mergeBucketRows(monthlyCountRows, monthlyUniqueFiltered, (r) => String(r.period), false).map(
    (row) => (row.period < recentMonthMin && row.unique_members === 0 ? { ...row, unique_members: null } : row)
  );

  return {
    today: toSummary(today, today, countsSummaryRow, usersSummaryRow, "today", true),
    this_week: toSummary(weekStart, today, countsSummaryRow, usersSummaryRow, "week", true),
    this_month: toSummary(monthStart, today, countsSummaryRow, usersSummaryRow, "month", true),
    all_time: toSummary(firstDate, today, countsSummaryRow, usersSummaryRow, "all", false),
    daily: mergeBucketRows(dailyCountRows, dailyUserRows, (r) => String(r.period), false),
    weekly: mergeBucketRows(weeklyCountRows, weeklyUserRows, (r) => `${r.period} ~ ${r.period_end}`, false),
    monthly,
  };
}
