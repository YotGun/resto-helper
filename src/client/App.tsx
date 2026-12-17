import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, setUnauthorizedHandler } from "./api";
import { clearAppCache } from "./lib/cache";
import { initBackNav, pushTabBack, resetBackNav } from "./lib/backNav";
import type { AppSettings, AuthStatus, Employee } from "./types";
import { useLiveSync, type SyncScope } from "./lib/useLiveSync";
import { flushStockQueue, startStockQueue } from "./lib/stockQueue";
import { canLeavePage, setNavigationGuard } from "./lib/navGuard";
import { Toaster } from "./lib/toast";
import { ConfirmHost } from "./lib/confirm";
import { UpdateBanner } from "./lib/appUpdate";
import { LockScreen } from "./components/LockScreen";
import { Layout, type AppTab } from "./components/Layout";
import { SchedulePage } from "./components/SchedulePage";
import { TimeOffPage } from "./components/TimeOffPage";
import { InventoryPage } from "./components/InventoryPage";
import { SettingsPage } from "./components/SettingsPage";

const TAB_KEY = "tansen-last-tab";
const TABS: AppTab[] = ["schedule", "timeoff", "inventory", "settings"];
/** Staff pattern: Booked Off and Stock (with the drinks list) only */
const STAFF_TABS: AppTab[] = ["timeoff", "inventory"];

function readLastTab(): AppTab {
  const saved = localStorage.getItem(TAB_KEY);
  if (saved === "drinks") return "inventory";
  return TABS.includes(saved as AppTab) ? (saved as AppTab) : "schedule";
}

export function App() {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("tansen-theme");
    return saved === "light" ? "light" : "dark";
  });

  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>(readLastTab);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [settingsError, setSettingsError] = useState(false);
  const [scheduleSyncTick, setScheduleSyncTick] = useState(0);
  const [timeOffSyncTick, setTimeOffSyncTick] = useState(0);
  const [inventorySyncTick, setInventorySyncTick] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") root.classList.add("dark");
    else root.classList.remove("dark");
    localStorage.setItem("tansen-theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(TAB_KEY, activeTab);
  }, [activeTab]);

  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  const checkAuth = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuth(status);
    } catch {
      setAuth({ authenticated: false });
    }
  }, []);

  useEffect(() => {
    initBackNav();
    startStockQueue();
    setUnauthorizedHandler(() => {
      resetBackNav();
      setNavigationGuard(null);
      setAuth({ authenticated: false });
    });
    checkAuth();
  }, [checkAuth]);

  const loadEmployees = useCallback(async () => {
    try {
      const res = await api.getEmployees();
      setEmployees(res.employees);
    } catch {
      // Keeps the last list; the next sync or foreground retries
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const res = await api.getSettings();
      setSettings(res);
      setSettingsError(false);
    } catch {
      setSettingsError(true);
    }
  }, []);

  useEffect(() => {
    if (!auth?.authenticated) return;
    loadEmployees();
    loadSettings();
    // Send any stock counts left over from a previous session or a lost connection
    void flushStockQueue();
  }, [auth?.authenticated, loadEmployees, loadSettings]);

  // If startup loading failed (weak signal), try again when the app comes back or goes online
  useEffect(() => {
    if (!auth?.authenticated || settings) return;
    const retry = () => {
      if (document.visibilityState === "visible") {
        loadSettings();
        loadEmployees();
      }
    };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [auth?.authenticated, settings, loadSettings, loadEmployees]);

  const handleSyncEvent = useCallback(
    (scope: SyncScope) => {
      if (scope === "schedule") {
        setScheduleSyncTick((t) => t + 1);
      } else if (scope === "timeoff") {
        setTimeOffSyncTick((t) => t + 1);
        setScheduleSyncTick((t) => t + 1);
      } else if (scope === "inventory") {
        setInventorySyncTick((t) => t + 1);
      } else if (scope === "employees") {
        loadEmployees();
        setScheduleSyncTick((t) => t + 1);
        setTimeOffSyncTick((t) => t + 1);
      } else if (scope === "settings") {
        loadSettings();
      }
    },
    [loadEmployees, loadSettings]
  );

  const { connected: liveConnected } = useLiveSync(
    Boolean(auth?.authenticated),
    handleSyncEvent
  );

  const allowedTabs = auth?.role === "staff" ? STAFF_TABS : TABS;
  // A staff session never lands on (or keeps) a tab it isn't allowed to see
  const visibleTab: AppTab = allowedTabs.includes(activeTab) ? activeTab : allowedTabs[0];
  useEffect(() => {
    if (visibleTab !== activeTab) setActiveTab(visibleTab);
  }, [visibleTab, activeTab]);

  const handleSelectTab = useCallback(async (nextTab: AppTab) => {
    const current = activeTabRef.current;
    if (current === nextTab) return;
    if (!(await canLeavePage())) return;
    setNavigationGuard(null);
    pushTabBack(() => setActiveTab(current));
    setActiveTab(nextTab);
  }, []);

  const handleLock = async () => {
    if (!(await canLeavePage())) return;
    setNavigationGuard(null);
    resetBackNav();
    // Try to send unsaved stock counts before signing out
    await flushStockQueue();
    clearAppCache();
    await api.logout().catch(() => {});
    setAuth({ authenticated: false });
  };

  if (auth === null) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-zinc-50 dark:bg-zinc-950">
        <div className="w-8 h-8 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <>
        <LockScreen
          onUnlocked={(role) => setAuth({ authenticated: true, role })}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
        <UpdateBanner />
      </>
    );
  }

  return (
    <>
      <Layout
        activeTab={visibleTab}
        onSelectTab={handleSelectTab}
        tabs={allowedTabs}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLock={handleLock}
        liveConnected={liveConnected}
      >
        {!settings ? (
          settingsError ? (
            <div className="py-20 flex flex-col items-center gap-3 text-center">
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Couldn&apos;t load the app. Check your connection.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSettingsError(false);
                  loadSettings();
                  loadEmployees();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"
              >
                <RefreshCw className="w-4 h-4" />
                Retry
              </button>
            </div>
          ) : (
            <div className="py-20 flex justify-center">
              <div className="w-8 h-8 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" />
            </div>
          )
        ) : (
          <>
            {visibleTab === "schedule" && (
              <SchedulePage
                employees={employees}
                settings={settings}
                syncTick={scheduleSyncTick}
              />
            )}
            {visibleTab === "timeoff" && (
              <TimeOffPage employees={employees} syncTick={timeOffSyncTick} />
            )}
            {visibleTab === "inventory" && <InventoryPage syncTick={inventorySyncTick} />}
            {visibleTab === "settings" && (
              <SettingsPage
                employees={employees}
                settings={settings}
                onRefreshEmployees={loadEmployees}
                onRefreshSettings={loadSettings}
              />
            )}
          </>
        )}
      </Layout>
      <Toaster />
      <ConfirmHost />
      <UpdateBanner />
    </>
  );
}
