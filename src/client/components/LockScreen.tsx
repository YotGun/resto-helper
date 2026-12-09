import { useCallback, useEffect, useRef, useState } from "react";
import { Lock, Moon, Sun, ShieldCheck } from "lucide-react";
import { api, ApiError } from "../api";
import { PatternLock } from "./PatternLock";

interface LockScreenProps {
  turnstileSiteKey: string;
  turnstileRequired: boolean;
  onUnlocked: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
}

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          size?: "normal" | "compact" | "invisible";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

export function LockScreen({
  turnstileSiteKey,
  turnstileRequired,
  onUnlocked,
  theme,
  onToggleTheme,
}: LockScreenProps) {
  const [status, setStatus] = useState<"idle" | "error" | "success">("idle");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [lockSeconds, setLockSeconds] = useState(0);
  const [turnstileToken, setTurnstileToken] = useState<string>("");

  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  // Load Cloudflare Turnstile script when required & site key present
  useEffect(() => {
    if (!turnstileSiteKey || !turnstileRequired) return;

    let cancelled = false;
    const renderWidget = () => {
      if (cancelled || !turnstileRef.current || !window.turnstile) return;
      if (widgetIdRef.current) return;
      widgetIdRef.current = window.turnstile.render(turnstileRef.current, {
        sitekey: turnstileSiteKey,
        callback: (token) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(""),
        "error-callback": () => setTurnstileToken(""),
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src*="challenges.cloudflare.com/turnstile"]'
      );
      if (existing) {
        existing.addEventListener("load", renderWidget);
      } else {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.onload = renderWidget;
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [turnstileSiteKey, turnstileRequired]);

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
        await api.login(pattern, turnstileToken || undefined);
        setStatus("success");
        setTimeout(() => onUnlocked(), 250);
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
        // Reset Turnstile token so the next try gets a fresh token
        if (widgetIdRef.current && window.turnstile) {
          setTurnstileToken("");
          window.turnstile.reset(widgetIdRef.current);
        }
        setTimeout(() => setStatus("idle"), 600);
      } finally {
        setBusy(false);
      }
    },
    [busy, lockSeconds, turnstileToken, onUnlocked]
  );

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-6 bg-zinc-50 dark:bg-zinc-950 relative">
      <button
        type="button"
        onClick={onToggleTheme}
        className="absolute top-5 right-5 p-2.5 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors"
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

        {/* Hidden / invisible Turnstile container */}
        <div ref={turnstileRef} className="h-0 overflow-hidden" aria-hidden="true" />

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
