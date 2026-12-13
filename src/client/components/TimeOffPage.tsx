import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarOff, ChevronLeft, ChevronRight, Repeat, Trash2, UserCheck, X } from "lucide-react";
import { api, type ShiftConflict } from "../api";
import type { AvailabilityRule, Employee, ShiftSection, TimeOffEntry } from "../types";
import {
  addDaysIso,
  DAY_SHORT,
  formatIsoDate,
  formatMonthTitle,
  formatShortDate,
  getMonthCalendarDays,
} from "../lib/dates";
import { getCached, setCached } from "../lib/cache";
import { useBackLayer } from "../lib/backNav";
import { toast } from "../lib/toast";
import { confirmDialog } from "../lib/confirm";

interface TimeOffPageProps {
  employees: Employee[];
  syncTick?: number;
}

/** Matches the server limit for one booking */
const MAX_RANGE_DAYS = 90;
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

type DayRule = "none" | AvailabilityRule["section"];

/** Back-to-back days one person booked off with the same reason */
interface OffRange {
  start: string;
  end: string;
  entries: TimeOffEntry[];
}

interface OffGroup {
  employeeId: number;
  name: string;
  days: number;
  ranges: OffRange[];
}

function rangeLabel(r: OffRange): string {
  if (r.start === r.end) return formatShortDate(r.start);
  const endDay = Number(r.end.slice(8));
  return r.start.slice(0, 7) === r.end.slice(0, 7)
    ? `${formatShortDate(r.start)}–${endDay}`
    : `${formatShortDate(r.start)}–${formatShortDate(r.end)}`;
}

/** One row per person, with consecutive days merged into ranges */
function groupByEmployee(entries: TimeOffEntry[]): OffGroup[] {
  const groups = new Map<number, OffGroup>();
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  for (const e of sorted) {
    let g = groups.get(e.employee_id);
    if (!g) {
      g = { employeeId: e.employee_id, name: e.employee_name, days: 0, ranges: [] };
      groups.set(e.employee_id, g);
    }
    g.days++;
    const last = g.ranges[g.ranges.length - 1];
    if (last && addDaysIso(last.end, 1) === e.date) {
      last.end = e.date;
      last.entries.push(e);
    } else {
      g.ranges.push({ start: e.date, end: e.date, entries: [e] });
    }
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

let tempId = -1;

export function TimeOffPage({ employees, syncTick = 0 }: TimeOffPageProps) {
  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => formatIsoDate(today), [today]);

  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [selectedEmpId, setSelectedEmpId] = useState<number | "all">("all");
  const [rangeStart, setRangeStart] = useState<string | null>(null);
  const [rangeMode, setRangeMode] = useState(false);
  const [entries, setEntries] = useState<TimeOffEntry[]>(() => {
    const days = getMonthCalendarDays(today.getFullYear(), today.getMonth());
    if (days.length === 0) return [];
    return getCached<TimeOffEntry[]>(`timeoff:${days[0].iso}:${days[days.length - 1].iso}`) ?? [];
  });
  const [loading, setLoading] = useState(() => entries.length === 0);
  // Undo callbacks run after later renders, so they must read the current list, not a stale copy
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const [rangeSaving, setRangeSaving] = useState(false);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);

  // Weekly "usually unavailable" rules
  const [rules, setRules] = useState<AvailabilityRule[]>([]);
  const [rulesOpen, setRulesOpen] = useState(false);

  useBackLayer(Boolean(focusedDate), () => setFocusedDate(null));
  useBackLayer(rulesOpen, () => setRulesOpen(false));

  const calDays = useMemo(() => getMonthCalendarDays(year, month), [year, month]);
  const monthPrefix = `${year}-${String(month + 1).padStart(2, "0")}`;
  const rangeKeyRef = useRef("");

  const loadMonth = useCallback(
    async (silent = false) => {
      if (calDays.length === 0) return;
      const start = calDays[0].iso;
      const end = calDays[calDays.length - 1].iso;
      const cacheKey = `timeoff:${start}:${end}`;
      rangeKeyRef.current = cacheKey;
      if (!silent) {
        const cached = getCached<TimeOffEntry[]>(cacheKey);
        if (cached) {
          setEntries(cached);
          setLoading(false);
        } else {
          setEntries([]);
          setLoading(true);
        }
      }
      try {
        const res = await api.getTimeOff(start, end);
        if (rangeKeyRef.current !== cacheKey) return;
        setEntries(res.timeOff);
        setCached(cacheKey, res.timeOff);
      } catch (err) {
        if (!silent) toast.error(err, "Couldn't load booked-off days.");
      } finally {
        if (!silent && rangeKeyRef.current === cacheKey) setLoading(false);
      }
    },
    [calDays]
  );

  const loadRules = useCallback(async () => {
    try {
      const res = await api.getAvailability();
      setRules(res.rules);
    } catch {
      // Not essential for the calendar
    }
  }, []);

  useEffect(() => {
    loadMonth(false);
  }, [loadMonth]);

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  useEffect(() => {
    if (syncTick > 0) {
      loadMonth(true);
      loadRules();
    }
  }, [syncTick, loadMonth, loadRules]);

  // Keep this month's cache in step with optimistic edits
  useEffect(() => {
    if (calDays.length === 0 || loading) return;
    const key = `timeoff:${calDays[0].iso}:${calDays[calDays.length - 1].iso}`;
    if (rangeKeyRef.current === key) setCached(key, entries.filter((e) => e.id > 0));
  }, [entries, calDays, loading]);

  const entriesByDate = useMemo(() => {
    const map = new Map<string, TimeOffEntry[]>();
    for (const e of entries) {
      const list = map.get(e.date) ?? [];
      list.push(e);
      map.set(e.date, list);
    }
    return map;
  }, [entries]);

  const selectedEmployee =
    selectedEmpId === "all" ? null : (employees.find((e) => e.id === selectedEmpId) ?? null);

  const prevMonth = () => {
    setRangeStart(null);
    if (month === 0) {
      setYear((y) => y - 1);
      setMonth(11);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    setRangeStart(null);
    if (month === 11) {
      setYear((y) => y + 1);
      setMonth(0);
    } else {
      setMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    setYear(today.getFullYear());
    setMonth(today.getMonth());
    setRangeStart(null);
  };

  const selectEmployee = (id: number | "all") => {
    setSelectedEmpId(id);
    setRangeStart(null);
    setFocusedDate(null);
  };

  /** After booking someone off, offer to take them off shifts they already have those days */
  const offerConflictRemoval = async (employeeName: string, conflicts: ShiftConflict[]) => {
    if (conflicts.length === 0) return;
    const list = conflicts
      .slice(0, 6)
      .map((c) => `${formatShortDate(c.date)} ${c.section === "morning" ? "AM" : "PM"} ${c.time_str}`)
      .join(", ");
    const n = conflicts.length;
    const ok = await confirmDialog({
      title: `${employeeName} is already scheduled`,
      message: `${n} shift${n === 1 ? "" : "s"} on the booked-off day${n === 1 ? "" : "s"}: ${list}${
        n > 6 ? ", ..." : ""
      }. Remove ${n === 1 ? "it" : "them"} from the schedule?`,
      confirmLabel: n === 1 ? "Remove shift" : "Remove shifts",
      cancelLabel: "Keep",
      danger: true,
    });
    if (!ok) return;
    const results = await Promise.allSettled(conflicts.map((c) => api.deleteShift(c.id)));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) toast.error(null, `Couldn't remove ${failed} shift${failed === 1 ? "" : "s"}.`);
    else toast.success(`Removed ${n} shift${n === 1 ? "" : "s"}.`);
  };

  const bookOff = async (employee: Employee, dates: string[], reason: string) => {
    const existing = new Set(
      entriesRef.current.filter((e) => e.employee_id === employee.id).map((e) => e.date)
    );
    const newDates = dates.filter((d) => !existing.has(d));
    if (newDates.length === 0) return;
    const temps: TimeOffEntry[] = newDates.map((date) => ({
      id: tempId--,
      employee_id: employee.id,
      employee_name: employee.name,
      date,
      note: reason,
    }));
    const tempIds = new Set(temps.map((t) => t.id));
    setEntries((prev) => [...prev, ...temps]);
    try {
      const res = await api.addTimeOff(employee.id, newDates, reason);
      const saved = new Map((res.entries ?? []).map((e) => [e.date, e]));
      setEntries((prev) =>
        prev.map((e) => {
          if (!tempIds.has(e.id)) return e;
          const s = saved.get(e.date);
          return s ? { ...e, id: s.id, note: s.note } : e;
        })
      );
      if (saved.size === 0) loadMonth(true);
      await offerConflictRemoval(employee.name, res.conflicts ?? []);
    } catch (err) {
      setEntries((prev) => prev.filter((e) => !tempIds.has(e.id)));
      toast.error(err, "Couldn't book off.");
    }
  };

  const removeEntry = async (entry: TimeOffEntry) => {
    if (entry.id < 0) return; // still saving
    setEntries((prev) => prev.filter((e) => e.id !== entry.id));
    try {
      await api.deleteTimeOff(entry.id);
      toast.undo(`${entry.employee_name} available on ${formatShortDate(entry.date)}.`, async () => {
        const emp = employees.find((e) => e.id === entry.employee_id);
        if (emp) await bookOff(emp, [entry.date], entry.note);
      });
    } catch (err) {
      setEntries((prev) => [...prev, entry]);
      toast.error(err, "Couldn't remove the booked-off day.");
    }
  };

  const removeRange = async (range: OffRange) => {
    const saved = range.entries.filter((e) => e.id >= 0); // skip ones still saving
    if (saved.length === 0) return;
    if (saved.length === 1) return removeEntry(saved[0]);
    const first = saved[0];
    const ids = new Set(saved.map((e) => e.id));
    const dates = saved.map((e) => e.date);
    setEntries((prev) => prev.filter((e) => !ids.has(e.id)));
    try {
      await api.removeTimeOffDates(first.employee_id, dates);
      toast.undo(`${first.employee_name} available ${rangeLabel(range)}.`, async () => {
        const emp = employees.find((e) => e.id === first.employee_id);
        if (!emp) return;
        // Older bookings may carry a reason; put each one back as it was
        const byNote = new Map<string, string[]>();
        for (const e of saved) byNote.set(e.note, [...(byNote.get(e.note) ?? []), e.date]);
        for (const [n, ds] of byNote) await bookOff(emp, ds, n);
      });
    } catch (err) {
      setEntries((prev) => [...prev, ...saved]);
      toast.error(err, "Couldn't remove the booked-off days.");
    }
  };

  const handleDayClick = async (iso: string) => {
    if (!selectedEmployee) {
      setFocusedDate(iso);
      return;
    }

    if (rangeMode) {
      if (!rangeStart) {
        setRangeStart(iso);
        return;
      }
      const [start, end] = iso >= rangeStart ? [rangeStart, iso] : [iso, rangeStart];
      const dates: string[] = [];
      let cur = start;
      while (cur <= end && dates.length <= MAX_RANGE_DAYS) {
        dates.push(cur);
        cur = addDaysIso(cur, 1);
      }
      if (dates.length > MAX_RANGE_DAYS) {
        toast.error(null, `A range can be at most ${MAX_RANGE_DAYS} days. Book longer time off in parts.`);
        return;
      }
      setRangeStart(null);
      setRangeSaving(true);
      try {
        await bookOff(selectedEmployee, dates, "");
      } finally {
        setRangeSaving(false);
      }
      return;
    }

    // Single tap toggles the selected employee (optimistic)
    const existing = (entriesByDate.get(iso) ?? []).find((e) => e.employee_id === selectedEmployee.id);
    if (existing) await removeEntry(existing);
    else await bookOff(selectedEmployee, [iso], "");
  };

  const focusedEntries = focusedDate ? (entriesByDate.get(focusedDate) ?? []) : [];
  const focusedDayIndex = focusedDate ? (new Date(`${focusedDate}T12:00:00`).getDay() + 6) % 7 : 0;
  const focusedRules = focusedDate ? rules.filter((r) => r.day_index === focusedDayIndex) : [];
  const monthEntries = useMemo(
    () =>
      entries
        .filter((e) => e.date.startsWith(monthPrefix))
        .sort((a, b) => a.date.localeCompare(b.date) || a.employee_name.localeCompare(b.employee_name)),
    [entries, monthPrefix]
  );
  const monthGroups = useMemo(() => groupByEmployee(monthEntries), [monthEntries]);
  const selectedRules = selectedEmployee ? rules.filter((r) => r.employee_id === selectedEmployee.id) : [];

  return (
    <div className="space-y-5">
      {/* Guidance & employee selector */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <CalendarOff className="w-5 h-5 text-amber-500" />
              Booked-Off Calendar
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {selectedEmployee
                ? rangeMode
                  ? `Tap a start date then an end date to book ${selectedEmployee.name} off.`
                  : `Tap a date to book ${selectedEmployee.name} off, tap again to undo.`
                : "Pick a person to book them off, or tap a day to see who's off."}
            </p>
          </div>

          {selectedEmployee && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setRulesOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border bg-zinc-100 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200"
              >
                <Repeat className="w-3.5 h-3.5" />
                Weekly{selectedRules.length > 0 ? ` (${selectedRules.length})` : ""}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRangeMode((v) => !v);
                  setRangeStart(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  rangeMode
                    ? "bg-amber-500 text-zinc-950 border-amber-500"
                    : "bg-zinc-100 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200"
                }`}
              >
                {rangeMode ? "Range: On" : "Date Range"}
              </button>
            </div>
          )}
        </div>

        {/* Employee chips: one scrolling row on phones */}
        <div className="-mx-4 px-4 sm:mx-0 sm:px-0 flex sm:flex-wrap gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => selectEmployee("all")}
            className={`shrink-0 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
              selectedEmpId === "all"
                ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 shadow-sm"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
            }`}
          >
            All Staff
          </button>
          {employees.map((emp) => {
            const active = selectedEmpId === emp.id;
            return (
              <button
                key={emp.id}
                type="button"
                onClick={() => selectEmployee(active ? "all" : emp.id)}
                className={`shrink-0 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-amber-500 text-zinc-950 font-semibold shadow-sm"
                    : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                }`}
              >
                {emp.name}
              </button>
            );
          })}
        </div>

        {selectedEmployee && rangeStart && (
          <p className="text-xs font-medium text-amber-500">
            Start: {formatShortDate(rangeStart)}, now tap the end date
          </p>
        )}
      </div>

      {/* Month calendar */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={prevMonth}
            className="p-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            aria-label="Previous month"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-3">
            <h3 className="text-base sm:text-lg font-bold">{formatMonthTitle(year, month)}</h3>
            <button
              type="button"
              onClick={goToday}
              className="text-xs px-2.5 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 font-medium"
            >
              Today
            </button>
          </div>
          <button
            type="button"
            onClick={nextMonth}
            className="p-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            aria-label="Next month"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-7 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60">
          {DAY_SHORT.map((d) => (
            <div
              key={d}
              className="py-2 text-center text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
            >
              {d}
            </div>
          ))}
        </div>

        <div className={`grid grid-cols-7 ${rangeSaving ? "opacity-75" : ""}`}>
          {calDays.map((day, i) => {
            const dayEntries = entriesByDate.get(day.iso) ?? [];
            const isSelectedEmpOff =
              selectedEmployee !== null && dayEntries.some((e) => e.employee_id === selectedEmployee.id);
            const weekly = selectedEmployee !== null && selectedRules.some((r) => r.day_index === i % 7);
            const isToday = day.iso === todayIso;
            const isRangeAnchor = rangeStart === day.iso;
            const isFocused = focusedDate === day.iso && !selectedEmployee;

            return (
              <button
                key={day.iso}
                type="button"
                onClick={() => handleDayClick(day.iso)}
                disabled={rangeSaving}
                className={`min-h-[76px] sm:min-h-[96px] p-1.5 sm:p-2 border-b border-r border-zinc-200/80 dark:border-zinc-800/80 flex flex-col items-start text-left transition-colors relative ${
                  !day.inCurrentMonth
                    ? "bg-zinc-50/70 dark:bg-zinc-950/50 text-zinc-400 dark:text-zinc-600"
                    : "hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
                } ${isSelectedEmpOff ? "bg-red-500/15 dark:bg-red-500/20 ring-1 ring-inset ring-red-500/50" : ""} ${
                  isRangeAnchor ? "ring-2 ring-inset ring-amber-500 bg-amber-500/15" : ""
                } ${isFocused ? "ring-2 ring-inset ring-amber-500" : ""}`}
              >
                <div className="w-full flex items-center justify-between mb-1">
                  <span
                    className={`text-xs sm:text-sm font-semibold w-6 h-6 rounded-full flex items-center justify-center ${
                      isToday ? "bg-amber-500 text-zinc-950" : ""
                    }`}
                  >
                    {day.dayNum}
                  </span>
                  {weekly && !isSelectedEmpOff ? (
                    <Repeat className="w-3 h-3 text-yellow-500" aria-label="Usually unavailable" />
                  ) : dayEntries.length > 0 ? (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400">
                      {dayEntries.length}
                    </span>
                  ) : null}
                </div>

                <div className="w-full flex flex-col gap-0.5 overflow-hidden">
                  {dayEntries.slice(0, 3).map((entry) => (
                    <span
                      key={entry.id}
                      className={`truncate text-[10px] sm:text-xs px-1.5 py-0.5 rounded font-medium ${
                        entry.employee_id === selectedEmpId
                          ? "bg-red-500 text-white"
                          : "bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                      } ${entry.id < 0 ? "opacity-60" : ""}`}
                    >
                      {entry.employee_name}
                    </span>
                  ))}
                  {dayEntries.length > 3 && (
                    <span className="text-[10px] text-zinc-500 pl-1">+{dayEntries.length - 3} more</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* This month's list (only days inside the month, not the grid's spill-over) */}
      {!loading && monthEntries.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 space-y-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h3 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide">
              Booked Off in {formatMonthTitle(year, month)}
            </h3>
            <span className="text-xs text-zinc-500">
              {monthGroups.length} {monthGroups.length === 1 ? "person" : "people"} / {monthEntries.length}{" "}
              {monthEntries.length === 1 ? "day" : "days"}
            </span>
          </div>
          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {monthGroups.map((group) => (
              <div key={group.employeeId} className="flex items-start gap-3 py-2.5 first:pt-1 last:pb-0">
                <button
                  type="button"
                  onClick={() => selectEmployee(group.employeeId)}
                  className="w-24 sm:w-32 shrink-0 text-left pt-1"
                  title={`Show ${group.name} on the calendar`}
                >
                  <div
                    className={`text-sm font-semibold truncate ${
                      selectedEmpId === group.employeeId ? "text-red-600 dark:text-red-400" : ""
                    }`}
                  >
                    {group.name}
                  </div>
                  <div className="text-xs text-zinc-500">
                    {group.days} {group.days === 1 ? "day" : "days"}
                  </div>
                </button>
                <div className="flex-1 min-w-0 flex flex-wrap gap-1.5">
                  {group.ranges.map((range) => (
                    <span
                      key={range.start}
                      className={`inline-flex items-center max-w-full rounded-lg bg-red-500/10 border border-red-500/20 text-xs pl-2 ${
                        range.entries.some((e) => e.id < 0) ? "opacity-60" : ""
                      }`}
                    >
                      <span className="font-semibold text-red-700 dark:text-red-300 whitespace-nowrap py-1">
                        {rangeLabel(range)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeRange(range)}
                        className="ml-0.5 p-1.5 rounded-md text-zinc-400 hover:text-red-500 hover:bg-red-500/10 shrink-0"
                        aria-label={`Remove ${group.name} ${rangeLabel(range)}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Day details sheet (All Staff view) */}
      {focusedDate && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setFocusedDate(null)}
        >
          <div
            className="w-full sm:max-w-sm max-h-[80dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">
                {new Date(`${focusedDate}T12:00:00`).toLocaleDateString("en-US", {
                  weekday: "long",
                  month: "short",
                  day: "numeric",
                })}
              </h3>
              <button
                type="button"
                onClick={() => setFocusedDate(null)}
                className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {focusedEntries.length === 0 ? (
              <p className="text-sm text-zinc-500 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-emerald-500" />
                No one is booked off.
              </p>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {focusedEntries.map((entry) => (
                  <div key={entry.id} className="py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-sm">{entry.employee_name}</div>
                      {entry.note && <div className="text-xs text-zinc-500 truncate">{entry.note}</div>}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeEntry(entry)}
                      className="p-2 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                      aria-label={`Remove ${entry.employee_name}'s booked-off day`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {focusedRules.length > 0 && (
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                  Usually unavailable
                </div>
                {focusedRules.map((r) => (
                  <div key={r.id} className="text-sm flex items-center gap-1.5">
                    <Repeat className="w-3.5 h-3.5 text-yellow-500 shrink-0" />
                    <span className="font-medium">{r.employee_name}</span>
                    <span className="text-xs text-zinc-500">
                      {r.section === "all" ? "all day" : r.section === "morning" ? "mornings" : "evenings"}
                      {r.note ? ` / ${r.note}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {rulesOpen && selectedEmployee && (
        <WeeklyRulesSheet
          employee={selectedEmployee}
          rules={selectedRules}
          onClose={() => setRulesOpen(false)}
          onSaved={() => {
            setRulesOpen(false);
            loadRules();
          }}
        />
      )}
    </div>
  );
}

function WeeklyRulesSheet({
  employee,
  rules,
  onClose,
  onSaved,
}: {
  employee: Employee;
  rules: AvailabilityRule[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [days, setDays] = useState<DayRule[]>(() => {
    const out: DayRule[] = Array(7).fill("none");
    for (const r of rules) out[r.day_index] = r.section;
    return out;
  });
  const [note, setNote] = useState(() => rules.find((r) => r.note)?.note ?? "");
  const [saving, setSaving] = useState(false);

  const options: Array<{ value: DayRule; label: string }> = [
    { value: "none", label: "OK" },
    { value: "morning", label: "No AM" },
    { value: "evening", label: "No PM" },
    { value: "all", label: "Off" },
  ];

  const save = async () => {
    setSaving(true);
    try {
      await api.saveAvailability(
        employee.id,
        days.flatMap((d, i) =>
          d === "none" ? [] : [{ day_index: i, section: d as "all" | ShiftSection, note: note.trim() }]
        )
      );
      toast.success(`Saved ${employee.name}'s weekly availability.`);
      onSaved();
    } catch (err) {
      toast.error(err, "Couldn't save weekly availability.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold">{employee.name}: every week</h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Shows a yellow warning when they're scheduled. It doesn't block anything.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          {DAY_NAMES.map((name, i) => (
            <div key={name} className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium w-24 shrink-0">{name}</span>
              <div className="flex-1 grid grid-cols-4 gap-1 p-0.5 rounded-xl bg-zinc-100 dark:bg-zinc-800">
                {options.map((o) => {
                  const active = days[i] === o.value;
                  return (
                    <button
                      key={o.value}
                      type="button"
                      onClick={() => setDays((prev) => prev.map((d, j) => (j === i ? o.value : d)))}
                      className={`py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        active
                          ? o.value === "none"
                            ? "bg-white dark:bg-zinc-950 shadow-sm"
                            : "bg-yellow-500 text-zinc-950 shadow-sm"
                          : "text-zinc-500 dark:text-zinc-400"
                      }`}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional reason (e.g. Classes)"
          className="w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
        />

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 dark:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="px-5 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
