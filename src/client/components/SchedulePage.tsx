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
  LayoutGrid,
  ListTodo,
  Maximize2,
  Moon,
  Plus,
  Sun,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api, ApiError, type ShiftSnapshot } from "../api";
import type {
  AppSettings,
  AvailabilityRule,
  Employee,
  RoleGroup,
  Shift,
  ShiftSection,
  TimeOffEntry,
} from "../types";
import {
  addDaysIso,
  formatIsoDate,
  formatWeekTitle,
  getMondayOfWeek,
  getWeekDates,
} from "../lib/dates";
import { getCached, setCached } from "../lib/cache";
import { useBackLayer } from "../lib/backNav";
import { relativeWeekLabel, roleGroupOf, shiftDurationMinutes } from "../lib/schedule";
import { toast } from "../lib/toast";
import { confirmDialog } from "../lib/confirm";
import { ScheduleExportModal } from "./ScheduleExportModal";
import { ShiftEditorSheet } from "./schedule/ShiftEditorSheet";
import { WeekSummary, type WeekSummaryGroup, type WeekSummaryRow } from "./schedule/WeekSummary";
import { DayView } from "./schedule/DayView";
import { CopyWeekSheet } from "./schedule/CopyWeekSheet";
import {
  describeRule,
  type EmployeeWeekStats,
  type ShiftEditField,
  type ShiftFlags,
  type ShiftModalState,
  type WeekDay,
} from "./schedule/types";

interface SchedulePageProps {
  employees: Employee[];
  settings: AppSettings;
  syncTick?: number;
}

interface WeekData {
  shifts: Shift[];
  timeOff: TimeOffEntry[];
  availability: AvailabilityRule[];
}

const VIEW_KEY = "tansen-schedule-view";

const ROLE_GROUP_META: Array<{ key: RoleGroup; title: string }> = [
  { key: "server", title: "Servers" },
  { key: "busser", title: "Bussers" },
  { key: "other", title: "Others" },
];

const cacheKey = (wk: string) => `schedule:${wk}`;

function toSnapshot(s: Shift): ShiftSnapshot {
  return {
    day_index: s.day_index,
    section: s.section,
    slot_order: s.slot_order,
    employee_id: s.employee_id,
    custom_label: s.custom_label,
    role_code: s.role_code,
    time_str: s.time_str,
  };
}

function sortCell(list: Shift[]): Shift[] {
  return [...list].sort((a, b) => a.slot_order - b.slot_order || a.id - b.id);
}

export function SchedulePage({ employees, settings, syncTick = 0 }: SchedulePageProps) {
  const currentMonday = useMemo(() => getMondayOfWeek(), []);
  const todayIso = useMemo(() => formatIsoDate(new Date()), []);
  const [weekStart, setWeekStart] = useState<string>(() => addDaysIso(currentMonday, 7));
  const weekRef = useRef(weekStart);
  weekRef.current = weekStart;

  const initialCache = useMemo(
    () => getCached<WeekData>(cacheKey(weekStart)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [shifts, setShifts] = useState<Shift[]>(() => initialCache?.shifts ?? []);
  const [timeOff, setTimeOff] = useState<TimeOffEntry[]>(() => initialCache?.timeOff ?? []);
  const [availability, setAvailability] = useState<AvailabilityRule[]>(
    () => initialCache?.availability ?? []
  );
  // Which week the shifts in state belong to. Null while a week with no cache is loading.
  const loadedWeekRef = useRef<string | null>(initialCache ? weekStart : null);
  const [loading, setLoading] = useState(!initialCache);
  const [exportOpen, setExportOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [modal, setModal] = useState<ShiftModalState | null>(null);
  const [modalError, setModalError] = useState("");
  const [saving, setSaving] = useState(false);

  const [viewMode, setViewMode] = useState<"week" | "day">(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === "week" || saved === "day") return saved;
    return window.innerWidth < 768 ? "day" : "week";
  });
  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);
  const [selectedDay, setSelectedDay] = useState(0);

  useEffect(() => {
    localStorage.setItem(VIEW_KEY, viewMode);
  }, [viewMode]);

  // Day view opens on today when the week contains it
  useEffect(() => {
    const idx = weekDates.findIndex((d) => d.iso === todayIso);
    setSelectedDay(idx >= 0 ? idx : 0);
  }, [weekDates, todayIso]);

  useBackLayer(Boolean(modal), () => setModal(null));
  useBackLayer(exportOpen, () => setExportOpen(false));
  useBackLayer(copyOpen, () => setCopyOpen(false));

  const isFinePointer = useMemo(() => window.matchMedia("(pointer: fine)").matches, []);

  // ---------------------------------------------------------------------------
  // Zoom / pan for the week grid
  // ---------------------------------------------------------------------------
  const [zoom, setZoom] = useState<number>(1);
  const [fitScale, setFitScale] = useState<number>(1);
  const [tableSize, setTableSize] = useState<{ w: number; h: number }>({ w: 1380, h: 640 });
  const [panning, setPanning] = useState(false);
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const tableInnerRef = useRef<HTMLDivElement | null>(null);
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    contentX: number;
    contentY: number;
  } | null>(null);
  const dragPanRef = useRef<{ startX: number; scrollLeft: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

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
  }, [loading, shifts.length, weekStart, viewMode]);

  const isFitted = Math.abs(zoom - fitScale) < 0.02 && fitScale < 0.99;

  const clampZoom = useCallback(
    (z: number) => Math.min(1.5, Math.max(fitScale, Math.round(z * 100) / 100)),
    [fitScale]
  );

  // Scrollwheel zoom on the grid (intended: the wheel zooms rather than scrolls here)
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
  }, [loading, viewMode]);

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

  const handleScheduleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = scrollWrapRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;
    dragPanRef.current = { startX: e.clientX, scrollLeft: el.scrollLeft, moved: false };
  };

  const handleScheduleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const d = dragPanRef.current;
    const el = scrollWrapRef.current;
    if (!d || !el) return;
    // Button released somewhere we didn't see (e.g. after dragging a shift)
    if (e.buttons === 0) {
      stopSchedulePan();
      return;
    }
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) > 5) {
      d.moved = true;
      setPanning(true);
    }
    if (d.moved) el.scrollLeft = d.scrollLeft - dx;
  };

  const handleScheduleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const el = scrollWrapRef.current;
    if (e.touches.length === 2 && el) {
      const [a, b] = [e.touches[0], e.touches[1]];
      const rect = el.getBoundingClientRect();
      const midX = (a.clientX + b.clientX) / 2 - rect.left;
      const midY = (a.clientY + b.clientY) / 2 - rect.top;
      pinchRef.current = {
        startDist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        startZoom: zoom,
        // The grid point under the fingers, in unscaled grid pixels
        contentX: (el.scrollLeft + midX) / zoom,
        contentY: midY / zoom,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const p = pinchRef.current;
    const el = scrollWrapRef.current;
    if (e.touches.length !== 2 || !p || p.startDist <= 0 || !el) return;
    e.preventDefault();
    const [a, b] = [e.touches[0], e.touches[1]];
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const next = clampZoom(p.startZoom * (dist / p.startDist));
    const prev = zoomRef.current;
    if (next === prev) return;
    const rect = el.getBoundingClientRect();
    const midX = (a.clientX + b.clientX) / 2 - rect.left;
    const midY = (a.clientY + b.clientY) / 2 - rect.top;
    setZoom(next);
    // Keep the point between the fingers in place
    requestAnimationFrame(() => {
      el.scrollLeft = Math.max(0, p.contentX * next - midX);
      const dy = p.contentY * next - midY;
      if (Math.abs(dy) > 1) {
        window.scrollBy({ top: dy });
        p.contentY = midY / next;
      }
    });
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) pinchRef.current = null;
  };

  // ---------------------------------------------------------------------------
  // Loading & caching
  // ---------------------------------------------------------------------------
  const loadSchedule = useCallback(
    async (silent = false) => {
      const wk = weekStart;
      if (!silent) {
        const cached = getCached<WeekData>(cacheKey(wk));
        if (cached) {
          setShifts(cached.shifts);
          setTimeOff(cached.timeOff);
          setAvailability(cached.availability ?? []);
          loadedWeekRef.current = wk;
          setLoading(false);
        } else {
          // Never show (or edit) another week's shifts under this week's dates
          loadedWeekRef.current = null;
          setShifts([]);
          setTimeOff([]);
          setLoading(true);
        }
      }
      try {
        const res = await api.getSchedule(wk);
        if (weekRef.current !== wk) return;
        setShifts(res.shifts);
        setTimeOff(res.timeOff);
        setAvailability(res.availability ?? []);
        loadedWeekRef.current = wk;
        setCached(cacheKey(wk), {
          shifts: res.shifts,
          timeOff: res.timeOff,
          availability: res.availability ?? [],
        });
      } catch (err) {
        if (!silent && weekRef.current === wk && loadedWeekRef.current !== wk) {
          toast.error(err, "Couldn't load this week.");
        }
      } finally {
        if (!silent && weekRef.current === wk) setLoading(false);
      }
    },
    [weekStart]
  );

  // Keep the cache in step with local edits, but only for data that belongs to this week
  useEffect(() => {
    if (loadedWeekRef.current === weekStart) {
      setCached(cacheKey(weekStart), { shifts, timeOff, availability });
    }
  }, [weekStart, shifts, timeOff, availability]);

  useEffect(() => {
    loadSchedule(false);
  }, [loadSchedule]);

  useEffect(() => {
    if (syncTick > 0) loadSchedule(true);
  }, [syncTick, loadSchedule]);

  // ---------------------------------------------------------------------------
  // Derived data
  // ---------------------------------------------------------------------------
  const bookedOffMap = useMemo(() => {
    const map = new Map<string, TimeOffEntry>();
    for (const t of timeOff) map.set(`${t.employee_id}:${t.date}`, t);
    return map;
  }, [timeOff]);

  const unavailableRule = useCallback(
    (employeeId: number, dayIndex: number, section: ShiftSection): AvailabilityRule | null =>
      availability.find(
        (r) =>
          r.employee_id === employeeId &&
          r.day_index === dayIndex &&
          (r.section === "all" || r.section === section)
      ) ?? null,
    [availability]
  );

  const shiftsByDaySection = useMemo(() => {
    const map = new Map<string, Shift[]>();
    for (let d = 0; d < 7; d++) {
      map.set(`${d}:morning`, []);
      map.set(`${d}:evening`, []);
    }
    for (const s of shifts) map.get(`${s.day_index}:${s.section}`)?.push(s);
    for (const [k, arr] of map) map.set(k, sortCell(arr));
    return map;
  }, [shifts]);

  // At least 5 rows per section, plus 1 open slot once any column fills up
  const rowCount = (section: ShiftSection) => {
    let maxLen = 0;
    for (let d = 0; d < 7; d++) {
      maxLen = Math.max(maxLen, (shiftsByDaySection.get(`${d}:${section}`) ?? []).length);
    }
    return Math.max(5, maxLen + 1);
  };
  const morningRowCount = rowCount("morning");
  const eveningRowCount = rowCount("evening");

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

  const flagsFor = useCallback(
    (shift: Shift): ShiftFlags => {
      if (shift.employee_id === null) {
        return { bookedOff: null, overlap: false, double: false, unavailable: null };
      }
      const date = weekDates[shift.day_index]?.iso ?? "";
      const cell = shiftsByDaySection.get(`${shift.day_index}:${shift.section}`) ?? [];
      return {
        bookedOff: bookedOffMap.get(`${shift.employee_id}:${date}`) ?? null,
        overlap: cell.filter((s) => s.employee_id === shift.employee_id).length >= 2,
        double: (employeeDayShifts.get(`${shift.day_index}:${shift.employee_id}`)?.length ?? 0) >= 2,
        unavailable: unavailableRule(shift.employee_id, shift.day_index, shift.section),
      };
    },
    [weekDates, shiftsByDaySection, bookedOffMap, employeeDayShifts, unavailableRule]
  );

  const conflictCount = useMemo(
    () => shifts.filter((s) => flagsFor(s).bookedOff).length,
    [shifts, flagsFor]
  );

  /** Coverage rules from Settings: e.g. ["Servers 2/3"] when a section is short */
  const coverageShortFor = useCallback(
    (dayIndex: number, section: ShiftSection): string[] => {
      const rule = settings.coverage?.[section];
      if (!rule) return [];
      const cell = shiftsByDaySection.get(`${dayIndex}:${section}`) ?? [];
      const out: string[] = [];
      for (const [group, label] of [
        ["server", "Servers"],
        ["busser", "Bussers"],
      ] as const) {
        const need = rule[group];
        if (!need) continue;
        const have = cell.filter((s) => roleGroupOf(s.role_code, settings.roles) === group).length;
        if (have < need) out.push(`${label} ${have}/${need}`);
      }
      return out;
    },
    [settings.coverage, settings.roles, shiftsByDaySection]
  );

  const weekStats = useMemo(() => {
    const map = new Map<number, EmployeeWeekStats>();
    for (const s of shifts) {
      if (s.employee_id === null) continue;
      const entry = map.get(s.employee_id) ?? { shifts: 0, minutes: 0 };
      entry.shifts += 1;
      entry.minutes += shiftDurationMinutes(s) ?? 0;
      map.set(s.employee_id, entry);
    }
    return map;
  }, [shifts]);

  const weekSummary = useMemo((): WeekSummaryGroup[] => {
    const groups = new Map<RoleGroup, Map<number, WeekSummaryRow>>(
      ROLE_GROUP_META.map((g) => [g.key, new Map()])
    );
    const nameLookup = new Map(employees.map((e) => [e.id, e.name]));
    for (const s of shifts) {
      if (s.employee_id === null) continue;
      const group = groups.get(roleGroupOf(s.role_code, settings.roles))!;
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
  }, [shifts, employees, settings.roles]);

  // Highlight one person's shifts: hover (mouse) or tap a name in the summary (pinned)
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

  // ---------------------------------------------------------------------------
  // Shift editor
  // ---------------------------------------------------------------------------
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

  const commitShift = async (state: ShiftModalState) => {
    setModalError("");
    const wk = weekStart;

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
        custom_label: state.isTrial ? "Trial" : state.isCustomPerson ? state.customLabel.trim() : "",
        role_code: state.isTrial ? "" : state.roleCode,
        time_str: finalTime,
      };
      if (state.mode === "create") {
        const res = await api.createShift(wk, payload);
        if (weekRef.current === wk) setShifts((prev) => [...prev, res.shift]);
      } else if (state.shiftId) {
        const res = await api.updateShift(state.shiftId, payload);
        if (weekRef.current === wk) {
          setShifts((prev) => prev.map((s) => (s.id === res.shift.id ? res.shift : s)));
        }
      }
      setModal(null);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : "Could not save shift.");
    } finally {
      setSaving(false);
    }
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

  const handleSaveShift = () => {
    if (!modal) return;
    if (modal.mode === "create") advanceCreate(modal);
    else commitShift(modal);
  };

  const handleDeleteShift = async (id: number) => {
    const shift = shifts.find((s) => s.id === id);
    if (!shift) return;
    const wk = weekStart;
    setSaving(true);
    try {
      await api.deleteShift(id);
      if (weekRef.current === wk) setShifts((prev) => prev.filter((s) => s.id !== id));
      setModal(null);
      const snap = toSnapshot(shift);
      toast.undo(`Removed ${shift.employee_name || shift.custom_label || "shift"}.`, async () => {
        try {
          await api.restoreShifts(wk, [snap]);
          if (weekRef.current === wk) loadSchedule(true);
        } catch (err) {
          toast.error(err, "Couldn't undo.");
        }
      });
    } catch (err) {
      toast.error(err, "Couldn't remove the shift.");
    } finally {
      setSaving(false);
    }
  };

  /** Saves a new order for one cell (optimistic) */
  const saveCellOrder = async (dayIndex: number, section: ShiftSection, ordered: Shift[]) => {
    const wk = weekStart;
    const orderLookup = new Map(ordered.map((s, i) => [s.id, i]));
    setShifts((prev) =>
      prev.map((s) => (orderLookup.has(s.id) ? { ...s, slot_order: orderLookup.get(s.id)! } : s))
    );
    try {
      await api.reorderShifts(wk, dayIndex, section, ordered.map((s) => s.id));
    } catch (err) {
      toast.error(err, "Couldn't save the new order.");
      if (weekRef.current === wk) loadSchedule(true);
    }
  };

  const handleMoveShift = (dayIndex: number, section: ShiftSection, index: number, direction: -1 | 1) => {
    const list = [...(shiftsByDaySection.get(`${dayIndex}:${section}`) ?? [])];
    const targetIdx = index + direction;
    if (index < 0 || targetIdx < 0 || targetIdx >= list.length) return;
    [list[index], list[targetIdx]] = [list[targetIdx], list[index]];
    saveCellOrder(dayIndex, section, list);
  };

  const handleMoveShiftById = (shiftId: number, direction: -1 | 1) => {
    const shift = shifts.find((s) => s.id === shiftId);
    if (!shift) return;
    const list = shiftsByDaySection.get(`${shift.day_index}:${shift.section}`) ?? [];
    handleMoveShift(shift.day_index, shift.section, list.findIndex((s) => s.id === shiftId), direction);
  };

  const handleCopyFrom = async (sourceWeek: string) => {
    setCopyOpen(false);
    const wk = weekStart;
    if (shifts.length > 0) {
      const ok = await confirmDialog({
        title: `Replace this week with ${formatWeekTitle(sourceWeek)}?`,
        message: `The ${shifts.length} shift${shifts.length === 1 ? "" : "s"} already here are replaced. You can undo right after.`,
        confirmLabel: "Replace",
      });
      if (!ok) return;
    }
    const before = loadedWeekRef.current === wk ? shifts.map(toSnapshot) : null;
    setSaving(true);
    try {
      const res = await api.copyWeekFrom(wk, sourceWeek);
      if (weekRef.current === wk) await loadSchedule(true);
      if (res.copied === 0) {
        toast.info(`No shifts found in ${formatWeekTitle(sourceWeek)}.`);
      } else if (before) {
        toast.undo(`Copied ${res.copied} shifts from ${formatWeekTitle(sourceWeek)}.`, async () => {
          try {
            await api.replaceWeek(wk, before);
            if (weekRef.current === wk) loadSchedule(true);
          } catch (err) {
            toast.error(err, "Couldn't undo.");
          }
        });
      } else {
        toast.success(`Copied ${res.copied} shifts.`);
      }
    } catch (err) {
      toast.error(err, "Couldn't copy the week.");
    } finally {
      setSaving(false);
    }
  };

  const handleClearWeek = async () => {
    if (shifts.length === 0) return;
    const ok = await confirmDialog({
      title: `Clear all ${shifts.length} shifts for ${formatWeekTitle(weekStart)}?`,
      message: "You can undo right after.",
      confirmLabel: "Clear week",
      danger: true,
    });
    if (!ok) return;
    const wk = weekStart;
    const before = shifts.map(toSnapshot);
    setSaving(true);
    try {
      await api.clearWeek(wk);
      if (weekRef.current === wk) setShifts([]);
      toast.undo("Week cleared.", async () => {
        try {
          await api.restoreShifts(wk, before);
          if (weekRef.current === wk) loadSchedule(true);
        } catch (err) {
          toast.error(err, "Couldn't undo.");
        }
      });
    } catch (err) {
      toast.error(err, "Couldn't clear the week.");
    } finally {
      setSaving(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Drag a shift to move it (empty slot) or swap it (onto another shift). Desktop only.
  // ---------------------------------------------------------------------------
  const dragShiftIdRef = useRef<number | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);

  const handleDrop = async (dayIndex: number, section: ShiftSection, rowIdx: number) => {
    const sourceId = dragShiftIdRef.current;
    dragShiftIdRef.current = null;
    setDropKey(null);
    const src = shifts.find((s) => s.id === sourceId);
    if (!src) return;
    const wk = weekStart;
    const srcList = shiftsByDaySection.get(`${src.day_index}:${src.section}`) ?? [];
    const srcIdx = srcList.findIndex((s) => s.id === src.id);
    const tgtList = shiftsByDaySection.get(`${dayIndex}:${section}`) ?? [];

    if (src.day_index === dayIndex && src.section === section) {
      const to = Math.min(rowIdx, tgtList.length - 1);
      if (to === srcIdx) return;
      const list = [...srcList];
      list.splice(srcIdx, 1);
      list.splice(to, 0, src);
      saveCellOrder(dayIndex, section, list);
      return;
    }

    const target = tgtList[rowIdx];
    try {
      if (target) {
        // Swap the two shifts
        const newSrcList = srcList.map((s) => (s.id === src.id ? target : s));
        const newTgtList = tgtList.map((s) => (s.id === target.id ? src : s));
        const srcOrder = new Map(newSrcList.map((s, i) => [s.id, i]));
        const tgtOrder = new Map(newTgtList.map((s, i) => [s.id, i]));
        setShifts((prev) =>
          prev.map((s) => {
            if (s.id === src.id) return { ...s, day_index: dayIndex, section, slot_order: tgtOrder.get(s.id)! };
            if (s.id === target.id)
              return { ...s, day_index: src.day_index, section: src.section, slot_order: srcOrder.get(s.id)! };
            if (srcOrder.has(s.id)) return { ...s, slot_order: srcOrder.get(s.id)! };
            if (tgtOrder.has(s.id)) return { ...s, slot_order: tgtOrder.get(s.id)! };
            return s;
          })
        );
        await api.updateShift(src.id, { day_index: dayIndex, section });
        await api.updateShift(target.id, { day_index: src.day_index, section: src.section });
        await Promise.all([
          api.reorderShifts(wk, src.day_index, src.section, newSrcList.map((s) => s.id)),
          api.reorderShifts(wk, dayIndex, section, newTgtList.map((s) => s.id)),
        ]);
      } else {
        // Move to the end of the target cell
        setShifts((prev) =>
          prev.map((s) =>
            s.id === src.id ? { ...s, day_index: dayIndex, section, slot_order: tgtList.length + 1000 } : s
          )
        );
        const res = await api.updateShift(src.id, { day_index: dayIndex, section });
        if (weekRef.current === wk) {
          setShifts((prev) => prev.map((s) => (s.id === res.shift.id ? res.shift : s)));
        }
      }
    } catch (err) {
      toast.error(err, "Couldn't move the shift.");
      if (weekRef.current === wk) loadSchedule(true);
    }
  };

  // ---------------------------------------------------------------------------
  // Grid cell
  // ---------------------------------------------------------------------------
  const dropProps = (dayIndex: number, section: ShiftSection, rowIdx: number) => {
    if (!isFinePointer) return {};
    const key = `${dayIndex}:${section}:${rowIdx}`;
    return {
      onDragOver: (e: React.DragEvent) => {
        if (dragShiftIdRef.current === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (dropKey !== key) setDropKey(key);
      },
      onDragLeave: () => setDropKey((k) => (k === key ? null : k)),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        handleDrop(dayIndex, section, rowIdx);
      },
    };
  };

  const renderShiftCell = (day: WeekDay, section: ShiftSection, rowIdx: number) => {
    const colShifts = shiftsByDaySection.get(`${day.dayIndex}:${section}`) ?? [];
    const shift = colShifts[rowIdx];
    const isNextAddSlot = !shift && rowIdx === colShifts.length;
    const isMorning = section === "morning";
    const isDropTarget = dropKey === `${day.dayIndex}:${section}:${rowIdx}`;
    const partHover = isMorning
      ? "hover:bg-amber-500/20 active:bg-amber-500/30"
      : "hover:bg-indigo-500/20 active:bg-indigo-500/30";
    const tdClass = `p-0 border-r last:border-r-0 border-zinc-200/80 dark:border-zinc-800/80 align-middle ${
      isDropTarget ? "outline-2 -outline-offset-2 outline-dashed outline-amber-500" : ""
    }`;

    if (!shift) {
      return (
        <td key={day.iso} className={tdClass} {...dropProps(day.dayIndex, section, rowIdx)}>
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
                    ? "opacity-0 pointer-coarse:opacity-40 group-hover:opacity-100 text-amber-500"
                    : "opacity-0 pointer-coarse:opacity-40 group-hover:opacity-100 text-indigo-400"
              }`}
            />
          </button>
        </td>
      );
    }

    const f = flagsFor(shift);
    const hasConflict = Boolean(f.bookedOff);
    const personName = shift.employee_name || shift.custom_label || "Shift";
    const isTrialShift = !shift.employee_id && shift.custom_label.trim().toLowerCase() === "trial";
    const isHighlighted = highlightEmployeeId !== null && shift.employee_id === highlightEmployeeId;
    // Only dim the rest of the grid for a pinned (tapped) highlight, so mouse movement doesn't flicker
    const isDimmed =
      pinnedEmployeeId !== null && highlightEmployeeId === pinnedEmployeeId && !isHighlighted;
    const warningIcon = hasConflict
      ? "text-red-500"
      : f.overlap
        ? "text-orange-500"
        : f.unavailable
          ? "text-yellow-500"
          : null;

    return (
      <td key={day.iso} className={tdClass} {...dropProps(day.dayIndex, section, rowIdx)}>
        <div
          draggable={isFinePointer}
          onDragStart={(e) => {
            stopSchedulePan();
            dragShiftIdRef.current = shift.id;
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", String(shift.id));
          }}
          onDragEnd={() => {
            dragShiftIdRef.current = null;
            setDropKey(null);
          }}
          // Mouse only: phones fire enter on tap and never leave, leaving a stuck highlight
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse" && shift.employee_id !== null) setHoverEmployeeId(shift.employee_id);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setHoverEmployeeId(null);
          }}
          className={`group w-full h-11 flex items-center transition-[colors,opacity] ${
            isFinePointer ? "cursor-grab active:cursor-grabbing " : ""
          }${isHighlighted ? "ring-2 ring-inset ring-amber-500 " : ""}${isDimmed ? "opacity-35 " : ""}${
            isHighlighted && !hasConflict && !f.overlap
              ? "bg-amber-500/15 text-zinc-900 dark:text-zinc-100"
              : hasConflict
                ? "bg-red-500/15 text-red-600 dark:text-red-300"
                : f.overlap
                  ? "bg-orange-500/15 text-orange-700 dark:text-orange-300"
                  : "text-zinc-900 dark:text-zinc-100"
          }`}
        >
          {/* 3 separately clickable parts: Name | Role | Time */}
          <div className="flex-1 min-w-0 h-full px-1 flex items-center justify-center gap-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => openEditField(shift, "name")}
              className={`min-w-0 inline-flex items-center gap-1 px-1.5 py-1 rounded-md font-semibold transition-colors ${partHover}`}
              title={
                hasConflict
                  ? `Booked off${f.bookedOff!.note ? `: ${f.bookedOff!.note}` : ""}. Tap to change employee`
                  : f.overlap
                    ? `Scheduled twice in the ${section}. Tap to change employee`
                    : f.unavailable
                      ? `Usually unavailable ${describeRule(f.unavailable)}${f.unavailable.note ? ` (${f.unavailable.note})` : ""}`
                      : isFinePointer
                        ? "Click to change employee, or drag to move"
                        : "Tap to change employee or delete"
              }
            >
              {warningIcon && <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${warningIcon}`} />}
              <span className="truncate">{personName}</span>
              {f.double && !hasConflict && !f.overlap && (
                <span className="shrink-0 text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-orange-500/20 text-orange-600 dark:text-orange-400 leading-none">
                  2x
                </span>
              )}
            </button>

            {!isTrialShift && (
              <button
                type="button"
                onClick={() => openEditField(shift, "role")}
                className={`shrink-0 px-1 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  shift.role_code
                    ? hasConflict || f.overlap
                      ? "opacity-85"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                    : "text-zinc-400/50 dark:text-zinc-600 opacity-0 pointer-coarse:opacity-100 group-hover:opacity-100"
                } ${partHover}`}
                title="Tap to change role"
              >
                {shift.role_code ? `(${shift.role_code})` : "(+)"}
              </button>
            )}

            <button
              type="button"
              onClick={() => openEditField(shift, "time")}
              className={`shrink-0 px-1 py-1 rounded-md text-[11px] font-medium tabular-nums transition-colors ${
                hasConflict || f.overlap
                  ? "opacity-90"
                  : "text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100"
              } ${partHover}`}
              title="Tap to change time"
            >
              {shift.time_str}
            </button>
          </div>

          {/* Up/down reorder (desktop; phones use Up/Down in the edit sheet) */}
          {colShifts.length > 1 && isFinePointer && (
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

  const nextWeekStart = addDaysIso(currentMonday, 7);
  const weekLabel = relativeWeekLabel(weekStart, currentMonday);
  const modalCell = modal ? (shiftsByDaySection.get(`${modal.dayIndex}:${modal.section}`) ?? []) : [];
  const modalDayShifts = modal ? shifts.filter((s) => s.day_index === modal.dayIndex) : [];
  const modalDateIso = modal ? (weekDates[modal.dayIndex]?.iso ?? "") : "";

  return (
    <div className="space-y-3.5">
      {/* Toolbar */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5">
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
            <div className="text-sm sm:text-base font-bold leading-tight">{formatWeekTitle(weekStart)}</div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {weekLabel}
              {weekStart.slice(0, 4) !== currentMonday.slice(0, 4) ? ` / ${weekStart.slice(0, 4)}` : ""}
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

          {weekStart !== nextWeekStart && (
            <button
              type="button"
              onClick={() => setWeekStart(nextWeekStart)}
              className="inline-flex items-center gap-1 p-2 sm:px-2.5 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
              aria-label="Go to next week"
              title="Go to next week"
            >
              <CalendarDays className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">Next Week</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setCopyOpen(true)}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Week
          </button>

          {shifts.length > 0 && (
            <button
              type="button"
              onClick={handleClearWeek}
              disabled={saving}
              className="p-2 rounded-xl text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20 transition-colors"
              title="Clear week"
              aria-label="Clear week"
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

      {/* Schedule sheet */}
      <div
        ref={scheduleCardRef}
        className="scroll-mt-3 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden shadow-sm"
      >
        <div className="px-3 sm:px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="inline-flex p-0.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700">
              {(
                [
                  { id: "day", label: "Day", icon: ListTodo },
                  { id: "week", label: "Week", icon: LayoutGrid },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setViewMode(id)}
                  aria-pressed={viewMode === id}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${
                    viewMode === id
                      ? "bg-amber-500 text-zinc-950"
                      : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>
            {conflictCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-red-500/15 text-red-600 dark:text-red-400">
                <AlertTriangle className="w-3 h-3" />
                {conflictCount} booked off
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {viewMode === "week" && fitScale < 0.99 && (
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
        ) : viewMode === "day" ? (
          <DayView
            weekDates={weekDates}
            selectedDay={selectedDay}
            onSelectDay={setSelectedDay}
            shiftsByDaySection={shiftsByDaySection}
            flagsFor={flagsFor}
            coverageShortFor={coverageShortFor}
            highlightEmployeeId={highlightEmployeeId}
            todayIso={todayIso}
            onAdd={openCreateModal}
            onEdit={openEditField}
          />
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
                    ? { width: `${tableSize.w}px`, transform: `scale(${zoom})`, transformOrigin: "top left" }
                    : undefined
                }
              >
                <table className="w-full min-w-[1380px] 2xl:min-w-full border-collapse table-fixed">
                  <thead>
                    <tr className="bg-zinc-50/80 dark:bg-zinc-950/60">
                      {weekDates.map((day) => (
                        <th
                          key={day.iso}
                          className="px-2 pt-2.5 pb-1 text-center font-bold text-sm border-r last:border-r-0 border-zinc-200/70 dark:border-zinc-800/70"
                        >
                          <span className={day.iso === todayIso ? "text-amber-500" : ""}>{day.dayNum}</span>
                        </th>
                      ))}
                    </tr>
                    <tr className="bg-zinc-200/75 dark:bg-zinc-800/85 border-b border-zinc-300 dark:border-zinc-700">
                      {weekDates.map((day) => {
                        const short = [
                          ...coverageShortFor(day.dayIndex, "morning").map((s) => `AM ${s}`),
                          ...coverageShortFor(day.dayIndex, "evening").map((s) => `PM ${s}`),
                        ];
                        return (
                          <th
                            key={day.iso}
                            className="px-2 py-2 text-center border-r last:border-r-0 border-zinc-300/70 dark:border-zinc-700/70"
                          >
                            <div className="text-xs sm:text-sm font-bold text-zinc-900 dark:text-zinc-100">
                              {day.dayName}
                            </div>
                            {short.length > 0 && (
                              <div
                                className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 truncate"
                                title={`Below the minimum set in Settings: ${short.join(", ")}`}
                              >
                                Short: {short.join(", ")}
                              </div>
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>

                  <tbody>
                    <tr className="bg-amber-500/[0.06] border-b border-zinc-200 dark:border-zinc-800">
                      <td colSpan={7} className="px-3 py-1">
                        <span className="sticky left-3 text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
                          <Sun className="w-3 h-3" />
                          Morning
                        </span>
                      </td>
                    </tr>
                    {Array.from({ length: morningRowCount }).map((_, rowIdx) => (
                      <tr key={`m-${rowIdx}`} className="border-b border-zinc-200/80 dark:border-zinc-800/80">
                        {weekDates.map((day) => renderShiftCell(day, "morning", rowIdx))}
                      </tr>
                    ))}

                    <tr className="bg-indigo-500/[0.07] border-y border-zinc-300/80 dark:border-zinc-700/80">
                      <td colSpan={7} className="px-3 py-1.5">
                        <span className="sticky left-3 text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1">
                          <Moon className="w-3 h-3" />
                          Evening
                        </span>
                      </td>
                    </tr>
                    {Array.from({ length: eveningRowCount }).map((_, rowIdx) => (
                      <tr key={`e-${rowIdx}`} className="border-b border-zinc-200/80 dark:border-zinc-800/80">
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

      {!loading && (
        <WeekSummary
          groups={weekSummary}
          highlightEmployeeId={highlightEmployeeId}
          pinnedEmployeeId={pinnedEmployeeId}
          onTogglePinned={togglePinnedEmployee}
          onClearPinned={() => setPinnedEmployeeId(null)}
          onHover={setHoverEmployeeId}
        />
      )}

      {exportOpen && (
        <ScheduleExportModal
          weekStart={weekStart}
          shifts={shifts}
          roles={settings.roles}
          sheetConfig={settings.sheetConfig}
          conflictCount={conflictCount}
          onClose={() => setExportOpen(false)}
        />
      )}

      {copyOpen && (
        <CopyWeekSheet weekStart={weekStart} onPick={handleCopyFrom} onClose={() => setCopyOpen(false)} />
      )}

      {modal && (
        <ShiftEditorSheet
          modal={modal}
          setModal={setModal}
          modalError={modalError}
          setModalError={setModalError}
          saving={saving}
          employees={employees}
          settings={settings}
          weekDates={weekDates}
          cellShifts={modalCell}
          dayShifts={modalDayShifts}
          bookedOffFor={(id) => bookedOffMap.get(`${id}:${modalDateIso}`)}
          unavailableFor={(id) => unavailableRule(id, modal.dayIndex, modal.section)}
          weekStats={weekStats}
          firstUnfilledField={firstUnfilledField}
          onAdvanceCreate={advanceCreate}
          onCommit={commitShift}
          onSave={handleSaveShift}
          onDelete={handleDeleteShift}
          onMove={handleMoveShiftById}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
