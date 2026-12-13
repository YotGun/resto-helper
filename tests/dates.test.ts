import { describe, expect, it } from "vitest";
import { addDaysIso, getMondayOfWeek, getMonthCalendarDays } from "../src/client/lib/dates";
import { formatQty, isLowStock } from "../src/client/lib/stock";

describe("getMonthCalendarDays", () => {
  it("starts on Monday and covers the whole month", () => {
    const days = getMonthCalendarDays(2026, 11); // December 2026
    expect(days.length % 7).toBe(0);
    expect(days[0].iso).toBe("2026-11-30");
    const inMonth = days.filter((d) => d.inCurrentMonth);
    expect(inMonth).toHaveLength(31);
    expect(inMonth[0].iso).toBe("2026-12-01");
  });
  it("drops a trailing week that is all next month", () => {
    // February 2027 starts on a Monday and fits in exactly 4 weeks
    const days = getMonthCalendarDays(2027, 1);
    expect(days).toHaveLength(28);
  });
});

describe("dates", () => {
  it("adds days across month and year ends", () => {
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2027-03-01", -1)).toBe("2027-02-28");
  });
  it("finds Monday for a Sunday", () => {
    expect(getMondayOfWeek(new Date(2026, 11, 13))).toBe("2026-12-07");
  });
});

describe("stock helpers", () => {
  it("only flags drinks below a set minimum", () => {
    expect(isLowStock({ quantity: 1, low_stock_threshold: 2 })).toBe(true);
    expect(isLowStock({ quantity: 2, low_stock_threshold: 2 })).toBe(false);
    expect(isLowStock({ quantity: 0, low_stock_threshold: 0 })).toBe(false);
  });
  it("formats half steps without float noise", () => {
    expect(formatQty(0.1 + 0.2)).toBe("0.3");
    expect(formatQty(2.5)).toBe("2.5");
  });
});
