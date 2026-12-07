import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { assignments, messages } from "@/db/schema";
import { dropOut, runDraw } from "@/lib/draw/service";
import type { RawSettings } from "@/lib/events/rules";
import { createEvent, getEventAccess, type OrganizerIdentity, publishEvent } from "@/lib/events/service";
import { MAX_MESSAGES_PER_PAIR, MESSAGE_MAX_LENGTH, MESSAGES_PER_WINDOW, THREAD_SHOWN } from "@/lib/limits";
import { addInvitee, joinEvent, listInvitees } from "@/lib/participants/service";
import { saveHint, saveWish } from "@/lib/participants/wishes";
import { acknowledgeChange, getMyPick, getThread, sendMessage } from "@/lib/reveal/service";
import { createUser, resetDb } from "../helpers/db";

const NOW = new Date("2026-11-30T00:00:00Z");
const JOINING = new Date("2026-12-05T00:00:00Z");
const BEFORE_DRAW = new Date("2026-12-11T09:00:00Z");
const DRAW_TIME = new Date("2026-12-11T10:00:00Z");
const AFTER_DRAW = new Date("2026-12-12T00:00:00Z");
const LATER = new Date("2026-12-12T00:05:00Z");
const AFTER_EXCHANGE = new Date("2026-12-26T00:00:00Z");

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

type Person = { id: string; name: string; token: string };

let owner: OrganizerIdentity;
let devices: Map<string, string>;
const device = async (id: string) => devices.get(id);
const wish = (title: string) => ({ title, url: "", priceMin: "", priceMax: "", chipIn: false });

/** A published event with `count` joined, signed-in people. Drawn unless `draw` is false. */
async function setup(count: number, overrides: RawSettings = {}, draw = true) {
  const r = await createEvent(owner, form(overrides), NOW);
  if (!r.ok) throw new Error("fixture");
  await publishEvent(owner, r.eventId, NOW);
  const people: Person[] = [];
  for (let i = 0; i < count; i++) {
    const added = await addInvitee(owner, r.eventId, { displayName: `Person ${i}`, email: "" });
    if (!added.ok) throw new Error("fixture");
    const row = (await listInvitees((await getEventAccess(owner, r.eventId))!)).find((p) => p.id === added.id)!;
    const j = await joinEvent(row.token, { nickname: `nick${i}`, pin: "1234", pinConfirm: "1234" }, "en", JOINING);
    if (!j.ok) throw new Error("fixture");
    devices.set(row.id, j.deviceToken);
    people.push({ id: row.id, name: `Person ${i}`, token: row.token });
  }
  if (draw && !(await runDraw(r.eventId, DRAW_TIME)).ok) throw new Error("fixture");
  return { eventId: r.eventId, people };
}

const receiverId = async (giver: Person) =>
  (await db.select().from(assignments).where(eq(assignments.giverId, giver.id)))[0]?.receiverId;
const giverId = async (receiver: Person) =>
  (await db.select().from(assignments).where(eq(assignments.receiverId, receiver.id)))[0]?.giverId;
const find = (people: Person[], id: string | undefined) => {
  const p = people.find((x) => x.id === id);
  if (!p) throw new Error("fixture");
  return p;
};

beforeEach(async () => {
  await resetDb();
  devices = new Map();
  const u = await createUser({ email: "owner@example.com", emailVerified: true });
  owner = { id: u.id, email: u.email, emailVerified: true };
});
afterAll(closeDb);

describe("getMyPick", () => {
  it("shows each person only their own pick, matching the draw", async () => {
    const { people } = await setup(5);
    const seen = new Set<string>();
    for (const p of people) {
      const pick = await getMyPick(p.token, device, AFTER_DRAW);
      if (!pick.ok) throw new Error("expected a pick");
      expect(pick.receiver.name).toBe(find(people, await receiverId(p)).name);
      expect(pick.receiver.name).not.toBe(p.name);
      expect(pick.changed).toBe(false);
      seen.add(pick.receiver.name);
    }
    expect(seen.size).toBe(5);
  });

  it("includes the giftee's wishlist in Wishlist mode", async () => {
    const { eventId, people } = await setup(4, {}, false);
    for (const p of people) expect((await saveWish(p.token, device, null, wish(`Gift for ${p.name}`), JOINING)).ok).toBe(true);
    await runDraw(eventId, DRAW_TIME);
    const pick = await getMyPick(people[0].token, device, AFTER_DRAW);
    if (!pick.ok) throw new Error("expected a pick");
    expect(pick.wishes.map((w) => w.title)).toEqual([`Gift for ${pick.receiver.name}`]);
    expect(pick.hints).toEqual([]);
  });

  it("includes the giftee's hints in Surprise mode", async () => {
    const { eventId, people } = await setup(4, { mode: "surprise" }, false);
    for (const p of people) expect((await saveHint(p.token, device, null, `Hint from ${p.name}`, JOINING)).ok).toBe(true);
    await runDraw(eventId, DRAW_TIME);
    const pick = await getMyPick(people[1].token, device, AFTER_DRAW);
    if (!pick.ok) throw new Error("expected a pick");
    expect(pick.hints.map((h) => h.text)).toEqual([`Hint from ${pick.receiver.name}`]);
    expect(pick.wishes).toEqual([]);
  });

  it("refuses before the draw, without the device, with a wrong device, and for a bad link", async () => {
    const { eventId, people } = await setup(4, {}, false);
    expect(await getMyPick(people[0].token, device, BEFORE_DRAW)).toEqual({ ok: false, error: "notDrawn" });
    await runDraw(eventId, DRAW_TIME);
    const notSignedIn = { ok: false, error: "notSignedIn" };
    expect(await getMyPick(people[0].token, async () => undefined, AFTER_DRAW)).toEqual(notSignedIn);
    expect(await getMyPick(people[0].token, async () => "wrong", AFTER_DRAW)).toEqual(notSignedIn);
    // Someone else's device doesn't work on my link.
    expect(await getMyPick(people[0].token, async () => devices.get(people[1].id), AFTER_DRAW)).toEqual(notSignedIn);
    expect(await getMyPick("not-a-token", device, AFTER_DRAW)).toEqual(notSignedIn);
  });
});

describe("anonymous Q&A", () => {
  it("lets a giver and their giftee talk without the giftee learning who the giver is", async () => {
    const { people } = await setup(5);
    const giver = people[0];
    const giftee = find(people, await receiverId(giver));

    expect((await sendMessage(giver.token, device, "giver", "What size do you wear?", AFTER_DRAW)).ok).toBe(true);
    const seenByGiftee = await getThread(giftee.token, device, "receiver", AFTER_DRAW);
    if (!seenByGiftee.ok) throw new Error("expected a thread");
    expect(seenByGiftee.messages).toMatchObject([{ body: "What size do you wear?", mine: false }]);

    expect((await sendMessage(giftee.token, device, "receiver", "Medium, thanks!", LATER)).ok).toBe(true);
    const seenByGiver = await getThread(giver.token, device, "giver", AFTER_DRAW);
    if (!seenByGiver.ok) throw new Error("expected a thread");
    expect(seenByGiver.messages.map((m) => [m.mine, m.body])).toEqual([
      [true, "What size do you wear?"],
      [false, "Medium, thanks!"],
    ]);

    // The giftee's view carries nothing that identifies the giver.
    const view = JSON.stringify(await getThread(giftee.token, device, "receiver", AFTER_DRAW));
    expect(view).not.toContain(giver.id);
    expect(view).not.toContain(giver.name);
  });

  it("keeps threads apart: nobody reads a thread that isn't theirs", async () => {
    const { people } = await setup(5);
    const sender = people[0];
    const giftee = find(people, await receiverId(sender));
    await sendMessage(sender.token, device, "giver", "secret question", AFTER_DRAW);
    for (const p of people) {
      for (const role of ["giver", "receiver"] as const) {
        const t = await getThread(p.token, device, role, AFTER_DRAW);
        if (!t.ok) continue;
        const sees = t.messages.some((m) => m.body === "secret question");
        const allowed = (p.id === sender.id && role === "giver") || (p.id === giftee.id && role === "receiver");
        expect(sees, `${p.name} as ${role}`).toBe(allowed);
      }
    }
  });

  it("cleans, validates and limits messages, per side of a pair", async () => {
    const { people } = await setup(4);
    const me = people[0];
    const giftee = find(people, await receiverId(me));
    expect(await sendMessage(me.token, device, "giver", "   ", AFTER_DRAW)).toEqual({ ok: false, error: "required" });
    expect(await sendMessage(me.token, device, "giver", "x".repeat(MESSAGE_MAX_LENGTH + 1), AFTER_DRAW)).toEqual({
      ok: false,
      error: "tooLong",
    });
    expect((await sendMessage(me.token, device, "giver", "Hi​   there\n!", AFTER_DRAW)).ok).toBe(true);
    const t = await getThread(me.token, device, "giver", AFTER_DRAW);
    if (!t.ok) throw new Error("expected a thread");
    expect(t.messages[0].body).toBe("Hi there !");

    for (let i = 1; i < MESSAGES_PER_WINDOW; i++) {
      expect((await sendMessage(me.token, device, "giver", `question ${i}`, AFTER_DRAW)).ok).toBe(true);
    }
    expect(await sendMessage(me.token, device, "giver", "one too many", AFTER_DRAW)).toEqual({ ok: false, error: "rateLimited" });
    expect((await db.select().from(messages)).length).toBe(MESSAGES_PER_WINDOW);
    // The giftee has an allowance of their own.
    expect((await sendMessage(giftee.token, device, "receiver", "my answer", AFTER_DRAW)).ok).toBe(true);
    // A day later the giver can write again.
    const nextDay = new Date(AFTER_DRAW.getTime() + 25 * 60 * 60 * 1000);
    expect((await sendMessage(me.token, device, "giver", "a new day", nextDay)).ok).toBe(true);
  });

  it("shows only the newest messages, and stops at a hard cap per pair", async () => {
    const { eventId, people } = await setup(4);
    const me = people[0];
    const giftee = find(people, await receiverId(me));
    const rows = Array.from({ length: MAX_MESSAGES_PER_PAIR }, (_, i) => ({
      eventId,
      giverId: me.id,
      receiverId: giftee.id,
      sender: "giver" as const,
      body: `old ${i}`,
      createdAt: new Date(AFTER_DRAW.getTime() + i * 1000),
    }));
    await db.insert(messages).values(rows);
    const t = await getThread(me.token, device, "giver", AFTER_DRAW);
    if (!t.ok) throw new Error("expected a thread");
    expect(t.messages).toHaveLength(THREAD_SHOWN);
    expect(t.messages.at(-1)?.body).toBe(`old ${MAX_MESSAGES_PER_PAIR - 1}`); // newest last
    expect(t.messages[0].body).toBe(`old ${MAX_MESSAGES_PER_PAIR - THREAD_SHOWN}`);
    expect(await sendMessage(me.token, device, "giver", "one more", LATER)).toEqual({ ok: false, error: "full" });
    expect(await sendMessage(giftee.token, device, "receiver", "me too", LATER)).toEqual({ ok: false, error: "full" });
  });

  it("is closed before the draw and after the exchange day, but still readable", async () => {
    const { eventId, people } = await setup(4, {}, false);
    expect(await sendMessage(people[0].token, device, "giver", "hi", BEFORE_DRAW)).toEqual({ ok: false, error: "notDrawn" });
    await runDraw(eventId, DRAW_TIME);
    expect((await sendMessage(people[0].token, device, "giver", "hi", AFTER_DRAW)).ok).toBe(true);
    expect(await sendMessage(people[0].token, device, "giver", "late", AFTER_EXCHANGE)).toEqual({ ok: false, error: "closed" });
    expect(await getThread(people[0].token, device, "giver", AFTER_EXCHANGE)).toMatchObject({ ok: true, canSend: false });
  });

  it("needs a signed-in device to read or write", async () => {
    const { people } = await setup(4);
    const notSignedIn = { ok: false, error: "notSignedIn" };
    expect(await sendMessage(people[0].token, async () => "wrong", "giver", "hi", AFTER_DRAW)).toEqual(notSignedIn);
    expect(await getThread(people[0].token, async () => undefined, "giver", AFTER_DRAW)).toEqual(notSignedIn);
  });
});

describe("after a dropout", () => {
  it("tells only the giver whose pick changed, until they dismiss it, and starts a fresh thread", async () => {
    const { eventId, people } = await setup(5);
    const leaving = people[0];
    const giver = find(people, await giverId(leaving));
    await sendMessage(giver.token, device, "giver", "old question", AFTER_DRAW);

    expect(await dropOut(owner, eventId, leaving.id, AFTER_DRAW)).toMatchObject({ ok: true });

    const changed: string[] = [];
    for (const p of people.filter((x) => x.id !== leaving.id)) {
      const pick = await getMyPick(p.token, device, AFTER_DRAW);
      if (pick.ok && pick.changed) changed.push(p.id);
    }
    expect(changed).toEqual([giver.id]);

    // The new pick starts with an empty thread.
    const thread = await getThread(giver.token, device, "giver", AFTER_DRAW);
    if (!thread.ok) throw new Error("expected a thread");
    expect(thread.messages).toEqual([]);

    expect((await acknowledgeChange(giver.token, device, AFTER_DRAW)).ok).toBe(true);
    expect(await getMyPick(giver.token, device, AFTER_DRAW)).toMatchObject({ ok: true, changed: false });
  });

  it("deletes the conversations of pairs that end or change", async () => {
    const { eventId, people } = await setup(5);
    const leaving = people[0];
    const giver = find(people, await giverId(leaving));
    const leavingGiftee = find(people, await receiverId(leaving));
    await sendMessage(giver.token, device, "giver", "to leaving", AFTER_DRAW);
    await sendMessage(leaving.token, device, "giver", "from leaving", AFTER_DRAW);
    const bystander = people.find((p) => ![leaving.id, giver.id, leavingGiftee.id].includes(p.id))!;
    await sendMessage(bystander.token, device, "giver", "unrelated", AFTER_DRAW);

    await dropOut(owner, eventId, leaving.id, AFTER_DRAW);
    const left = (await db.select().from(messages)).map((m) => m.body);
    expect(left).toEqual(["unrelated"]);
  });

  it("never deadlocks when messages and a dropout happen at the same moment", async () => {
    for (let round = 0; round < 5; round++) {
      await resetDb();
      devices = new Map();
      const u = await createUser({ email: `owner${round}@example.com`, emailVerified: true });
      owner = { id: u.id, email: u.email, emailVerified: true };
      const { eventId, people } = await setup(6);
      const leaving = people[round % people.length];
      const attempts = [
        dropOut(owner, eventId, leaving.id, AFTER_DRAW),
        ...people.flatMap((p) => [
          sendMessage(p.token, device, "giver", `hello ${round}`, AFTER_DRAW),
          sendMessage(p.token, device, "receiver", `reply ${round}`, AFTER_DRAW),
        ]),
      ];
      // Every call must finish with a result (never throw), and the dropout must succeed.
      const results = await Promise.all(attempts);
      expect(results[0]).toMatchObject({ ok: true });
      for (const r of results) expect(typeof r.ok).toBe("boolean");
    }
  });

  it("locks the removed person out of their link", async () => {
    const { eventId, people } = await setup(5);
    await dropOut(owner, eventId, people[0].id, AFTER_DRAW);
    const notSignedIn = { ok: false, error: "notSignedIn" };
    expect(await getMyPick(people[0].token, device, AFTER_DRAW)).toEqual(notSignedIn);
    expect(await sendMessage(people[0].token, device, "giver", "hi", AFTER_DRAW)).toEqual(notSignedIn);
  });
});
