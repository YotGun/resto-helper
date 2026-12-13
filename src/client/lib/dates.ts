export const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const MONTH_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDaysIso(iso: string, days: number): string {
  const dt = parseIsoDate(iso);
  dt.setDate(dt.getDate() + days);
  return formatIsoDate(dt);
}

/** Returns Monday YYYY-MM-DD of the week containing the given local date */
export function getMondayOfWeek(date: Date = new Date()): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0=Sun, 1=Mon...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return formatIsoDate(d);
}

/** Returns "Dec 7 - 13" or "Dec 28 - Jan 3" matching template.jpg */
export function formatWeekTitle(weekStartIso: string): string {
  const start = parseIsoDate(weekStartIso);
  const end = parseIsoDate(addDaysIso(weekStartIso, 6));
  const sm = MONTH_SHORT[start.getMonth()];
  const em = MONTH_SHORT[end.getMonth()];
  const sd = start.getDate();
  const ed = end.getDate();
  if (sm === em) {
    return `${sm} ${sd} - ${ed}`;
  }
  return `${sm} ${sd} - ${em} ${ed}`;
}

export function getWeekDates(weekStartIso: string): Array<{
  dayIndex: number;
  dayName: string;
  dayShort: string;
  iso: string;
  dayNum: number;
  monthShort: string;
}> {
  return DAY_NAMES.map((dayName, idx) => {
    const iso = addDaysIso(weekStartIso, idx);
    const dt = parseIsoDate(iso);
    return {
      dayIndex: idx,
      dayName,
      dayShort: DAY_SHORT[idx],
      iso,
      dayNum: dt.getDate(),
      monthShort: MONTH_SHORT[dt.getMonth()],
    };
  });
}

export function formatMonthTitle(year: number, monthIndex: number): string {
  return `${MONTH_LONG[monthIndex]} ${year}`;
}

export function getMonthCalendarDays(year: number, monthIndex: number): Array<{
  iso: string;
  dayNum: number;
  inCurrentMonth: boolean;
}> {
  const firstDay = new Date(year, monthIndex, 1);
  // Start calendar grid on Monday (0=Mon .. 6=Sun)
  const startOffset = (firstDay.getDay() + 6) % 7;
  const gridStart = new Date(year, monthIndex, 1 - startOffset);

  const days: Array<{ iso: string; dayNum: number; inCurrentMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    days.push({
      iso: formatIsoDate(dt),
      dayNum: dt.getDate(),
      inCurrentMonth: dt.getMonth() === monthIndex,
    });
  }
  // Trim trailing weeks that belong entirely to next month
  let end = days.length;
  while (end > 28 && days.slice(end - 7, end).every((d) => !d.inCurrentMonth)) end -= 7;
  return days.slice(0, end);
}

export function formatShortDate(iso: string): string {
  const dt = parseIsoDate(iso);
  return `${MONTH_SHORT[dt.getMonth()]} ${dt.getDate()}`;
}

export function formatRelativeTime(sqliteUtc: string): string {
  if (!sqliteUtc) return "Never";
  const dt = new Date(sqliteUtc.includes("T") ? sqliteUtc : sqliteUtc.replace(" ", "T") + "Z");
  if (Number.isNaN(dt.getTime())) return sqliteUtc;
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

/** Returns local "HH:MM" (24-hour) for <input type="time"> */
export function formatCurrentTimeInput(date: Date = new Date()): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

/** Formats "HH:MM" or falls back to SQLite UTC created_at as local "h:mm AM/PM" */
export function formatSessionTime(countTime?: string, createdAt?: string): string {
  if (countTime && /^\d{2}:\d{2}$/.test(countTime)) {
    const [hStr, mStr] = countTime.split(":");
    const h = Number(hStr);
    const m = Number(mStr);
    if (Number.isFinite(h) && Number.isFinite(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      const period = h >= 12 ? "PM" : "AM";
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${h12}:${String(m).padStart(2, "0")} ${period}`;
    }
  }
  if (createdAt) {
    const dt = new Date(createdAt.includes("T") ? createdAt : createdAt.replace(" ", "T") + "Z");
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      });
    }
  }
  return "";
}
