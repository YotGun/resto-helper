import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useBackLayer } from "./backNav";

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button for destructive actions */
  danger?: boolean;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

let current: PendingConfirm | null = null;
const listeners = new Set<(c: PendingConfirm | null) => void>();

function setCurrent(next: PendingConfirm | null) {
  current = next;
  for (const l of listeners) l(current);
}

/** In-app replacement for window.confirm (which shows the site address as its title in installed iOS apps) */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  current?.resolve(false);
  return new Promise((resolve) => {
    setCurrent({ ...opts, resolve });
  });
}

export function ConfirmHost() {
  const [pending, setPending] = useState<PendingConfirm | null>(current);

  useEffect(() => {
    listeners.add(setPending);
    return () => {
      listeners.delete(setPending);
    };
  }, []);

  const finish = (ok: boolean) => {
    if (!pending) return;
    pending.resolve(ok);
    setCurrent(null);
  };

  useBackLayer(Boolean(pending), () => finish(false));

  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(false);
      if (e.key === "Enter") finish(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!pending) return null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => finish(false)}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          {pending.danger && (
            <div className="w-10 h-10 shrink-0 rounded-xl bg-red-500/15 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5 text-red-500" />
            </div>
          )}
          <div className="min-w-0 space-y-1">
            <h3 className="text-base font-bold leading-snug">{pending.title}</h3>
            {pending.message && (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">{pending.message}</p>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => finish(false)}
            className="px-4 py-3 rounded-xl text-sm font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
          >
            {pending.cancelLabel ?? "Cancel"}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => finish(true)}
            className={`px-4 py-3 rounded-xl text-sm font-bold ${
              pending.danger
                ? "bg-red-600 hover:bg-red-500 text-white"
                : "bg-amber-500 hover:bg-amber-400 text-zinc-950"
            }`}
          >
            {pending.confirmLabel ?? "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}
