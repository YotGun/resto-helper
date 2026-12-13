import { useState } from "react";
import { Copy, X } from "lucide-react";
import { addDaysIso, formatWeekTitle, getMondayOfWeek, parseIsoDate } from "../../lib/dates";

interface CopyWeekSheetProps {
  weekStart: string;
  onPick: (sourceWeekStart: string) => void;
  onClose: () => void;
}

/** Choose which week to copy into the current one */
export function CopyWeekSheet({ weekStart, onPick, onClose }: CopyWeekSheetProps) {
  const [customDate, setCustomDate] = useState("");
  const options = [1, 2, 3, 4].map((n) => ({
    weekStart: addDaysIso(weekStart, -7 * n),
    label: n === 1 ? "Last week" : `${n} weeks before`,
  }));
  const customWeek = customDate ? getMondayOfWeek(parseIsoDate(customDate)) : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold">Copy a Week</h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Replaces {formatWeekTitle(weekStart)} with a copy.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          {options.map((o) => (
            <button
              key={o.weekStart}
              type="button"
              onClick={() => onPick(o.weekStart)}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60 text-left"
            >
              <span className="text-sm font-semibold">{o.label}</span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">{formatWeekTitle(o.weekStart)}</span>
            </button>
          ))}
        </div>

        <div className="space-y-1.5 pt-1 border-t border-zinc-100 dark:border-zinc-800">
          <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 pt-2">
            Or any day in another week
          </label>
          <div className="flex gap-2">
            <input
              type="date"
              value={customDate}
              onChange={(e) => setCustomDate(e.target.value)}
              className="flex-1 min-w-0 px-3 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <button
              type="button"
              disabled={!customWeek || customWeek === weekStart}
              onClick={() => customWeek && onPick(customWeek)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 disabled:opacity-40"
            >
              <Copy className="w-4 h-4" />
              Copy
            </button>
          </div>
          {customWeek && (
            <p className="text-xs text-zinc-500">
              {customWeek === weekStart ? "That's this week." : `Copies ${formatWeekTitle(customWeek)}.`}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
