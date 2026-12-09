import { useState } from "react";
import {
  Check,
  Clock,
  FileText,
  KeyRound,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { api, ApiError } from "../api";
import type { AppSettings, Employee, RoleDefinition } from "../types";
import { PatternLock } from "./PatternLock";

interface SettingsPageProps {
  employees: Employee[];
  settings: AppSettings;
  onRefreshEmployees: () => Promise<void>;
  onRefreshSettings: () => Promise<void>;
}

export function SettingsPage({
  employees,
  settings,
  onRefreshEmployees,
  onRefreshSettings,
}: SettingsPageProps) {
  // Employees
  const [newEmpName, setNewEmpName] = useState("");
  const [empError, setEmpError] = useState("");
  const [empBusy, setEmpBusy] = useState(false);

  // Sheet Config
  const [bannerText, setBannerText] = useState(settings.sheetConfig.bannerText);
  const [noticeLine1, setNoticeLine1] = useState(settings.sheetConfig.noticeLine1);
  const [noticeLine2, setNoticeLine2] = useState(settings.sheetConfig.noticeLine2);

  // Roles
  const [roles, setRoles] = useState<RoleDefinition[]>(settings.roles);
  const [newRoleCode, setNewRoleCode] = useState("");
  const [newRoleLabel, setNewRoleLabel] = useState("");

  // Time presets
  const [morningPresets, setMorningPresets] = useState<string[]>(settings.timePresets.morning);
  const [eveningPresets, setEveningPresets] = useState<string[]>(settings.timePresets.evening);
  const [newMorningTime, setNewMorningTime] = useState("");
  const [newEveningTime, setNewEveningTime] = useState("");

  const [savingSettings, setSavingSettings] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // Change pattern wizard
  const [patternStep, setPatternStep] = useState<"closed" | "current" | "new" | "confirm">(
    "closed"
  );
  const [currentPattern, setCurrentPattern] = useState<number[]>([]);
  const [newPattern, setNewPattern] = useState<number[]>([]);
  const [patternMsg, setPatternMsg] = useState<{ type: "error" | "success"; text: string } | null>(
    null
  );
  const [patternStatus, setPatternStatus] = useState<"idle" | "error" | "success">("idle");

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpError("");
    if (!newEmpName.trim()) return;
    setEmpBusy(true);
    try {
      await api.createEmployee(newEmpName.trim());
      setNewEmpName("");
      await onRefreshEmployees();
    } catch (err) {
      setEmpError(err instanceof ApiError ? err.message : "Could not add employee.");
    } finally {
      setEmpBusy(false);
    }
  };

  const handleDeleteEmployee = async (emp: Employee) => {
    if (!window.confirm(`Remove ${emp.name} from staff list?`)) return;
    setEmpBusy(true);
    try {
      await api.deleteEmployee(emp.id);
      await onRefreshEmployees();
    } finally {
      setEmpBusy(false);
    }
  };

  const handleSaveAllSettings = async () => {
    setSavingSettings(true);
    try {
      await api.saveSettings({
        sheetConfig: { bannerText, noticeLine1, noticeLine2 },
        roles,
        timePresets: { morning: morningPresets, evening: eveningPresets },
      });
      await onRefreshSettings();
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSavingSettings(false);
    }
  };

  const addRole = () => {
    const code = newRoleCode.trim();
    const label = newRoleLabel.trim();
    if (!code || !label) return;
    setRoles((prev) => [...prev, { code, label }]);
    setNewRoleCode("");
    setNewRoleLabel("");
  };

  const handlePatternStep = async (drawn: number[]) => {
    if (drawn.length < 4) {
      setPatternStatus("error");
      setPatternMsg({ type: "error", text: "Connect at least 4 dots." });
      setTimeout(() => setPatternStatus("idle"), 500);
      return;
    }

    if (patternStep === "current") {
      setCurrentPattern(drawn);
      setPatternMsg(null);
      setPatternStep("new");
      return;
    }

    if (patternStep === "new") {
      setNewPattern(drawn);
      setPatternMsg(null);
      setPatternStep("confirm");
      return;
    }

    if (patternStep === "confirm") {
      if (drawn.join(",") !== newPattern.join(",")) {
        setPatternStatus("error");
        setPatternMsg({ type: "error", text: "Patterns did not match. Draw the new pattern again." });
        setTimeout(() => setPatternStatus("idle"), 500);
        setPatternStep("new");
        return;
      }

      try {
        await api.changePattern(currentPattern, newPattern);
        setPatternStatus("success");
        setPatternMsg({
          type: "success",
          text: "Pattern updated! Other devices will be asked to unlock with the new pattern.",
        });
        setTimeout(() => {
          setPatternStatus("idle");
          setPatternStep("closed");
        }, 1200);
      } catch (err) {
        setPatternStatus("error");
        setPatternMsg({
          type: "error",
          text: err instanceof ApiError ? err.message : "Failed to update pattern.",
        });
        setTimeout(() => setPatternStatus("idle"), 600);
        setPatternStep("current");
      }
    }
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Staff Roster */}
      <section className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Users className="w-5 h-5 text-amber-500" />
          <h2 className="text-base sm:text-lg font-bold">Staff List ({employees.length})</h2>
        </div>

        <form onSubmit={handleAddEmployee} className="flex gap-2">
          <input
            type="text"
            value={newEmpName}
            onChange={(e) => setNewEmpName(e.target.value)}
            placeholder="Add employee first name..."
            className="flex-1 px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
          <button
            type="submit"
            disabled={empBusy || !newEmpName.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 disabled:opacity-50"
          >
            <UserPlus className="w-4 h-4" />
            Add
          </button>
        </form>
        {empError && <p className="text-xs text-red-500">{empError}</p>}

        <div className="flex flex-wrap gap-2">
          {employees.map((emp) => (
            <div
              key={emp.id}
              className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-sm font-medium"
            >
              <span>{emp.name}</span>
              <button
                type="button"
                onClick={() => handleDeleteEmployee(emp)}
                disabled={empBusy}
                className="p-1 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-500/10"
                title={`Remove ${emp.name}`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Schedule Export Settings: Roles, Presets, Footer Text */}
      <section className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-amber-500" />
            <h2 className="text-base sm:text-lg font-bold">Schedule Sheet & Presets</h2>
          </div>

          <button
            type="button"
            onClick={handleSaveAllSettings}
            disabled={savingSettings}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm"
          >
            {savedNotice ? (
              <>
                <Check className="w-4 h-4" />
                Saved!
              </>
            ) : savingSettings ? (
              "Saving..."
            ) : (
              "Save Changes"
            )}
          </button>
        </div>

        {/* Banner & Red Notice */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            Banner & Footer Text (Exported Image)
          </h3>
          <div className="space-y-2.5">
            <div>
              <label className="block text-xs text-zinc-500 mb-1">Yellow Banner Text</label>
              <input
                type="text"
                value={bannerText}
                onChange={(e) => setBannerText(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">Red Notice — Line 1</label>
              <input
                type="text"
                value={noticeLine1}
                onChange={(e) => setNoticeLine1(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">Red Notice — Line 2</label>
              <input
                type="text"
                value={noticeLine2}
                onChange={(e) => setNoticeLine2(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>
        </div>

        {/* Roles Legend */}
        <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            Roles & Legend
          </h3>
          <div className="space-y-2">
            {roles.map((r, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={r.code}
                  onChange={(e) =>
                    setRoles((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, code: e.target.value } : item))
                    )
                  }
                  className="w-20 px-2.5 py-1.5 rounded-lg text-sm font-semibold bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
                />
                <span className="text-zinc-400">-</span>
                <input
                  type="text"
                  value={r.label}
                  onChange={(e) =>
                    setRoles((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item))
                    )
                  }
                  className="flex-1 px-2.5 py-1.5 rounded-lg text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
                />
                <button
                  type="button"
                  onClick={() => setRoles((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newRoleCode}
                onChange={(e) => setNewRoleCode(e.target.value)}
                placeholder="Code"
                className="w-20 px-2.5 py-1.5 rounded-lg text-sm bg-zinc-50 dark:bg-zinc-950 border border-dashed border-zinc-300 dark:border-zinc-700"
              />
              <span className="text-zinc-400">-</span>
              <input
                type="text"
                value={newRoleLabel}
                onChange={(e) => setNewRoleLabel(e.target.value)}
                placeholder="Role name (e.g. Host)"
                className="flex-1 px-2.5 py-1.5 rounded-lg text-sm bg-zinc-50 dark:bg-zinc-950 border border-dashed border-zinc-300 dark:border-zinc-700"
              />
              <button
                type="button"
                onClick={addRole}
                className="p-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Time Presets */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-500" />
              Morning Presets
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {morningPresets.map((t, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800"
                >
                  {t}
                  <button
                    type="button"
                    onClick={() => setMorningPresets((p) => p.filter((_, i) => i !== idx))}
                    className="p-0.5 text-zinc-400 hover:text-red-500"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newMorningTime}
                onChange={(e) => setNewMorningTime(e.target.value)}
                placeholder="e.g. 11:45-4:30"
                className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newMorningTime.trim()) return;
                  setMorningPresets((p) => [...p, newMorningTime.trim()]);
                  setNewMorningTime("");
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950"
              >
                Add
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-indigo-400" />
              Evening Presets
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {eveningPresets.map((t, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800"
                >
                  {t}
                  <button
                    type="button"
                    onClick={() => setEveningPresets((p) => p.filter((_, i) => i !== idx))}
                    className="p-0.5 text-zinc-400 hover:text-red-500"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newEveningTime}
                onChange={(e) => setNewEveningTime(e.target.value)}
                placeholder="e.g. 5:30-C"
                className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newEveningTime.trim()) return;
                  setEveningPresets((p) => [...p, newEveningTime.trim()]);
                  setNewEveningTime("");
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Security / Change Pattern */}
      <section className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-amber-500" />
            <div>
              <h2 className="text-base sm:text-lg font-bold">Unlock Pattern</h2>
              <p className="text-xs text-zinc-500">
                Changing the pattern signs out all other devices immediately.
              </p>
            </div>
          </div>
          {patternStep === "closed" ? (
            <button
              type="button"
              onClick={() => {
                setPatternMsg(null);
                setPatternStep("current");
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Change Pattern
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setPatternStep("closed");
                setPatternMsg(null);
              }}
              className="text-xs text-zinc-500 hover:text-zinc-300"
            >
              Cancel
            </button>
          )}
        </div>

        {patternMsg && (
          <div
            className={`px-3.5 py-2.5 rounded-xl text-xs font-medium ${
              patternMsg.type === "error"
                ? "bg-red-500/15 text-red-600 dark:text-red-400"
                : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {patternMsg.text}
          </div>
        )}

        {patternStep !== "closed" && (
          <div className="flex flex-col items-center gap-3 py-2">
            <p className="text-sm font-semibold text-amber-500">
              {patternStep === "current"
                ? "Step 1/3: Draw your CURRENT pattern"
                : patternStep === "new"
                  ? "Step 2/3: Draw your NEW pattern (4+ dots)"
                  : "Step 3/3: Draw the NEW pattern again to confirm"}
            </p>
            <PatternLock onComplete={handlePatternStep} status={patternStatus} size={240} />
          </div>
        )}
      </section>
    </div>
  );
}
