import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { actionLimits, assignments } from "@/db/schema";
import { completeFinishedEvents, drawOnVisit, runDueDraws } from "@/lib/draw/scheduler";
import type { RawSettings } from "@/lib/events/rules";
import { createEvent, getEventAccess, type OrganizerIdentity, publishEvent } from "@/lib/events/service";
import { addInvitee, joinEvent, listInvitees } from "@/lib/participants/service";
import { createUser, resetDb } from "../helpers/db";

const NOW = new Date("2026-11-30T00:00:00Z");
const JOINING = new Date("2026-12-05T00:00:00Z");
const BEFORE_DRAW = new Date("2026-12-11T09:00:00Z");
const DRAW_TIME = new Date("2026-12-11T10:00:00Z"); // 18:00 in Manila
const AFTER_DRAW = new Date("2026-12-11T11:00:00Z");

const form = (overrides: RawSettings = {}): RawSettings => ({
  name: "Office Exchange",
  mode: "wishlist",
  budget: "500",
  currency: "PHP",
  timezone: "Asia/Manila",
  joiningOpensAt: "2026-12-01T09:00",
  joiningClosesAt: "2026-12-10T18:00",
  drawAt: "2026-12-11T18:00",
  exchangeAt: "2026-12-25T17:00",
  ...overrides,
});

const LATER = { joiningClosesAt: "2026-12-18T18:00", drawAt: "2026-12-20T18:00" };

let owner: OrganizerIdentity;

/** A published event with `joined` people who joined. */
async function setup(joined: number, overrides: RawSettings = {}, publish = true) {
  const r = await createEvent(owner, form(overrides), NOW);
  if (!r.ok) throw new Error("fixture");
  if (publish) await publishEvent(owner, r.eventId, NOW);
  for (let i = 0; i < joined; i++) {
    if (!publish) break; // nobody can join a draft
    const added = await addInvitee(owner, r.eventId, { displayName: `Person ${i}`, email: "" });
    if (!added.ok) throw new Error("fixture");
    const row = (await listInvitees((await getEventAccess(owner, r.eventId))!)).find((p) => p.id === added.id)!;
    const j = await joinEvent(row.token, { nickname: `nick${i}`, pin: "1234", pinConfirm: "1234" }, "en", JOINING);
    if (!j.ok) throw new Error("fixture");
  }
  return r.eventId;
}

const drawnCount = async (eventId: string) =>
  (await db.select().from(assignments).where(eq(assignments.eventId, eventId))).length;
const status = async (eventId: string) => (await getEventAccess(owner, eventId))!.event.status;

beforeEach(async () => {
  await resetDb();
  const u = await createUser({ email: "owner@example.com", emailVerified: true });
  owner = { id: u.id, email: u.email, emailVerified: true };
});
afterAll(closeDb);

describe("runDueDraws (daily sweep)", () => {
  it("draws due events only, and leaves out events with too few people", async () => {
    const a = await setup(5);
    const b = await setup(4);
    const notDue = await setup(5, LATER);
    const draft = await setup(0, {}, false);
    const tooFew = await setup(2);

    expect(await runDueDraws(AFTER_DRAW)).toEqual({ due: 2, drawn: 2, couldNotRun: 0 });
    expect(await drawnCount(a)).toBe(5);
    expect(await drawnCount(b)).toBe(4);
    for (const id of [notDue, draft, tooFew]) expect(await drawnCount(id)).toBe(0);
    expect(await status(notDue)).toBe("published");
    expect(await status(draft)).toBe("draft");
    expect(await status(tooFew)).toBe("published");
  });

  it("is safe to run again: nothing is drawn twice", async () => {
    const a = await setup(5);
    await runDueDraws(AFTER_DRAW);
    const second = await runDueDraws(AFTER_DRAW);
    expect(second).toEqual({ due: 0, drawn: 0, couldNotRun: 0 });
    expect(await drawnCount(a)).toBe(5);
  });

  it("draws each event once even when several sweeps run at the same moment", async () => {
    const ids = [await setup(4), await setup(5), await setup(3)];
    const sweeps = await Promise.all([runDueDraws(AFTER_DRAW), runDueDraws(AFTER_DRAW), runDueDraws(AFTER_DRAW)]);
    expect(sweeps.reduce((sum, s) => sum + s.drawn, 0)).toBe(3);
    expect(await Promise.all(ids.map(drawnCount))).toEqual([4, 5, 3]);
  });

  it("isn't starved by older events that can't be drawn", async () => {
    await setup(1);
    await setup(2);
    const healthy = await setup(4, { drawAt: "2026-12-11T19:00" });
    expect(await runDueDraws(new Date("2026-12-11T12:00:00Z"), 1)).toEqual({ due: 1, drawn: 1, couldNotRun: 0 });
    expect(await drawnCount(healthy)).toBe(4);
  });

  it("draws a bounded number per run, oldest first", async () => {
    const first = await setup(4);
    const second = await setup(4, { drawAt: "2026-12-11T19:00" });
    expect(await runDueDraws(AFTER_DRAW, 1)).toEqual({ due: 1, drawn: 1, couldNotRun: 0 });
    expect(await drawnCount(first)).toBe(4);
    expect(await drawnCount(second)).toBe(0);
    expect(await runDueDraws(new Date("2026-12-11T12:00:00Z"), 1)).toEqual({ due: 1, drawn: 1, couldNotRun: 0 });
  });
});

describe("drawOnVisit (first visit after the draw time)", () => {
  it("does nothing before the draw time, and doesn't use up an attempt", async () => {
    const id = await setup(5);
    expect(await drawOnVisit(id, BEFORE_DRAW)).toEqual({ ran: false });
    expect(await drawnCount(id)).toBe(0);
    const attempts = (await db.select().from(actionLimits)).filter((r) => r.key.startsWith("draw-attempt:"));
    expect(attempts).toHaveLength(0);
  });

  it("draws once the time has come, then does nothing more", async () => {
    const id = await setup(5);
    expect(await drawOnVisit(id, DRAW_TIME)).toEqual({ ran: true, result: { ok: true, people: 5, singleCircle: true } });
    expect(await drawnCount(id)).toBe(5);
    expect(await drawOnVisit(id, AFTER_DRAW)).toEqual({ ran: false });
  });

  it("ignores drafts and unknown events", async () => {
    const draft = await setup(0, {}, false);
    expect(await drawOnVisit(draft, AFTER_DRAW)).toEqual({ ran: false });
    expect(await drawOnVisit("00000000-0000-4000-8000-000000000000", AFTER_DRAW)).toEqual({ ran: false });
  });

  it("doesn't retry an undrawable event on every visit, but tries again after a minute", async () => {
    const id = await setup(2);
    expect(await drawOnVisit(id, DRAW_TIME)).toEqual({ ran: true, result: { ok: false, error: "tooFew" } });
    expect(await drawOnVisit(id, new Date(DRAW_TIME.getTime() + 5_000))).toEqual({ ran: false });
    expect(await drawOnVisit(id, new Date(DRAW_TIME.getTime() + 61_000))).toEqual({
      ran: true,
      result: { ok: false, error: "tooFew" },
    });
    expect(await drawnCount(id)).toBe(0);
  });

  it("draws exactly once when many visitors arrive at the same moment", async () => {
    const id = await setup(6);
    const results = await Promise.all(Array.from({ length: 8 }, () => drawOnVisit(id, DRAW_TIME)));
    expect(await drawnCount(id)).toBe(6);
    expect(results.filter((r) => r.ran && r.result.ok)).toHaveLength(1);
  });
});

describe("completeFinishedEvents (daily sweep)", () => {
  const DAY = 24 * 3600 * 1000;
  const EXCHANGE = new Date("2026-12-25T09:00:00Z"); // 17:00 in Manila

  it("completes a drawn event the day after the exchange, not before", async () => {
    const id = await setup(3);
    await runDueDraws(DRAW_TIME);
    expect(await completeFinishedEvents(new Date(EXCHANGE.getTime() + DAY - 1000))).toBe(0);
    expect(await status(id)).toBe("drawn");
    expect(await completeFinishedEvents(new Date(EXCHANGE.getTime() + DAY))).toBe(1);
    expect(await status(id)).toBe("completed");
    expect(await completeFinishedEvents(new Date(EXCHANGE.getTime() + 2 * DAY))).toBe(0);
  });

  it("leaves events without an exchange day open, and undrawn or draft events alone", async () => {
    const noExchange = await setup(3, { exchangeAt: "" });
    const undrawn = await setup(3, LATER);
    const draft = await setup(0, {}, false);
    await runDueDraws(DRAW_TIME);
    await completeFinishedEvents(new Date("2027-06-01T00:00:00Z"));
    expect(await status(noExchange)).toBe("drawn");
    expect(await status(undrawn)).toBe("published");
    expect(await status(draft)).toBe("draft");
  });
});
