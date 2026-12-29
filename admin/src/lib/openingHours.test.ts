import { describe, expect, it } from "vitest";
import {
  FULL_DAY_WINDOW,
  normalizeWindowPair,
  parseClockMinutes,
  parseDayTextToWindows,
  validateAndNormalizeOpeningHoursObject,
} from "./openingHours";

describe("openingHours helpers", () => {
  it("parses midnight 00:00 and 23:59 properly", () => {
    expect(parseClockMinutes("00:00")).toBe(0);
    expect(parseClockMinutes("23:59")).toBe(23 * 60 + 59);
    expect(parseClockMinutes("0:30 AM")).toBeNull();
    expect(parseClockMinutes("24:00")).toBeNull();
  });

  it("auto-converts clear 24-hour markers to 00:00-23:59", () => {
    for (const token of ["24hrs", "24 Hours", "Open 24 hours", "24 Hours (Open)", "24 hrs", "24HOURS"]) {
      expect(normalizeWindowPair(token, token)).toEqual({ ok: true, window: FULL_DAY_WINDOW });
      expect(normalizeWindowPair(token, "")).toEqual({ ok: true, window: FULL_DAY_WINDOW });
      expect(parseDayTextToWindows(token)).toEqual({ ok: true, windows: [FULL_DAY_WINDOW] });
    }
  });

  it("rejects unclear text, zero-length slots, and malformed times", () => {
    for (const bad of ["Daylight hours", "Open all day", "Sunrise", "24 Hours*", "24 hours (as supplied)", "0.25", "08:00 sm"]) {
      expect(normalizeWindowPair(bad, bad).ok).toBe(false);
      expect(parseDayTextToWindows(bad).ok).toBe(false);
    }
    expect(normalizeWindowPair("00:00", "00:00").ok).toBe(false);
    expect(normalizeWindowPair("09:00", "").ok).toBe(false);
    expect(normalizeWindowPair("24hrs", "18:00").ok).toBe(false);
  });

  it("normalizes clear 24h JSON objects and rejects unclear JSON", () => {
    expect(
      validateAndNormalizeOpeningHoursObject({
        Monday: [{ open: "24hrs", close: "24hrs" }],
        Tuesday: [],
      }),
    ).toEqual({
      ok: true,
      openingHours: {
        Monday: [{ open: "00:00", close: "23:59" }],
        Tuesday: [],
      },
    });

    expect(
      validateAndNormalizeOpeningHoursObject({
        Monday: [{ open: "Daylight hours", close: "Daylight hours" }],
      }).ok,
    ).toBe(false);
  });
});
