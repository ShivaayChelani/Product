export const DAYS_OF_WEEK = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const VALID_DAY_KEYS = new Set([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "daily",
  "all",
  "everyday",
  "every_day",
]);

export const CLEAR_24H_TOKENS = new Set([
  "24h",
  "24hr",
  "24 hr",
  "24hrs",
  "24 hrs",
  "24hours",
  "24 hours",
  "open 24h",
  "open 24 hrs",
  "open 24hrs",
  "open 24 hours",
  "24 hrs open",
  "24 hours open",
  "24 hrs (open)",
  "24 hours (open)",
]);

export type OpeningWindow = { open: string; close: string };

export const FULL_DAY_WINDOW: OpeningWindow = { open: "00:00", close: "23:59" };

export function isClear24hToken(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  return CLEAR_24H_TOKENS.has(raw.trim().toLowerCase());
}

/**
 * Normalize Excel / spreadsheet clock strings ("7:00:00 AM", "07:00:00") into
 * canonical "HH:MM" strings. Leaves non-clock strings trimmed so strict
 * validators can decide whether they are clear 24h tokens or invalid text.
 */
export function normalizeTimeCell(raw: string): string {
  if (!raw) return "";
  const s = String(raw).trim();
  const ampm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = ampm[2];
    const ap = ampm[3].toUpperCase();
    if (h >= 1 && h <= 12) {
      if (ap === "PM" && h < 12) h += 12;
      if (ap === "AM" && h === 12) h = 0;
      return `${String(h).padStart(2, "0")}:${m}`;
    }
    return s;
  }
  const hms = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (hms) {
    const h = Number(hms[1]);
    const m = Number(hms[2]);
    if (h <= 23 && m <= 59) {
      return `${hms[1].padStart(2, "0")}:${hms[2]}`;
    }
  }
  return s;
}

/**
 * Parse a single clock token ("00:00", "9:00 AM", "17:30", "9am", "9") into
 * minutes since midnight, matching the server's openingHoursWriteSchema.
 */
export function parseClockMinutes(raw: string): number | null {
  const m = String(raw ?? "")
    .trim()
    .toLowerCase()
    .match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  if (Number.isNaN(h) || Number.isNaN(min) || min > 59 || h > 23) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    if (m[3] === "pm" && h < 12) h += 12;
    if (m[3] === "am" && h === 12) h = 0;
  }
  return h * 60 + min;
}

/**
 * Validate and normalize a single {open, close} pair:
 * - Clear 24-hour markers -> { open: "00:00", close: "23:59" }
 * - Clock tokens -> validated & normalized (rejects unclear text or identical open/close)
 */
export function normalizeWindowPair(
  openRaw: string,
  closeRaw: string,
): { ok: true; window: OpeningWindow | null } | { ok: false; error: string } {
  const oTrim = String(openRaw ?? "").trim();
  const cTrim = String(closeRaw ?? "").trim();
  if (!oTrim && !cTrim) return { ok: true, window: null };

  if (isClear24hToken(oTrim) && (isClear24hToken(cTrim) || !cTrim)) {
    return { ok: true, window: { ...FULL_DAY_WINDOW } };
  }

  if (!oTrim || !cTrim) {
    return {
      ok: false,
      error: `incomplete opening hours ("${oTrim}" - "${cTrim}") — provide both opening and closing times or "24 hours"`,
    };
  }

  const oNorm = normalizeTimeCell(oTrim);
  const cNorm = normalizeTimeCell(cTrim);
  const oMin = parseClockMinutes(oNorm);
  const cMin = parseClockMinutes(cNorm);
  if (oMin == null || cMin == null) {
    return {
      ok: false,
      error: `invalid opening hours ("${oTrim}" - "${cTrim}") — use times like "09:00", "9:00 AM", or "24 hours"`,
    };
  }
  if (oMin === cMin) {
    return {
      ok: false,
      error: `identical opening and closing times ("${oTrim}") — mark the day closed instead`,
    };
  }
  return { ok: true, window: { open: oNorm, close: cNorm } };
}

export function parseDayTextToWindows(
  rawText: string,
): { ok: true; windows: OpeningWindow[] } | { ok: false; error: string } {
  const text = rawText.trim();
  if (!text || /^(closed|close|off)$/i.test(text)) {
    return { ok: true, windows: [] };
  }
  if (isClear24hToken(text)) {
    return { ok: true, windows: [{ ...FULL_DAY_WINDOW }] };
  }
  const parts = text
    .split(/\s*(?:[-–—]|to)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 2) {
    return {
      ok: false,
      error: `unrecognized opening hours "${text}" — use "HH:MM - HH:MM", "Closed", or "24 hours"`,
    };
  }
  const norm = normalizeWindowPair(parts[0], parts[1]);
  if (!norm.ok) return norm;
  return { ok: true, windows: norm.window ? [norm.window] : [] };
}

export function validateAndNormalizeOpeningHoursObject(
  raw: unknown,
): { ok: true; openingHours: Record<string, OpeningWindow[]> } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "opening_hours must be an object keyed by day of week" };
  }
  const out: Record<string, OpeningWindow[]> = {};
  for (const [dayKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_DAY_KEYS.has(dayKey.toLowerCase())) {
      return { ok: false, error: `unknown day key "${dayKey}" in opening_hours` };
    }
    if (typeof value === "string") {
      const parsed = parseDayTextToWindows(value);
      if (!parsed.ok) return { ok: false, error: `${dayKey}: ${parsed.error}` };
      out[dayKey] = parsed.windows;
      continue;
    }
    if (!Array.isArray(value)) {
      return { ok: false, error: `${dayKey}: opening_hours day value must be an array or range string` };
    }
    const windows: OpeningWindow[] = [];
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return { ok: false, error: `${dayKey}: invalid shift entry in opening_hours` };
      }
      const win = item as Record<string, unknown>;
      const openStr = typeof win.open === "string" ? win.open : "";
      const closeStr = typeof win.close === "string" ? win.close : "";
      if (!openStr.trim() && !closeStr.trim()) {
        return { ok: false, error: `${dayKey}: empty shift window in opening_hours` };
      }
      const res = normalizeWindowPair(openStr, closeStr);
      if (!res.ok) return { ok: false, error: `${dayKey}: ${res.error}` };
      if (res.window) windows.push(res.window);
    }
    out[dayKey] = windows;
  }
  return { ok: true, openingHours: out };
}
