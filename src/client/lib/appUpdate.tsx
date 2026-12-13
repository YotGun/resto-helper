import { useCallback, useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";

declare const __APP_VERSION__: string;

const CHECK_EVERY_MS = 5 * 60 * 1000;

/**
 * Checks /version.json against the version this page was built with.
 * An installed app resumes from memory without reloading, so we check
 * whenever it comes back to the foreground, and every few minutes while open.
 */
function useUpdateAvailable(): boolean {
  const [available, setAvailable] = useState(false);

  const check = useCallback(async () => {
    if (!import.meta.env.PROD || !navigator.onLine) return;
    try {
      const res = await fetch("/version.json", { cache: "no-store" });
      if (!res.ok) return;
      const { version } = (await res.json()) as { version?: string };
      if (version && version !== __APP_VERSION__) {
        setAvailable(true);
        // Let the service worker pick up its new version too
        navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
      }
    } catch {
      // Offline or the request failed: try again next time
    }
  }, []);

  useEffect(() => {
    check();
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    window.addEventListener("pageshow", check);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") check();
    }, CHECK_EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.removeEventListener("pageshow", check);
      window.clearInterval(timer);
    };
  }, [check]);

  return available;
}

/** Banner shown when a newer version has been deployed since this page loaded */
export function UpdateBanner() {
  const available = useUpdateAvailable();
  const [dismissed, setDismissed] = useState(false);
  if (!available || dismissed) return null;

  return (
    <div className="fixed inset-x-0 z-[80] flex justify-center px-3 pointer-events-none top-[calc(env(safe-area-inset-top)+4.25rem)]">
      <div
        role="status"
        className="pointer-events-auto flex items-center gap-2 pl-4 pr-1.5 py-1.5 rounded-2xl bg-amber-500 text-zinc-950 shadow-xl shadow-black/20"
      >
        <span className="text-sm font-semibold">New version available</span>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-bold bg-zinc-950 text-amber-400 hover:bg-zinc-800"
        >
          <RefreshCw className="w-4 h-4" />
          Update
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="p-1.5 rounded-lg hover:bg-black/10"
          aria-label="Later"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
