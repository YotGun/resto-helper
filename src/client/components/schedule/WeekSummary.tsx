import { formatHours } from "../../lib/schedule";
import type { RoleGroup } from "../../types";

export interface WeekSummaryRow {
  employeeId: number;
  name: string;
  shifts: number;
  minutes: number;
  unparsed: number;
}

export interface WeekSummaryGroup {
  key: RoleGroup;
  title: string;
  rows: WeekSummaryRow[];
  totalShifts: number;
  totalMinutes: number;
}

interface WeekSummaryProps {
  groups: WeekSummaryGroup[];
  highlightEmployeeId: number | null;
  pinnedEmployeeId: number | null;
  onTogglePinned: (id: number) => void;
  onClearPinned: () => void;
  onHover: (id: number | null) => void;
}

export function WeekSummary({
  groups,
  highlightEmployeeId,
  pinnedEmployeeId,
  onTogglePinned,
  onClearPinned,
  onHover,
}: WeekSummaryProps) {
  return (
    <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-sm">
      <div className="px-3 sm:px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
        <h2 className="text-base font-bold tracking-tight">Week Summary</h2>
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
          {pinnedEmployeeId !== null ? (
            <button
              type="button"
              onClick={onClearPinned}
              className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
            >
              Clear highlight
            </button>
          ) : (
            "Tap a name to highlight their shifts"
          )}
        </span>
      </div>

      <div
        className={`grid gap-4 p-3 sm:p-4 ${groups.length > 2 ? "md:grid-cols-3" : "md:grid-cols-2"}`}
      >
        {groups.map((group) => (
          <div key={group.key} className="min-w-0">
            <div className="flex items-baseline justify-between gap-2 pb-1.5 mb-1 border-b border-zinc-100 dark:border-zinc-800">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                {group.title}
              </h3>
              <span className="text-[11px] text-zinc-500 tabular-nums">
                {group.totalShifts} shifts / {formatHours(group.totalMinutes)}
              </span>
            </div>

            {group.rows.length === 0 ? (
              <p className="py-2 text-xs text-zinc-400 dark:text-zinc-500">No one scheduled yet.</p>
            ) : (
              <ul className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]">
                {group.rows.map((row) => {
                  const active = highlightEmployeeId === row.employeeId;
                  return (
                    <li key={row.employeeId} className="col-span-5 grid grid-cols-subgrid">
                      <button
                        type="button"
                        onClick={() => onTogglePinned(row.employeeId)}
                        // Mouse only: phones fire enter on tap and never leave, leaving a stuck highlight
                        onPointerEnter={(e) => {
                          if (e.pointerType === "mouse") onHover(row.employeeId);
                        }}
                        onPointerLeave={(e) => {
                          if (e.pointerType === "mouse") onHover(null);
                        }}
                        className={`col-span-5 grid grid-cols-subgrid items-baseline px-2 py-1.5 rounded-lg text-sm text-left transition-colors ${
                          active
                            ? "bg-amber-500/15 ring-1 ring-inset ring-amber-500"
                            : "hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        }`}
                      >
                        <span className="min-w-0 truncate pr-2 font-medium">{row.name}</span>
                        <span className="text-right text-xs tabular-nums font-semibold text-zinc-900 dark:text-zinc-100">
                          {row.shifts}
                        </span>
                        <span className="pl-1 text-xs text-zinc-500 dark:text-zinc-400">shifts</span>
                        <span className="px-1 text-xs text-zinc-500 dark:text-zinc-400">/</span>
                        <span className="text-right text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                          {formatHours(row.minutes)}
                          {row.unparsed > 0 && (
                            <span
                              className="text-orange-500"
                              title={`${row.unparsed} shift time(s) couldn't be read, not counted in hours`}
                            >
                              +?
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
