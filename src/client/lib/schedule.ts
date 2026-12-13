import type { RoleDefinition, RoleGroup, Shift, ShiftSection } from "../types";

/** "11:30", "4", "12:00". Hours only, no AM/PM: the section decides morning vs evening. */
export const TIME_PART_RE = /^\d{1,2}(:[0-5]\d)?$/;

/** Full shift time: "11:00-4:00" or "5:30-C" */
export function isValidTimeStr(value: string): boolean {
  const [start = "", end = "", ...rest] = value.split("-").map((p) => p.trim());
  if (rest.length > 0) return false;
  return TIME_PART_RE.test(start) && (end.toUpperCase() === "C" || TIME_PART_RE.test(end));
}

export function parsePresetTimeMinutes(part: string, section: ShiftSection, isEnd: boolean): number {
  const cleaned = part.trim().toUpperCase();
  if (isEnd && cleaned === "C") return 24 * 60 + 999;
  const match = cleaned.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!match) return Number.MAX_SAFE_INTEGER;
  const h = Number(match[1]);
  const m = match[2] ? Number(match[2]) : 0;

  if (section === "morning") {
    if (!isEnd) {
      // Morning start: 7-11 AM, 12 PM, 1-6 PM
      const hour24 = h >= 7 && h <= 12 ? h : h + 12;
      return hour24 * 60 + m;
    }
    // Morning end: 12 PM or 1-11 PM
    const hour24 = h === 12 ? 12 : h + 12;
    return hour24 * 60 + m;
  }

  // Evening section
  if (!isEnd) {
    const hour24 = h === 12 ? 12 : h + 12;
    return hour24 * 60 + m;
  }
  // Evening end: 1-11 PM, 12 = midnight (24:00)
  const hour24 = h === 12 ? 24 : h + 12;
  return hour24 * 60 + m;
}

/** Closing ("C") is 10 PM, except Friday/Saturday (day_index 4/5) which close at midnight */
export function closingMinutes(dayIndex: number): number {
  return dayIndex === 4 || dayIndex === 5 ? 24 * 60 : 22 * 60;
}

/** Shift length in minutes, or null if the time string can't be parsed. */
export function shiftDurationMinutes(
  shift: Pick<Shift, "time_str" | "section" | "day_index">
): number | null {
  const [rawStart = "", rawEnd = ""] = shift.time_str.split("-").map((p) => p.trim());
  if (!rawStart || !rawEnd) return null;
  const start = parsePresetTimeMinutes(rawStart, shift.section, false);
  const end =
    rawEnd.toUpperCase() === "C"
      ? closingMinutes(shift.day_index)
      : parsePresetTimeMinutes(rawEnd, shift.section, true);
  if (start === Number.MAX_SAFE_INTEGER || end === Number.MAX_SAFE_INTEGER) return null;
  if (end <= start) return null;
  return end - start;
}

export function formatHours(minutes: number): string {
  const h = minutes / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
}

/** Older saved roles have no group: fall back to the original built-in codes */
export function legacyRoleGroup(code: string): RoleGroup {
  const c = code.trim().toUpperCase();
  if (c === "S" || c === "TS") return "server";
  if (c === "B") return "busser";
  return "other";
}

export function roleGroupOf(roleCode: string, roles: RoleDefinition[]): RoleGroup {
  const code = roleCode.trim().toUpperCase();
  const role = roles.find((r) => r.code.trim().toUpperCase() === code);
  return role?.group ?? legacyRoleGroup(roleCode);
}

export function groupTimePresetsByStart(
  presets: string[],
  section: ShiftSection
): Array<{ startLabel: string; startMins: number; items: string[] }> {
  const map = new Map<
    string,
    { startLabel: string; startMins: number; items: Array<{ preset: string; endMins: number }> }
  >();

  for (const preset of presets) {
    const [rawStart = preset, rawEnd = ""] = preset.split("-");
    const startLabel = rawStart.trim();
    const startMins = parsePresetTimeMinutes(startLabel, section, false);
    const endMins = parsePresetTimeMinutes(rawEnd, section, true);
    let group = map.get(startLabel);
    if (!group) {
      group = { startLabel, startMins, items: [] };
      map.set(startLabel, group);
    }
    group.items.push({ preset, endMins });
  }

  return Array.from(map.values())
    .sort((a, b) => a.startMins - b.startMins)
    .map((g) => ({
      startLabel: g.startLabel,
      startMins: g.startMins,
      items: g.items.sort((a, b) => a.endMins - b.endMins).map((x) => x.preset),
    }));
}

/** "This week", "Next week", "In 3 weeks", "Last week", "2 weeks ago" */
export function relativeWeekLabel(weekStart: string, currentMonday: string): string {
  const diffDays = Math.round(
    (Date.parse(`${weekStart}T00:00:00Z`) - Date.parse(`${currentMonday}T00:00:00Z`)) / 86_400_000
  );
  const weeks = Math.round(diffDays / 7);
  if (weeks === 0) return "This week";
  if (weeks === 1) return "Next week";
  if (weeks === -1) return "Last week";
  return weeks > 0 ? `In ${weeks} weeks` : `${-weeks} weeks ago`;
}
