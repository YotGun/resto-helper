import { useCallback, useEffect, useState } from "react";
import { api, setUnauthorizedHandler } from "./api";
import { clearAppCache } from "./lib/cache";
import { initBackNav, pushTabBack, resetBackNav } from "./lib/backNav";
import type { AppSettings, AuthStatus, Employee } from "./types";
import { useLiveSync, type SyncScope } from "./lib/useLiveSync";
import { LockScreen } from "./components/LockScreen";
import { Layout, type AppTab } from "./components/Layout";
import { SchedulePage } from "./components/SchedulePage";
import { TimeOffPage } from "./components/TimeOffPage";
import { InventoryPage } from "./components/InventoryPage";
import { DrinksPage } from "./components/DrinksPage";
import { SettingsPage } from "./components/SettingsPage";

export function App() {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("tansen-theme");
    return saved === "light" ? "light" : "dark";
  });

  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>("schedule");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [scheduleSyncTick, setScheduleSyncTick] = useState(0);
  const [timeOffSyncTick, setTimeOffSyncTick] = useState(0);
  const [inventorySyncTick, setInventorySyncTick] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") root.classList.add("dark");
    else root.classList.remove("dark");
    localStorage.setItem("tansen-theme", theme);
  }, [theme]);

  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  const checkAuth = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuth(status);
    } catch {
      setAuth({ authenticated: false, turnstileSiteKey: "", turnstileRequired: false });
    }
  }, []);

  useEffect(() => {
    initBackNav();
    setUnauthorizedHandler(() => {
      resetBackNav();
      setAuth((prev) =>
        prev ? { ...prev, authenticated: false } : { authenticated: false, turnstileSiteKey: "", turnstileRequired: false }
      );
    });
    checkAuth();
  }, [checkAuth]);

  const loadEmployees = useCallback(async () => {
    const res = await api.getEmployees();
    setEmployees(res.employees);
  }, []);

  const loadSettings = useCallback(async () => {
    const res = await api.getSettings();
    setSettings(res);
  }, []);

  useEffect(() => {
    if (!auth?.authenticated) return;
    loadEmployees();
    loadSettings();
  }, [auth?.authenticated, loadEmployees, loadSettings]);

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

  const handleSelectTab = useCallback(
    (nextTab: AppTab) => {
      setActiveTab((current) => {
        if (current === nextTab) return current;
        pushTabBack(() => setActiveTab(current));
        return nextTab;
      });
    },
    []
  );

  const handleLock = async () => {
    resetBackNav();
    clearAppCache();
    await api.logout().catch(() => {});
    setAuth((prev) => (prev ? { ...prev, authenticated: false } : null));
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
      <LockScreen
        turnstileSiteKey={auth.turnstileSiteKey}
        turnstileRequired={auth.turnstileRequired}
        onUnlocked={() => setAuth((prev) => (prev ? { ...prev, authenticated: true } : prev))}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      theme={theme}
      onToggleTheme={toggleTheme}
      onLock={handleLock}
      liveConnected={liveConnected}
    >
      {!settings ? (
        <div className="py-20 flex justify-center">
          <div className="w-8 h-8 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" />
        </div>
      ) : (
        <>
          {activeTab === "schedule" && (
            <SchedulePage
              employees={employees}
              settings={settings}
              syncTick={scheduleSyncTick}
            />
          )}
          {activeTab === "timeoff" && (
            <TimeOffPage employees={employees} syncTick={timeOffSyncTick} />
          )}
          {activeTab === "inventory" && (
            <InventoryPage
              syncTick={inventorySyncTick}
              onGoToDrinks={() => handleSelectTab("drinks")}
            />
          )}
          {activeTab === "drinks" && <DrinksPage syncTick={inventorySyncTick} />}
          {activeTab === "settings" && (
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
  );
}
