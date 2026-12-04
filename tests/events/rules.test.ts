import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fromMinor, toMinor } from "@/lib/events/money";
import {
  defaultFormValues,
  type EventState,
  getEditStage,
  getPhase,
  lockedFields,
  parseSettings,
  publishBlocker,
  type RawSettings,
  toFormValues,
} from "@/lib/events/rules";
import { utcToZonedInput, zonedToUtc } from "@/lib/events/time";

const NOW = new Date("2026-12-01T00:00:00Z"); // 08:00 in Manila
const HOUR = 60 * 60 * 1000;

describe("time zones", () => {
  it("converts Manila wall-clock time to UTC and back", () => {
    const d = zonedToUtc("2026-12-20T18:00", "Asia/Manila");
    expect(d?.toISOString()).toBe("2026-12-20T10:00:00.000Z");
    expect(utcToZonedInput(d!, "Asia/Manila")).toBe("2026-12-20T18:00");
  });

  it("follows daylight saving time", () => {
    expect(zonedToUtc("2026-07-01T12:00", "America/New_York")?.toISOString()).toBe("2026-07-01T16:00:00.000Z");
    expect(zonedToUtc("2026-12-01T12:00", "America/New_York")?.toISOString()).toBe("2026-12-01T17:00:00.000Z");
    // 02:30 doesn't exist on the spring-forward day; it still resolves to a real instant.
    expect(zonedToUtc("2026-03-08T02:30", "America/New_York")).not.toBeNull();
  });

  it("rejects malformed input, impossible dates and unknown zones", () => {
    expect(zonedToUtc("2026-02-30T10:00", "Asia/Manila")).toBeNull();
    expect(zonedToUtc("2026-12-20 18:00", "Asia/Manila")).toBeNull();
    expect(zonedToUtc("2026-12-20T25:00", "Asia/Manila")).toBeNull();
    expect(zonedToUtc("2026-12-20T18:00", "Mars/Olympus")).toBeNull();
  });

  it("round-trips any minute in any of several zones", () => {
    const zones = ["Asia/Manila", "UTC", "America/New_York", "Europe/London", "Australia/Sydney", "Asia/Kolkata"];
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2025, 0, 1) / 60000, max: Date.UTC(2030, 0, 1) / 60000 }),
        fc.constantFrom(...zones),
        (minute, tz) => {
          const local = utcToZonedInput(new Date(minute * 60000), tz);
          const back = zonedToUtc(local, tz);
          expect(back).not.toBeNull();
          // Same wall-clock time (during a fall-back hour either instant is fine).
          expect(utcToZonedInput(back!, tz)).toBe(local);
        },
      ),
    );
  });
});

describe("money", () => {
  it("parses amounts into minor units", () => {
    expect(toMinor("500", "PHP")).toBe(50000);
    expect(toMinor("1,500.50", "PHP")).toBe(150050);
    expect(toMinor(" 0.5 ", "PHP")).toBe(50);
    expect(toMinor("500", "JPY")).toBe(500);
  });

  it("rejects bad amounts", () => {
    for (const bad of ["", "-1", "abc", "1.234", "1e3", "1.2.3", "1000001"]) {
      expect(toMinor(bad, "PHP"), bad).toBeNull();
    }
    expect(toMinor("500.5", "JPY")).toBeNull();
  });

  it("formats minor units back for the form", () => {
    expect(fromMinor(50000, "PHP")).toBe("500");
    expect(fromMinor(150050, "PHP")).toBe("1500.50");
    expect(fromMinor(500, "JPY")).toBe("500");
  });
});

/** A valid form: joining Dec 1 09:00 → Dec 10 18:00, draw Dec 11 18:00 (Manila). */
function rawForm(overrides: RawSettings = {}): RawSettings {
  return {
    name: "Office Exchange",
    description: "",
    mode: "wishlist",
    budget: "500",
    currency: "PHP",
    timezone: "Asia/Manila",
    joiningOpensAt: "2026-12-01T09:00",
    joiningClosesAt: "2026-12-10T18:00",
    drawAt: "2026-12-11T18:00",
    exchangeAt: "",
    revealAt: "",
    ...overrides,
  };
}

function errorsOf(raw: RawSettings, opts: { now?: Date; current?: EventState } = {}) {
  const r = parseSettings(raw, { now: opts.now ?? NOW, current: opts.current });
  return r.ok ? {} : r.errors;
}

function storedEvent(overrides: Partial<EventState> = {}): EventState {
  const r = parseSettings(rawForm(), { now: NOW });
  if (!r.ok) throw new Error("fixture invalid");
  return { ...r.settings, status: "published", drawnAt: null, ...overrides };
}

describe("parsing the settings form", () => {
  it("accepts a valid form and stores UTC instants and minor units", () => {
    const r = parseSettings(rawForm({ description: "  Bring snacks  " }), { now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.settings).toMatchObject({
      name: "Office Exchange",
      description: "Bring snacks",
      budgetMinor: 50000,
      currency: "PHP",
      revealEnabled: false,
      revealAt: null,
      exchangeAt: null,
    });
    expect(r.settings.drawAt.toISOString()).toBe("2026-12-11T10:00:00.000Z");
  });

  it("requires a name, budget and the three main dates", () => {
    expect(errorsOf(rawForm({ name: "  ", budget: "", drawAt: "" }))).toMatchObject({
      name: "required",
      budget: "required",
      drawAt: "required",
    });
  });

  it("enforces at least 1 hour between joining closing and the draw", () => {
    expect(errorsOf(rawForm({ drawAt: "2026-12-10T18:59" })).drawAt).toBe("drawTooSoon");
    expect(errorsOf(rawForm({ drawAt: "2026-12-10T19:00" })).drawAt).toBeUndefined();
  });

  it("requires joining to close after it opens", () => {
    expect(errorsOf(rawForm({ joiningClosesAt: "2026-12-01T09:00" })).joiningClosesAt).toBe("closeBeforeOpen");
  });

  it("rejects a closing or draw time in the past, but allows joining to open in the past", () => {
    expect(errorsOf(rawForm({ joiningOpensAt: "2026-11-01T09:00" }))).toEqual({});
    expect(errorsOf(rawForm({ joiningOpensAt: "2026-11-01T09:00", joiningClosesAt: "2026-11-30T09:00" })).joiningClosesAt).toBe(
      "inPast",
    );
  });

  it("rejects a draw more than 2 years ahead", () => {
    expect(errorsOf(rawForm({ drawAt: "2029-12-11T18:00" })).drawAt).toBe("tooFarAhead");
  });

  it("needs a reveal time on or after the draw when reveal is on", () => {
    expect(errorsOf(rawForm({ revealEnabled: "on" })).revealAt).toBe("required");
    expect(errorsOf(rawForm({ revealEnabled: "on", revealAt: "2026-12-11T17:00" })).revealAt).toBe("revealBeforeDraw");
    expect(errorsOf(rawForm({ revealEnabled: "on", revealAt: "2026-12-25T18:00" }))).toEqual({});
  });

  it("ignores a reveal time when reveal is off", () => {
    const r = parseSettings(rawForm({ revealAt: "2026-12-25T18:00" }), { now: NOW });
    expect(r.ok && r.settings.revealAt).toBeNull();
  });

  it("needs the exchange day on or after the draw", () => {
    expect(errorsOf(rawForm({ exchangeAt: "2026-12-11T17:00" })).exchangeAt).toBe("exchangeBeforeDraw");
  });

  it("rejects unknown modes, currencies and time zones", () => {
    expect(errorsOf(rawForm({ mode: "chaos", currency: "XYZ", timezone: "Mars/Olympus" }))).toMatchObject({
      mode: "invalidMode",
      currency: "invalidCurrency",
      timezone: "invalidTimeZone",
    });
  });

  it("limits name and description length", () => {
    expect(errorsOf(rawForm({ name: "x".repeat(121), description: "y".repeat(1001) }))).toMatchObject({
      name: "tooLong",
      description: "tooLong",
    });
  });
});

describe("event stages", () => {
  const e = storedEvent();
  const opens = e.joiningOpensAt.getTime();
  const closes = e.joiningClosesAt.getTime();
  const draw = e.drawAt.getTime();

  it("derives the stage from status and dates", () => {
    expect(getPhase({ ...e, status: "draft" }, NOW)).toBe("draft");
    expect(getPhase(e, new Date(opens - 1))).toBe("scheduled");
    expect(getPhase(e, new Date(opens))).toBe("joining_open");
    expect(getPhase(e, new Date(closes))).toBe("joining_closed");
    expect(getPhase(e, new Date(draw))).toBe("drawing");
    expect(getPhase({ ...e, status: "drawn", drawnAt: new Date(draw) }, new Date(draw))).toBe("drawn");
  });

  it("locks fields per stage", () => {
    expect(lockedFields({ ...e, status: "draft" }, NOW).size).toBe(0);
    expect([...lockedFields(e, new Date(opens - HOUR))].sort()).toEqual(["currency", "mode"]);
    expect([...lockedFields(e, new Date(opens + HOUR))].sort()).toEqual(["currency", "joiningOpensAt", "mode"]);
    // Past the draw time but not drawn yet (e.g. too few people): still editable, so dates can move.
    expect(getEditStage(e)).toBe("before_draw");
    expect([...lockedFields(e, new Date(draw))].sort()).toEqual(["currency", "joiningOpensAt", "mode"]);
    // Once drawn, only name, description, exchange day and reveal can change.
    const drawn = { ...e, status: "drawn" as const, drawnAt: new Date(draw) };
    expect(getEditStage(drawn)).toBe("after_draw");
    expect([...lockedFields(drawn, new Date(draw))].sort()).toEqual(
      ["budget", "currency", "drawAt", "joiningClosesAt", "joiningOpensAt", "mode", "timezone"].sort(),
    );
  });
});

describe("editing a published event", () => {
  const current = storedEvent();
  const duringJoining = new Date("2026-12-05T00:00:00Z");

  it("rejects changing the mode or currency once published", () => {
    expect(errorsOf(rawForm({ mode: "surprise", currency: "USD" }), { now: duringJoining, current })).toMatchObject({
      mode: "locked",
      currency: "locked",
    });
  });

  it("keeps stored values for locked fields left out of the form", () => {
    const raw = rawForm();
    delete raw.mode;
    delete raw.currency;
    delete raw.joiningOpensAt;
    const r = parseSettings(raw, { now: duringJoining, current });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.settings.mode).toBe("wishlist");
      expect(r.settings.joiningOpensAt).toEqual(current.joiningOpensAt);
    }
  });

  it("allows extending the joining deadline and moving the draw", () => {
    expect(
      errorsOf(rawForm({ joiningClosesAt: "2026-12-12T18:00", drawAt: "2026-12-13T18:00" }), { now: duringJoining, current }),
    ).toEqual({});
  });

  it("after the draw, allows renaming even though the dates are in the past", () => {
    const afterDraw = new Date(current.drawAt.getTime() + HOUR);
    const drawn = { ...current, status: "drawn" as const, drawnAt: current.drawAt };
    expect(errorsOf(rawForm({ name: "Renamed" }), { now: afterDraw, current: drawn })).toEqual({});
    expect(errorsOf(rawForm({ drawAt: "2026-12-20T18:00" }), { now: afterDraw, current: drawn }).drawAt).toBe("locked");
  });
});

describe("publishing", () => {
  it("only publishes drafts whose closing and draw times are still ahead", () => {
    const draft = storedEvent({ status: "draft" });
    expect(publishBlocker(draft, NOW)).toBeNull();
    expect(publishBlocker(draft, new Date(draft.joiningClosesAt.getTime()))).toBe("datesPassed");
    expect(publishBlocker(storedEvent(), NOW)).toBe("notDraft");
  });
});

describe("form values", () => {
  it("suggests defaults that pass validation", () => {
    const now = new Date("2026-12-04T05:17:00Z");
    const values = defaultFormValues(now);
    expect(values.joiningOpensAt).toBe("2026-12-04T14:00");
    expect(parseSettings({ ...values, name: "Party" }, { now }).ok).toBe(true);
  });

  it("round-trips a stored event through the form", () => {
    const stored = storedEvent({ revealEnabled: true, revealAt: new Date("2026-12-25T10:00:00Z") });
    const r = parseSettings(toFormValues(stored), { now: NOW });
    expect(r.ok && { ...r.settings, status: stored.status, drawnAt: stored.drawnAt }).toEqual(stored);
  });
});

describe("review fixes", () => {
  it("collapses newlines and control characters in the name (it goes into email subjects)", () => {
    const r = parseSettings(rawForm({ name: "  Party\r\nBcc: someone\t now " }), { now: NOW });
    expect(r.ok && r.settings.name).toBe("Party Bcc: someone now");
  });

  it("rejects years before 1970 instead of mapping them to the 1900s", () => {
    expect(zonedToUtc("0050-12-20T18:00", "Asia/Manila")).toBeNull();
  });

  it("caps every date at 2 years ahead, not just the draw", () => {
    expect(errorsOf(rawForm({ exchangeAt: "2029-12-11T18:00" })).exchangeAt).toBe("tooFarAhead");
  });

  it("keeps an unchanged date's exact instant during a daylight-saving fall-back hour", () => {
    // 01:30 on 1 Nov 2026 happens twice in New York; store the second one (EST).
    const tz = "America/New_York";
    const base = parseSettings(
      rawForm({
        timezone: tz,
        joiningOpensAt: "2026-10-20T09:00",
        joiningClosesAt: "2026-10-30T18:00",
        drawAt: "2026-10-31T12:00",
      }),
      { now: new Date("2026-10-01T00:00:00Z") },
    );
    if (!base.ok) throw new Error("fixture invalid");
    const secondOccurrence = new Date("2026-11-01T06:30:00Z");
    const current: EventState = { ...base.settings, exchangeAt: secondOccurrence, status: "published", drawnAt: null };

    const r = parseSettings(toFormValues(current), { now: new Date("2026-10-25T00:00:00Z"), current });
    expect(r.ok && r.settings.exchangeAt?.toISOString()).toBe(secondOccurrence.toISOString());
  });
});
