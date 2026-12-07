import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { notificationLog, participants } from "@/db/schema";
import type { EmailMessage } from "@/lib/email";
import { dropOut } from "@/lib/draw/service";
import type { OrganizerIdentity } from "@/lib/events/service";
import { getEventAccess } from "@/lib/events/service";
import { addInvitee } from "@/lib/participants/service";
import { MAX_SEND_ATTEMPTS } from "@/lib/limits";
import { runDueReminders } from "@/lib/reminders/service";
import { createUser, resetDb } from "../helpers/db";
import { DRAW_TIME, setupExchange } from "../helpers/exchange";

const AFTER_DRAW = new Date("2026-12-11T12:00:00Z");
const CLOSING_SOON = new Date("2026-12-10T00:00:00Z"); // 10h before joining closes (10:00Z)
const EXCHANGE_EVE = new Date("2026-12-24T17:00:00Z"); // 01:00 on the 25th in Manila, before the 17:00 exchange
const NOT_YET_EXCHANGE_DAY = new Date("2026-12-24T10:00:00Z"); // still the 24th in Manila
const REVEAL_TIME = new Date("2026-12-26T16:00:00Z");
const REVEAL_FORM = { revealEnabled: "on", revealAt: "2026-12-26T09:00" };

let owner: OrganizerIdentity;
let devices: Map<string, string>;
let sent: EmailMessage[];
const collect = async (m: EmailMessage) => {
  sent.push(m);
};

const kinds = async () => (await db.select({ kind: notificationLog.kind }).from(notificationLog)).map((r) => r.kind).sort();

beforeEach(async () => {
  await resetDb();
  const u = await createUser({ email: "owner@example.com" });
  owner = { id: u.id, email: u.email, emailVerified: true };
  devices = new Map();
  sent = [];
});
afterAll(closeDb);

describe("joining closes soon", () => {
  it("emails invited people who haven't joined, once, and nobody who has", async () => {
    const { eventId } = await setupExchange(owner, devices, 1, { draw: false });
    await addInvitee(owner, eventId, { displayName: "Late Lola", email: "lola@example.com" });
    await addInvitee(owner, eventId, { displayName: "No Email", email: "" });

    const first = await runDueReminders(CLOSING_SOON, collect);
    expect(first.sent).toBe(1);
    expect(sent.map((m) => m.to)).toEqual(["lola@example.com"]);
    expect(await kinds()).toEqual(["joining-closing"]);

    await runDueReminders(CLOSING_SOON, collect);
    expect(sent).toHaveLength(1);
  });

  it("waits until the last 24 hours", async () => {
    const { eventId } = await setupExchange(owner, devices, 1, { draw: false });
    await addInvitee(owner, eventId, { displayName: "Late Lola", email: "lola@example.com" });
    await runDueReminders(new Date("2026-12-08T00:00:00Z"), collect);
    expect(sent).toHaveLength(0);
  });
});

describe("draw done", () => {
  it("emails each person with an email a link, and never names anyone", async () => {
    const { people } = await setupExchange(owner, devices, 4);
    const r = await runDueReminders(AFTER_DRAW, collect);
    const toPeople = sent.filter((m) => people.some((p) => p.email === m.to));
    expect(toPeople).toHaveLength(4);
    expect(r.sent).toBeGreaterThanOrEqual(4);
    for (const p of people) {
      const m = toPeople.find((x) => x.to === p.email)!;
      expect(m.text).toContain(`/en/j/${p.token}`);
      for (const other of people.filter((o) => o.id !== p.id)) {
        expect(m.text).not.toContain(other.name);
        expect(m.subject).not.toContain(other.name);
      }
    }
  });

  it("skips people without an email and people who dropped out", async () => {
    const { eventId, people } = await setupExchange(owner, devices, 5);
    await db.update(participants).set({ email: null }).where(eq(participants.id, people[0].id));
    await dropOut(owner, eventId, people[1].id, AFTER_DRAW);
    await runDueReminders(AFTER_DRAW, collect);
    const to = sent.map((m) => m.to);
    expect(to).not.toContain(people[0].email);
    expect(to).not.toContain(people[1].email);
    expect(to).toContain(people[2].email);
  });

  it("is not sent long after the draw", async () => {
    const { people } = await setupExchange(owner, devices, 3);
    await runDueReminders(new Date(DRAW_TIME.getTime() + 5 * 24 * 3600 * 1000), collect);
    expect(sent.filter((m) => people.some((p) => p.email === m.to))).toHaveLength(0);
  });

  it("uses each person's own language", async () => {
    const { people } = await setupExchange(owner, devices, 3);
    await db.update(participants).set({ locale: "fil" }).where(eq(participants.id, people[0].id));
    await runDueReminders(AFTER_DRAW, collect);
    const m = sent.find((x) => x.to === people[0].email)!;
    expect(m.text).toContain(`/fil/j/${people[0].token}`);
  });
});

describe("giftee changed", () => {
  it("emails only the giver whose giftee changed", async () => {
    const { eventId, people } = await setupExchange(owner, devices, 5);
    await runDueReminders(AFTER_DRAW, collect); // draw-done mails out of the way
    sent = [];
    await dropOut(owner, eventId, people[2].id, AFTER_DRAW);
    const r = await runDueReminders(AFTER_DRAW, collect);
    expect(r.sent).toBe(1);
    expect(await kinds()).toContain("reassigned");
    expect(sent[0].to).toMatch(/^p\d@example\.com$/);
    for (const p of people.filter((x) => x.email !== sent[0].to)) expect(sent[0].text).not.toContain(p.name);
  });

  it("does not repeat for the same change, but does for a later one", async () => {
    const { eventId, people } = await setupExchange(owner, devices, 6);
    await runDueReminders(AFTER_DRAW, collect);
    await dropOut(owner, eventId, people[2].id, AFTER_DRAW);
    await runDueReminders(AFTER_DRAW, collect);
    const afterFirst = (await kinds()).filter((k) => k === "reassigned").length;
    await runDueReminders(AFTER_DRAW, collect);
    expect((await kinds()).filter((k) => k === "reassigned").length).toBe(afterFirst);
    await dropOut(owner, eventId, people[3].id, new Date(AFTER_DRAW.getTime() + 60_000));
    await runDueReminders(new Date(AFTER_DRAW.getTime() + 120_000), collect);
    expect((await kinds()).filter((k) => k === "reassigned").length).toBeGreaterThan(afterFirst);
  });
});

describe("exchange day", () => {
  it("goes out on the exchange day in the event's time zone, not before", async () => {
    const { people } = await setupExchange(owner, devices, 3);
    await runDueReminders(NOT_YET_EXCHANGE_DAY, collect);
    expect(await kinds()).not.toContain("exchange-day");
    await runDueReminders(EXCHANGE_EVE, collect);
    expect((await kinds()).filter((k) => k === "exchange-day")).toHaveLength(3);
    expect(sent.some((m) => m.to === people[0].email)).toBe(true);
    const count = sent.length;
    await runDueReminders(EXCHANGE_EVE, collect);
    expect(sent).toHaveLength(count);
  });
});

describe("Santa reveal", () => {
  it("goes out once reveal time has passed when reveal is on", async () => {
    await setupExchange(owner, devices, 3, { overrides: REVEAL_FORM });
    await runDueReminders(new Date("2026-12-26T00:00:00Z"), collect);
    expect(await kinds()).not.toContain("santa-reveal");
    await runDueReminders(REVEAL_TIME, collect);
    expect((await kinds()).filter((k) => k === "santa-reveal")).toHaveLength(3);
  });

  it("is never sent when reveal is off", async () => {
    await setupExchange(owner, devices, 3);
    await runDueReminders(REVEAL_TIME, collect);
    expect(await kinds()).not.toContain("santa-reveal");
  });

  it("never names the Santa", async () => {
    const { people } = await setupExchange(owner, devices, 3, { overrides: REVEAL_FORM });
    await runDueReminders(REVEAL_TIME, collect);
    const m = sent.find((x) => x.to === people[0].email)!;
    for (const other of people.slice(1)) expect(m.text).not.toContain(other.name);
  });
});

describe("organizer emails", () => {
  it("tells the owner when the draw is done, once", async () => {
    await setupExchange(owner, devices, 3);
    await runDueReminders(AFTER_DRAW, collect);
    const mine = sent.filter((m) => m.to === "owner@example.com");
    expect(mine).toHaveLength(1);
    await runDueReminders(AFTER_DRAW, collect);
    expect(sent.filter((m) => m.to === "owner@example.com")).toHaveLength(1);
  });

  it("tells the owner when the draw could not run", async () => {
    await setupExchange(owner, devices, 2, { draw: false });
    await runDueReminders(AFTER_DRAW, collect);
    expect(await kinds()).toContain("organizer-not-drawn");
    expect(sent.some((m) => m.to === "owner@example.com")).toBe(true);
    await runDueReminders(AFTER_DRAW, collect);
    expect((await kinds()).filter((k) => k === "organizer-not-drawn")).toHaveLength(1);
  });

  it("does not email a co-organizer who has not signed in yet", async () => {
    const { eventId } = await setupExchange(owner, devices, 3);
    const access = (await getEventAccess(owner, eventId))!;
    expect(access).toBeTruthy();
    const { eventOrganizers } = await import("@/db/schema");
    await db.insert(eventOrganizers).values({ eventId, email: "pending@example.com", role: "co_organizer" });
    await runDueReminders(AFTER_DRAW, collect);
    expect(sent.some((m) => m.to === "pending@example.com")).toBe(false);
  });
});

describe("sending safely", () => {
  it("leaves no record when sending fails, and retries next run", async () => {
    const { people } = await setupExchange(owner, devices, 3);
    let fail = true;
    const flaky = async (m: EmailMessage) => {
      if (fail && m.to === "p0@example.com") throw new Error("down");
      sent.push(m);
    };
    const first = await runDueReminders(AFTER_DRAW, flaky);
    expect(first.failed).toBe(1);
    const logged = await db.select().from(notificationLog);
    expect(logged.some((l) => l.dedupeKey.endsWith(`:${people[0].id}`) && l.kind === "draw-done")).toBe(false);
    fail = false;
    const second = await runDueReminders(AFTER_DRAW, flaky);
    expect(second.sent).toBe(1);
    expect(sent.some((m) => m.to === "p0@example.com")).toBe(true);
  });

  it("stops after several failures in a row (provider down or not configured)", async () => {
    await setupExchange(owner, devices, 12);
    let calls = 0;
    const down = async () => {
      calls++;
      throw new Error("down");
    };
    const r = await runDueReminders(AFTER_DRAW, down);
    expect(r.sent).toBe(0);
    expect(calls).toBeLessThan(12);
    expect(await kinds()).toEqual([]);
  });

  it("sends at most the per-run limit and finishes the rest next time", async () => {
    await setupExchange(owner, devices, 5);
    const first = await runDueReminders(AFTER_DRAW, collect, 3);
    expect(first.sent).toBe(3);
    const second = await runDueReminders(AFTER_DRAW, collect, 100);
    expect(second.sent).toBe(sent.length - 3);
    const third = await runDueReminders(AFTER_DRAW, collect, 100);
    expect(third.sent).toBe(0);
  });

  it("two runs at once never send the same email twice", async () => {
    await setupExchange(owner, devices, 4);
    await Promise.all([runDueReminders(AFTER_DRAW, collect), runDueReminders(AFTER_DRAW, collect)]);
    const to = sent.map((m) => `${m.to}|${m.subject}`);
    expect(new Set(to).size).toBe(to.length);
  });

  it("gives up on one bad address after a few tries, so it can't hold up the others", async () => {
    const { people } = await setupExchange(owner, devices, 4);
    let attemptsToBad = 0;
    const picky = async (m: EmailMessage) => {
      if (m.to === people[0].email) {
        attemptsToBad++;
        throw new Error("bounced");
      }
      sent.push(m);
    };
    for (let day = 0; day < 6; day++) await runDueReminders(AFTER_DRAW, picky);
    expect(attemptsToBad).toBe(MAX_SEND_ATTEMPTS);
    expect(sent.filter((m) => m.to === people[1].email)).toHaveLength(1);
  });

  it("keeps retrying when nothing at all can be sent (not configured, provider down)", async () => {
    const { people } = await setupExchange(owner, devices, 3);
    const down = async () => {
      throw new Error("down");
    };
    for (let day = 0; day < 5; day++) await runDueReminders(AFTER_DRAW, down);
    await runDueReminders(AFTER_DRAW, collect);
    expect(sent.some((m) => m.to === people[0].email)).toBe(true);
  });
});
