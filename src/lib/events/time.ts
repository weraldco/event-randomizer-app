/**
 * Time-zone helpers. Event dates are typed by organizers as wall-clock times in
 * the event's IANA time zone ("YYYY-MM-DDTHH:mm", the value of an
 * <input type="datetime-local">) and stored as UTC instants.
 */

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** IANA names only ("Asia/Manila", "UTC"); no raw offsets like "+08:00". */
const ZONE_NAME = /^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+)$/;

export function isValidTimeZone(tz: string): boolean {
  if (tz.length > 64 || !ZONE_NAME.test(tz)) return false;
  // supportedValuesOf lists only canonical names (e.g. "Asia/Calcutta"), so ask
  // Intl directly; it also accepts current aliases such as "Asia/Kolkata".
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function listTimeZones(): string[] {
  return Intl.supportedValuesOf("timeZone");
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string) {
  let f = partsFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsFormatters.set(tz, f);
  }
  return f;
}

function wallClock(date: Date, tz: string) {
  const parts: Record<string, number> = {};
  for (const p of formatterFor(tz).formatToParts(date)) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return parts as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
}

/** Offset of `tz` from UTC at `instant`, in milliseconds (e.g. +8h for Manila). */
function offsetAt(instant: number, tz: string): number {
  const w = wallClock(new Date(instant), tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * Converts a wall-clock time in `tz` to a UTC Date. Returns null for malformed
 * input or impossible dates. A time skipped by a daylight-saving jump resolves
 * to an instant next to the jump.
 */
export function zonedToUtc(local: string, tz: string): Date | null {
  const m = LOCAL_INPUT.exec(local);
  if (!m || !isValidTimeZone(tz)) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  // Date.UTC maps years 0-99 to 1900-1999; nothing here needs dates before 1970.
  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;

  const guess = Date.UTC(year, month - 1, day, hour, minute);
  // Reject impossible dates such as Feb 30 (Date.UTC would roll them over).
  if (new Date(guess).getUTCDate() !== day) return null;

  let utc = guess - offsetAt(guess, tz);
  const second = offsetAt(utc, tz);
  if (guess - second !== utc) utc = guess - second;
  return new Date(utc);
}

/** Formats a UTC instant as "YYYY-MM-DDTHH:mm" wall-clock time in `tz`. */
export function utcToZonedInput(date: Date, tz: string): string {
  const w = wallClock(date, tz);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`;
}
