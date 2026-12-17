import React, { useEffect, useState } from "react";
import {
  CalendarDays,
  CalendarOff,
  Lock,
  Moon,
  Package,
  Settings,
  Sun,
} from "lucide-react";

export type AppTab = "schedule" | "timeoff" | "inventory" | "settings";

interface LayoutProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onLock: () => void;
  liveConnected?: boolean;
  /** Tabs this session may open; defaults to all */
  tabs?: AppTab[];
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "schedule", label: "Schedule", icon: CalendarDays },
  { id: "timeoff", label: "Booked Off", icon: CalendarOff },
  { id: "inventory", label: "Stock", icon: Package },
  { id: "settings", label: "Settings", icon: Settings },
];

export function Layout({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  onLock,
  liveConnected = false,
  tabs,
  children,
}: LayoutProps) {
  const navItems = tabs ? NAV_ITEMS.filter((item) => tabs.includes(item.id)) : NAV_ITEMS;
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const syncLabel = liveConnected ? "Live" : online ? "Reconnecting" : "Offline";

  return (
    <div className="min-h-dvh flex flex-col bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      {/* Top header */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-white/85 dark:bg-zinc-950/85 border-b border-zinc-200 dark:border-zinc-800/90 pt-[env(safe-area-inset-top)]">
        <div className="max-w-[1600px] mx-auto w-full px-3 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center font-bold text-amber-500 text-sm">
              T
            </div>
            <span className="font-bold tracking-tight text-base">Tansen</span>
            <span
              title={
                liveConnected
                  ? "Changes from other phones show up live"
                  : online
                    ? "Reconnecting: changes from other phones won't show until it's back"
                    : "No connection: changes from other phones won't show"
              }
              className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                !liveConnected && !online
                  ? "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400"
                  : "bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  liveConnected
                    ? "bg-emerald-500 animate-pulse"
                    : online
                      ? "bg-amber-500"
                      : "bg-red-500"
                }`}
              />
              {syncLabel}
            </span>
          </div>

          {/* Desktop horizontal tabs */}
          <nav className="hidden md:flex items-center gap-1 bg-zinc-100 dark:bg-zinc-900 p-1 rounded-xl border border-zinc-200 dark:border-zinc-800">
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectTab(id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-all ${
                    active
                      ? "bg-amber-500 text-zinc-950 shadow-sm"
                      : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Right actions */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleTheme}
              className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors"
              aria-label="Toggle light or dark mode"
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onLock}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors"
              title="Lock app"
            >
              <Lock className="w-4 h-4" />
              <span className="hidden sm:inline">Lock</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 max-w-[1600px] mx-auto w-full px-3 sm:px-6 lg:px-8 py-4 sm:py-6 pb-24 md:pb-8">
        {children}
      </main>

      {/* Mobile bottom tab bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 backdrop-blur-md bg-white/95 dark:bg-zinc-950/95 border-t border-zinc-200 dark:border-zinc-800 px-1.5 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
        <div
          className="grid gap-0.5"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        >
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? "text-amber-500 bg-amber-500/10"
                    : "text-zinc-500 dark:text-zinc-400"
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
