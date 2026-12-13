import { describe, expect, it } from "vitest";
import {
  groupTimePresetsByStart,
  isValidTimeStr,
  relativeWeekLabel,
  roleGroupOf,
  shiftDurationMinutes,
} from "../src/client/lib/schedule";

describe("isValidTimeStr", () => {
  it("accepts preset-style times", () => {
    for (const t of ["11:00-4:00", "11-4", "5:30-C", "5-c", "12:00-3"]) {
      expect(isValidTimeStr(t)).toBe(true);
    }
  });
  it("rejects malformed times", () => {
    for (const t of ["", "11", "11:00", "11:00-", "11am-4pm", "11:75-4", "1-2-3", "C-5"]) {
      expect(isValidTimeStr(t)).toBe(false);
    }
  });
});

describe("shiftDurationMinutes", () => {
  it("reads morning shifts across noon", () => {
    expect(shiftDurationMinutes({ time_str: "11:00-4:00", section: "morning", day_index: 0 })).toBe(300);
    expect(shiftDurationMinutes({ time_str: "11:30-2", section: "morning", day_index: 0 })).toBe(150);
  });
  it("uses 10 PM closing on weekdays and midnight on Fri/Sat", () => {
    expect(shiftDurationMinutes({ time_str: "5-C", section: "evening", day_index: 0 })).toBe(300);
    expect(shiftDurationMinutes({ time_str: "5-C", section: "evening", day_index: 4 })).toBe(420);
    expect(shiftDurationMinutes({ time_str: "5-C", section: "evening", day_index: 5 })).toBe(420);
  });
  it("returns null for unreadable times", () => {
    expect(shiftDurationMinutes({ time_str: "Open", section: "evening", day_index: 0 })).toBeNull();
    expect(shiftDurationMinutes({ time_str: "5", section: "evening", day_index: 0 })).toBeNull();
  });
});

describe("roleGroupOf", () => {
  it("uses the role's group from settings", () => {
    const roles = [{ code: "H", label: "Host", group: "server" as const }];
    expect(roleGroupOf("H", roles)).toBe("server");
  });
  it("falls back to the built-in codes for older roles", () => {
    expect(roleGroupOf("TS", [])).toBe("server");
    expect(roleGroupOf("b", [])).toBe("busser");
    expect(roleGroupOf("", [])).toBe("other");
  });
});

describe("relativeWeekLabel", () => {
  const monday = "2026-12-07";
  it("labels weeks around the current one", () => {
    expect(relativeWeekLabel("2026-12-07", monday)).toBe("This week");
    expect(relativeWeekLabel("2026-12-14", monday)).toBe("Next week");
    expect(relativeWeekLabel("2026-11-30", monday)).toBe("Last week");
    expect(relativeWeekLabel("2026-12-28", monday)).toBe("In 3 weeks");
    expect(relativeWeekLabel("2026-11-16", monday)).toBe("3 weeks ago");
  });
  it("handles daylight saving changes", () => {
    expect(relativeWeekLabel("2027-03-15", "2027-03-08")).toBe("Next week");
  });
});

describe("groupTimePresetsByStart", () => {
  it("groups by start time and sorts chronologically", () => {
    const rows = groupTimePresetsByStart(["12-4", "11-3", "11-2", "11:30-4"], "morning");
    expect(rows.map((r) => r.startLabel)).toEqual(["11", "11:30", "12"]);
    expect(rows[0].items).toEqual(["11-2", "11-3"]);
  });
});
