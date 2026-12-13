import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { ApiError } from "../api";

export interface ToastOptions {
  message: string;
  kind?: "error" | "success" | "info";
  /** Shows a button, e.g. "Undo" */
  actionLabel?: string;
  onAction?: () => void;
  /** Milliseconds before it disappears (default 4s, 6s with an action) */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
}

let nextId = 1;
let items: ToastItem[] = [];
const listeners = new Set<(items: ToastItem[]) => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const l of listeners) l(items);
}

export function dismissToast(id: number) {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  items = items.filter((i) => i.id !== id);
  emit();
}

export function showToast(opts: ToastOptions): number {
  const id = nextId++;
  // Keep at most 3 on screen
  items = [...items.slice(-2), { ...opts, id }];
  emit();
  const duration = opts.duration ?? (opts.actionLabel ? 6000 : 4000);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), duration)
  );
  return id;
}

export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return `${fallback} You're offline.`;
  }
  return fallback;
}

export const toast = {
  error: (err: unknown, fallback = "Something went wrong.") =>
    showToast({ kind: "error", message: errorMessage(err, fallback) }),
  success: (message: string) => showToast({ kind: "success", message }),
  info: (message: string) => showToast({ kind: "info", message }),
  undo: (message: string, onUndo: () => void) =>
    showToast({ kind: "info", message, actionLabel: "Undo", onAction: onUndo, duration: 8000 }),
};

export function Toaster() {
  const [list, setList] = useState<ToastItem[]>(items);

  useEffect(() => {
    listeners.add(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);

  if (list.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed inset-x-0 z-[70] flex flex-col items-center gap-2 px-3 pointer-events-none bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-6"
    >
      {list.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className={`pointer-events-auto w-full max-w-md flex items-center gap-2.5 pl-3.5 pr-1.5 py-2 rounded-2xl shadow-xl border text-sm font-medium backdrop-blur-md ${
            t.kind === "error"
              ? "bg-red-600/95 border-red-500 text-white"
              : "bg-zinc-900/95 dark:bg-zinc-800/95 border-zinc-700 text-zinc-100"
          }`}
        >
          {t.kind === "error" ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : t.kind === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          ) : null}
          <span className="flex-1 min-w-0 py-1">{t.message}</span>
          {t.actionLabel && (
            <button
              type="button"
              onClick={() => {
                t.onAction?.();
                dismissToast(t.id);
              }}
              className="shrink-0 px-3 py-1.5 rounded-xl font-bold text-amber-400 hover:bg-white/10"
            >
              {t.actionLabel}
            </button>
          )}
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="shrink-0 p-1.5 rounded-xl opacity-70 hover:opacity-100 hover:bg-white/10"
            aria-label="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
