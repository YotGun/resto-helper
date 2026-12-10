import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarOff, ChevronLeft, ChevronRight, Trash2, UserCheck } from "lucide-react";
import { api } from "../api";
import type { Employee, TimeOffEntry } from "../types";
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

interface TimeOffPageProps {
  employees: Employee[];
  syncTick?: number;
}

export function TimeOffPage({ employees, syncTick = 0 }: TimeOffPageProps) {
  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => formatIsoDate(today), [today]);

  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [selectedEmpId, setSelectedEmpId] = useState<number | "all">("all");
  const [note, setNote] = useState("");
  const [rangeStart, setRangeStart] = useState<string | null>(null);
  const [rangeMode, setRangeMode] = useState(false);
  const [entries, setEntries] = useState<TimeOffEntry[]>(() => {
    const days = getMonthCalendarDays(today.getFullYear(), today.getMonth());
    if (days.length === 0) return [];
    return getCached<TimeOffEntry[]>(`timeoff:${days[0].iso}:${days[days.length - 1].iso}`) ?? [];
  });
  const [loading, setLoading] = useState(() => entries.length === 0);
  const [saving, setSaving] = useState(false);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);

  useBackLayer(Boolean(focusedDate), () => setFocusedDate(null));

  const calDays = useMemo(() => getMonthCalendarDays(year, month), [year, month]);

  const loadMonth = useCallback(
    async (silent = false) => {
      if (calDays.length === 0) return;
      const start = calDays[0].iso;
      const end = calDays[calDays.length - 1].iso;
      const cacheKey = `timeoff:${start}:${end}`;
      if (!silent) {
        const cached = getCached<TimeOffEntry[]>(cacheKey);
        if (cached) {
          setEntries(cached);
          setLoading(false);
        } else {
          setLoading(true);
        }
      }
      try {
        const res = await api.getTimeOff(start, end);
        setEntries(res.timeOff);
        setCached(cacheKey, res.timeOff);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [calDays]
  );

  useEffect(() => {
    loadMonth(false);
  }, [loadMonth]);

  useEffect(() => {
    if (syncTick > 0) loadMonth(true);
  }, [syncTick, loadMonth]);

  const entriesByDate = useMemo(() => {
    const map = new Map<string, TimeOffEntry[]>();
    for (const e of entries) {
      const list = map.get(e.date) ?? [];
      list.push(e);
      map.set(e.date, list);
    }
    return map;
  }, [entries]);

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

  const handleDayClick = async (iso: string) => {
    if (selectedEmpId === "all") {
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
      while (cur <= end && dates.length < 60) {
        dates.push(cur);
        cur = addDaysIso(cur, 1);
      }
      setSaving(true);
      try {
        await api.addTimeOff(selectedEmpId, dates, note);
        setRangeStart(null);
        await loadMonth();
      } finally {
        setSaving(false);
      }
      return;
    }

    // Single-tap toggle for selected employee
    const existing = (entriesByDate.get(iso) ?? []).find(
      (e) => e.employee_id === selectedEmpId
    );
    setSaving(true);
    try {
      if (existing) {
        await api.deleteTimeOff(existing.id);
      } else {
        await api.addTimeOff(selectedEmpId, [iso], note);
      }
      await loadMonth();
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveEntry = async (id: number) => {
    setSaving(true);
    try {
      await api.deleteTimeOff(id);
      await loadMonth();
    } finally {
      setSaving(false);
    }
  };

  const selectedEmployee =
    selectedEmpId === "all" ? null : employees.find((e) => e.id === selectedEmpId) ?? null;

  const focusedEntries = focusedDate ? entriesByDate.get(focusedDate) ?? [] : [];

  return (
    <div className="space-y-5">
      {/* Top guidance & Employee selector */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <CalendarOff className="w-5 h-5 text-amber-500" />
              Booked-Off Calendar
            </h2>
            {selectedEmployee && (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {rangeMode
                  ? `Tap a start date then an end date to book ${selectedEmployee.name} off.`
                  : `Tap any date on the calendar to toggle ${selectedEmployee.name} booked off.`}
              </p>
            )}
          </div>

          {selectedEmployee && (
            <div className="flex items-center gap-2 shrink-0">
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
                {rangeMode ? "Range Mode: ON" : "Select Date Range"}
              </button>
            </div>
          )}
        </div>

        {/* Employee chips */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSelectedEmpId("all");
              setRangeStart(null);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              selectedEmpId === "all"
                ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 shadow-sm"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
            }`}
          >
            All Staff (View)
          </button>
          {employees.map((emp) => {
            const active = selectedEmpId === emp.id;
            return (
              <button
                key={emp.id}
                type="button"
                onClick={() => {
                  setSelectedEmpId((prev) => (prev === emp.id ? "all" : emp.id));
                  setRangeStart(null);
                  setFocusedDate(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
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

        {/* Optional note input when editing an employee */}
        {selectedEmployee && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={`Optional reason for ${selectedEmployee.name} (e.g. Vacation, Exam)`}
              className="flex-1 px-3 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            {rangeStart && (
              <span className="text-xs font-medium text-amber-500 px-2">
                Start: {formatShortDate(rangeStart)} — now tap end date
              </span>
            )}
          </div>
        )}
      </div>

      {/* Month calendar grid */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        {/* Month navigation */}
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
            <h3 className="text-base sm:text-lg font-bold">
              {formatMonthTitle(year, month)}
            </h3>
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

        {/* Day-of-week header */}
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

        {/* Calendar cells */}
        <div className={`grid grid-cols-7 ${saving ? "opacity-75" : ""}`}>
          {calDays.map((day) => {
            const dayEntries = entriesByDate.get(day.iso) ?? [];
            const isSelectedEmpOff =
              selectedEmpId !== "all" &&
              dayEntries.some((e) => e.employee_id === selectedEmpId);
            const isToday = day.iso === todayIso;
            const isRangeAnchor = rangeStart === day.iso;
            const isFocused = focusedDate === day.iso && selectedEmpId === "all";

            return (
              <button
                key={day.iso}
                type="button"
                onClick={() => handleDayClick(day.iso)}
                disabled={saving}
                className={`min-h-[76px] sm:min-h-[96px] p-1.5 sm:p-2 border-b border-r border-zinc-200/80 dark:border-zinc-800/80 flex flex-col items-start text-left transition-colors relative ${
                  !day.inCurrentMonth
                    ? "bg-zinc-50/70 dark:bg-zinc-950/50 text-zinc-400 dark:text-zinc-600"
                    : "hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
                } ${
                  isSelectedEmpOff
                    ? "bg-red-500/15 dark:bg-red-500/20 ring-1 ring-inset ring-red-500/50"
                    : ""
                } ${
                  isRangeAnchor
                    ? "ring-2 ring-inset ring-amber-500 bg-amber-500/15"
                    : ""
                } ${
                  isFocused
                    ? "ring-2 ring-inset ring-amber-500"
                    : ""
                }`}
              >
                <div className="w-full flex items-center justify-between mb-1">
                  <span
                    className={`text-xs sm:text-sm font-semibold w-6 h-6 rounded-full flex items-center justify-center ${
                      isToday
                        ? "bg-amber-500 text-zinc-950"
                        : ""
                    }`}
                  >
                    {day.dayNum}
                  </span>
                  {dayEntries.length > 0 && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400">
                      {dayEntries.length}
                    </span>
                  )}
                </div>

                <div className="w-full flex flex-col gap-0.5 overflow-hidden">
                  {dayEntries.slice(0, 3).map((entry) => (
                    <span
                      key={entry.id}
                      className={`truncate text-[10px] sm:text-xs px-1.5 py-0.5 rounded font-medium ${
                        entry.employee_id === selectedEmpId
                          ? "bg-red-500 text-white"
                          : "bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                      }`}
                    >
                      {entry.employee_name}
                    </span>
                  ))}
                  {dayEntries.length > 3 && (
                    <span className="text-[10px] text-zinc-500 pl-1">
                      +{dayEntries.length - 3} more
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Day detail drawer / summary list */}
      {selectedEmpId === "all" && focusedDate && (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-sm sm:text-base">
              Booked Off on {formatShortDate(focusedDate)} ({focusedDate})
            </h3>
            <button
              type="button"
              onClick={() => setFocusedDate(null)}
              className="text-xs text-zinc-500 hover:text-zinc-300"
            >
              Close
            </button>
          </div>
          {focusedEntries.length === 0 ? (
            <p className="text-sm text-zinc-500 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-500" />
              Everyone is available on this day.
            </p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {focusedEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="py-2 flex items-center justify-between gap-3"
                >
                  <div>
                    <span className="font-medium text-sm">{entry.employee_name}</span>
                    {entry.note && (
                      <span className="ml-2 text-xs text-zinc-500">({entry.note})</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveEntry(entry.id)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                    title="Remove booked-off day"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Monthly summary list */}
      {!loading && entries.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide">
            This Month&apos;s Booked-Off Days ({entries.length})
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">
                    {entry.employee_name}
                    <span className="ml-2 text-xs font-normal text-amber-600 dark:text-amber-400">
                      {formatShortDate(entry.date)}
                    </span>
                  </div>
                  {entry.note && (
                    <div className="text-xs text-zinc-500 truncate">{entry.note}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveEntry(entry.id)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-500/10 shrink-0"
                  title="Remove"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
