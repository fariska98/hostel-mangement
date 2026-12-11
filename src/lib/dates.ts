const pad = (n: number) => String(n).padStart(2, "0");

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const todayISO = () => toISODate(new Date());
export const monthOf = (iso: string) => iso.slice(0, 7);
export const currentMonth = () => monthOf(todayISO());

export function isISODate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
export const isMonth = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return toISODate(new Date(y, m - 1, d + n));
}
export function firstDayOfMonth(month: string) {
  return `${month}-01`;
}
export function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return toISODate(new Date(y, m, 0));
}
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let m = from;
  while (m <= to && out.length < 600) {
    out.push(m);
    m = addMonths(m, 1);
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function monthLabel(month: string | null | undefined): string {
  if (!month || !isMonth(month)) return month ?? "—";
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  if (!isISODate(iso)) return iso;
  const [y, m, d] = iso.split("-").map(Number);
  return `${pad(d)} ${MONTHS[m - 1]} ${y}`;
}
export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};
const fullYear = (y: number) => (y < 100 ? 2000 + y : y);

/** Parse dates found in Excel sheets. Day-first (Indian) for ambiguous numeric forms. */
export function parseFlexibleDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date && !isNaN(v.getTime())) return toISODate(v);
  if (typeof v === "number") {
    // Excel serial date (days since 1899-12-30)
    if (v > 20000 && v < 80000) {
      const ms = Math.round((v - 25569) * 86400000);
      const d = new Date(ms);
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    }
    return null;
  }
  const s = String(v).trim();
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) {
    const iso = `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
    return isISODate(iso) ? iso : null;
  }
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) {
    const iso = `${fullYear(+m[3])}-${pad(+m[2])}-${pad(+m[1])}`;
    return isISODate(iso) ? iso : null;
  }
  if ((m = s.match(/^(\d{1,2})[\s\-/.]+([a-z]+)[\s\-/.,]+(\d{2,4})$/i))) {
    const mo = MONTH_NAMES[m[2].toLowerCase()];
    if (!mo) return null;
    const iso = `${fullYear(+m[3])}-${pad(mo)}-${pad(+m[1])}`;
    return isISODate(iso) ? iso : null;
  }
  if ((m = s.match(/^([a-z]+)[\s\-/.]+(\d{1,2}),?[\s\-/.]+(\d{2,4})$/i))) {
    const mo = MONTH_NAMES[m[1].toLowerCase()];
    if (!mo) return null;
    const iso = `${fullYear(+m[3])}-${pad(mo)}-${pad(+m[2])}`;
    return isISODate(iso) ? iso : null;
  }
  return null;
}

/** Parse a rent month: "2024-01", "Jan 2024", "January-24", "01/2024", a date, or an Excel serial. */
export function parseFlexibleMonth(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date || typeof v === "number") {
    const d = parseFlexibleDate(v);
    return d ? monthOf(d) : null;
  }
  const s = String(v).trim();
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})$/))) {
    const r = `${m[1]}-${pad(+m[2])}`;
    return isMonth(r) ? r : null;
  }
  if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) {
    const r = `${m[2]}-${pad(+m[1])}`;
    return isMonth(r) ? r : null;
  }
  if ((m = s.match(/^([a-z]+)[\s\-/.,']*(\d{2,4})$/i))) {
    const mo = MONTH_NAMES[m[1].toLowerCase()];
    return mo ? `${fullYear(+m[2])}-${pad(mo)}` : null;
  }
  const d = parseFlexibleDate(s);
  return d ? monthOf(d) : null;
}
