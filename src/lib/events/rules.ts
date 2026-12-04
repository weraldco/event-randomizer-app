/**
 * Pure event rules: parsing the settings form, the date rules, the derived
 * stage of an event, and which settings may change at each stage.
 * No database or framework imports, so it is easy to test.
 */
import { DEFAULT_CURRENCY, fromMinor, isValidCurrency, toMinor } from "./money";
import { isValidTimeZone, utcToZonedInput, zonedToUtc } from "./time";

const HOUR = 60 * 60 * 1000;
export const MIN_DRAW_GAP_MS = HOUR; // approved rule: draw >= joining close + 1h
export const MAX_SCHEDULE_AHEAD_MS = 2 * 365 * 24 * HOUR;
export const NAME_MAX = 120;
export const DESCRIPTION_MAX = 1000;
export const DEFAULT_TIMEZONE = "Asia/Manila";

export const EVENT_MODES = ["wishlist", "surprise"] as const;
export type EventMode = (typeof EVENT_MODES)[number];

export const SETTINGS_FIELDS = [
  "name",
  "description",
  "mode",
  "budget",
  "currency",
  "timezone",
  "joiningOpensAt",
  "joiningClosesAt",
  "drawAt",
  "exchangeAt",
  "revealEnabled",
  "revealAt",
] as const;
export type SettingsField = (typeof SETTINGS_FIELDS)[number];

/** Message keys under "EventForm.errors" in messages/*.json. */
export type FieldError =
  | "required"
  | "tooLong"
  | "invalidMode"
  | "invalidBudget"
  | "invalidCurrency"
  | "invalidTimeZone"
  | "invalidDate"
  | "closeBeforeOpen"
  | "drawTooSoon"
  | "inPast"
  | "tooFarAhead"
  | "exchangeBeforeDraw"
  | "revealBeforeDraw"
  | "locked";

export type FieldErrors = Partial<Record<SettingsField, FieldError>>;

export type EventSettings = {
  name: string;
  description: string | null;
  mode: EventMode;
  budgetMinor: number;
  currency: string;
  timezone: string;
  joiningOpensAt: Date;
  joiningClosesAt: Date;
  drawAt: Date;
  exchangeAt: Date | null;
  revealEnabled: boolean;
  revealAt: Date | null;
};

/** The stored fields the rules need (a subset of the events row). */
export type EventState = EventSettings & {
  status: "draft" | "published" | "drawn" | "completed";
  drawnAt: Date | null;
};

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

export type EventPhase =
  | "draft"
  | "scheduled" // published, joining hasn't opened yet
  | "joining_open"
  | "joining_closed"
  | "drawing" // draw time reached, draw not recorded yet
  | "drawn"
  | "completed";

export function getPhase(
  e: Pick<EventState, "status" | "joiningOpensAt" | "joiningClosesAt" | "drawAt" | "drawnAt">,
  now: Date,
): EventPhase {
  if (e.status === "completed") return "completed";
  if (e.status === "drawn" || e.drawnAt) return "drawn";
  if (e.status === "draft") return "draft";
  const t = now.getTime();
  if (t < e.joiningOpensAt.getTime()) return "scheduled";
  if (t < e.joiningClosesAt.getTime()) return "joining_open";
  if (t < e.drawAt.getTime()) return "joining_closed";
  return "drawing";
}

export type EditStage = "draft" | "before_draw" | "after_draw";

/**
 * "after_draw" means the draw has actually been recorded. A published event
 * whose draw time has passed but that hasn't been drawn (too few people, or
 * rules that make a draw impossible) stays in "before_draw", so organizers can
 * add people or move the dates and let joining and the draw try again.
 */
export function getEditStage(e: Pick<EventState, "status" | "drawnAt">): EditStage {
  if (e.status === "draft") return "draft";
  if (e.status !== "published" || e.drawnAt) return "after_draw";
  return "before_draw";
}

const AFTER_DRAW_EDITABLE: ReadonlySet<SettingsField> = new Set([
  "name",
  "description",
  "exchangeAt",
  "revealEnabled",
  "revealAt",
]);

/**
 * Fields that can't change right now. Approved rules:
 * - draft: everything editable
 * - published, before the draw: mode and currency locked (people's wishlists and
 *   prices depend on them); the joining-open time is locked once joining opened
 * - after the draw: only name, description, exchange day and reveal editable
 */
export function lockedFields(
  e: Pick<EventState, "status" | "drawAt" | "drawnAt" | "joiningOpensAt">,
  now: Date,
): Set<SettingsField> {
  const stage = getEditStage(e);
  if (stage === "draft") return new Set();
  if (stage === "after_draw") return new Set(SETTINGS_FIELDS.filter((f) => !AFTER_DRAW_EDITABLE.has(f)));
  const locked = new Set<SettingsField>(["mode", "currency"]);
  if (e.joiningOpensAt.getTime() <= now.getTime()) locked.add("joiningOpensAt");
  return locked;
}

// ---------------------------------------------------------------------------
// Parsing and validation
// ---------------------------------------------------------------------------

export type RawSettings = Partial<Record<SettingsField, string>>;

/** Reads the settings fields from a submitted form; anything else is ignored. */
export function rawSettingsFromForm(form: FormData): RawSettings {
  const raw: RawSettings = {};
  for (const field of SETTINGS_FIELDS) {
    const v = form.get(field);
    if (typeof v === "string") raw[field] = v;
  }
  return raw;
}

export type ParseResult = { ok: true; settings: EventSettings } | { ok: false; errors: FieldErrors };

const settingsKey = (f: SettingsField): keyof EventSettings => (f === "budget" ? "budgetMinor" : f);

function sameValue(a: unknown, b: unknown) {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

/**
 * Parses and validates settings.
 *
 * - Creating: pass no `current`; every rule applies.
 * - Editing: pass the stored event. Locked fields left out of the form
 *   (disabled inputs aren't submitted) keep their stored value; a locked field
 *   submitted with a different value is an error. Future-time rules apply only
 *   to dates that change, so an unchanged past date doesn't block other edits.
 */
export function parseSettings(raw: RawSettings, opts: { now: Date; current?: EventState }): ParseResult {
  const { now, current } = opts;
  const locked = current ? lockedFields(current, now) : new Set<SettingsField>();
  const keepStored = (f: SettingsField) => current !== undefined && locked.has(f) && raw[f] === undefined;
  const errors: FieldErrors = {};
  const s: Partial<EventSettings> = {};
  const text = (f: SettingsField) => (raw[f] ?? "").trim();

  // Name and description
  // The name appears in email subjects, so control characters (newlines, tabs)
  // are collapsed to single spaces.
  const name = text("name").replace(/[\p{Cc}\s]+/gu, " ");
  if (!name) errors.name = "required";
  else if (name.length > NAME_MAX) errors.name = "tooLong";
  else s.name = name;

  const description = text("description");
  if (description.length > DESCRIPTION_MAX) errors.description = "tooLong";
  else s.description = description || null;

  // Mode
  const mode = text("mode") || "wishlist";
  if (!(EVENT_MODES as readonly string[]).includes(mode)) errors.mode = "invalidMode";
  else s.mode = mode as EventMode;

  // Currency and time zone first: the budget and dates are read with them.
  const currency = keepStored("currency") ? current!.currency : (text("currency") || DEFAULT_CURRENCY).toUpperCase();
  if (!isValidCurrency(currency)) errors.currency = "invalidCurrency";
  else s.currency = currency;

  const timezone = keepStored("timezone") ? current!.timezone : text("timezone") || DEFAULT_TIMEZONE;
  if (!isValidTimeZone(timezone)) errors.timezone = "invalidTimeZone";
  else s.timezone = timezone;

  // Budget
  const budget = text("budget");
  if (!budget) errors.budget = "required";
  else if (s.currency) {
    const minor = toMinor(budget, s.currency);
    if (minor === null) errors.budget = "invalidBudget";
    else s.budgetMinor = minor;
  }

  // Dates, typed as wall-clock times in the event's time zone
  const date = (f: SettingsField, required: boolean): Date | null | undefined => {
    const v = text(f);
    if (!v) {
      if (required) errors[f] = "required";
      return required ? undefined : null;
    }
    if (!s.timezone) return undefined; // time zone error already reported
    // An unchanged wall-clock value keeps the stored instant. During a
    // daylight-saving fall-back hour the same text maps to two instants, so
    // re-parsing it could otherwise shift an untouched date by an hour.
    const storedKey = settingsKey(f);
    const stored = current?.[storedKey];
    if (stored instanceof Date && s.timezone === current?.timezone && v === utcToZonedInput(stored, s.timezone)) {
      return stored;
    }
    const d = zonedToUtc(v, s.timezone);
    if (!d) errors[f] = "invalidDate";
    return d ?? undefined;
  };
  const opens = date("joiningOpensAt", true);
  const closes = date("joiningClosesAt", true);
  const draw = date("drawAt", true);
  const exchange = date("exchangeAt", false);
  const revealEnabled = raw.revealEnabled === "on" || raw.revealEnabled === "true";
  const reveal = date("revealAt", revealEnabled);
  if (opens) s.joiningOpensAt = opens;
  if (closes) s.joiningClosesAt = closes;
  if (draw) s.drawAt = draw;
  if (exchange !== undefined) s.exchangeAt = exchange;
  s.revealEnabled = revealEnabled;
  s.revealAt = revealEnabled ? (reveal ?? null) : null;

  // Locked fields (never name, description, exchange or reveal): keep the
  // stored value when omitted, reject a different value when submitted.
  if (current) {
    for (const f of locked) {
      const key = settingsKey(f);
      if (raw[f] === undefined) {
        (s as Record<string, unknown>)[key] = current[key];
        delete errors[f];
      } else if (!sameValue(s[key], current[key])) {
        errors[f] = "locked";
      }
    }
  }

  // Timeline rules
  const changed = (k: keyof EventSettings) => !current || !sameValue(s[k], current[k]);
  const t = now.getTime();
  if (s.joiningOpensAt && s.joiningClosesAt && s.joiningClosesAt <= s.joiningOpensAt) {
    errors.joiningClosesAt ??= "closeBeforeOpen";
  }
  if (s.joiningClosesAt && changed("joiningClosesAt") && s.joiningClosesAt.getTime() <= t) {
    errors.joiningClosesAt ??= "inPast";
  }
  for (const k of ["joiningOpensAt", "joiningClosesAt", "exchangeAt", "revealAt"] as const) {
    const d = s[k];
    if (d && changed(k) && d.getTime() > t + MAX_SCHEDULE_AHEAD_MS) errors[k] ??= "tooFarAhead";
  }
  if (s.drawAt) {
    if (s.joiningClosesAt && s.drawAt.getTime() < s.joiningClosesAt.getTime() + MIN_DRAW_GAP_MS) {
      errors.drawAt ??= "drawTooSoon";
    }
    if (changed("drawAt") && s.drawAt.getTime() <= t) errors.drawAt ??= "inPast";
    if (changed("drawAt") && s.drawAt.getTime() > t + MAX_SCHEDULE_AHEAD_MS) errors.drawAt ??= "tooFarAhead";
    if (s.exchangeAt && s.exchangeAt < s.drawAt) errors.exchangeAt ??= "exchangeBeforeDraw";
    if (s.revealAt && s.revealAt < s.drawAt) errors.revealAt ??= "revealBeforeDraw";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, settings: s as EventSettings };
}

/** Why a draft can't be published yet, if anything. */
export function publishBlocker(
  e: Pick<EventState, "status" | "joiningClosesAt" | "drawAt">,
  now: Date,
): "notDraft" | "datesPassed" | null {
  if (e.status !== "draft") return "notDraft";
  if (e.joiningClosesAt.getTime() <= now.getTime() || e.drawAt.getTime() <= now.getTime()) return "datesPassed";
  return null;
}

// ---------------------------------------------------------------------------
// Form values
// ---------------------------------------------------------------------------

export type FormValues = Record<SettingsField, string>;

/** A stored event as form values (dates as wall-clock times in its time zone). */
export function toFormValues(e: EventSettings): FormValues {
  const at = (d: Date | null) => (d ? utcToZonedInput(d, e.timezone) : "");
  return {
    name: e.name,
    description: e.description ?? "",
    mode: e.mode,
    budget: fromMinor(e.budgetMinor, e.currency),
    currency: e.currency,
    timezone: e.timezone,
    joiningOpensAt: at(e.joiningOpensAt),
    joiningClosesAt: at(e.joiningClosesAt),
    drawAt: at(e.drawAt),
    exchangeAt: at(e.exchangeAt),
    revealEnabled: e.revealEnabled ? "on" : "",
    revealAt: at(e.revealAt),
  };
}

/**
 * Suggested values for a new event: joining opens at the next full hour, closes
 * a week later at 18:00, and the draw is the next day at 18:00 (Manila time).
 */
export function defaultFormValues(now: Date): FormValues {
  const tz = DEFAULT_TIMEZONE;
  const nextHour = new Date(Math.ceil(now.getTime() / HOUR) * HOUR);
  const opens = utcToZonedInput(nextHour, tz);
  const dayPlus = (days: number) => {
    const local = utcToZonedInput(new Date(nextHour.getTime() + days * 24 * HOUR), tz);
    return `${local.slice(0, 10)}T18:00`;
  };
  return {
    name: "",
    description: "",
    mode: "wishlist",
    budget: "500",
    currency: DEFAULT_CURRENCY,
    timezone: tz,
    joiningOpensAt: opens,
    joiningClosesAt: dayPlus(7),
    drawAt: dayPlus(8),
    exchangeAt: "",
    revealEnabled: "",
    revealAt: "",
  };
}
