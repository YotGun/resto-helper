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
import { getCached, setCached } from "../lib/cache";
import { useBackLayer } from "../lib/backNav";
import { ScheduleExportModal } from "./ScheduleExportModal";

interface SchedulePageProps {
  employees: Employee[];
  settings: AppSettings;
  syncTick?: number;
}

function parsePresetTimeMinutes(part: string, section: ShiftSection, isEnd: boolean): number {
  const cleaned = part.trim().toUpperCase();
  if (isEnd && cleaned === "C") return 24 * 60 + 999;
  const match = cleaned.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!match) return Number.MAX_SAFE_INTEGER;
  const h = Number(match[1]);
  const m = match[2] ? Number(match[2]) : 0;

  if (section === "morning") {
    if (!isEnd) {
      // Morning start: 7-11 AM, 12 PM, 1-6 PM
      const hour24 = h >= 7 && h <= 12 ? h : h + 12;
      return hour24 * 60 + m;
    }
    // Morning end: 12 PM or 1-11 PM
    const hour24 = h === 12 ? 12 : h + 12;
    return hour24 * 60 + m;
  }

  // Evening section
  if (!isEnd) {
    const hour24 = h === 12 ? 12 : h + 12;
    return hour24 * 60 + m;
  }
  // Evening end: 1-11 PM, 12 = midnight (24:00)
  const hour24 = h === 12 ? 24 : h + 12;
  return hour24 * 60 + m;
}

// Closing ("C") ends at 10 PM, except Friday/Saturday (day_index 4/5) which close at midnight
function closingMinutes(dayIndex: number): number {
  return dayIndex === 4 || dayIndex === 5 ? 24 * 60 : 22 * 60;
}

/** Shift length in minutes, or null if the time string can't be parsed. */
function shiftDurationMinutes(shift: Shift): number | null {
  const [rawStart = "", rawEnd = ""] = shift.time_str.split("-").map((p) => p.trim());
  if (!rawStart || !rawEnd) return null;
  const start = parsePresetTimeMinutes(rawStart, shift.section, false);
  const end =
    rawEnd.toUpperCase() === "C"
      ? closingMinutes(shift.day_index)
      : parsePresetTimeMinutes(rawEnd, shift.section, true);
  if (start === Number.MAX_SAFE_INTEGER || end === Number.MAX_SAFE_INTEGER) return null;
  if (end <= start) return null;
  return end - start;
}

type RoleGroup = "server" | "busser" | "other";

const ROLE_GROUP_META: Array<{ key: RoleGroup; title: string }> = [
  { key: "server", title: "Servers" },
  { key: "busser", title: "Bussers" },
  { key: "other", title: "Others" },
];

function roleGroupOf(roleCode: string): RoleGroup {
  const code = roleCode.trim().toUpperCase();
  if (code === "S" || code === "TS") return "server";
  if (code === "B") return "busser";
  return "other";
}

interface EmployeeWeekSummary {
  employeeId: number;
  name: string;
  shifts: number;
  minutes: number;
  unparsed: number;
}

function formatHours(minutes: number): string {
  const h = minutes / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
}

function groupTimePresetsByStart(
  presets: string[],
  section: ShiftSection
): Array<{ startLabel: string; startMins: number; items: string[] }> {
  const map = new Map<
    string,
    { startLabel: string; startMins: number; items: Array<{ preset: string; endMins: number }> }
  >();

  for (const preset of presets) {
    const [rawStart = preset, rawEnd = ""] = preset.split("-");
    const startLabel = rawStart.trim();
    const startMins = parsePresetTimeMinutes(startLabel, section, false);
    const endMins = parsePresetTimeMinutes(rawEnd, section, true);
    let group = map.get(startLabel);
    if (!group) {
      group = { startLabel, startMins, items: [] };
      map.set(startLabel, group);
    }
    group.items.push({ preset, endMins });
  }

  return Array.from(map.values())
    .sort((a, b) => a.startMins - b.startMins)
    .map((g) => ({
      startLabel: g.startLabel,
      startMins: g.startMins,
      items: g.items.sort((a, b) => a.endMins - b.endMins).map((x) => x.preset),
    }));
}

type ShiftEditField = "name" | "role" | "time";

interface ShiftModalState {
  mode: "create" | "edit";
  field: ShiftEditField;
  shiftId?: number;
  dayIndex: number;
  section: ShiftSection;
  isCustomPerson: boolean;
  isTrial: boolean;
  employeeId: number | null;
  customLabel: string;
  roleCode: string;
  /** Role step done (roleCode "" can mean an explicit "None") */
  roleChosen: boolean;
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

  useBackLayer(Boolean(modal), () => setModal(null));
  useBackLayer(exportOpen, () => setExportOpen(false));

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

  // Weekly shift counts / hours per employee, grouped by the role of each shift
  const weekSummary = useMemo(() => {
    const groups = new Map<RoleGroup, Map<number, EmployeeWeekSummary>>(
      ROLE_GROUP_META.map((g) => [g.key, new Map()])
    );
    const nameLookup = new Map(employees.map((e) => [e.id, e.name]));
    for (const s of shifts) {
      if (s.employee_id === null) continue;
      const group = groups.get(roleGroupOf(s.role_code))!;
      let entry = group.get(s.employee_id);
      if (!entry) {
        entry = {
          employeeId: s.employee_id,
          name: s.employee_name || nameLookup.get(s.employee_id) || "Unknown",
          shifts: 0,
          minutes: 0,
          unparsed: 0,
        };
        group.set(s.employee_id, entry);
      }
      entry.shifts += 1;
      const mins = shiftDurationMinutes(s);
      if (mins === null) entry.unparsed += 1;
      else entry.minutes += mins;
    }
    return ROLE_GROUP_META.map((g) => {
      const rows = Array.from(groups.get(g.key)!.values()).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
      );
      return {
        ...g,
        rows,
        totalShifts: rows.reduce((n, r) => n + r.shifts, 0),
        totalMinutes: rows.reduce((n, r) => n + r.minutes, 0),
      };
    }).filter((g) => g.key !== "other" || g.rows.length > 0);
  }, [shifts, employees]);

  // Highlight all of one person's shifts: hover (desktop) or tap a name in the summary (pinned)
  const [hoverEmployeeId, setHoverEmployeeId] = useState<number | null>(null);
  const [pinnedEmployeeId, setPinnedEmployeeId] = useState<number | null>(null);
  const highlightEmployeeId = hoverEmployeeId ?? pinnedEmployeeId;
  const scheduleCardRef = useRef<HTMLDivElement | null>(null);

  const togglePinnedEmployee = (id: number) => {
    const next = pinnedEmployeeId === id ? null : id;
    setPinnedEmployeeId(next);
    if (next !== null) {
      const card = scheduleCardRef.current;
      if (card && card.getBoundingClientRect().top < 0) {
        card.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  };

  const openCreateModal = (dayIndex: number, section: ShiftSection) => {
    setModalError("");
    setModal({
      mode: "create",
      field: "name",
      dayIndex,
      section,
      isCustomPerson: false,
      isTrial: false,
      employeeId: null,
      customLabel: "",
      roleCode: "",
      roleChosen: false,
      timeStr: "",
      customTimeMode: false,
      customStart: "",
      customEnd: "",
      isClosing: false,
    });
  };

  // Create flow: which step still needs an answer (Name → Role → Time), or null when complete
  const firstUnfilledField = (s: ShiftModalState): ShiftEditField | null => {
    const nameDone =
      s.isTrial || (s.isCustomPerson ? s.customLabel.trim() !== "" : s.employeeId !== null);
    if (!nameDone) return "name";
    if (!s.roleChosen && !s.isTrial) return "role";
    const timeDone = s.customTimeMode
      ? s.customStart.trim() !== "" && (s.isClosing || s.customEnd.trim() !== "")
      : s.timeStr.trim() !== "";
    if (!timeDone) return "time";
    return null;
  };

  const advanceCreate = (next: ShiftModalState) => {
    const field = firstUnfilledField(next);
    if (field === null) {
      commitShift(next);
      return;
    }
    if (field === next.field) {
      setModalError(
        field === "name"
          ? "Enter a custom label."
          : field === "time"
            ? "Enter a start and end time."
            : "Pick a role."
      );
      setModal(next);
      return;
    }
    setModalError("");
    setModal({ ...next, field });
  };

  const openEditField = (shift: Shift, field: ShiftEditField) => {
    const presets =
      shift.section === "morning" ? settings.timePresets.morning : settings.timePresets.evening;
    const inPresets = presets.includes(shift.time_str);
    const [startPart = "", endPart = ""] = shift.time_str.split("-").map((p) => p.trim());
    const isTrial = !shift.employee_id && shift.custom_label.trim().toLowerCase() === "trial";
    setModalError("");
    setModal({
      mode: "edit",
      field,
      shiftId: shift.id,
      dayIndex: shift.day_index,
      section: shift.section,
      isCustomPerson: !shift.employee_id && !isTrial,
      isTrial,
      employeeId: shift.employee_id,
      customLabel: shift.custom_label,
      roleCode: isTrial ? "" : shift.role_code,
      roleChosen: true,
      timeStr: shift.time_str,
      customTimeMode: field === "time" && !inPresets,
      customStart: startPart || "11:00",
      customEnd: endPart === "C" ? "9:00" : endPart || "4:00",
      isClosing: endPart.toUpperCase() === "C",
    });
  };

  const commitShift = async (state: ShiftModalState) => {
    setModalError("");

    const finalTime = state.customTimeMode
      ? `${state.customStart.trim()}-${state.isClosing ? "C" : state.customEnd.trim()}`
      : state.timeStr.trim();

    if (!state.isCustomPerson && !state.isTrial && !state.employeeId) {
      setModalError("Please select an employee (or switch to Custom).");
      return;
    }
    if (state.isCustomPerson && !state.customLabel.trim()) {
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
        day_index: state.dayIndex,
        section: state.section,
        employee_id: state.isCustomPerson || state.isTrial ? null : state.employeeId,
        custom_label: state.isTrial
          ? "Trial"
          : state.isCustomPerson
            ? state.customLabel.trim()
            : "",
        role_code: state.isTrial ? "" : state.roleCode,
        time_str: finalTime,
      };
      if (state.mode === "create") {
        const res = await api.createShift(weekStart, payload);
        setShifts((prev) => [...prev, res.shift]);
      } else if (state.shiftId) {
        const res = await api.updateShift(state.shiftId, payload);
        setShifts((prev) => prev.map((s) => (s.id === res.shift.id ? res.shift : s)));
      }
      setModal(null);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : "Could not save shift.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveShift = async () => {
    if (!modal) return;
    if (modal.mode === "create") advanceCreate(modal);
    else await commitShift(modal);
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

  const modalTimeRows = useMemo(() => {
    if (!modal) return [];
    return groupTimePresetsByStart(modalSectionPresets, modal.section);
  }, [modal, modalSectionPresets]);

  const modalTimeMaxCols = useMemo(
    () => Math.min(4, Math.max(2, ...modalTimeRows.map((r) => r.items.length))),
    [modalTimeRows]
  );

  const modalAlreadyScheduledIds = useMemo(() => {
    if (!modal) return new Set<number>();
    const list = shiftsByDaySection.get(`${modal.dayIndex}:${modal.section}`) ?? [];
    return new Set(
      list
        .filter((s) => s.id !== modal.shiftId && s.employee_id !== null)
        .map((s) => s.employee_id!)
    );
  }, [modal, shiftsByDaySection]);

  const renderShiftCell = (
    day: (typeof weekDates)[number],
    section: ShiftSection,
    rowIdx: number
  ) => {
    const colShifts = shiftsByDaySection.get(`${day.dayIndex}:${section}`) ?? [];
    const shift = colShifts[rowIdx];
    const isNextAddSlot = !shift && rowIdx === colShifts.length;
    const isMorning = section === "morning";
    const partHover = isMorning
      ? "hover:bg-amber-500/20 active:bg-amber-500/30"
      : "hover:bg-indigo-500/20 active:bg-indigo-500/30";

    if (!shift) {
      return (
        <td
          key={day.iso}
          className="p-0 border-r last:border-r-0 border-zinc-200/80 dark:border-zinc-800/80 align-middle"
        >
          <button
            type="button"
            onClick={() => openCreateModal(day.dayIndex, section)}
            className={`group w-full h-11 px-2 flex items-center justify-center transition-colors ${
              isMorning
                ? "hover:bg-amber-500/10 active:bg-amber-500/20"
                : "hover:bg-indigo-500/10 active:bg-indigo-500/20"
            }`}
            aria-label={`Add ${section} shift for ${day.dayName}`}
          >
            <Plus
              className={`w-3.5 h-3.5 transition-opacity ${
                isNextAddSlot
                  ? isMorning
                    ? "text-zinc-400/70 dark:text-zinc-600 group-hover:text-amber-500"
                    : "text-zinc-400/70 dark:text-zinc-600 group-hover:text-indigo-400"
                  : isMorning
                    ? "opacity-0 group-hover:opacity-100 text-amber-500"
                    : "opacity-0 group-hover:opacity-100 text-indigo-400"
              }`}
            />
          </button>
        </td>
      );
    }

    const hasConflict =
      shift.employee_id !== null && bookedOffMap.has(`${shift.employee_id}:${day.iso}`);
    const hasOverlap =
      shift.employee_id !== null &&
      colShifts.filter((s) => s.employee_id === shift.employee_id).length >= 2;
    const isDouble =
      shift.employee_id !== null &&
      (employeeDayShifts.get(`${day.dayIndex}:${shift.employee_id}`)?.length ?? 0) >= 2;
    const personName = shift.employee_name || shift.custom_label || "Shift";
    const isTrialShift =
      !shift.employee_id && shift.custom_label.trim().toLowerCase() === "trial";
    const isHighlighted =
      highlightEmployeeId !== null && shift.employee_id === highlightEmployeeId;
    // Only dim the rest of the grid for a pinned (tapped) highlight, so plain mouse movement doesn't flicker
    const isDimmed =
      pinnedEmployeeId !== null && highlightEmployeeId === pinnedEmployeeId && !isHighlighted;

    return (
      <td
        key={day.iso}
        className="p-0 border-r last:border-r-0 border-zinc-200/80 dark:border-zinc-800/80 align-middle"
      >
        <div
          onMouseEnter={
            shift.employee_id !== null ? () => setHoverEmployeeId(shift.employee_id) : undefined
          }
          onMouseLeave={() => setHoverEmployeeId(null)}
          className={`group w-full h-11 flex items-center transition-[colors,opacity] ${
            isHighlighted ? "ring-2 ring-inset ring-amber-500 " : ""
          }${isDimmed ? "opacity-35 " : ""}${
            isHighlighted && !hasConflict && !hasOverlap
              ? "bg-amber-500/15 text-zinc-900 dark:text-zinc-100"
              : hasConflict
              ? "bg-red-500/15 text-red-600 dark:text-red-300"
              : hasOverlap
                ? "bg-orange-500/15 text-orange-700 dark:text-orange-300"
                : "text-zinc-900 dark:text-zinc-100"
          }`}
        >
          {/* 3 independently clickable parts: Name | Role | Time */}
          <div className="flex-1 min-w-0 h-full px-1 flex items-center justify-center gap-0.5 text-[12px]">
            {/* Part 1: Name */}
            <button
              type="button"
              onClick={() => openEditField(shift, "name")}
              className={`min-w-0 inline-flex items-center gap-1 px-1.5 py-1 rounded-md font-semibold transition-colors ${partHover}`}
              title={
                hasConflict
                  ? "Booked off on this day — tap to change employee"
                  : hasOverlap
                    ? `Scheduled twice in the ${section} — tap to change employee`
                    : "Tap to change employee or delete"
              }
            >
              {hasConflict ? (
                <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
              ) : hasOverlap ? (
                <AlertTriangle className="w-3.5 h-3.5 text-orange-500 shrink-0" />
              ) : null}
              <span className="truncate">{personName}</span>
              {isDouble && !hasConflict && !hasOverlap && (
                <span className="shrink-0 text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-orange-500/20 text-orange-600 dark:text-orange-400 leading-none">
                  2x
                </span>
              )}
            </button>

            {/* Part 2: Role (hidden for Trial) */}
            {!isTrialShift && (
              <button
                type="button"
                onClick={() => openEditField(shift, "role")}
                className={`shrink-0 px-1 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  shift.role_code
                    ? hasConflict || hasOverlap
                      ? "opacity-85"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                    : "text-zinc-400/50 dark:text-zinc-600 opacity-0 group-hover:opacity-100"
                } ${partHover}`}
                title="Tap to change role"
              >
                {shift.role_code ? `(${shift.role_code})` : "(+)"}
              </button>
            )}

            {/* Part 3: Time */}
            <button
              type="button"
              onClick={() => openEditField(shift, "time")}
              className={`shrink-0 px-1 py-1 rounded-md text-[11px] font-medium tabular-nums transition-colors ${
                hasConflict || hasOverlap
                  ? "opacity-90"
                  : "text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100"
              } ${partHover}`}
              title="Tap to change time"
            >
              {shift.time_str}
            </button>
          </div>

          {/* Inline Up/Down Reorder Controls */}
          {colShifts.length > 1 && (
            <div className="flex flex-col shrink-0 pr-1 text-zinc-400 dark:text-zinc-500">
              <button
                type="button"
                disabled={rowIdx === 0}
                onClick={() => handleMoveShift(day.dayIndex, section, rowIdx, -1)}
                className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-20 disabled:pointer-events-none"
                aria-label="Move shift up"
                title="Move up"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={rowIdx === colShifts.length - 1}
                onClick={() => handleMoveShift(day.dayIndex, section, rowIdx, 1)}
                className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-20 disabled:pointer-events-none"
                aria-label="Move shift down"
                title="Move down"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
      </td>
    );
  };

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
      <div
        ref={scheduleCardRef}
        className="scroll-mt-3 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden shadow-sm">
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
                  {weekDates.map((day) => (
                    <th
                      key={day.iso}
                      className="px-2 pt-2.5 pb-1 text-center font-bold text-sm border-r last:border-r-0 border-zinc-200/70 dark:border-zinc-800/70"
                    >
                      <span>{day.dayNum}</span>
                    </th>
                  ))}
                </tr>

                {/* Day Names Row */}
                <tr className="bg-zinc-200/75 dark:bg-zinc-800/85 border-b border-zinc-300 dark:border-zinc-700">
                  {weekDates.map((day) => (
                    <th
                      key={day.iso}
                      className="px-2 py-2 text-center border-r last:border-r-0 border-zinc-300/70 dark:border-zinc-700/70"
                    >
                      <div className="text-xs sm:text-sm font-bold text-zinc-900 dark:text-zinc-100">
                        {day.dayName}
                      </div>
                    </th>
                  ))}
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
                    {weekDates.map((day) => renderShiftCell(day, "morning", rowIdx))}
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
                    {weekDates.map((day) => renderShiftCell(day, "evening", rowIdx))}
                  </tr>
                ))}

              </tbody>
            </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Week Summary: shifts + hours per person, grouped by role */}
      {!loading && (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-sm">
          <div className="px-3 sm:px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
            <h2 className="text-base font-bold tracking-tight">Week Summary</h2>
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {pinnedEmployeeId !== null ? (
                <button
                  type="button"
                  onClick={() => setPinnedEmployeeId(null)}
                  className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                >
                  Clear highlight
                </button>
              ) : (
                "Tap a name to highlight their shifts"
              )}
            </span>
          </div>

          <div
            className={`grid gap-4 p-3 sm:p-4 ${
              weekSummary.length > 2 ? "md:grid-cols-3" : "md:grid-cols-2"
            }`}
          >
            {weekSummary.map((group) => (
              <div key={group.key} className="min-w-0">
                <div className="flex items-baseline justify-between gap-2 pb-1.5 mb-1 border-b border-zinc-100 dark:border-zinc-800">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                    {group.title}
                  </h3>
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    {group.totalShifts} shifts /{" "}
                    {formatHours(group.totalMinutes)}
                  </span>
                </div>

                {group.rows.length === 0 ? (
                  <p className="py-2 text-xs text-zinc-400 dark:text-zinc-500">
                    No one scheduled yet.
                  </p>
                ) : (
                  <ul className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]">
                    {group.rows.map((row) => {
                      const active = highlightEmployeeId === row.employeeId;
                      return (
                        <li key={row.employeeId} className="col-span-5 grid grid-cols-subgrid">
                          <button
                            type="button"
                            onClick={() => togglePinnedEmployee(row.employeeId)}
                            onMouseEnter={() => setHoverEmployeeId(row.employeeId)}
                            onMouseLeave={() => setHoverEmployeeId(null)}
                            className={`col-span-5 grid grid-cols-subgrid items-baseline px-2 py-1.5 rounded-lg text-sm text-left transition-colors ${
                              active
                                ? "bg-amber-500/15 ring-1 ring-inset ring-amber-500"
                                : "hover:bg-zinc-100 dark:hover:bg-zinc-800"
                            }`}
                          >
                            <span className="min-w-0 truncate pr-2 font-medium">{row.name}</span>
                              <span className="text-right text-xs tabular-nums font-semibold text-zinc-900 dark:text-zinc-100">
                                {row.shifts}
                              </span>
                              <span className="pl-1 text-xs text-zinc-500 dark:text-zinc-400">shifts</span>
                              <span className="px-1 text-xs text-zinc-500 dark:text-zinc-400">/</span>
                              <span className="text-right text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                                {formatHours(row.minutes)}
                                {row.unparsed > 0 && (
                                  <span
                                    className="text-orange-500"
                                    title={`${row.unparsed} shift time(s) couldn't be read, not counted in hours`}
                                  >
                                    +?
                                  </span>
                                )}
                              </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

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

      {/* Focused Name / Role / Time Picker Sheet */}
      {modal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModal(null)}
        >
          <div
            className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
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
                  {weekDates[modal.dayIndex]?.dayName},{" "}
                  {weekDates[modal.dayIndex]?.monthShort} {weekDates[modal.dayIndex]?.dayNum} •{" "}
                  {modal.section === "morning" ? "Morning" : "Evening"}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setModal(null)}
                className="p-1.5 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* When creating a new shift: full-width step tabs (Employee → Role → Time) */}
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
                      value: modal.isTrial
                        ? "—"
                        : modal.roleChosen
                          ? modal.roleCode || "None"
                          : "",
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
                        {tab.value || "—"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* FIELD 1: EMPLOYEE / NAME */}
            {modal.field === "name" && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-end">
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
                  <div className="space-y-3">
                    <input
                      type="text"
                      value={modal.customLabel}
                      onChange={(e) =>
                        setModal((m) => (m ? { ...m, customLabel: e.target.value } : null))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleSaveShift();
                        }
                      }}
                      placeholder="Enter custom label"
                      autoFocus
                      className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {employees.map((emp) => {
                      const bookedOff = bookedOffMap.get(`${emp.id}:${modalDateIso}`);
                      const selected =
                        modal.mode === "edit" && !modal.isTrial && modal.employeeId === emp.id;
                      const alreadyOn = modalAlreadyScheduledIds.has(emp.id);
                      return (
                        <button
                          key={emp.id}
                          type="button"
                          disabled={Boolean(bookedOff) || saving}
                          onClick={() => {
                            if (modal.mode === "create") {
                              advanceCreate({
                                ...modal,
                                isCustomPerson: false,
                                isTrial: false,
                                employeeId: emp.id,
                              });
                              return;
                            }
                            commitShift({
                              ...modal,
                              isCustomPerson: false,
                              isTrial: false,
                              employeeId: emp.id,
                              roleCode: modal.roleCode || settings.roles[0]?.code || "S",
                            });
                          }}
                          title={
                            bookedOff
                              ? `Booked off${bookedOff.note ? `: ${bookedOff.note}` : ""}`
                              : alreadyOn
                                ? "Already scheduled in this section"
                                : emp.name
                          }
                          className={`h-12 px-2.5 rounded-xl text-xs font-medium text-left flex flex-col justify-center transition-all border ${
                            bookedOff
                              ? "bg-red-500/5 border-red-500/20 text-zinc-400 dark:text-zinc-600 cursor-not-allowed line-through"
                              : selected
                                ? "bg-amber-500 border-amber-500 text-zinc-950 font-semibold shadow-sm"
                                : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                          }`}
                        >
                          <div className="truncate leading-tight">{emp.name}</div>
                          {bookedOff && (
                            <div className="text-[10px] text-red-500 no-underline leading-tight mt-0.5">
                              Booked off
                            </div>
                          )}
                          {!bookedOff && alreadyOn && (
                            <div
                              className={`text-[10px] leading-tight mt-0.5 ${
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
                      disabled={saving}
                      onClick={() => {
                        const next: ShiftModalState = {
                          ...modal,
                          isCustomPerson: false,
                          isTrial: true,
                          employeeId: null,
                          roleCode: "",
                        };
                        if (modal.mode === "create") advanceCreate(next);
                        else commitShift(next);
                      }}
                      className={`h-12 px-2.5 rounded-xl text-xs font-medium text-left flex flex-col justify-center transition-all border ${
                        modal.mode === "edit" && modal.isTrial
                          ? "bg-amber-500 border-amber-500 text-zinc-950 font-semibold shadow-sm"
                          : "bg-zinc-50 dark:bg-zinc-950 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-amber-500/60"
                      }`}
                    >
                      <div className="truncate leading-tight">Trial</div>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* FIELD 2: ROLE */}
            {modal.field === "role" && (
              <div className="grid grid-cols-2 gap-2">
                {settings.roles.map((r) => {
                  const selected = !modal.isTrial && modal.roleCode === r.code;
                  return (
                    <button
                      key={r.code}
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        if (modal.mode === "create") {
                          advanceCreate({ ...modal, roleCode: r.code, roleChosen: true });
                        } else {
                          commitShift({ ...modal, roleCode: r.code });
                        }
                      }}
                      className={`h-11 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                        selected
                          ? "bg-amber-500 border-amber-500 text-zinc-950 shadow-sm"
                          : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                      }`}
                    >
                      <span>{r.code}</span>
                      <span
                        className={`font-normal truncate ${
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
                  disabled={saving}
                  onClick={() => {
                    if (modal.mode === "create") {
                      advanceCreate({ ...modal, roleCode: "", roleChosen: true });
                    } else {
                      commitShift({ ...modal, roleCode: "" });
                    }
                  }}
                  className={`h-11 px-3 rounded-xl text-xs font-medium border flex items-center justify-center transition-colors ${
                    !modal.isTrial && modal.roleCode === ""
                      ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 border-transparent"
                      : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:border-amber-500/60"
                  }`}
                >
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
                    onClick={() =>
                      setModal((m) => (m ? { ...m, customTimeMode: !m.customTimeMode } : null))
                    }
                    className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    {modal.customTimeMode ? "Choose from presets" : "Custom time"}
                  </button>
                </div>

                {!modal.customTimeMode ? (
                  <div className="space-y-2">
                    {modalTimeRows.map((row) => (
                      <div
                        key={row.startLabel}
                        className="grid gap-1.5"
                        style={{
                          gridTemplateColumns: `repeat(${modalTimeMaxCols}, minmax(0, 1fr))`,
                        }}
                      >
                        {row.items.map((preset) => {
                          const selected = modal.timeStr === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                if (modal.mode === "create") {
                                  advanceCreate({
                                    ...modal,
                                    timeStr: preset,
                                    customTimeMode: false,
                                  });
                                } else {
                                  commitShift({
                                    ...modal,
                                    timeStr: preset,
                                    customTimeMode: false,
                                  });
                                }
                              }}
                              className={`h-10 px-1.5 rounded-xl text-xs font-semibold tabular-nums whitespace-nowrap flex items-center justify-center border transition-colors ${
                                selected
                                  ? "bg-amber-500 border-amber-500 text-zinc-950 shadow-sm"
                                  : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-amber-500/60"
                              }`}
                            >
                              {preset}
                            </button>
                          );
                        })}
                      </div>
                    ))}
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
                      autoFocus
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
            )}

            {modalError && (
              <div className="px-3 py-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-medium">
                {modalError}
              </div>
            )}

            {/* Footer: Delete (when editing Name) + Save (only when Custom input is active) */}
            {(modal.mode === "edit" && modal.field === "name" && modal.shiftId) ||
            (modal.field === "name" && modal.isCustomPerson) ||
            (modal.field === "time" && modal.customTimeMode) ? (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800">
                {modal.mode === "edit" && modal.field === "name" && modal.shiftId ? (
                  <button
                    type="button"
                    onClick={() => handleDeleteShift(modal.shiftId!)}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove Shift
                  </button>
                ) : (
                  <div />
                )}

                {((modal.field === "name" && modal.isCustomPerson) ||
                  (modal.field === "time" && modal.customTimeMode)) && (
                  <button
                    type="button"
                    onClick={handleSaveShift}
                    disabled={saving}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm disabled:opacity-50"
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
      )}
    </div>
  );
}
