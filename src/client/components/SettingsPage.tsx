import { useEffect, useMemo, useState } from "react";
import {
  Clock,
  FileText,
  KeyRound,
  Pencil,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { api, ApiError } from "../api";
import type { AppSettings, CoverageRules, Employee, RoleDefinition, RoleGroup } from "../types";
import { PatternLock } from "./PatternLock";
import { isValidTimeStr, legacyRoleGroup } from "../lib/schedule";
import { toast } from "../lib/toast";
import { confirmDialog } from "../lib/confirm";
import { setNavigationGuard } from "../lib/navGuard";

const EMPTY_COVERAGE: CoverageRules = {
  morning: { server: 0, busser: 0 },
  evening: { server: 0, busser: 0 },
};

function withGroups(roles: RoleDefinition[]): RoleDefinition[] {
  return roles.map((r) => ({ ...r, group: r.group ?? legacyRoleGroup(r.code) }));
}

function settingsSnapshot(s: AppSettings) {
  return {
    sheetConfig: {
      bannerText: s.sheetConfig.bannerText,
      noticeLine1: s.sheetConfig.noticeLine1,
      noticeLine2: s.sheetConfig.noticeLine2,
    },
    roles: withGroups(s.roles),
    timePresets: { morning: s.timePresets.morning, evening: s.timePresets.evening },
    coverage: s.coverage ?? EMPTY_COVERAGE,
  };
}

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
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);

  // Everything below "Schedule Sheet & Presets" is one draft, saved together
  const [draft, setDraft] = useState(() => settingsSnapshot(settings));
  const [newRoleCode, setNewRoleCode] = useState("");
  const [newRoleLabel, setNewRoleLabel] = useState("");
  const [newMorningTime, setNewMorningTime] = useState("");
  const [newEveningTime, setNewEveningTime] = useState("");
  const [presetError, setPresetError] = useState<{ section: "morning" | "evening"; text: string } | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const saved = useMemo(() => settingsSnapshot(settings), [settings]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  // Another device saved settings: take them unless there are local edits
  useEffect(() => {
    if (!dirty) setDraft(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  // Ask before leaving with unsaved edits (tab switch or closing the page)
  useEffect(() => {
    if (!dirty) {
      setNavigationGuard(null);
      return;
    }
    setNavigationGuard(() =>
      confirmDialog({
        title: "Discard unsaved settings?",
        message: "Your changes to the schedule sheet and presets haven't been saved.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        danger: true,
      })
    );
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      setNavigationGuard(null);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty]);

  const setSheet = (key: keyof typeof draft.sheetConfig, value: string) =>
    setDraft((d) => ({ ...d, sheetConfig: { ...d.sheetConfig, [key]: value } }));
  const setRoles = (fn: (prev: RoleDefinition[]) => RoleDefinition[]) =>
    setDraft((d) => ({ ...d, roles: fn(d.roles) }));
  const setPresets = (section: "morning" | "evening", fn: (prev: string[]) => string[]) =>
    setDraft((d) => ({ ...d, timePresets: { ...d.timePresets, [section]: fn(d.timePresets[section]) } }));
  const setCoverage = (section: "morning" | "evening", group: "server" | "busser", value: number) =>
    setDraft((d) => ({
      ...d,
      coverage: {
        ...d.coverage,
        [section]: { ...d.coverage[section], [group]: Math.max(0, Math.min(20, Math.round(value) || 0)) },
      },
    }));

  const addPreset = (section: "morning" | "evening") => {
    const raw = (section === "morning" ? newMorningTime : newEveningTime).trim();
    if (!raw) return;
    const value = raw.replace(/c$/, "C");
    if (!isValidTimeStr(value)) {
      setPresetError({ section, text: 'Use start-end like 11:30-4 or 5-C (C = closing).' });
      return;
    }
    if (draft.timePresets[section].includes(value)) {
      setPresetError({ section, text: "That preset already exists." });
      return;
    }
    setPresetError(null);
    setPresets(section, (p) => [...p, value]);
    if (section === "morning") setNewMorningTime("");
    else setNewEveningTime("");
  };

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
    const ok = await confirmDialog({
      title: `Remove ${emp.name}?`,
      message: "They're taken off the staff list. Past schedules keep their name.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    setEmpBusy(true);
    try {
      await api.deleteEmployee(emp.id);
      await onRefreshEmployees();
    } catch (err) {
      toast.error(err, `Couldn't remove ${emp.name}.`);
    } finally {
      setEmpBusy(false);
    }
  };

  const handleRename = async () => {
    if (!renaming) return;
    const name = renaming.name.trim();
    const current = employees.find((e) => e.id === renaming.id);
    if (!name || name === current?.name) {
      setRenaming(null);
      return;
    }
    setEmpBusy(true);
    try {
      await api.updateEmployee(renaming.id, { name });
      setRenaming(null);
      await onRefreshEmployees();
    } catch (err) {
      toast.error(err, "Couldn't rename.");
    } finally {
      setEmpBusy(false);
    }
  };

  const handleSaveAllSettings = async () => {
    const roles = draft.roles
      .map((r) => ({ ...r, code: r.code.trim(), label: r.label.trim() }))
      .filter((r) => r.code && r.label);
    const codes = roles.map((r) => r.code.toLowerCase());
    if (new Set(codes).size !== codes.length) {
      toast.error(null, "Two roles have the same code.");
      return;
    }
    setSavingSettings(true);
    try {
      await api.saveSettings({ ...draft, roles });
      await onRefreshSettings();
      toast.success("Settings saved.");
    } catch (err) {
      toast.error(err, "Couldn't save settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const addRole = () => {
    const code = newRoleCode.trim();
    const label = newRoleLabel.trim();
    if (!code || !label) return;
    setRoles((prev) => [...prev, { code, label, group: legacyRoleGroup(code) }]);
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
      try {
        await api.verifyPattern(drawn);
      } catch (err) {
        setPatternStatus("error");
        setPatternMsg({
          type: "error",
          text: err instanceof ApiError ? err.message : "Couldn't check the pattern.",
        });
        setTimeout(() => setPatternStatus("idle"), 600);
        return;
      }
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
          {employees.map((emp) =>
            renaming?.id === emp.id ? (
              <form
                key={emp.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  handleRename();
                }}
                className="inline-flex items-center gap-1 pl-1 pr-1 py-1 rounded-xl bg-amber-500/15 ring-1 ring-amber-500"
              >
                <input
                  type="text"
                  value={renaming.name}
                  onChange={(e) => setRenaming({ id: emp.id, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  onBlur={handleRename}
                  autoFocus
                  className="w-32 px-2 py-1 rounded-lg text-sm bg-white dark:bg-zinc-950 focus:outline-none"
                  aria-label={`New name for ${emp.name}`}
                />
              </form>
            ) : (
              <div
                key={emp.id}
                className="inline-flex items-center gap-0.5 pl-3 pr-1 py-1 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-sm font-medium"
              >
                <span className="pr-1">{emp.name}</span>
                <button
                  type="button"
                  onClick={() => setRenaming({ id: emp.id, name: emp.name })}
                  disabled={empBusy}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-500 hover:bg-amber-500/10"
                  aria-label={`Rename ${emp.name}`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteEmployee(emp)}
                  disabled={empBusy}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-500/10"
                  aria-label={`Remove ${emp.name}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )
          )}
        </div>
      </section>

      {/* Schedule Export Settings: Roles, Presets, Footer Text */}
      <section className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-amber-500" />
            <h2 className="text-base sm:text-lg font-bold">Schedule Sheet & Presets</h2>
          </div>

          {dirty && (
            <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">Unsaved changes</span>
          )}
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
                value={draft.sheetConfig.bannerText}
                onChange={(e) => setSheet("bannerText", e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">Red Notice, Line 1</label>
              <input
                type="text"
                value={draft.sheetConfig.noticeLine1}
                onChange={(e) => setSheet("noticeLine1", e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">Red Notice, Line 2</label>
              <input
                type="text"
                value={draft.sheetConfig.noticeLine2}
                onChange={(e) => setSheet("noticeLine2", e.target.value)}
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
            {draft.roles.map((r, idx) => (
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
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
                />
                <select
                  value={r.group ?? legacyRoleGroup(r.code)}
                  onChange={(e) =>
                    setRoles((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, group: e.target.value as RoleGroup } : item))
                    )
                  }
                  className="w-28 px-2 py-1.5 rounded-lg text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
                  aria-label={`Summary group for ${r.code}`}
                  title="Which Week Summary column this role counts toward"
                >
                  <option value="server">Server</option>
                  <option value="busser">Busser</option>
                  <option value="other">Other</option>
                </select>
                <button
                  type="button"
                  onClick={() => setRoles((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500"
                  aria-label={`Delete role ${r.code}`}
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
              {draft.timePresets.morning.map((t, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800"
                >
                  {t}
                  <button
                    type="button"
                    onClick={() => setPresets("morning", (p) => p.filter((_, i) => i !== idx))}
                    aria-label={`Remove preset ${t}`}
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
                onChange={(e) => {
                  setNewMorningTime(e.target.value);
                  if (presetError?.section === "morning") setPresetError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addPreset("morning");
                  }
                }}
                placeholder="e.g. 11:45-4:30"
                className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
              />
              <button
                type="button"
                onClick={() => addPreset("morning")}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950"
              >
                Add
              </button>
            </div>
            {presetError?.section === "morning" && (
              <p className="text-xs text-red-500">{presetError.text}</p>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-indigo-400" />
              Evening Presets
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {draft.timePresets.evening.map((t, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800"
                >
                  {t}
                  <button
                    type="button"
                    onClick={() => setPresets("evening", (p) => p.filter((_, i) => i !== idx))}
                    aria-label={`Remove preset ${t}`}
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
                onChange={(e) => {
                  setNewEveningTime(e.target.value);
                  if (presetError?.section === "evening") setPresetError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addPreset("evening");
                  }
                }}
                placeholder="e.g. 5:30-C"
                className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
              />
              <button
                type="button"
                onClick={() => addPreset("evening")}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950"
              >
                Add
              </button>
            </div>
            {presetError?.section === "evening" && (
              <p className="text-xs text-red-500">{presetError.text}</p>
            )}
          </div>
        </div>

        {/* Coverage minimums */}
        <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Minimum Staff</h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              The schedule shows "Short" on days below these numbers. 0 turns the warning off.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 max-w-md">
            {(["morning", "evening"] as const).map((section) => (
              <div key={section} className="space-y-1.5">
                <div className="text-xs font-semibold">{section === "morning" ? "Morning" : "Evening"}</div>
                {(["server", "busser"] as const).map((group) => (
                  <label key={group} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-zinc-600 dark:text-zinc-300">
                      {group === "server" ? "Servers" : "Bussers"}
                    </span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={20}
                      value={draft.coverage[section][group]}
                      onChange={(e) => setCoverage(section, group, Number(e.target.value))}
                      className="w-16 px-2 py-1.5 rounded-lg text-sm text-center bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700"
                    />
                  </label>
                ))}
              </div>
            ))}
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

      {dirty && (
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4 z-30 flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 shadow-xl">
          <span className="text-sm font-semibold">Unsaved changes</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDraft(saved);
                setPresetError(null);
              }}
              disabled={savingSettings}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-white/10 dark:bg-zinc-950/10 hover:bg-white/20"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={handleSaveAllSettings}
              disabled={savingSettings}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 disabled:opacity-60"
            >
              {savingSettings ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
