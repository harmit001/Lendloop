import { describe, expect, it } from "vitest";
import { cleanText, daysBetween, isValidDate, rangesOverlap, todayUtc } from "../convex/lib/validators";

describe("date helpers", () => {
  it("validates real calendar dates only", () => {
    expect(isValidDate("2026-02-28")).toBe(true);
    expect(isValidDate("2026-02-30")).toBe(false);
    expect(isValidDate("2026-2-3")).toBe(false);
    expect(isValidDate("not-a-date")).toBe(false);
  });

  it("detects inclusive range overlap", () => {
    expect(rangesOverlap("2026-01-01", "2026-01-05", "2026-01-05", "2026-01-07")).toBe(true);
    expect(rangesOverlap("2026-01-01", "2026-01-04", "2026-01-05", "2026-01-07")).toBe(false);
  });

  it("counts days between dates", () => {
    expect(daysBetween("2026-01-01", "2026-01-31")).toBe(30);
    expect(todayUtc(Date.UTC(2026, 11, 2, 23, 0))).toBe("2026-12-02");
  });
});

describe("cleanText", () => {
  it("trims and enforces length", () => {
    expect(cleanText("  Drill ", 80, "Name")).toBe("Drill");
    expect(() => cleanText("   ", 80, "Name")).toThrow();
    expect(() => cleanText("x".repeat(81), 80, "Name")).toThrow();
  });
});
