export type ColumnKey =
  | "headway_range"
  | "avg_headway"
  | "headway_sequence_range"
  | "headway_sequence"
  | "sample_count"
  | "observation_count"
  | "no_eta_count"
  | "api_error_count"
  | "no_headway_count";

export interface ColumnDef {
  key: ColumnKey;
  label: string;
}

export const ALL_COLUMNS: ColumnDef[] = [
  { key: "headway_range", label: "等候範圍（分鐘）" },
  { key: "avg_headway", label: "平均間距（分鐘）" },
  { key: "headway_sequence_range", label: "班次變化間距（分鐘）" },
  { key: "headway_sequence", label: "班次變化次序（分鐘）" },
  { key: "sample_count", label: "有效樣本" },
  { key: "observation_count", label: "觀測數" },
  { key: "no_eta_count", label: "無 ETA" },
  { key: "api_error_count", label: "API 失敗" },
  { key: "no_headway_count", label: "無法計算" },
];

export const ALL_COLUMN_KEYS = new Set<ColumnKey>(ALL_COLUMNS.map((c) => c.key));

export function sanitizeColumns(raw: unknown): ColumnKey[] {
  if (!Array.isArray(raw)) return ["headway_range"];
  const validSet = new Set<ColumnKey>(
    raw.filter((k): k is ColumnKey => typeof k === "string" && ALL_COLUMN_KEYS.has(k as ColumnKey))
  );
  return ALL_COLUMNS.map((c) => c.key).filter((k) => validSet.has(k));
}

export function formatHeadwayRange(
  minHeadway: number | null,
  maxHeadway: number | null,
  singleDepartureTime?: string | null
): string {
  if (minHeadway === null || minHeadway === undefined || maxHeadway === null || maxHeadway === undefined) {
    return singleDepartureTime ? String(singleDepartureTime) : "—";
  }
  const minRounded = Math.round(Number(minHeadway));
  const maxRounded = Math.round(Number(maxHeadway));
  if (Number.isNaN(minRounded) || Number.isNaN(maxRounded)) {
    return singleDepartureTime ? String(singleDepartureTime) : "—";
  }
  if (minRounded === maxRounded) {
    return String(minRounded);
  }
  return `${minRounded}-${maxRounded}`;
}

export function parseHeadwaySequence(raw?: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    return parsed
      .map((n) => Math.round(Number(n)))
      .filter((n) => !Number.isNaN(n) && n >= 0);
  } catch {
    return [];
  }
}

export function formatHeadwaySequenceRange(raw?: string | null): string {
  const nums = parseHeadwaySequence(raw);
  if (nums.length === 0) return "—";
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return min === max ? String(min) : `${min}-${max}`;
}

export function formatHeadwaySequence(raw?: string | null): string {
  const nums = parseHeadwaySequence(raw);
  return nums.length > 0 ? nums.join(" → ") : "—";
}

export interface RawHourlyRow {
  hour_start: string;
  min_headway: number | null;
  max_headway: number | null;
  avg_headway: number | null;
  sample_count: number;
  observation_count: number;
  no_eta_count: number;
  api_error_count: number;
  no_headway_count: number;
  single_departure_time?: string | null;
  headway_sequence?: string | null;
}

export interface FilteredHourlyRow {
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

export function formatHourLabel(hourStart: string): { date: string; hour: string; hourLabel: string } {
  const date = hourStart.slice(0, 10);
  const hh = hourStart.slice(11, 13);
  const nextHh = String((Number(hh) + 1) % 24).padStart(2, "0");
  return {
    date,
    hour: `${hh}:00`,
    hourLabel: `${hh}:00–${nextHh}:00`,
  };
}

export function filterHourlyRow(row: RawHourlyRow, visibleColumns: ColumnKey[]): FilteredHourlyRow {
  const { date, hour, hourLabel } = formatHourLabel(row.hour_start);
  const out: FilteredHourlyRow = {
    date,
    hour,
    hour_label: hourLabel,
    hour_start: row.hour_start,
  };

  for (const col of visibleColumns) {
    if (col === "headway_range") {
      out.headway_range = formatHeadwayRange(
        row.min_headway,
        row.max_headway,
        row.single_departure_time
      );
    } else if (col === "headway_sequence_range") {
      out.headway_sequence_range = formatHeadwaySequenceRange(row.headway_sequence);
    } else if (col === "headway_sequence") {
      out.headway_sequence = formatHeadwaySequence(row.headway_sequence);
    } else if (col === "avg_headway") {
      out.avg_headway = row.avg_headway === null || row.avg_headway === undefined
        ? null
        : Math.round(Number(row.avg_headway) * 10) / 10;
    } else {
      out[col] = Number(row[col] ?? 0);
    }
  }
  return out;
}

function csvCell(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildHourlyCsv(
  rows: FilteredHourlyRow[],
  visibleColumns: ColumnKey[],
  routeMeta: { route: string; bound: string; service_type: string; origin_tc: string; destination_tc: string }
): string {
  const colLabels = Object.fromEntries(ALL_COLUMNS.map((c) => [c.key, c.label]));
  const headers = [
    "日期",
    "時段（HKT）",
    "路線",
    "方向",
    "服務類型",
    "起點",
    "終點",
    ...visibleColumns.map((k) => colLabels[k] || k),
  ];

  const boundLabel = routeMeta.bound === "O" ? "去程" : "回程";
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) {
    const vals = [
      r.date,
      r.hour_label,
      routeMeta.route,
      boundLabel,
      routeMeta.service_type,
      routeMeta.origin_tc,
      routeMeta.destination_tc,
      ...visibleColumns.map((k) => {
        const v = r[k];
        return v === null || v === undefined ? "" : v;
      }),
    ];
    lines.push(vals.map(csvCell).join(","));
  }
  return "\ufeff" + lines.join("\r\n");
}
