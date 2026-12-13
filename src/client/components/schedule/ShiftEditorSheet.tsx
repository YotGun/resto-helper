import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Trash2, X } from "lucide-react";
import type { AppSettings, AvailabilityRule, Employee, Shift, TimeOffEntry } from "../../types";
import { formatHours, groupTimePresetsByStart, TIME_PART_RE } from "../../lib/schedule";
import type { EmployeeWeekStats, ShiftEditField, ShiftModalState, WeekDay } from "./types";

interface ShiftEditorSheetProps {
  modal: ShiftModalState;
  setModal: React.Dispatch<React.SetStateAction<ShiftModalState | null>>;
  modalError: string;
  setModalError: (msg: string) => void;
  saving: boolean;
  employees: Employee[];
  settings: AppSettings;
  weekDates: WeekDay[];
  /** Shifts in the same day + section as the modal */
  cellShifts: Shift[];
  /** All shifts of the modal's day (both sections) */
  dayShifts: Shift[];
  bookedOffFor: (employeeId: number) => TimeOffEntry | undefined;
  unavailableFor: (employeeId: number) => AvailabilityRule | null;
  weekStats: Map<number, EmployeeWeekStats>;
  firstUnfilledField: (s: ShiftModalState) => ShiftEditField | null;
  onAdvanceCreate: (next: ShiftModalState) => void;
  onCommit: (next: ShiftModalState) => void;
  onSave: () => void;
  onDelete: (shiftId: number) => void;
  onMove: (shiftId: number, direction: -1 | 1) => void;
  onClose: () => void;
}

const isFinePointer = () =>
  typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;

export function ShiftEditorSheet({
  modal,
  setModal,
  modalError,
  setModalError,
  saving,
  employees,
  settings,
  weekDates,
  cellShifts,
  dayShifts,
  bookedOffFor,
  unavailableFor,
  weekStats,
  firstUnfilledField,
  onAdvanceCreate,
  onCommit,
  onSave,
  onDelete,
  onMove,
  onClose,
}: ShiftEditorSheetProps) {
  // Type-to-filter in the staff list (desktop keyboard flow)
  const [filter, setFilter] = useState("");
  const showKeyHints = useMemo(isFinePointer, []);

  useEffect(() => {
    setFilter("");
  }, [modal.field, modal.dayIndex, modal.section]);

  const day = weekDates[modal.dayIndex];
  const otherSection = modal.section === "morning" ? "evening" : "morning";
  const sectionPresets =
    modal.section === "morning" ? settings.timePresets.morning : settings.timePresets.evening;
  const timeRows = useMemo(
    () => groupTimePresetsByStart(sectionPresets, modal.section),
    [sectionPresets, modal.section]
  );
  const flatPresets = useMemo(() => timeRows.flatMap((r) => r.items), [timeRows]);
  const timeMaxCols = Math.min(4, Math.max(2, ...timeRows.map((r) => r.items.length)));

  const alreadyOnIds = useMemo(
    () =>
      new Set(
        cellShifts
          .filter((s) => s.id !== modal.shiftId && s.employee_id !== null)
          .map((s) => s.employee_id!)
      ),
    [cellShifts, modal.shiftId]
  );
  const otherSectionIds = useMemo(
    () =>
      new Set(
        dayShifts
          .filter((s) => s.section === otherSection && s.employee_id !== null)
          .map((s) => s.employee_id!)
      ),
    [dayShifts, otherSection]
  );

  const visibleEmployees = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return employees;
    const starts = employees.filter((e) => e.name.toLowerCase().startsWith(q));
    const contains = employees.filter(
      (e) => !e.name.toLowerCase().startsWith(q) && e.name.toLowerCase().includes(q)
    );
    return [...starts, ...contains];
  }, [employees, filter]);

  const pickEmployee = (emp: Employee) => {
    if (bookedOffFor(emp.id)) return;
    if (modal.mode === "create") {
      onAdvanceCreate({ ...modal, isCustomPerson: false, isTrial: false, employeeId: emp.id });
      return;
    }
    onCommit({
      ...modal,
      isCustomPerson: false,
      isTrial: false,
      employeeId: emp.id,
      roleCode: modal.roleCode || settings.roles[0]?.code || "S",
    });
  };

  const pickTrial = () => {
    const next: ShiftModalState = {
      ...modal,
      isCustomPerson: false,
      isTrial: true,
      employeeId: null,
      roleCode: "",
    };
    if (modal.mode === "create") onAdvanceCreate(next);
    else onCommit(next);
  };

  const pickRole = (code: string) => {
    if (modal.mode === "create") onAdvanceCreate({ ...modal, roleCode: code, roleChosen: true });
    else onCommit({ ...modal, roleCode: code });
  };

  const pickPreset = (preset: string) => {
    const next = { ...modal, timeStr: preset, customTimeMode: false };
    if (modal.mode === "create") onAdvanceCreate(next);
    else onCommit(next);
  };

  // Keyboard: Esc closes; 1-9 picks the nth option; typing filters staff; Enter picks the first match
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.metaKey || e.ctrlKey || e.altKey || saving) return;

      if (modal.field === "name" && !modal.isCustomPerson) {
        const selectable = visibleEmployees.filter((emp) => !bookedOffFor(emp.id));
        if (/^[1-9]$/.test(e.key)) {
          const emp = selectable[Number(e.key) - 1];
          if (emp) {
            e.preventDefault();
            pickEmployee(emp);
          }
        } else if (e.key === "Enter") {
          if (filter && selectable[0]) {
            e.preventDefault();
            pickEmployee(selectable[0]);
          }
        } else if (e.key === "Backspace") {
          if (filter) {
            e.preventDefault();
            setFilter((f) => f.slice(0, -1));
          }
        } else if (/^[a-zA-Z ]$/.test(e.key)) {
          e.preventDefault();
          setFilter((f) => (f + e.key).trimStart());
        }
      } else if (modal.field === "role") {
        if (/^[1-9]$/.test(e.key)) {
          const role = settings.roles[Number(e.key) - 1];
          if (role) {
            e.preventDefault();
            pickRole(role.code);
          }
        } else if (e.key === "0") {
          e.preventDefault();
          pickRole("");
        }
      } else if (modal.field === "time" && !modal.customTimeMode) {
        if (/^[1-9]$/.test(e.key)) {
          const preset = flatPresets[Number(e.key) - 1];
          if (preset) {
            e.preventDefault();
            pickPreset(preset);
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const customStartValid = TIME_PART_RE.test(modal.customStart.trim());
  const customEndValid = modal.isClosing || TIME_PART_RE.test(modal.customEnd.trim());
  const customTimeInvalid =
    modal.customTimeMode &&
    ((modal.customStart.trim() !== "" && !customStartValid) ||
      (!modal.isClosing && modal.customEnd.trim() !== "" && !customEndValid));

  const editIndex = modal.shiftId ? cellShifts.findIndex((s) => s.id === modal.shiftId) : -1;
  const showFooter =
    (modal.mode === "edit" && modal.field === "name" && modal.shiftId) ||
    (modal.field === "name" && modal.isCustomPerson) ||
    (modal.field === "time" && modal.customTimeMode);

  let hintIndex = 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold leading-tight">
              {modal.mode === "create"
                ? "Add Shift"
                : modal.field === "name"
                  ? "Change Employee"
                  : modal.field === "role"
                    ? "Change Role"
                    : "Change Shift Time"}
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              {day?.dayName}, {day?.monthShort} {day?.dayNum} /{" "}
              {modal.section === "morning" ? "Morning" : "Evening"}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Creating: step tabs (Employee → Role → Time) */}
        {modal.mode === "create" && (
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                {
                  field: "name" as const,
                  label: "Employee",
                  value: modal.isTrial
                    ? "Trial"
                    : modal.isCustomPerson
                      ? modal.customLabel.trim()
                      : (employees.find((e) => e.id === modal.employeeId)?.name ?? ""),
                },
                {
                  field: "role" as const,
                  label: "Role",
                  value: modal.isTrial ? "-" : modal.roleChosen ? modal.roleCode || "None" : "",
                },
                {
                  field: "time" as const,
                  label: "Time",
                  value: modal.customTimeMode
                    ? modal.customStart.trim()
                      ? `${modal.customStart.trim()}-${modal.isClosing ? "C" : modal.customEnd.trim()}`
                      : ""
                    : modal.timeStr,
                },
              ]
            ).map((tab) => {
              const active = modal.field === tab.field;
              return (
                <button
                  key={tab.field}
                  type="button"
                  onClick={() => {
                    setModalError("");
                    setModal((m) => (m ? { ...m, field: tab.field } : null));
                  }}
                  className={`min-w-0 h-14 px-2 rounded-xl border flex flex-col items-center justify-center transition-colors ${
                    active
                      ? "bg-amber-500 border-amber-500 text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-amber-500/60"
                  }`}
                >
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider ${
                      active ? "text-zinc-900/80" : "text-zinc-500 dark:text-zinc-400"
                    }`}
                  >
                    {tab.label}
                  </span>
                  <span className="w-full truncate text-sm font-semibold tabular-nums leading-tight">
                    {tab.value || "-"}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* FIELD 1: EMPLOYEE */}
        {modal.field === "name" && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 min-h-4">
                {showKeyHints && !modal.isCustomPerson
                  ? filter
                    ? `Filter: "${filter}", Enter picks the first`
                    : "Type a name or press 1-9"
                  : ""}
              </span>
              <button
                type="button"
                onClick={() =>
                  setModal((m) =>
                    m
                      ? {
                          ...m,
                          isCustomPerson: !m.isCustomPerson,
                          isTrial: false,
                          roleCode:
                            m.mode === "create"
                              ? m.roleCode
                              : !m.isCustomPerson
                                ? ""
                                : m.roleCode || settings.roles[0]?.code || "S",
                        }
                      : null
                  )
                }
                className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                {modal.isCustomPerson ? "Pick from staff list" : "Custom"}
              </button>
            </div>

            {modal.isCustomPerson ? (
              <input
                type="text"
                value={modal.customLabel}
                onChange={(e) => setModal((m) => (m ? { ...m, customLabel: e.target.value } : null))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onSave();
                  }
                }}
                placeholder="Enter custom label"
                autoFocus
                className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {visibleEmployees.map((emp) => {
                  const bookedOff = bookedOffFor(emp.id);
                  const unavailable = unavailableFor(emp.id);
                  const selected = modal.mode === "edit" && !modal.isTrial && modal.employeeId === emp.id;
                  const alreadyOn = alreadyOnIds.has(emp.id);
                  const onOtherSection = otherSectionIds.has(emp.id);
                  const stats = weekStats.get(emp.id);
                  const hint = !bookedOff && hintIndex < 9 ? ++hintIndex : null;
                  return (
                    <button
                      key={emp.id}
                      type="button"
                      disabled={Boolean(bookedOff) || saving}
                      onClick={() => pickEmployee(emp)}
                      className={`relative min-h-14 px-2.5 py-1.5 rounded-xl text-xs font-medium text-left flex flex-col justify-center gap-0.5 transition-all border ${
                        bookedOff
                          ? "bg-red-500/5 border-red-500/20 text-zinc-400 dark:text-zinc-600 cursor-not-allowed"
                          : selected
                            ? "bg-amber-500 border-amber-500 text-zinc-950 font-semibold shadow-sm"
                            : unavailable
                              ? "bg-yellow-500/5 border-yellow-500/40 hover:border-amber-500/60"
                              : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                      }`}
                    >
                      {showKeyHints && hint !== null && (
                        <span className="absolute top-1 right-1.5 text-[9px] font-bold text-zinc-400">
                          {hint}
                        </span>
                      )}
                      <div className={`truncate leading-tight pr-2 ${bookedOff ? "line-through" : ""}`}>
                        {emp.name}
                      </div>
                      {bookedOff ? (
                        <div className="text-[10px] text-red-500 leading-tight truncate">
                          Off{bookedOff.note ? `: ${bookedOff.note}` : ""}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1 text-[10px] leading-tight">
                          {stats && stats.shifts > 0 ? (
                            <span className={selected ? "text-zinc-900/80" : "text-zinc-500 dark:text-zinc-400"}>
                              {stats.shifts} / {formatHours(stats.minutes)}
                            </span>
                          ) : (
                            <span className={selected ? "text-zinc-900/70" : "text-zinc-400 dark:text-zinc-600"}>
                              0 shifts
                            </span>
                          )}
                          {alreadyOn && (
                            <span className={selected ? "text-zinc-900" : "text-amber-500 font-semibold"}>
                              On shift
                            </span>
                          )}
                          {!alreadyOn && onOtherSection && (
                            <span
                              className={`px-1 rounded font-bold ${
                                selected ? "bg-zinc-900/15" : "bg-orange-500/15 text-orange-600 dark:text-orange-400"
                              }`}
                              title={`Already working the ${otherSection} this day`}
                            >
                              {otherSection === "morning" ? "AM" : "PM"}
                            </span>
                          )}
                          {unavailable && (
                            <span
                              className={selected ? "text-zinc-900" : "text-yellow-600 dark:text-yellow-500 font-semibold"}
                              title={unavailable.note || "Usually unavailable"}
                            >
                              Unavail.
                            </span>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}

                {/* Trial option at the end of the employees list */}
                {!filter && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={pickTrial}
                    className={`min-h-14 px-2.5 rounded-xl text-xs font-medium text-left flex flex-col justify-center transition-all border ${
                      modal.mode === "edit" && modal.isTrial
                        ? "bg-amber-500 border-amber-500 text-zinc-950 font-semibold shadow-sm"
                        : "bg-zinc-50 dark:bg-zinc-950 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-amber-500/60"
                    }`}
                  >
                    <div className="truncate leading-tight">Trial</div>
                  </button>
                )}
                {filter && visibleEmployees.length === 0 && (
                  <p className="col-span-full py-3 text-center text-xs text-zinc-500">
                    No one matches &ldquo;{filter}&rdquo;.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* FIELD 2: ROLE */}
        {modal.field === "role" && (
          <div className="grid grid-cols-2 gap-2">
            {settings.roles.map((r, idx) => {
              const selected = !modal.isTrial && modal.roleCode === r.code;
              return (
                <button
                  key={r.code}
                  type="button"
                  disabled={saving}
                  onClick={() => pickRole(r.code)}
                  className={`relative h-11 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                    selected
                      ? "bg-amber-500 border-amber-500 text-zinc-950 shadow-sm"
                      : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                  }`}
                >
                  {showKeyHints && idx < 9 && (
                    <span className="absolute top-1 right-1.5 text-[9px] font-bold text-zinc-400">
                      {idx + 1}
                    </span>
                  )}
                  <span>{r.code}</span>
                  <span className={`font-normal truncate ${selected ? "text-zinc-900" : "text-zinc-500"}`}>
                    {r.label}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              disabled={saving}
              onClick={() => pickRole("")}
              className={`relative h-11 px-3 rounded-xl text-xs font-medium border flex items-center justify-center transition-colors ${
                !modal.isTrial && modal.roleCode === "" && (modal.mode === "edit" || modal.roleChosen)
                  ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 border-transparent"
                  : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:border-amber-500/60"
              }`}
            >
              {showKeyHints && (
                <span className="absolute top-1 right-1.5 text-[9px] font-bold text-zinc-400">0</span>
              )}
              None
            </button>
          </div>
        )}

        {/* FIELD 3: SHIFT TIME */}
        {modal.field === "time" && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setModal((m) => (m ? { ...m, customTimeMode: !m.customTimeMode } : null))}
                className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                {modal.customTimeMode ? "Choose from presets" : "Custom time"}
              </button>
            </div>

            {!modal.customTimeMode ? (
              <div className="space-y-2">
                {timeRows.map((row) => (
                  <div
                    key={row.startLabel}
                    className="grid gap-1.5"
                    style={{ gridTemplateColumns: `repeat(${timeMaxCols}, minmax(0, 1fr))` }}
                  >
                    {row.items.map((preset) => {
                      const selected = modal.timeStr === preset;
                      const n = flatPresets.indexOf(preset) + 1;
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={saving}
                          onClick={() => pickPreset(preset)}
                          className={`relative h-10 px-1.5 rounded-xl text-xs font-semibold tabular-nums whitespace-nowrap flex items-center justify-center border transition-colors ${
                            selected
                              ? "bg-amber-500 border-amber-500 text-zinc-950 shadow-sm"
                              : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                          }`}
                        >
                          {showKeyHints && n <= 9 && (
                            <span className="absolute top-0.5 right-1 text-[9px] font-bold text-zinc-400">
                              {n}
                            </span>
                          )}
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={modal.customStart}
                    onChange={(e) => setModal((m) => (m ? { ...m, customStart: e.target.value } : null))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        onSave();
                      }
                    }}
                    placeholder="Start (11:30)"
                    autoFocus
                    aria-invalid={modal.customStart.trim() !== "" && !customStartValid}
                    className={`w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                      modal.customStart.trim() !== "" && !customStartValid
                        ? "border-red-500"
                        : "border-zinc-300 dark:border-zinc-700"
                    }`}
                  />
                  <span className="text-zinc-400 font-bold">-</span>
                  {modal.isClosing ? (
                    <div className="w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 font-semibold text-center">
                      C (Closing)
                    </div>
                  ) : (
                    <input
                      type="text"
                      inputMode="decimal"
                      value={modal.customEnd}
                      onChange={(e) => setModal((m) => (m ? { ...m, customEnd: e.target.value } : null))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          onSave();
                        }
                      }}
                      placeholder="End (8:30)"
                      aria-invalid={modal.customEnd.trim() !== "" && !customEndValid}
                      className={`w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                        modal.customEnd.trim() !== "" && !customEndValid
                          ? "border-red-500"
                          : "border-zinc-300 dark:border-zinc-700"
                      }`}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setModal((m) => (m ? { ...m, isClosing: !m.isClosing } : null))}
                    className={`px-3 py-2.5 rounded-xl text-xs font-bold shrink-0 border transition-colors ${
                      modal.isClosing
                        ? "bg-amber-500 border-amber-500 text-zinc-950"
                        : "bg-zinc-100 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700"
                    }`}
                    aria-pressed={modal.isClosing}
                    title="Until closing"
                  >
                    C
                  </button>
                </div>
                <p className={`text-[11px] ${customTimeInvalid ? "text-red-500 font-medium" : "text-zinc-500"}`}>
                  {customTimeInvalid
                    ? "Use hours and minutes like 11:30 or 4. No AM/PM needed."
                    : "Hours like 11:30 or 4. Tap C for closing."}
                </p>
              </div>
            )}
          </div>
        )}

        {modalError && (
          <div className="px-3 py-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-medium">
            {modalError}
          </div>
        )}

        {/* Footer: Remove + move up/down (editing the employee), or Save for custom input */}
        {showFooter ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800">
            {modal.mode === "edit" && modal.field === "name" && modal.shiftId ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onDelete(modal.shiftId!)}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Shift
                </button>
                {cellShifts.length > 1 && editIndex >= 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => onMove(modal.shiftId!, -1)}
                      disabled={saving || editIndex === 0}
                      className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 disabled:opacity-35"
                      aria-label="Move shift up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                      Up
                    </button>
                    <button
                      type="button"
                      onClick={() => onMove(modal.shiftId!, 1)}
                      disabled={saving || editIndex === cellShifts.length - 1}
                      className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 disabled:opacity-35"
                      aria-label="Move shift down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                      Down
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div />
            )}

            {((modal.field === "name" && modal.isCustomPerson) ||
              (modal.field === "time" && modal.customTimeMode)) && (
              <button
                type="button"
                onClick={onSave}
                disabled={saving || customTimeInvalid}
                className="px-4 py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm disabled:opacity-50"
              >
                {saving
                  ? "Saving..."
                  : modal.mode === "create"
                    ? // "Add Shift" when this is the last step left; otherwise "Next"
                      firstUnfilledField(
                        modal.field === "name"
                          ? { ...modal, isTrial: false, isCustomPerson: true, customLabel: "x" }
                          : { ...modal, customTimeMode: false, timeStr: "x" }
                      ) === null
                      ? "Add Shift"
                      : "Next"
                    : "Save"}
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
