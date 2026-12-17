import { useCallback, useEffect, useState } from "react";
import { Lock, Moon, Sun, ShieldCheck } from "lucide-react";
import { api, ApiError } from "../api";
import { PatternLock } from "./PatternLock";
import type { SessionRole } from "../types";

interface LockScreenProps {
  onUnlocked: (role: SessionRole) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
}

export function LockScreen({ onUnlocked, theme, onToggleTheme }: LockScreenProps) {
  const [status, setStatus] = useState<"idle" | "error" | "success">("idle");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [lockSeconds, setLockSeconds] = useState(0);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const t = setInterval(() => {
      setLockSeconds((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [lockSeconds]);

  const handleComplete = useCallback(
    async (pattern: number[]) => {
      if (busy || lockSeconds > 0) return;
      if (pattern.length < 4) {
        setStatus("error");
        setErrorMsg("Connect at least 4 dots.");
        setTimeout(() => setStatus("idle"), 500);
        return;
      }

      setBusy(true);
      setErrorMsg("");
      try {
        const res = await api.login(pattern);
        const role: SessionRole = res.role === "staff" ? "staff" : "full";
        setStatus("success");
        setTimeout(() => onUnlocked(role), 250);
      } catch (err) {
        setStatus("error");
        if (err instanceof ApiError) {
          setErrorMsg(err.message);
          if (err.retryAfterSeconds && err.retryAfterSeconds > 0) {
            setLockSeconds(err.retryAfterSeconds);
          }
        } else {
          setErrorMsg("Unable to unlock. Please try again.");
        }
        setTimeout(() => setStatus("idle"), 600);
      } finally {
        setBusy(false);
      }
    },
    [busy, lockSeconds, onUnlocked]
  );

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-6 bg-zinc-50 dark:bg-zinc-950 relative">
      <button
        type="button"
        onClick={onToggleTheme}
        className="absolute top-[calc(1.25rem+env(safe-area-inset-top))] right-5 p-2.5 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors"
        aria-label="Toggle theme"
      >
        {theme === "dark" ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
      </button>

      <div className="w-full max-w-sm flex flex-col items-center gap-6">
        <div className="flex flex-col items-center text-center gap-2">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500 shadow-sm">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Tansen</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Draw the unlock pattern to continue
          </p>
        </div>

        <PatternLock
          onComplete={handleComplete}
          disabled={busy || lockSeconds > 0}
          status={status}
          size={284}
        />

        <div className="min-h-8 flex flex-col items-center justify-center text-center">
          {lockSeconds > 0 ? (
            <p className="text-sm font-medium text-red-500">
              Locked for {lockSeconds}s due to failed attempts
            </p>
          ) : errorMsg ? (
            <p className="text-sm font-medium text-red-500">{errorMsg}</p>
          ) : busy ? (
            <p className="text-sm text-amber-500 font-medium">Checking...</p>
          ) : (
            <p className="text-xs text-zinc-400 dark:text-zinc-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              Stays unlocked for 30 days on this device
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
