import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Maximize2,
  Moon,
  Plus,
  Sun,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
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
import { getCached, setCached } from "../lib/cache";
import { ScheduleExportModal } from "./ScheduleExportModal";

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
  isTrial: boolean;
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
  const [weekStart, setWeekStart] = useState<string>(() =>
    addDaysIso(getMondayOfWeek(), 7)
  );
  const initialScheduleCache = useMemo(
    () => getCached<{ shifts: Shift[]; timeOff: TimeOffEntry[] }>(`schedule:${weekStart}`),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [shifts, setShifts] = useState<Shift[]>(() => initialScheduleCache?.shifts ?? []);
  const [timeOff, setTimeOff] = useState<TimeOffEntry[]>(
    () => initialScheduleCache?.timeOff ?? []
  );
  const [loading, setLoading] = useState(!initialScheduleCache);
  const [exportOpen, setExportOpen] = useState(false);
  const [modal, setModal] = useState<ShiftModalState | null>(null);
  const [modalError, setModalError] = useState("");
  const [saving, setSaving] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  // Schedule zoom state (allows zooming out to fit the whole 7-day week on mobile)
  const [zoom, setZoom] = useState<number>(1);
  const [fitScale, setFitScale] = useState<number>(1);
  const [tableSize, setTableSize] = useState<{ w: number; h: number }>({ w: 1380, h: 640 });
  const [panning, setPanning] = useState(false);
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const tableInnerRef = useRef<HTMLDivElement | null>(null);
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const dragPanRef = useRef<{
    startX: number;
    scrollLeft: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);

  useEffect(() => {
    const scrollEl = scrollWrapRef.current;
    const innerEl = tableInnerRef.current;
    if (!scrollEl || !innerEl) return;

    const measure = () => {
      const containerW = scrollEl.clientWidth;
      const contentW = Math.max(innerEl.scrollWidth, 1380);
      const contentH = innerEl.scrollHeight || 640;
      setTableSize({ w: contentW, h: contentH });
      const nextFit = Math.min(1, Math.max(0.25, containerW / contentW));
      setFitScale(nextFit);
      setZoom((z) => (z < nextFit ? nextFit : z));
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scrollEl);
    ro.observe(innerEl);
    return () => ro.disconnect();
  }, [loading, shifts.length, weekStart]);

  const isFitted = Math.abs(zoom - fitScale) < 0.02 && fitScale < 0.99;

  const clampZoom = useCallback(
    (z: number) => Math.min(1.5, Math.max(fitScale, Math.round(z * 100) / 100)),
    [fitScale]
  );

  // Google-Maps-style plain scrollwheel zoom on the schedule grid
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const clampZoomRef = useRef(clampZoom);
  clampZoomRef.current = clampZoom;

  useEffect(() => {
    const el = scrollWrapRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const prevZoom = zoomRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = clampZoomRef.current(prevZoom * factor);
      if (nextZoom === prevZoom) return;

      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const contentX = (el.scrollLeft + cursorX) / prevZoom;

      setZoom(nextZoom);
      requestAnimationFrame(() => {
        el.scrollLeft = Math.max(0, contentX * nextZoom - cursorX);
      });
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [loading]);

  const handleScheduleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = scrollWrapRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;
    dragPanRef.current = {
      startX: e.clientX,
      scrollLeft: el.scrollLeft,
      moved: false,
    };
  };

  const handleScheduleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const d = dragPanRef.current;
    const el = scrollWrapRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) > 5) {
      d.moved = true;
      setPanning(true);
    }
    if (d.moved) {
      el.scrollLeft = d.scrollLeft - dx;
    }
  };

  const stopSchedulePan = () => {
    if (dragPanRef.current?.moved) {
      suppressClickRef.current = true;
      requestAnimationFrame(() => {
        suppressClickRef.current = false;
      });
    }
    dragPanRef.current = null;
    setPanning(false);
  };

  const handleScheduleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = { startDist: Math.hypot(dx, dy), startZoom: zoom };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current && pinchRef.current.startDist > 0) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const next = clampZoom(pinchRef.current.startZoom * (dist / pinchRef.current.startDist));
      setZoom(next);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  };

  const loadSchedule = useCallback(
    async (silent = false) => {
      if (!silent) {
        const cached = getCached<{ shifts: Shift[]; timeOff: TimeOffEntry[] }>(
          `schedule:${weekStart}`
        );
        if (cached) {
          setShifts(cached.shifts);
          setTimeOff(cached.timeOff);
          setLoading(false);
        } else {
          setLoading(true);
        }
      }
      try {
        const res = await api.getSchedule(weekStart);
        setShifts(res.shifts);
        setTimeOff(res.timeOff);
        setCached(`schedule:${weekStart}`, { shifts: res.shifts, timeOff: res.timeOff });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [weekStart]
  );

  // Keep cache fresh whenever local mutations update shifts
  useEffect(() => {
    if (!loading) {
      setCached(`schedule:${weekStart}`, { shifts, timeOff });
    }
  }, [weekStart, shifts, timeOff, loading]);

  useEffect(() => {
    loadSchedule(false);
  }, [loadSchedule]);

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

  // Row counts: at least 5 per section (matching template.jpg), plus 1 open slot if any column fills all 5
  const morningRowCount = useMemo(() => {
    let maxLen = 0;
    for (let d = 0; d < 7; d++) {
      maxLen = Math.max(maxLen, (shiftsByDaySection.get(`${d}:morning`) ?? []).length);
    }
    return Math.max(5, maxLen + 1);
  }, [shiftsByDaySection]);

  const eveningRowCount = useMemo(() => {
    let maxLen = 0;
    for (let d = 0; d < 7; d++) {
      maxLen = Math.max(maxLen, (shiftsByDaySection.get(`${d}:evening`) ?? []).length);
    }
    return Math.max(5, maxLen + 1);
  }, [shiftsByDaySection]);

  // Track double shifts per employee per day (for orange 2x tag)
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

  const openCreateModal = (dayIndex: number, section: ShiftSection) => {
    const defaultPresets =
      section === "morning" ? settings.timePresets.morning : settings.timePresets.evening;
    setModalError("");
    setModal({
      mode: "create",
      dayIndex,
      section,
      isCustomPerson: false,
      isTrial: false,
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
    const isTrial = !shift.employee_id && shift.custom_label.trim().toLowerCase() === "trial";
    setModalError("");
    setModal({
      mode: "edit",
      shiftId: shift.id,
      dayIndex: shift.day_index,
      section: shift.section,
      isCustomPerson: !shift.employee_id && !isTrial,
      isTrial,
      employeeId: shift.employee_id,
      customLabel: shift.custom_label,
      roleCode: isTrial ? "" : shift.role_code,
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

    if (!modal.isCustomPerson && !modal.isTrial && !modal.employeeId) {
      setModalError("Please select an employee (or switch to Custom).");
      return;
    }
    if (modal.isCustomPerson && !modal.customLabel.trim()) {
      setModalError("Enter a custom label.");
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
        employee_id: modal.isCustomPerson || modal.isTrial ? null : modal.employeeId,
        custom_label: modal.isTrial
          ? "Trial"
          : modal.isCustomPerson
            ? modal.customLabel.trim()
            : "",
        role_code: modal.isTrial ? "" : modal.roleCode,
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
    if (index < 0 || targetIdx < 0 || targetIdx >= list.length) return;
    [list[index], list[targetIdx]] = [list[targetIdx], list[index]];
    const orderedIds = list.map((s) => s.id);
    const orderLookup = new Map(orderedIds.map((id, i) => [id, i]));
    setShifts((prev) =>
      prev.map((s) => (orderLookup.has(s.id) ? { ...s, slot_order: orderLookup.get(s.id)! } : s))
    );
    await api.reorderShifts(weekStart, dayIndex, section, orderedIds);
  };

  const handleMoveShiftInModal = async (direction: -1 | 1) => {
    if (!modal || modal.mode !== "edit" || !modal.shiftId) return;
    const list = shiftsByDaySection.get(`${modal.dayIndex}:${modal.section}`) ?? [];
    const index = list.findIndex((s) => s.id === modal.shiftId);
    if (index === -1) return;
    await handleMoveShift(modal.dayIndex, modal.section, index, direction);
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
      await loadSchedule(true);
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

  const modalAlreadyScheduledIds = useMemo(() => {
    if (!modal) return new Set<number>();
    const list = shiftsByDaySection.get(`${modal.dayIndex}:${modal.section}`) ?? [];
    return new Set(
      list
        .filter((s) => s.id !== modal.shiftId && s.employee_id !== null)
        .map((s) => s.employee_id!)
    );
  }, [modal, shiftsByDaySection]);

  const modalShiftPosition = useMemo(() => {
    if (!modal || modal.mode !== "edit" || !modal.shiftId) return null;
    const list = shiftsByDaySection.get(`${modal.dayIndex}:${modal.section}`) ?? [];
    const idx = list.findIndex((s) => s.id === modal.shiftId);
    if (idx === -1) return null;
    return { index: idx, total: list.length };
  }, [modal, shiftsByDaySection]);

  const modalPreviewText = useMemo(() => {
    if (!modal) return "";
    const empName = modal.isTrial
      ? "Trial"
      : modal.isCustomPerson
        ? modal.customLabel.trim() || "Custom"
        : employees.find((e) => e.id === modal.employeeId)?.name ?? "Name";
    const time = modal.customTimeMode
      ? `${modal.customStart.trim()}-${modal.isClosing ? "C" : modal.customEnd.trim()}`
      : modal.timeStr;
    const role = modal.isTrial ? "" : modal.roleCode;
    return role ? `${empName} (${role}) ${time}` : `${empName} ${time}`;
  }, [modal, employees]);

  return (
    <div className="space-y-3.5">
      {/* Top Toolbar */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5">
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

          <div className="px-3 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 text-center min-w-[132px]">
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
            onClick={() => setWeekStart(addDaysIso(getMondayOfWeek(), 7))}
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
          >
            <CalendarDays className="w-3.5 h-3.5" />
            Next Week
          </button>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleCopyPreviousWeek}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
            <span className="hidden xs:inline">Copy Last Week</span>
            <span className="xs:hidden">Copy Previous</span>
          </button>

          {shifts.length > 0 && (
            <button
              type="button"
              onClick={handleClearWeek}
              disabled={saving}
              className="p-2 rounded-xl text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20 transition-colors"
              title="Clear week"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export JPG
          </button>
        </div>
      </div>

      {/* Info banner */}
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

      {/* Unified Interactive Live Schedule Sheet */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden shadow-sm">
        {/* Sheet Header + Zoom Controls */}
        <div className="px-3 sm:px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold tracking-tight">
              {formatWeekTitle(weekStart)}
            </h2>
            <span className="hidden sm:inline text-xs text-zinc-500 dark:text-zinc-400">
              Tap any box to add or edit
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {fitScale < 0.99 && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700">
                <button
                  type="button"
                  onClick={() => setZoom((z) => clampZoom(z - 0.15))}
                  disabled={zoom <= fitScale + 0.01}
                  className="p-1.5 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35 transition-colors"
                  aria-label="Zoom out schedule"
                  title="Zoom out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setZoom(isFitted ? 1 : fitScale)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                    isFitted
                      ? "bg-amber-500 text-zinc-950"
                      : "hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200"
                  }`}
                  title={isFitted ? "Reset to 100%" : "Fit whole week on screen"}
                >
                  <Maximize2 className="w-3 h-3" />
                  {isFitted ? "100%" : "Fit Week"}
                </button>

                <button
                  type="button"
                  onClick={() => setZoom((z) => clampZoom(z + 0.15))}
                  disabled={zoom >= 1.49}
                  className="p-1.5 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35 transition-colors"
                  aria-label="Zoom in schedule"
                  title="Zoom in"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <span className="hidden sm:inline text-xs text-zinc-500 pl-1">
              {shifts.length} shift{shifts.length === 1 ? "" : "s"}
            </span>
          </div>
        </div>

        {loading ? (
          <div className="p-6">
            <div className="h-[460px] rounded-xl bg-zinc-100 dark:bg-zinc-800/50 animate-pulse" />
          </div>
        ) : (
          <div
            ref={scrollWrapRef}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onMouseDown={handleScheduleMouseDown}
            onMouseMove={handleScheduleMouseMove}
            onMouseUp={stopSchedulePan}
            onMouseLeave={stopSchedulePan}
            onClickCapture={handleScheduleClickCapture}
            style={{ touchAction: "pan-x pan-y" }}
            className={`no-scrollbar overflow-x-auto overscroll-x-contain ${
              panning ? "cursor-grabbing select-none" : ""
            }`}
          >
            <div
              style={
                zoom < 0.999 || zoom > 1.001
                  ? {
                      width: `${Math.ceil(tableSize.w * zoom)}px`,
                      height: `${Math.ceil(tableSize.h * zoom)}px`,
                      overflow: "hidden",
                    }
                  : undefined
              }
            >
              <div
                ref={tableInnerRef}
                style={
                  zoom < 0.999 || zoom > 1.001
                    ? {
                        width: `${tableSize.w}px`,
                        transform: `scale(${zoom})`,
                        transformOrigin: "top left",
                      }
                    : undefined
                }
              >
                <table className="w-full min-w-[1380px] 2xl:min-w-full border-collapse table-fixed">
              <thead>
                {/* Date Numbers Row */}
                <tr className="bg-zinc-50/80 dark:bg-zinc-950/60">
                  {weekDates.map((day) => {
                    const dayOffList = timeOffByDate.get(day.iso) ?? [];
                    return (
                      <th
                        key={day.iso}
                        className="px-2 pt-2.5 pb-1 text-center font-bold text-sm border-r last:border-r-0 border-zinc-200/70 dark:border-zinc-800/70"
                      >
                        <div className="flex items-center justify-center gap-1.5">
                          <span>{day.dayNum}</span>
                          {dayOffList.length > 0 && (
                            <span
                              title={`Booked off: ${dayOffList.map((t) => t.employee_name).join(", ")}`}
                              className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400"
                            >
                              {dayOffList.length} off
                            </span>
                          )}
                        </div>
                      </th>
                    );
                  })}
                </tr>

                {/* Day Names Row */}
                <tr className="bg-zinc-200/75 dark:bg-zinc-800/85 border-b border-zinc-300 dark:border-zinc-700">
                  {weekDates.map((day) => {
                    const dayOffList = timeOffByDate.get(day.iso) ?? [];
                    return (
                      <th
                        key={day.iso}
                        className="px-2 py-2 text-center border-r last:border-r-0 border-zinc-300/70 dark:border-zinc-700/70"
                      >
                        <div className="text-xs sm:text-sm font-bold text-zinc-900 dark:text-zinc-100">
                          {day.dayName}
                        </div>
                        {dayOffList.length > 0 && (
                          <div className="text-[10px] font-medium text-red-600 dark:text-red-400 truncate mt-0.5">
                            Off: {dayOffList.map((t) => t.employee_name).join(", ")}
                          </div>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                {/* Morning Label Bar */}
                <tr className="bg-amber-500/[0.06] border-b border-zinc-200 dark:border-zinc-800">
                  <td colSpan={7} className="px-3 py-1">
                    <span className="sticky left-3 text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
                      <Sun className="w-3 h-3" />
                      Morning
                    </span>
                  </td>
                </tr>

                {/* Morning Clickable Grid Rows */}
                {Array.from({ length: morningRowCount }).map((_, rowIdx) => (
                  <tr
                    key={`m-${rowIdx}`}
                    className="border-b border-zinc-200/80 dark:border-zinc-800/80"
                  >
                    {weekDates.map((day) => {
                      const colShifts = shiftsByDaySection.get(`${day.dayIndex}:morning`) ?? [];
                      const shift = colShifts[rowIdx];
                      const isNextAddSlot = !shift && rowIdx === colShifts.length;
                      const hasConflict =
                        shift &&
                        shift.employee_id !== null &&
                        bookedOffMap.has(`${shift.employee_id}:${day.iso}`);
                      const isDouble =
                        shift &&
                        shift.employee_id !== null &&
                        (employeeDayShifts.get(`${day.dayIndex}:${shift.employee_id}`)?.length ??
                          0) >= 2;

                      return (
                        <td
                          key={day.iso}
                          className="p-0 border-r last:border-r-0 border-zinc-200/80 dark:border-zinc-800/80 align-middle"
                        >
                          {shift ? (
                            <div
                              className={`group w-full h-11 flex items-center transition-colors ${
                                hasConflict
                                  ? "bg-red-500/15 text-red-600 dark:text-red-300"
                                  : "hover:bg-amber-500/10 text-zinc-900 dark:text-zinc-100"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => openEditModal(shift)}
                                className="flex-1 min-w-0 h-full pl-2 pr-1 flex items-center justify-center gap-1 text-center text-[12px] font-medium active:bg-amber-500/20"
                                title="Tap to edit shift"
                              >
                                {hasConflict && (
                                  <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                                )}
                                <span className="truncate">{formatShiftCellText(shift)}</span>
                                {isDouble && !hasConflict && (
                                  <span className="shrink-0 text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-orange-500/20 text-orange-600 dark:text-orange-400">
                                    2x
                                  </span>
                                )}
                              </button>
                              {colShifts.length > 1 && (
                                <div className="flex flex-col shrink-0 pr-1 text-zinc-400 dark:text-zinc-500">
                                  <button
                                    type="button"
                                    disabled={rowIdx === 0}
                                    onClick={() =>
                                      handleMoveShift(day.dayIndex, "morning", rowIdx, -1)
                                    }
                                    className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-20 disabled:pointer-events-none"
                                    aria-label="Move shift up"
                                    title="Move up"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={rowIdx === colShifts.length - 1}
                                    onClick={() =>
                                      handleMoveShift(day.dayIndex, "morning", rowIdx, 1)
                                    }
                                    className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-20 disabled:pointer-events-none"
                                    aria-label="Move shift down"
                                    title="Move down"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openCreateModal(day.dayIndex, "morning")}
                              className="group w-full h-11 px-2 flex items-center justify-center transition-colors hover:bg-amber-500/10 active:bg-amber-500/20"
                              aria-label={`Add morning shift for ${day.dayName}`}
                            >
                              <Plus
                                className={`w-3.5 h-3.5 transition-opacity ${
                                  isNextAddSlot
                                    ? "text-zinc-400/70 dark:text-zinc-600 group-hover:text-amber-500"
                                    : "opacity-0 group-hover:opacity-100 text-amber-500"
                                }`}
                              />
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}

                {/* Evening Divider Band */}
                <tr className="bg-indigo-500/[0.07] border-y border-zinc-300/80 dark:border-zinc-700/80">
                  <td colSpan={7} className="px-3 py-1.5">
                    <span className="sticky left-3 text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1">
                      <Moon className="w-3 h-3" />
                      Evening
                    </span>
                  </td>
                </tr>

                {/* Evening Clickable Grid Rows */}
                {Array.from({ length: eveningRowCount }).map((_, rowIdx) => (
                  <tr
                    key={`e-${rowIdx}`}
                    className="border-b border-zinc-200/80 dark:border-zinc-800/80"
                  >
                    {weekDates.map((day) => {
                      const colShifts = shiftsByDaySection.get(`${day.dayIndex}:evening`) ?? [];
                      const shift = colShifts[rowIdx];
                      const isNextAddSlot = !shift && rowIdx === colShifts.length;
                      const hasConflict =
                        shift &&
                        shift.employee_id !== null &&
                        bookedOffMap.has(`${shift.employee_id}:${day.iso}`);
                      const isDouble =
                        shift &&
                        shift.employee_id !== null &&
                        (employeeDayShifts.get(`${day.dayIndex}:${shift.employee_id}`)?.length ??
                          0) >= 2;

                      return (
                        <td
                          key={day.iso}
                          className="p-0 border-r last:border-r-0 border-zinc-200/80 dark:border-zinc-800/80 align-middle"
                        >
                          {shift ? (
                            <div
                              className={`group w-full h-11 flex items-center transition-colors ${
                                hasConflict
                                  ? "bg-red-500/15 text-red-600 dark:text-red-300"
                                  : "hover:bg-indigo-500/10 text-zinc-900 dark:text-zinc-100"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => openEditModal(shift)}
                                className="flex-1 min-w-0 h-full pl-2 pr-1 flex items-center justify-center gap-1 text-center text-[12px] font-medium active:bg-indigo-500/20"
                                title="Tap to edit shift"
                              >
                                {hasConflict && (
                                  <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                                )}
                                <span className="truncate">{formatShiftCellText(shift)}</span>
                                {isDouble && !hasConflict && (
                                  <span className="shrink-0 text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-orange-500/20 text-orange-600 dark:text-orange-400">
                                    2x
                                  </span>
                                )}
                              </button>
                              {colShifts.length > 1 && (
                                <div className="flex flex-col shrink-0 pr-1 text-zinc-400 dark:text-zinc-500">
                                  <button
                                    type="button"
                                    disabled={rowIdx === 0}
                                    onClick={() =>
                                      handleMoveShift(day.dayIndex, "evening", rowIdx, -1)
                                    }
                                    className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-20 disabled:pointer-events-none"
                                    aria-label="Move shift up"
                                    title="Move up"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={rowIdx === colShifts.length - 1}
                                    onClick={() =>
                                      handleMoveShift(day.dayIndex, "evening", rowIdx, 1)
                                    }
                                    className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-20 disabled:pointer-events-none"
                                    aria-label="Move shift down"
                                    title="Move down"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openCreateModal(day.dayIndex, "evening")}
                              className="group w-full h-11 px-2 flex items-center justify-center transition-colors hover:bg-indigo-500/10 active:bg-indigo-500/20"
                              aria-label={`Add evening shift for ${day.dayName}`}
                            >
                              <Plus
                                className={`w-3.5 h-3.5 transition-opacity ${
                                  isNextAddSlot
                                    ? "text-zinc-400/70 dark:text-zinc-600 group-hover:text-indigo-400"
                                    : "opacity-0 group-hover:opacity-100 text-indigo-400"
                                }`}
                              />
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}

                {/* Daily Duties Banner Row (styled natively to match dark/light UI) */}
                {settings.sheetConfig.bannerText && (
                  <tr className="bg-amber-400/20 dark:bg-amber-500/15 border-t border-amber-500/30">
                    <td
                      colSpan={7}
                      className="py-2 px-3 text-center text-xs font-bold text-amber-800 dark:text-amber-300"
                    >
                      {settings.sheetConfig.bannerText}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
              </div>
            </div>
          </div>
        )}

        {/* Footer Legend & Notice Strip */}
        <div className="px-4 py-3 bg-zinc-50/70 dark:bg-zinc-950/50 border-t border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-zinc-600 dark:text-zinc-400">
            {settings.roles.map((r) => (
              <span key={r.code}>
                <strong className="text-zinc-900 dark:text-zinc-200">{r.code}</strong> - {r.label}
              </span>
            ))}
          </div>
          <div className="text-red-600 dark:text-red-400 font-medium text-[11px] sm:text-right">
            {settings.sheetConfig.noticeLine2}
          </div>
        </div>
      </div>

      {/* Exact 1:1 Template.jpg Export Modal */}
      {exportOpen && (
        <ScheduleExportModal
          weekStart={weekStart}
          shifts={shifts}
          roles={settings.roles}
          sheetConfig={settings.sheetConfig}
          onClose={() => setExportOpen(false)}
        />
      )}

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
            <div className="flex items-center justify-between gap-2">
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

              <div className="flex items-center gap-1">
                {modalShiftPosition && modalShiftPosition.total > 1 && (
                  <>
                    <button
                      type="button"
                      disabled={modalShiftPosition.index === 0}
                      onClick={() => handleMoveShiftInModal(-1)}
                      className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35"
                      title="Move shift up"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={modalShiftPosition.index === modalShiftPosition.total - 1}
                      onClick={() => handleMoveShiftInModal(1)}
                      className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35"
                      title="Move shift down"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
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
                            isTrial: false,
                            roleCode: !m.isCustomPerson ? "" : settings.roles[0]?.code ?? "S",
                          }
                        : null
                    )
                  }
                  className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline"
                >
                  {modal.isCustomPerson ? "Pick from staff list" : "Custom"}
                </button>
              </div>

              {modal.isCustomPerson ? (
                <input
                  type="text"
                  value={modal.customLabel}
                  onChange={(e) =>
                    setModal((m) => (m ? { ...m, customLabel: e.target.value } : null))
                  }
                  placeholder="Enter custom label"
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                  {employees.map((emp) => {
                    const bookedOff = bookedOffMap.get(`${emp.id}:${modalDateIso}`);
                    const selected = !modal.isTrial && modal.employeeId === emp.id;
                    const alreadyOn = modalAlreadyScheduledIds.has(emp.id);
                    return (
                      <button
                        key={emp.id}
                        type="button"
                        disabled={Boolean(bookedOff)}
                        onClick={() =>
                          setModal((m) =>
                            m
                              ? {
                                  ...m,
                                  isTrial: false,
                                  employeeId: emp.id,
                                  roleCode: m.roleCode || settings.roles[0]?.code || "S",
                                }
                              : null
                          )
                        }
                        title={
                          bookedOff
                            ? `Booked off${bookedOff.note ? `: ${bookedOff.note}` : ""}`
                            : alreadyOn
                              ? "Already scheduled in this section"
                              : emp.name
                        }
                        className={`px-2.5 py-2 rounded-xl text-xs font-medium text-left transition-all border ${
                          bookedOff
                            ? "bg-red-500/5 border-red-500/20 text-zinc-400 dark:text-zinc-600 cursor-not-allowed line-through"
                            : selected
                              ? "bg-amber-500 border-amber-500 text-zinc-950 font-semibold shadow-sm"
                              : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                        }`}
                      >
                        <div className="truncate">{emp.name}</div>
                        {bookedOff && (
                          <div className="text-[10px] text-red-500 no-underline">Booked off</div>
                        )}
                        {!bookedOff && alreadyOn && (
                          <div
                            className={`text-[10px] ${
                              selected ? "text-zinc-900" : "text-amber-500"
                            }`}
                          >
                            On shift
                          </div>
                        )}
                      </button>
                    );
                  })}

                  {/* Trial option at the end of the employees list */}
                  <button
                    type="button"
                    onClick={() =>
                      setModal((m) =>
                        m
                          ? {
                              ...m,
                              isTrial: true,
                              employeeId: null,
                              roleCode: "",
                            }
                          : null
                      )
                    }
                    className={`px-2.5 py-2 rounded-xl text-xs font-medium text-left transition-all border ${
                      modal.isTrial
                        ? "bg-amber-500 border-amber-500 text-zinc-950 font-semibold shadow-sm"
                        : "bg-zinc-50 dark:bg-zinc-950 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-amber-500/60"
                    }`}
                  >
                    <div className="truncate">Trial</div>
                  </button>
                </div>
              )}
            </div>

            {/* Step 2: Role (disabled when Trial is selected) */}
            <div className={`space-y-2 ${modal.isTrial ? "opacity-45" : ""}`}>
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  2. Role
                </label>
                {modal.isTrial && (
                  <span className="text-[11px] text-zinc-500">Not used for Trial</span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {settings.roles.map((r) => {
                  const selected = !modal.isTrial && modal.roleCode === r.code;
                  return (
                    <button
                      key={r.code}
                      type="button"
                      disabled={modal.isTrial}
                      onClick={() => setModal((m) => (m ? { ...m, roleCode: r.code } : null))}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors disabled:cursor-not-allowed ${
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
                  disabled={modal.isTrial}
                  onClick={() => setModal((m) => (m ? { ...m, roleCode: "" } : null))}
                  className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors disabled:cursor-not-allowed ${
                    !modal.isTrial && modal.roleCode === ""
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
