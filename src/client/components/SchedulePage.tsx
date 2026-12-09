import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Moon,
  Pencil,
  Plus,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { api, ApiError } from "../api";
import type {
  AppSettings,
  Employee,
  Shift,
  ShiftSection,
  TimeOffEntry,
} from "../types";
import {
  addDaysIso,
  formatShortDate,
  formatWeekTitle,
  getMondayOfWeek,
  getWeekDates,
} from "../lib/dates";
import { formatShiftCellText } from "../lib/scheduleCanvas";
import { SchedulePreview } from "./SchedulePreview";

interface SchedulePageProps {
  employees: Employee[];
  settings: AppSettings;
  syncTick?: number;
}

interface ShiftModalState {
  mode: "create" | "edit";
  shiftId?: number;
  dayIndex: number;
  section: ShiftSection;
  isCustomPerson: boolean;
  employeeId: number | null;
  customLabel: string;
  roleCode: string;
  timeStr: string;
  customTimeMode: boolean;
  customStart: string;
  customEnd: string;
  isClosing: boolean;
}

export function SchedulePage({ employees, settings, syncTick = 0 }: SchedulePageProps) {
  const [weekStart, setWeekStart] = useState<string>(() => getMondayOfWeek());
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [timeOff, setTimeOff] = useState<TimeOffEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [showPreview, setShowPreview] = useState(true);
  const [mobileTab, setMobileTab] = useState<"edit" | "preview">("edit");
  const [modal, setModal] = useState<ShiftModalState | null>(null);
  const [modalError, setModalError] = useState("");
  const [saving, setSaving] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);

  const loadSchedule = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await api.getSchedule(weekStart);
        setShifts(res.shifts);
        setTimeOff(res.timeOff);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [weekStart]
  );

  useEffect(() => {
    loadSchedule(false);
  }, [loadSchedule]);

  // Silent background refresh whenever another device updates schedules or time-off
  useEffect(() => {
    if (syncTick > 0) {
      loadSchedule(true);
    }
  }, [syncTick, loadSchedule]);

  const timeOffByDate = useMemo(() => {
    const map = new Map<string, TimeOffEntry[]>();
    for (const t of timeOff) {
      const list = map.get(t.date) ?? [];
      list.push(t);
      map.set(t.date, list);
    }
    return map;
  }, [timeOff]);

  const bookedOffMap = useMemo(() => {
    const map = new Map<string, TimeOffEntry>();
    for (const t of timeOff) {
      map.set(`${t.employee_id}:${t.date}`, t);
    }
    return map;
  }, [timeOff]);

  const shiftsByDaySection = useMemo(() => {
    const map = new Map<string, Shift[]>();
    for (let d = 0; d < 7; d++) {
      map.set(`${d}:morning`, []);
      map.set(`${d}:evening`, []);
    }
    for (const s of shifts) {
      const key = `${s.day_index}:${s.section}`;
      const arr = map.get(key);
      if (arr) arr.push(s);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.slot_order - b.slot_order || a.id - b.id);
    }
    return map;
  }, [shifts]);

  const openCreateModal = (dayIndex: number, section: ShiftSection) => {
    const defaultPresets =
      section === "morning" ? settings.timePresets.morning : settings.timePresets.evening;
    setModalError("");
    setModal({
      mode: "create",
      dayIndex,
      section,
      isCustomPerson: false,
      employeeId: null,
      customLabel: "",
      roleCode: settings.roles[0]?.code ?? "S",
      timeStr: defaultPresets[0] ?? (section === "morning" ? "11:00-4:00" : "4:00-C"),
      customTimeMode: false,
      customStart: section === "morning" ? "11:00" : "4:00",
      customEnd: section === "morning" ? "4:00" : "9:00",
      isClosing: section === "evening",
    });
  };

  const openEditModal = (shift: Shift) => {
    const presets =
      shift.section === "morning" ? settings.timePresets.morning : settings.timePresets.evening;
    const inPresets = presets.includes(shift.time_str);
    const [startPart = "", endPart = ""] = shift.time_str.split("-").map((p) => p.trim());
    setModalError("");
    setModal({
      mode: "edit",
      shiftId: shift.id,
      dayIndex: shift.day_index,
      section: shift.section,
      isCustomPerson: !shift.employee_id,
      employeeId: shift.employee_id,
      customLabel: shift.custom_label,
      roleCode: shift.role_code,
      timeStr: shift.time_str,
      customTimeMode: !inPresets,
      customStart: startPart || "11:00",
      customEnd: endPart === "C" ? "9:00" : endPart || "4:00",
      isClosing: endPart.toUpperCase() === "C",
    });
  };

  const handleSaveShift = async () => {
    if (!modal) return;
    setModalError("");

    const finalTime = modal.customTimeMode
      ? `${modal.customStart.trim()}-${modal.isClosing ? "C" : modal.customEnd.trim()}`
      : modal.timeStr.trim();

    if (!modal.isCustomPerson && !modal.employeeId) {
      setModalError("Please select an employee (or switch to Custom / Trial).");
      return;
    }
    if (modal.isCustomPerson && !modal.customLabel.trim()) {
      setModalError("Enter a label (e.g., Trial).");
      return;
    }
    if (!finalTime || finalTime === "-") {
      setModalError("Please pick or enter a shift time.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        day_index: modal.dayIndex,
        section: modal.section,
        employee_id: modal.isCustomPerson ? null : modal.employeeId,
        custom_label: modal.isCustomPerson ? modal.customLabel.trim() : "",
        role_code: modal.roleCode,
        time_str: finalTime,
      };
      if (modal.mode === "create") {
        const res = await api.createShift(weekStart, payload);
        setShifts((prev) => [...prev, res.shift]);
      } else if (modal.shiftId) {
        const res = await api.updateShift(modal.shiftId, payload);
        setShifts((prev) => prev.map((s) => (s.id === res.shift.id ? res.shift : s)));
      }
      setModal(null);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : "Could not save shift.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteShift = async (id: number) => {
    setSaving(true);
    try {
      await api.deleteShift(id);
      setShifts((prev) => prev.filter((s) => s.id !== id));
      setModal(null);
    } finally {
      setSaving(false);
    }
  };

  const handleMoveShift = async (
    dayIndex: number,
    section: ShiftSection,
    index: number,
    direction: -1 | 1
  ) => {
    const list = [...(shiftsByDaySection.get(`${dayIndex}:${section}`) ?? [])];
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    [list[index], list[targetIdx]] = [list[targetIdx], list[index]];
    const orderedIds = list.map((s) => s.id);

    // Optimistic update
    const orderLookup = new Map(orderedIds.map((id, i) => [id, i]));
    setShifts((prev) =>
      prev.map((s) => (orderLookup.has(s.id) ? { ...s, slot_order: orderLookup.get(s.id)! } : s))
    );
    await api.reorderShifts(weekStart, dayIndex, section, orderedIds);
  };

  const handleCopyPreviousWeek = async () => {
    if (
      shifts.length > 0 &&
      !window.confirm("Replace this week's current shifts with a copy of last week?")
    ) {
      return;
    }
    const prevWeek = addDaysIso(weekStart, -7);
    setSaving(true);
    try {
      const res = await api.copyWeekFrom(weekStart, prevWeek);
      await loadSchedule();
      if (res.copied === 0 && res.skipped.length === 0) {
        setBannerMsg(`No shifts found in last week (${formatWeekTitle(prevWeek)}).`);
      } else if (res.skipped.length > 0) {
        const names = res.skipped
          .map((s) => `${s.employeeName} (${formatShortDate(s.date)})`)
          .join(", ");
        setBannerMsg(
          `Copied ${res.copied} shifts. Skipped ${res.skipped.length} booked-off shift(s): ${names}`
        );
      } else {
        setBannerMsg(`Copied ${res.copied} shifts from ${formatWeekTitle(prevWeek)}.`);
      }
      setTimeout(() => setBannerMsg(null), 7000);
    } finally {
      setSaving(false);
    }
  };

  const handleClearWeek = async () => {
    if (shifts.length === 0) return;
    if (!window.confirm(`Clear all ${shifts.length} shifts for ${formatWeekTitle(weekStart)}?`)) {
      return;
    }
    setSaving(true);
    try {
      await api.clearWeek(weekStart);
      setShifts([]);
    } finally {
      setSaving(false);
    }
  };

  const modalDateIso = modal ? weekDates[modal.dayIndex]?.iso ?? "" : "";
  const modalSectionPresets = modal
    ? modal.section === "morning"
      ? settings.timePresets.morning
      : settings.timePresets.evening
    : [];

  // Track all shifts per employee per day so we can highlight double shifts (non-blocking)
  const employeeDayShifts = useMemo(() => {
    const map = new Map<string, Shift[]>();
    for (const s of shifts) {
      if (s.employee_id === null) continue;
      const key = `${s.day_index}:${s.employee_id}`;
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }
    return map;
  }, [shifts]);

  const modalOtherSectionShifts = useMemo(() => {
    if (!modal) return new Map<number, Shift>();
    const otherSection: ShiftSection = modal.section === "morning" ? "evening" : "morning";
    const list = shiftsByDaySection.get(`${modal.dayIndex}:${otherSection}`) ?? [];
    const map = new Map<number, Shift>();
    for (const s of list) {
      if (s.id !== modal.shiftId && s.employee_id !== null) {
        map.set(s.employee_id, s);
      }
    }
    return map;
  }, [modal, shiftsByDaySection]);

  const modalSelectedDoubleShift = useMemo(() => {
    if (!modal || modal.isCustomPerson || !modal.employeeId) return null;
    const otherShift = modalOtherSectionShifts.get(modal.employeeId);
    if (otherShift) return otherShift;
    const sameList = shiftsByDaySection.get(`${modal.dayIndex}:${modal.section}`) ?? [];
    return (
      sameList.find((s) => s.id !== modal.shiftId && s.employee_id === modal.employeeId) ?? null
    );
  }, [modal, modalOtherSectionShifts, shiftsByDaySection]);

  const modalAlreadyScheduledIds = useMemo(() => {
    if (!modal) return new Set<number>();
    const list = shiftsByDaySection.get(`${modal.dayIndex}:${modal.section}`) ?? [];
    return new Set(
      list
        .filter((s) => s.id !== modal.shiftId && s.employee_id !== null)
        .map((s) => s.employee_id!)
    );
  }, [modal, shiftsByDaySection]);

  const modalPreviewText = useMemo(() => {
    if (!modal) return "";
    const empName = modal.isCustomPerson
      ? modal.customLabel.trim() || "Custom"
      : employees.find((e) => e.id === modal.employeeId)?.name ?? "Name";
    const time = modal.customTimeMode
      ? `${modal.customStart.trim()}-${modal.isClosing ? "C" : modal.customEnd.trim()}`
      : modal.timeStr;
    return modal.roleCode ? `${empName} (${modal.roleCode}) ${time}` : `${empName} ${time}`;
  }, [modal, employees]);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        {/* Week navigator */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setWeekStart((w) => addDaysIso(w, -7))}
            className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
            aria-label="Previous week"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div className="px-3 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 text-center min-w-[140px]">
            <div className="text-sm sm:text-base font-bold leading-tight">
              {formatWeekTitle(weekStart)}
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {weekStart.slice(0, 4)}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setWeekStart((w) => addDaysIso(w, 7))}
            className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
            aria-label="Next week"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setWeekStart(getMondayOfWeek())}
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
          >
            <CalendarDays className="w-3.5 h-3.5" />
            This Week
          </button>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyPreviousWeek}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Last Week
          </button>

          {shifts.length > 0 && (
            <button
              type="button"
              onClick={handleClearWeek}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}

          {/* Desktop toggle for live preview */}
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className={`hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
              showPreview
                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            {showPreview ? "Hide Live Preview" : "Show Live Preview"}
          </button>
        </div>
      </div>

      {/* Info banner (e.g., copy skipped booked-off employees) */}
      {bannerMsg && (
        <div className="rounded-xl px-4 py-3 bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-sm flex items-center justify-between gap-3">
          <span>{bannerMsg}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="p-1 rounded hover:bg-amber-500/20"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mobile Edit / Live Preview Switcher */}
      <div className="md:hidden grid grid-cols-2 p-1 rounded-xl bg-zinc-200/80 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setMobileTab("edit")}
          className={`py-2 rounded-lg text-sm font-semibold transition-colors ${
            mobileTab === "edit"
              ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm"
              : "text-zinc-500"
          }`}
        >
          Edit Shifts
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("preview")}
          className={`py-2 rounded-lg text-sm font-semibold transition-colors ${
            mobileTab === "preview"
              ? "bg-amber-500 text-zinc-950 shadow-sm"
              : "text-zinc-500"
          }`}
        >
          Live Preview & Export
        </button>
      </div>

      {/* Live Preview Panel (Desktop collapsible, Mobile on Preview tab) */}
      <div
        className={`${
          mobileTab === "preview" ? "block" : "hidden"
        } ${showPreview ? "md:block" : "md:hidden"} rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4`}
      >
        <SchedulePreview
          weekStart={weekStart}
          shifts={shifts}
          roles={settings.roles}
          sheetConfig={settings.sheetConfig}
        />
      </div>

      {/* 7-Day Schedule Editor Grid */}
      <div className={mobileTab === "edit" ? "block" : "hidden md:block"}>
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-7 gap-3">
            {Array.from({ length: 7 }).map((_, i) => (
              <div
                key={i}
                className="h-72 rounded-2xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
            {weekDates.map((day) => {
              const morningShifts = shiftsByDaySection.get(`${day.dayIndex}:morning`) ?? [];
              const eveningShifts = shiftsByDaySection.get(`${day.dayIndex}:evening`) ?? [];
              const dayOffList = timeOffByDate.get(day.iso) ?? [];

              return (
                <div
                  key={day.iso}
                  className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col overflow-hidden"
                >
                  {/* Day header */}
                  <div className="px-3 py-2.5 bg-zinc-100/90 dark:bg-zinc-800/70 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold">{day.dayName}</div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">
                        {day.monthShort} {day.dayNum}
                      </div>
                    </div>
                    {dayOffList.length > 0 && (
                      <span
                        title={`Booked off: ${dayOffList.map((t) => t.employee_name).join(", ")}`}
                        className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400"
                      >
                        {dayOffList.length} off
                      </span>
                    )}
                  </div>

                  {/* Booked off strip */}
                  {dayOffList.length > 0 && (
                    <div className="px-2.5 py-1.5 bg-red-500/5 border-b border-zinc-200/70 dark:border-zinc-800/70 text-[11px] text-red-600 dark:text-red-400">
                      Off: {dayOffList.map((t) => t.employee_name).join(", ")}
                    </div>
                  )}

                  {/* Morning section */}
                  <div className="p-2.5 space-y-1.5 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1">
                        <Sun className="w-3 h-3" />
                        Morning ({morningShifts.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => openCreateModal(day.dayIndex, "morning")}
                        className="p-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 transition-colors"
                        title={`Add morning shift for ${day.dayName}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {morningShifts.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => openCreateModal(day.dayIndex, "morning")}
                        className="w-full py-2 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 text-xs text-zinc-400 hover:text-amber-500 hover:border-amber-500/50 transition-colors"
                      >
                        + Add morning
                      </button>
                    ) : (
                      <div className="space-y-1.5">
                        {morningShifts.map((shift, idx) => {
                          const hasConflict =
                            shift.employee_id !== null &&
                            bookedOffMap.has(`${shift.employee_id}:${day.iso}`);
                          const isDouble =
                            shift.employee_id !== null &&
                            (employeeDayShifts.get(`${day.dayIndex}:${shift.employee_id}`)
                              ?.length ?? 0) >= 2;
                          return (
                            <ShiftCard
                              key={shift.id}
                              shift={shift}
                              hasConflict={hasConflict}
                              isDouble={isDouble}
                              isFirst={idx === 0}
                              isLast={idx === morningShifts.length - 1}
                              onEdit={() => openEditModal(shift)}
                              onMoveUp={() =>
                                handleMoveShift(day.dayIndex, "morning", idx, -1)
                              }
                              onMoveDown={() =>
                                handleMoveShift(day.dayIndex, "morning", idx, 1)
                              }
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Divider */}
                  <div className="h-px bg-zinc-200 dark:bg-zinc-800 mx-2.5" />

                  {/* Evening section */}
                  <div className="p-2.5 space-y-1.5 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-500 dark:text-indigo-400 flex items-center gap-1">
                        <Moon className="w-3 h-3" />
                        Evening ({eveningShifts.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => openCreateModal(day.dayIndex, "evening")}
                        className="p-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-500 dark:text-indigo-400 transition-colors"
                        title={`Add evening shift for ${day.dayName}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {eveningShifts.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => openCreateModal(day.dayIndex, "evening")}
                        className="w-full py-2 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 text-xs text-zinc-400 hover:text-indigo-400 hover:border-indigo-400/50 transition-colors"
                      >
                        + Add evening
                      </button>
                    ) : (
                      <div className="space-y-1.5">
                        {eveningShifts.map((shift, idx) => {
                          const hasConflict =
                            shift.employee_id !== null &&
                            bookedOffMap.has(`${shift.employee_id}:${day.iso}`);
                          const isDouble =
                            shift.employee_id !== null &&
                            (employeeDayShifts.get(`${day.dayIndex}:${shift.employee_id}`)
                              ?.length ?? 0) >= 2;
                          return (
                            <ShiftCard
                              key={shift.id}
                              shift={shift}
                              hasConflict={hasConflict}
                              isDouble={isDouble}
                              isFirst={idx === 0}
                              isLast={idx === eveningShifts.length - 1}
                              onEdit={() => openEditModal(shift)}
                              onMoveUp={() =>
                                handleMoveShift(day.dayIndex, "evening", idx, -1)
                              }
                              onMoveDown={() =>
                                handleMoveShift(day.dayIndex, "evening", idx, 1)
                              }
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Shift Modal */}
      {modal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModal(null)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold">
                  {modal.mode === "create" ? "Add Shift" : "Edit Shift"}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {weekDates[modal.dayIndex]?.dayName},{" "}
                  {weekDates[modal.dayIndex]?.monthShort} {weekDates[modal.dayIndex]?.dayNum} •{" "}
                  {modal.section === "morning" ? "Morning" : "Evening"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Live formatted text preview */}
            <div className="px-3.5 py-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-center">
              <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-0.5">
                Will appear on schedule as
              </div>
              <div className="text-base font-semibold">{modalPreviewText}</div>
            </div>

            {/* Step 1: Employee or Custom Label */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  1. Employee
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setModal((m) =>
                      m
                        ? {
                            ...m,
                            isCustomPerson: !m.isCustomPerson,
                            roleCode: !m.isCustomPerson ? "" : settings.roles[0]?.code ?? "S",
                          }
                        : null
                    )
                  }
                  className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline"
                >
                  {modal.isCustomPerson ? "Pick from staff list" : "Custom / Trial shift"}
                </button>
              </div>

              {modal.isCustomPerson ? (
                <input
                  type="text"
                  value={modal.customLabel}
                  onChange={(e) =>
                    setModal((m) => (m ? { ...m, customLabel: e.target.value } : null))
                  }
                  placeholder="e.g. Trial"
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {employees.map((emp) => {
                    const bookedOff = bookedOffMap.get(`${emp.id}:${modalDateIso}`);
                    const selected = modal.employeeId === emp.id;
                    const alreadyOn = modalAlreadyScheduledIds.has(emp.id);
                    const otherSectionShift = modalOtherSectionShifts.get(emp.id);
                    const willBeDouble = Boolean(otherSectionShift) || alreadyOn;
                    return (
                      <button
                        key={emp.id}
                        type="button"
                        disabled={Boolean(bookedOff)}
                        onClick={() =>
                          setModal((m) => (m ? { ...m, employeeId: emp.id } : null))
                        }
                        title={
                          bookedOff
                            ? `Booked off${bookedOff.note ? `: ${bookedOff.note}` : ""}`
                            : otherSectionShift
                              ? `Already scheduled on ${otherSectionShift.section} (${otherSectionShift.time_str}) — will be a double shift`
                              : alreadyOn
                                ? "Already scheduled in this section"
                                : emp.name
                        }
                        className={`px-2.5 py-2 rounded-xl text-xs font-medium text-left transition-all border ${
                          bookedOff
                            ? "bg-red-500/5 border-red-500/20 text-zinc-400 dark:text-zinc-600 cursor-not-allowed line-through"
                            : selected
                              ? "bg-amber-500 border-amber-500 text-zinc-950 font-semibold shadow-sm"
                              : willBeDouble
                                ? "bg-orange-500/10 border-orange-500/40 hover:border-orange-500"
                                : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                        }`}
                      >
                        <div className="truncate">{emp.name}</div>
                        {bookedOff && (
                          <div className="text-[10px] text-red-500 no-underline">Booked off</div>
                        )}
                        {!bookedOff && otherSectionShift && (
                          <div
                            className={`text-[10px] font-semibold ${
                              selected ? "text-zinc-900" : "text-orange-500 dark:text-orange-400"
                            }`}
                          >
                            Double ({otherSectionShift.section === "morning" ? "AM" : "PM"})
                          </div>
                        )}
                        {!bookedOff && !otherSectionShift && alreadyOn && (
                          <div
                            className={`text-[10px] font-semibold ${
                              selected ? "text-zinc-900" : "text-orange-500 dark:text-orange-400"
                            }`}
                          >
                            Already on
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 2: Role (independent per shift) */}
            <div className="space-y-2">
              <label className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                2. Role
              </label>
              <div className="flex flex-wrap gap-1.5">
                {settings.roles.map((r) => {
                  const selected = modal.roleCode === r.code;
                  return (
                    <button
                      key={r.code}
                      type="button"
                      onClick={() => setModal((m) => (m ? { ...m, roleCode: r.code } : null))}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                        selected
                          ? "bg-amber-500 border-amber-500 text-zinc-950"
                          : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                      }`}
                    >
                      {r.code}
                      <span
                        className={`ml-1 font-normal ${
                          selected ? "text-zinc-900" : "text-zinc-500"
                        }`}
                      >
                        {r.label}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setModal((m) => (m ? { ...m, roleCode: "" } : null))}
                  className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors ${
                    modal.roleCode === ""
                      ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 border-transparent"
                      : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-500"
                  }`}
                >
                  None
                </button>
              </div>
            </div>

            {/* Step 3: Time presets + Custom time */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  3. Shift Time
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setModal((m) => (m ? { ...m, customTimeMode: !m.customTimeMode } : null))
                  }
                  className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline"
                >
                  {modal.customTimeMode ? "Choose from presets" : "Custom time"}
                </button>
              </div>

              {!modal.customTimeMode ? (
                <div className="flex flex-wrap gap-1.5">
                  {modalSectionPresets.map((preset) => {
                    const selected = modal.timeStr === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setModal((m) => (m ? { ...m, timeStr: preset } : null))}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                          selected
                            ? "bg-amber-500 border-amber-500 text-zinc-950"
                            : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={modal.customStart}
                    onChange={(e) =>
                      setModal((m) => (m ? { ...m, customStart: e.target.value } : null))
                    }
                    placeholder="Start (e.g. 11:30)"
                    className="w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <span className="text-zinc-400 font-bold">-</span>
                  {modal.isClosing ? (
                    <div className="w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 font-semibold text-center">
                      C (Closing)
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={modal.customEnd}
                      onChange={(e) =>
                        setModal((m) => (m ? { ...m, customEnd: e.target.value } : null))
                      }
                      placeholder="End (e.g. 8:30)"
                      className="w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setModal((m) => (m ? { ...m, isClosing: !m.isClosing } : null))
                    }
                    className={`px-3 py-2.5 rounded-xl text-xs font-bold shrink-0 border transition-colors ${
                      modal.isClosing
                        ? "bg-amber-500 border-amber-500 text-zinc-950"
                        : "bg-zinc-100 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700"
                    }`}
                  >
                    C
                  </button>
                </div>
              )}
            </div>

            {modalSelectedDoubleShift && (
              <div className="px-3.5 py-2.5 rounded-xl bg-orange-500/15 border border-orange-500/35 text-orange-700 dark:text-orange-300 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-orange-500" />
                <span>
                  <strong>Double shift notice:</strong>{" "}
                  {employees.find((e) => e.id === modal.employeeId)?.name} is already scheduled on{" "}
                  {modalSelectedDoubleShift.section} ({modalSelectedDoubleShift.time_str}). You can
                  still save if a double is needed.
                </span>
              </div>
            )}

            {modalError && (
              <div className="px-3 py-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-medium">
                {modalError}
              </div>
            )}

            {/* Footer buttons */}
            <div className="flex items-center justify-between gap-2 pt-1">
              {modal.mode === "edit" && modal.shiftId ? (
                <button
                  type="button"
                  onClick={() => handleDeleteShift(modal.shiftId!)}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="px-4 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveShift}
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm disabled:opacity-50"
                >
                  {saving ? "Saving..." : modal.mode === "create" ? "Add Shift" : "Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ShiftCard({
  shift,
  hasConflict,
  isDouble,
  isFirst,
  isLast,
  onEdit,
  onMoveUp,
  onMoveDown,
}: {
  shift: Shift;
  hasConflict: boolean;
  isDouble: boolean;
  isFirst: boolean;
  isLast: boolean;
  onEdit: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  return (
    <div
      className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-xl border text-xs transition-colors ${
        hasConflict
          ? "bg-red-500/15 border-red-500/50 text-red-700 dark:text-red-300"
          : isDouble
            ? "bg-orange-500/10 border-orange-500/40 hover:border-orange-500"
            : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/50"
      }`}
    >
      <button
        type="button"
        onClick={onEdit}
        className="flex-1 min-w-0 text-left flex items-center gap-1.5"
        title={isDouble ? "Double shift — tap to edit" : "Tap to edit shift"}
      >
        {hasConflict && <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />}
        <span className="truncate font-medium">{formatShiftCellText(shift)}</span>
        {isDouble && !hasConflict && (
          <span className="shrink-0 text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-orange-500/20 text-orange-600 dark:text-orange-300">
            2x
          </span>
        )}
      </button>

      <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100">
        {!isFirst && (
          <button
            type="button"
            onClick={onMoveUp}
            className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800"
            title="Move up"
          >
            <ArrowUp className="w-3 h-3" />
          </button>
        )}
        {!isLast && (
          <button
            type="button"
            onClick={onMoveDown}
            className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800"
            title="Move down"
          >
            <ArrowDown className="w-3 h-3" />
          </button>
        )}
        <button
          type="button"
          onClick={onEdit}
          className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800"
          title="Edit"
        >
          <Pencil className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}
