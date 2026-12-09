import { useCallback, useEffect, useState } from "react";
import { api, setUnauthorizedHandler } from "./api";
import type { AppSettings, AuthStatus, Employee } from "./types";
import { LockScreen } from "./components/LockScreen";
import { Layout, type AppTab } from "./components/Layout";
import { SchedulePage } from "./components/SchedulePage";
import { TimeOffPage } from "./components/TimeOffPage";
import { InventoryPage } from "./components/InventoryPage";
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
    setUnauthorizedHandler(() => {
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

  const handleLock = async () => {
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
      onSelectTab={setActiveTab}
      theme={theme}
      onToggleTheme={toggleTheme}
      onLock={handleLock}
    >
      {!settings ? (
        <div className="py-20 flex justify-center">
          <div className="w-8 h-8 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" />
        </div>
      ) : (
        <>
          {activeTab === "schedule" && (
            <SchedulePage employees={employees} settings={settings} />
          )}
          {activeTab === "timeoff" && <TimeOffPage employees={employees} />}
          {activeTab === "inventory" && <InventoryPage />}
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
