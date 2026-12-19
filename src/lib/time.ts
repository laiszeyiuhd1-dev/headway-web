const HK_TZ = "Asia/Hong_Kong";

function getHkParts(date: Date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: HK_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    weekday: "short",
  });
  const map: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) {
    map[part.type] = part.value;
  }
  return map;
}

export function hkToday(): string {
  const p = getHkParts();
  return `${p.year}-${p.month}-${p.day}`;
}

export function hkDateDaysAgo(days: number, fromDateStr?: string): string {
  const baseStr = fromDateStr || hkToday();
  const base = new Date(`${baseStr}T12:00:00+08:00`);
  base.setUTCDate(base.getUTCDate() - days);
  return getHkParts(base).year + "-" + getHkParts(base).month + "-" + getHkParts(base).day;
}

export function hkDateDaysAhead(days: number, fromDateStr?: string): string {
  return hkDateDaysAgo(-days, fromDateStr);
}

export function hkYesterday(): string {
  return hkDateDaysAgo(1);
}

export function hkWeekStart(fromDateStr?: string): string {
  const baseStr = fromDateStr || hkToday();
  const base = new Date(`${baseStr}T12:00:00+08:00`);
  const diffToMonday = (base.getUTCDay() + 6) % 7;
  base.setUTCDate(base.getUTCDate() - diffToMonday);
  const p = getHkParts(base);
  return `${p.year}-${p.month}-${p.day}`;
}

export function hkMonthStart(fromDateStr?: string): string {
  const baseStr = fromDateStr || hkToday();
  return `${baseStr.slice(0, 7)}-01`;
}

export function hkNowIso(): string {
  const p = getHkParts();
  const hour = p.hour === "24" ? "00" : p.hour;
  return `${p.year}-${p.month}-${p.day}T${hour}:${p.minute}:${p.second}+08:00`;
}

export function hkWeekdayKey(): "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun" {
  const wd = getHkParts().weekday.toLowerCase();
  if (wd.startsWith("mon")) return "mon";
  if (wd.startsWith("tue")) return "tue";
  if (wd.startsWith("wed")) return "wed";
  if (wd.startsWith("thu")) return "thu";
  if (wd.startsWith("fri")) return "fri";
  if (wd.startsWith("sat")) return "sat";
  return "sun";
}

export function hkEndOfDayIso(dateStr: string): string {
  return `${dateStr}T23:59:59+08:00`;
}

export function hkAddDaysToExpiry(currentExpiryIso: string | null, days: number): string {
  const today = hkToday();
  let anchorDate = today;
  if (currentExpiryIso) {
    const expMs = Date.parse(currentExpiryIso);
    if (!Number.isNaN(expMs) && expMs > Date.now()) {
      const p = getHkParts(new Date(expMs));
      anchorDate = `${p.year}-${p.month}-${p.day}`;
    }
  }
  return hkEndOfDayIso(hkDateDaysAhead(days, anchorDate));
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00+08:00`);
  if (Number.isNaN(parsed.getTime())) return false;
  const p = getHkParts(parsed);
  return `${p.year}-${p.month}-${p.day}` === value;
}

export function isWithinLookback(dateStr: string, maxDays: number): boolean {
  if (!isValidIsoDate(dateStr)) return false;
  const today = hkToday();
  const minDate = hkDateDaysAgo(maxDays, today);
  return dateStr >= minDate && dateStr <= today;
}

export function formatIsoToHkDate(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso.slice(0, 10);
  const p = getHkParts(new Date(ms));
  return `${p.year}-${p.month}-${p.day}`;
}
