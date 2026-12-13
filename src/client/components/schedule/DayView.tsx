import { useRef } from "react";
import { AlertTriangle, Moon, Plus, Sun } from "lucide-react";
import type { Shift, ShiftSection } from "../../types";
import type { ShiftEditField, ShiftFlags, WeekDay } from "./types";
import { describeRule } from "./types";

interface DayViewProps {
  weekDates: WeekDay[];
  selectedDay: number;
  onSelectDay: (dayIndex: number) => void;
  shiftsByDaySection: Map<string, Shift[]>;
  flagsFor: (shift: Shift) => ShiftFlags;
  coverageShortFor: (dayIndex: number, section: ShiftSection) => string[];
  highlightEmployeeId: number | null;
  todayIso: string;
  onAdd: (dayIndex: number, section: ShiftSection) => void;
  onEdit: (shift: Shift, field: ShiftEditField) => void;
}

/** One day at a time with large rows, for phones (the week grid is ~28% scale there) */
export function DayView({
  weekDates,
  selectedDay,
  onSelectDay,
  shiftsByDaySection,
  flagsFor,
  coverageShortFor,
  highlightEmployeeId,
  todayIso,
  onAdd,
  onEdit,
}: DayViewProps) {
  const swipeRef = useRef<{ x: number; y: number } | null>(null);
  const day = weekDates[selectedDay];

  const dayStatus = (dayIndex: number) => {
    let conflict = false;
    let warning = false;
    for (const section of ["morning", "evening"] as const) {
      for (const s of shiftsByDaySection.get(`${dayIndex}:${section}`) ?? []) {
        const f = flagsFor(s);
        if (f.bookedOff) conflict = true;
        else if (f.overlap || f.unavailable) warning = true;
      }
      if (coverageShortFor(dayIndex, section).length > 0) warning = true;
    }
    return { conflict, warning };
  };

  const renderSection = (section: ShiftSection) => {
    const list = shiftsByDaySection.get(`${selectedDay}:${section}`) ?? [];
    const isMorning = section === "morning";
    const short = coverageShortFor(selectedDay, section);
    return (
      <section className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider ${
              isMorning ? "text-amber-600 dark:text-amber-400" : "text-indigo-600 dark:text-indigo-400"
            }`}
          >
            {isMorning ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {isMorning ? "Morning" : "Evening"}
            <span className="font-medium text-zinc-500 normal-case tracking-normal">({list.length})</span>
          </span>
          {short.length > 0 && (
            <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              Short: {short.join(", ")}
            </span>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800 overflow-hidden">
          {list.map((shift) => {
            const f = flagsFor(shift);
            const isTrial = !shift.employee_id && shift.custom_label.trim().toLowerCase() === "trial";
            const name = shift.employee_name || shift.custom_label || "Shift";
            const highlighted = highlightEmployeeId !== null && shift.employee_id === highlightEmployeeId;
            return (
              <div
                key={shift.id}
                className={`flex items-stretch min-h-14 ${
                  f.bookedOff
                    ? "bg-red-500/10"
                    : f.overlap
                      ? "bg-orange-500/10"
                      : highlighted
                        ? "bg-amber-500/15"
                        : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => onEdit(shift, "name")}
                  className="flex-1 min-w-0 px-3.5 py-2 text-left active:bg-zinc-100 dark:active:bg-zinc-800"
                >
                  <div className="flex items-center gap-1.5">
                    {(f.bookedOff || f.overlap || f.unavailable) && (
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          f.bookedOff ? "text-red-500" : f.overlap ? "text-orange-500" : "text-yellow-500"
                        }`}
                      />
                    )}
                    <span className="font-semibold text-base truncate">{name}</span>
                    {f.double && !f.bookedOff && !f.overlap && (
                      <span className="shrink-0 text-[10px] font-bold uppercase px-1 py-0.5 rounded bg-orange-500/20 text-orange-600 dark:text-orange-400 leading-none">
                        2x
                      </span>
                    )}
                  </div>
                  {(f.bookedOff || f.overlap || f.unavailable) && (
                    <div
                      className={`text-[11px] mt-0.5 truncate ${
                        f.bookedOff ? "text-red-600 dark:text-red-400" : f.overlap ? "text-orange-600 dark:text-orange-400" : "text-yellow-600 dark:text-yellow-500"
                      }`}
                    >
                      {f.bookedOff
                        ? `Booked off${f.bookedOff.note ? `: ${f.bookedOff.note}` : ""}`
                        : f.overlap
                          ? `On twice this ${section}`
                          : `Usually unavailable ${describeRule(f.unavailable!)}${f.unavailable!.note ? ` (${f.unavailable!.note})` : ""}`}
                    </div>
                  )}
                </button>
                {!isTrial && (
                  <button
                    type="button"
                    onClick={() => onEdit(shift, "role")}
                    className={`shrink-0 w-14 text-sm font-semibold active:bg-zinc-100 dark:active:bg-zinc-800 ${
                      shift.role_code ? "text-zinc-600 dark:text-zinc-300" : "text-zinc-400"
                    }`}
                    aria-label="Change role"
                  >
                    {shift.role_code || "+ role"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onEdit(shift, "time")}
                  className="shrink-0 px-3 min-w-24 text-sm font-semibold tabular-nums text-right active:bg-zinc-100 dark:active:bg-zinc-800"
                  aria-label="Change time"
                >
                  {shift.time_str}
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => onAdd(selectedDay, section)}
            className={`w-full min-h-12 flex items-center justify-center gap-1.5 text-sm font-semibold ${
              isMorning
                ? "text-amber-600 dark:text-amber-400 active:bg-amber-500/10"
                : "text-indigo-600 dark:text-indigo-400 active:bg-indigo-500/10"
            }`}
          >
            <Plus className="w-4 h-4" />
            Add {isMorning ? "morning" : "evening"} shift
          </button>
        </div>
      </section>
    );
  };

  return (
    <div
      className="space-y-3 p-3"
      onTouchStart={(e) => {
        if (e.touches.length === 1) swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }}
      onTouchEnd={(e) => {
        const start = swipeRef.current;
        swipeRef.current = null;
        if (!start) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        // Horizontal swipe changes day
        if (Math.abs(dx) > 70 && Math.abs(dy) < 45) {
          if (dx < 0 && selectedDay < 6) onSelectDay(selectedDay + 1);
          if (dx > 0 && selectedDay > 0) onSelectDay(selectedDay - 1);
        }
      }}
    >
      <div className="grid grid-cols-7 gap-1">
        {weekDates.map((d) => {
          const active = d.dayIndex === selectedDay;
          const status = dayStatus(d.dayIndex);
          const isToday = d.iso === todayIso;
          return (
            <button
              key={d.iso}
              type="button"
              onClick={() => onSelectDay(d.dayIndex)}
              className={`relative py-1.5 rounded-xl flex flex-col items-center transition-colors ${
                active
                  ? "bg-amber-500 text-zinc-950"
                  : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
              }`}
              aria-label={`${d.dayName} ${d.monthShort} ${d.dayNum}`}
            >
              <span className={`text-[10px] font-bold uppercase ${active ? "" : "text-zinc-500 dark:text-zinc-400"}`}>
                {d.dayShort}
              </span>
              <span className={`text-base font-extrabold leading-tight ${isToday && !active ? "text-amber-500" : ""}`}>
                {d.dayNum}
              </span>
              {(status.conflict || status.warning) && (
                <span
                  className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
                    status.conflict ? "bg-red-500" : "bg-amber-500"
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>

      <h3 className="px-1 text-base font-bold">
        {day?.dayName}, {day?.monthShort} {day?.dayNum}
      </h3>

      {renderSection("morning")}
      {renderSection("evening")}
    </div>
  );
}
