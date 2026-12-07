import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { assignments, events, exclusions, participantSessions, participants } from "@/db/schema";
import type { Pair } from "@/lib/draw/draw";
import { addExclusion, dropOut, getDrawStatus, listExclusions, removeExclusion, runDraw } from "@/lib/draw/service";
import type { RawSettings } from "@/lib/events/rules";
import { createEvent, getEventAccess, type OrganizerIdentity, publishEvent, updateEvent } from "@/lib/events/service";
import { MAX_EXCLUSIONS_PER_EVENT } from "@/lib/limits";
import {
  addInvitee,
  isDeviceSignedIn,
  joinEvent,
  listInvitees,
  removeInvitee,
  resolveInvite,
} from "@/lib/participants/service";
import { createUser, resetDb } from "../helpers/db";

const NOW = new Date("2026-11-30T00:00:00Z");
const JOINING = new Date("2026-12-05T00:00:00Z");
const DRAW_TIME = new Date("2026-12-11T10:00:00Z"); // 18:00 in Manila
const AFTER_DRAW = new Date("2026-12-12T00:00:00Z");
const AFTER_EXCHANGE = new Date("2026-12-20T00:00:00Z");

const form = (overrides: RawSettings = {}): RawSettings => ({
  name: "Office Exchange",
  mode: "wishlist",
  budget: "500",
  currency: "PHP",
  timezone: "Asia/Manila",
  joiningOpensAt: "2026-12-01T09:00",
  joiningClosesAt: "2026-12-10T18:00",
  drawAt: "2026-12-11T18:00",
  exchangeAt: "2026-12-19T17:00",
  ...overrides,
});

let owner: OrganizerIdentity;

type Person = { id: string; token: string; device: string | null };

/** A published event with `joined` people who joined and `invitedOnly` who didn't. */
async function setup(joined: number, invitedOnly = 0, overrides: RawSettings = {}) {
  const r = await createEvent(owner, form(overrides), NOW);
  if (!r.ok) throw new Error("fixture");
  await publishEvent(owner, r.eventId, NOW);
  const people: Person[] = [];
  for (let i = 0; i < joined + invitedOnly; i++) {
    const added = await addInvitee(owner, r.eventId, { displayName: `Person ${i}`, email: "" });
    if (!added.ok) throw new Error("fixture");
    const row = (await listInvitees((await getEventAccess(owner, r.eventId))!)).find((p) => p.id === added.id)!;
    let device: string | null = null;
    if (i < joined) {
      const j = await joinEvent(row.token, { nickname: `nick${i}`, pin: "1234", pinConfirm: "1234" }, "en", JOINING);
      if (!j.ok) throw new Error("fixture");
      device = j.deviceToken;
    }
    people.push({ id: row.id, token: row.token, device });
  }
  return { eventId: r.eventId, people };
}

const picks = async (eventId: string) =>
  (await db.select().from(assignments).where(eq(assignments.eventId, eventId))).map((a) => ({
    giver: a.giverId,
    receiver: a.receiverId,
    reassignedAt: a.reassignedAt,
  }));

const statusOf = async (eventId: string) => getDrawStatus((await getEventAccess(owner, eventId))!);

/** Who drew whom must be valid: a permutation with no self-picks and no excluded pairs. */
function expectValidDraw(ids: string[], rules: Pair[], draw: { giver: string; receiver: string }[]) {
  const banned = new Set(rules.flatMap((r) => [`${r.a}>${r.b}`, `${r.b}>${r.a}`]));
  expect(draw).toHaveLength(ids.length);
  expect(new Set(draw.map((d) => d.giver))).toEqual(new Set(ids));
  expect(new Set(draw.map((d) => d.receiver))).toEqual(new Set(ids));
  for (const d of draw) {
    expect(d.giver).not.toBe(d.receiver);
    expect(banned.has(`${d.giver}>${d.receiver}`)).toBe(false);
  }
}

const pairOf = (x: string, y: string): Pair => {
  const [a, b] = [x, y].sort();
  return { a, b };
};

beforeEach(async () => {
  await resetDb();
  const u = await createUser({ email: "owner@example.com", emailVerified: true });
  owner = { id: u.id, email: u.email, emailVerified: true };
});
afterAll(closeDb);

describe("exclusion rules", () => {
  it("adds, lists and removes a rule, whichever order the two people are given", async () => {
    const { eventId, people } = await setup(4);
    expect(await addExclusion(owner, eventId, people[1].id, people[0].id)).toEqual({ ok: true });
    const list = await listExclusions((await getEventAccess(owner, eventId))!);
    expect(list).toHaveLength(1);
    expect([list[0].aName, list[0].bName].sort()).toEqual(["Person 0", "Person 1"]);

    expect(await addExclusion(owner, eventId, people[0].id, people[1].id)).toEqual({
      ok: false,
      error: "alreadyExists",
    });
    expect(await removeExclusion(owner, eventId, list[0].id)).toEqual({ ok: true });
    expect(await listExclusions((await getEventAccess(owner, eventId))!)).toHaveLength(0);
    expect(await removeExclusion(owner, eventId, list[0].id)).toEqual({ ok: false, error: "notFound" });
  });

  it("refuses the same person twice, strangers, and malformed ids", async () => {
    const a = await setup(4);
    const b = await setup(3);
    expect(await addExclusion(owner, a.eventId, a.people[0].id, a.people[0].id)).toEqual({
      ok: false,
      error: "samePerson",
    });
    // A person from another event can't be used.
    expect(await addExclusion(owner, a.eventId, a.people[0].id, b.people[0].id)).toEqual({
      ok: false,
      error: "notFound",
    });
    expect(await addExclusion(owner, a.eventId, "nope", a.people[1].id)).toEqual({ ok: false, error: "notFound" });
  });

  it("only organizers can manage rules", async () => {
    const { eventId, people } = await setup(4);
    const stranger = await createUser({ email: "stranger@example.com", emailVerified: true });
    const org = { id: stranger.id, email: stranger.email, emailVerified: true };
    expect(await addExclusion(org, eventId, people[0].id, people[1].id)).toEqual({ ok: false, error: "notFound" });
    await addExclusion(owner, eventId, people[0].id, people[1].id);
    const [rule] = await listExclusions((await getEventAccess(owner, eventId))!);
    expect(await removeExclusion(org, eventId, rule.id)).toEqual({ ok: false, error: "notFound" });
  });

  it("refuses a rule that would leave no valid draw", async () => {
    const { eventId, people } = await setup(3);
    // With 3 people everyone must draw both others in a circle; one rule is already too many.
    expect(await addExclusion(owner, eventId, people[0].id, people[1].id)).toEqual({
      ok: false,
      error: "blocksDraw",
    });
    expect(await listExclusions((await getEventAccess(owner, eventId))!)).toHaveLength(0);
  });

  it("accepts rules while there are too few people to judge", async () => {
    const { eventId, people } = await setup(2);
    expect(await addExclusion(owner, eventId, people[0].id, people[1].id)).toEqual({ ok: true });
  });

  it(`allows at most ${MAX_EXCLUSIONS_PER_EVENT} rules per event`, async () => {
    const { eventId, people } = await setup(0, 12);
    const pairs: Pair[] = [];
    for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) pairs.push(pairOf(people[i].id, people[j].id));
    // Fill the limit directly (which rules fit depends on the draw staying possible), then try one more.
    await db
      .insert(exclusions)
      .values(pairs.slice(0, MAX_EXCLUSIONS_PER_EVENT).map((p) => ({ eventId, participantAId: p.a, participantBId: p.b })));
    const next = pairs[MAX_EXCLUSIONS_PER_EVENT];
    expect(await addExclusion(owner, eventId, next.a, next.b)).toEqual({ ok: false, error: "ruleLimit" });
  });

  it("deleting a person removes their rules", async () => {
    const { eventId, people } = await setup(5);
    await addExclusion(owner, eventId, people[0].id, people[1].id);
    await removeInvitee(owner, eventId, people[0].id);
    expect(await db.select().from(exclusions).where(eq(exclusions.eventId, eventId))).toHaveLength(0);
  });
});

describe("draw status", () => {
  it("reports too few people, ready, and drawn", async () => {
    const few = await setup(2, 2);
    expect(await statusOf(few.eventId)).toEqual({ state: "tooFew", joined: 2 });

    const enough = await setup(5);
    expect(await statusOf(enough.eventId)).toEqual({ state: "ready", joined: 5 });
    await runDraw(enough.eventId, DRAW_TIME);
    expect(await statusOf(enough.eventId)).toEqual({ state: "drawn", people: 5 });
  });

  it("judges the rules against the people who actually joined", async () => {
    // 3 joined + 3 invited. Person 0 avoids 1 and 2: fine for all 6, impossible for the 3 who joined.
    const { eventId, people } = await setup(3, 3);
    for (const other of [1, 2]) {
      expect(await addExclusion(owner, eventId, people[0].id, people[other].id)).toEqual({ ok: true });
    }
    expect(await statusOf(eventId)).toEqual({ state: "impossible", joined: 3 });
  });
});

describe("runDraw", () => {
  it("draws only the people who joined, honoring the rules", async () => {
    const { eventId, people } = await setup(8, 2);
    const rules: Pair[] = [];
    for (const [x, y] of [
      [0, 1],
      [2, 3],
      [4, 5],
    ]) {
      await addExclusion(owner, eventId, people[x].id, people[y].id);
      rules.push(pairOf(people[x].id, people[y].id));
    }
    expect(await runDraw(eventId, DRAW_TIME)).toEqual({ ok: true, people: 8, singleCircle: true });
    expectValidDraw(
      people.slice(0, 8).map((p) => p.id),
      rules,
      await picks(eventId),
    );
    const access = (await getEventAccess(owner, eventId))!;
    expect(access.event.status).toBe("drawn");
    expect(access.event.drawnAt).toEqual(DRAW_TIME);
  });

  it("only runs when due, published and not already drawn", async () => {
    const { eventId } = await setup(5);
    expect(await runDraw(eventId, JOINING)).toEqual({ ok: false, error: "notDue" });
    expect(await runDraw("nope", DRAW_TIME)).toEqual({ ok: false, error: "notFound" });

    const draft = await createEvent(owner, form(), NOW);
    if (!draft.ok) throw new Error("fixture");
    expect(await runDraw(draft.eventId, DRAW_TIME)).toEqual({ ok: false, error: "notPublished" });

    expect((await runDraw(eventId, DRAW_TIME)).ok).toBe(true);
    expect(await runDraw(eventId, AFTER_DRAW)).toEqual({ ok: false, error: "alreadyDrawn" });
    expect(await picks(eventId)).toHaveLength(5);
  });

  it("draws exactly once even when triggered many times at the same moment", async () => {
    const { eventId } = await setup(6);
    const results = await Promise.all(Array.from({ length: 6 }, () => runDraw(eventId, DRAW_TIME)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "alreadyDrawn")).toHaveLength(5);
    expect(await picks(eventId)).toHaveLength(6);
  });

  it("leaves the event undrawn when too few people joined, then works once there are enough", async () => {
    const { eventId, people } = await setup(2, 2);
    expect(await runDraw(eventId, DRAW_TIME)).toEqual({ ok: false, error: "tooFew" });
    expect((await getEventAccess(owner, eventId))!.event.status).toBe("published");
    expect(await picks(eventId)).toHaveLength(0);

    // Past the draw time but undrawn: dates can move, so the others can still join.
    const moved = await updateEvent(
      owner,
      eventId,
      form({ joiningClosesAt: "2026-12-14T18:00", drawAt: "2026-12-15T18:00", exchangeAt: "2026-12-19T17:00" }),
      AFTER_DRAW,
    );
    expect(moved.ok).toBe(true);
    const late = await joinEvent(people[2].token, { nickname: "late", pin: "1234", pinConfirm: "1234" }, "en", AFTER_DRAW);
    expect(late.ok).toBe(true);
    expect(await runDraw(eventId, new Date("2026-12-15T11:00:00Z"))).toEqual({ ok: true, people: 3, singleCircle: true });
  });

  it("leaves the event undrawn when the rules make a draw impossible", async () => {
    const { eventId, people } = await setup(3, 3);
    for (const other of [1, 2]) await addExclusion(owner, eventId, people[0].id, people[other].id);
    expect(await runDraw(eventId, DRAW_TIME)).toEqual({ ok: false, error: "impossible" });
    expect((await getEventAccess(owner, eventId))!.event.status).toBe("published");
    expect(await picks(eventId)).toHaveLength(0);
  });

  it("falls back to smaller circles when rules rule out a single circle", async () => {
    const { eventId, people } = await setup(6);
    for (const x of [0, 1, 2]) for (const y of [3, 4, 5]) await addExclusion(owner, eventId, people[x].id, people[y].id);
    expect(await runDraw(eventId, DRAW_TIME)).toEqual({ ok: true, people: 6, singleCircle: false });
  });

  it("locks the rules and the people list after the draw", async () => {
    const { eventId, people } = await setup(5);
    await runDraw(eventId, DRAW_TIME);
    expect(await addExclusion(owner, eventId, people[0].id, people[1].id)).toEqual({
      ok: false,
      error: "afterDraw",
    });
    expect(await addInvitee(owner, eventId, { displayName: "Late", email: "" })).toMatchObject({
      ok: false,
      error: "afterDraw",
    });
  });
});

describe("removing rules after the draw", () => {
  it("lets organizers remove a rule (never add one) and leaves the pairs alone", async () => {
    const { eventId, people } = await setup(5);
    await addExclusion(owner, eventId, people[0].id, people[1].id);
    await runDraw(eventId, DRAW_TIME);
    const before = (await db.select().from(assignments)).map((a) => `${a.giverId}>${a.receiverId}`).sort();
    const [rule] = await listExclusions((await getEventAccess(owner, eventId))!);
    expect(await removeExclusion(owner, eventId, rule.id, new Date("2026-12-12T00:00:00Z"))).toEqual({ ok: true });
    expect(await listExclusions((await getEventAccess(owner, eventId))!)).toHaveLength(0);
    const after = (await db.select().from(assignments)).map((a) => `${a.giverId}>${a.receiverId}`).sort();
    expect(after).toEqual(before);
    expect(await addExclusion(owner, eventId, people[0].id, people[1].id)).toEqual({ ok: false, error: "afterDraw" });
  });

  it("unblocks a dropout that the rule had refused", async () => {
    const { eventId, people } = await setup(4);
    await runDraw(eventId, DRAW_TIME);
    const rows = await db.select().from(assignments);
    // Forbid the only repair for the first person's giver, directly, as an organizer did before the draw.
    const leaver = people.find((p) => p.id === rows[0].receiverId)!;
    const giver = rows[0].giverId;
    const next = rows.find((r) => r.giverId === leaver.id)!.receiverId;
    const [a, b] = [giver, next].sort(); // rules are stored with the smaller id first
    await db.insert(exclusions).values({ eventId, participantAId: a, participantBId: b });
    const refused = await dropOut(owner, eventId, leaver.id, new Date("2026-12-12T00:00:00Z"));
    expect(refused.ok).toBe(false);
    const [rule] = await listExclusions((await getEventAccess(owner, eventId))!);
    await removeExclusion(owner, eventId, rule.id, new Date("2026-12-12T00:00:00Z"));
    expect(await dropOut(owner, eventId, leaver.id, new Date("2026-12-12T00:01:00Z"))).toMatchObject({ ok: true });
  });

  it("is refused once the event is completed", async () => {
    const { eventId, people } = await setup(5);
    await addExclusion(owner, eventId, people[0].id, people[1].id);
    await runDraw(eventId, DRAW_TIME);
    await db.update(events).set({ status: "completed" }).where(eq(events.id, eventId));
    const [rule] = await listExclusions((await getEventAccess(owner, eventId))!);
    expect(await removeExclusion(owner, eventId, rule.id)).toEqual({ ok: false, error: "afterDraw" });
  });
});

describe("dropouts after the draw", () => {
  it("repairs the circle changing only the giver's pick, and kills the person's link", async () => {
    const { eventId, people } = await setup(6);
    await runDraw(eventId, DRAW_TIME);
    const before = await picks(eventId);
    const leaving = people[2];
    const giverOfLeaver = before.find((p) => p.receiver === leaving.id)!.giver;

    expect(await dropOut(owner, eventId, leaving.id, AFTER_DRAW)).toEqual({ ok: true, changed: 1 });

    const after = await picks(eventId);
    expectValidDraw(
      people.filter((p) => p.id !== leaving.id).map((p) => p.id),
      [],
      after,
    );
    for (const a of after) {
      const was = before.find((b) => b.giver === a.giver)!;
      if (a.giver === giverOfLeaver) {
        expect(a.reassignedAt).not.toBeNull();
        expect(a.receiver).not.toBe(was.receiver);
      } else {
        expect(a.receiver).toBe(was.receiver);
        expect(a.reassignedAt).toBeNull();
      }
    }

    // Their link and devices stop working; the row is kept.
    expect(await resolveInvite(leaving.token)).toBeNull();
    expect(await isDeviceSignedIn(leaving.id, leaving.device!, AFTER_DRAW)).toBe(false);
    expect(await db.select().from(participantSessions).where(eq(participantSessions.participantId, leaving.id))).toHaveLength(0);
    const [row] = await db.select().from(participants).where(eq(participants.id, leaving.id));
    expect(row.removedAt).toEqual(AFTER_DRAW);
    expect((await listInvitees((await getEventAccess(owner, eventId))!)).map((p) => p.id)).not.toContain(leaving.id);
  });

  it("keeps every rule, over several dropouts in a row", async () => {
    const { eventId, people } = await setup(8);
    const rules: Pair[] = [];
    for (const [x, y] of [
      [0, 1],
      [2, 3],
      [4, 5],
    ]) {
      await addExclusion(owner, eventId, people[x].id, people[y].id);
      rules.push(pairOf(people[x].id, people[y].id));
    }
    await runDraw(eventId, DRAW_TIME);
    const remaining = new Set(people.map((p) => p.id));
    for (const i of [1, 4, 6]) {
      const r = await dropOut(owner, eventId, people[i].id, AFTER_DRAW);
      expect(r.ok, `dropout ${i}`).toBe(true);
      remaining.delete(people[i].id);
      expectValidDraw([...remaining], rules, await picks(eventId));
    }
  });

  it("handles two people who drew each other when someone from the other circle leaves", async () => {
    const { eventId, people } = await setup(5);
    const rules: Pair[] = [];
    for (const x of [0, 1])
      for (const y of [2, 3, 4]) {
        await addExclusion(owner, eventId, people[x].id, people[y].id);
        rules.push(pairOf(people[x].id, people[y].id));
      }
    // The only valid draws: {0,1} draw each other, {2,3,4} form a circle.
    expect((await runDraw(eventId, DRAW_TIME)).ok).toBe(true);
    expect(await dropOut(owner, eventId, people[2].id, AFTER_DRAW)).toEqual({ ok: true, changed: 1 });
    expectValidDraw(
      [0, 1, 3, 4].map((i) => people[i].id),
      rules,
      await picks(eventId),
    );
  });

  it("reports when the rules leave no valid repair, and changes nothing", async () => {
    const { eventId, people } = await setup(5);
    for (const x of [0, 1]) for (const y of [2, 3, 4]) await addExclusion(owner, eventId, people[x].id, people[y].id);
    await runDraw(eventId, DRAW_TIME);
    const before = await picks(eventId);
    // If 0 drops out, 1 is left with nobody they're allowed to give to or receive from.
    expect(await dropOut(owner, eventId, people[0].id, AFTER_DRAW)).toEqual({ ok: false, error: "cannotRepair" });
    expect(await picks(eventId)).toEqual(before);
    const [row] = await db.select().from(participants).where(eq(participants.id, people[0].id));
    expect(row.removedAt).toBeNull();
  });

  it("refuses when fewer than 3 people would be left", async () => {
    const { eventId, people } = await setup(3);
    await runDraw(eventId, DRAW_TIME);
    expect(await dropOut(owner, eventId, people[0].id, AFTER_DRAW)).toEqual({ ok: false, error: "tooFew" });
    expect(await picks(eventId)).toHaveLength(3);
  });

  it("only works after the draw and until the exchange day", async () => {
    const { eventId, people } = await setup(5);
    expect(await dropOut(owner, eventId, people[0].id, JOINING)).toEqual({ ok: false, error: "notDrawn" });
    await runDraw(eventId, DRAW_TIME);
    expect(await dropOut(owner, eventId, people[0].id, AFTER_EXCHANGE)).toEqual({ ok: false, error: "closed" });
    expect(await picks(eventId)).toHaveLength(5);
  });

  it("can remove someone who never joined without touching the draw", async () => {
    const { eventId, people } = await setup(5, 1);
    await runDraw(eventId, DRAW_TIME);
    const before = await picks(eventId);
    expect(await dropOut(owner, eventId, people[5].id, AFTER_DRAW)).toEqual({ ok: true, changed: 0 });
    expect(await picks(eventId)).toEqual(before);
  });

  it("only organizers can do it, and only for people in the event", async () => {
    const a = await setup(5);
    const b = await setup(5);
    await runDraw(a.eventId, DRAW_TIME);
    const stranger = await createUser({ email: "stranger@example.com", emailVerified: true });
    const org = { id: stranger.id, email: stranger.email, emailVerified: true };
    expect(await dropOut(org, a.eventId, a.people[0].id, AFTER_DRAW)).toEqual({ ok: false, error: "notFound" });
    expect(await dropOut(owner, a.eventId, b.people[0].id, AFTER_DRAW)).toEqual({ ok: false, error: "notFound" });
    expect(await dropOut(owner, a.eventId, "nope", AFTER_DRAW)).toEqual({ ok: false, error: "notFound" });
    expect(await picks(a.eventId)).toHaveLength(5);
  });

  it("treats an uppercase id the same as the stored one", async () => {
    const { eventId, people } = await setup(5);
    await runDraw(eventId, DRAW_TIME);
    const before = await picks(eventId);
    expect(await dropOut(owner, eventId, people[0].id.toUpperCase(), AFTER_DRAW)).toEqual({ ok: true, changed: 1 });
    const after = await picks(eventId);
    expectValidDraw(
      people.slice(1).map((p) => p.id),
      [],
      after,
    );
    expect(before).toHaveLength(5);
  });

  it("can't be done twice for the same person", async () => {
    const { eventId, people } = await setup(5);
    await runDraw(eventId, DRAW_TIME);
    expect((await dropOut(owner, eventId, people[0].id, AFTER_DRAW)).ok).toBe(true);
    expect(await dropOut(owner, eventId, people[0].id, AFTER_DRAW)).toEqual({ ok: false, error: "notFound" });
  });
});
