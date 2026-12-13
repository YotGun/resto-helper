import type { AvailabilityRule, ShiftSection, TimeOffEntry } from "../../types";
import type { getWeekDates } from "../../lib/dates";

export type WeekDay = ReturnType<typeof getWeekDates>[number];

export type ShiftEditField = "name" | "role" | "time";

export interface ShiftModalState {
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

/** Warnings shown on a shift in the grid and the day view */
export interface ShiftFlags {
  /** Booked off that day (red) */
  bookedOff: TimeOffEntry | null;
  /** On twice in the same section (orange) */
  overlap: boolean;
  /** Morning and evening on the same day */
  double: boolean;
  /** Weekly unavailability rule matches (yellow, a warning only) */
  unavailable: AvailabilityRule | null;
}

export interface EmployeeWeekStats {
  shifts: number;
  minutes: number;
}

/** Short day/section text for an unavailability rule: "Mondays", "Monday mornings" */
export function describeRule(rule: Pick<AvailabilityRule, "day_index" | "section">): string {
  const day = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][
    rule.day_index
  ];
  if (rule.section === "all") return `${day}s`;
  return `${day} ${rule.section === "morning" ? "mornings" : "evenings"}`;
}
