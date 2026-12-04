import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, db } from "@/db";
import { eventOrganizers, events } from "@/db/schema";
import { devOutbox } from "@/lib/email";
import type { RawSettings } from "@/lib/events/rules";
import {
  addCoOrganizer,
  createEvent,
  deleteEvent,
  getEventAccess,
  leaveEvent,
  listEventsForOrganizer,
  listOrganizers,
  MAX_CO_ORGANIZERS,
  type OrganizerIdentity,
  publishEvent,
  removeCoOrganizer,
  updateEvent,
} from "@/lib/events/service";
import { INVITE_EMAILS_PER_DAY, MAX_UPCOMING_EVENTS } from "@/lib/limits";
import { createUser, resetDb } from "../helpers/db";

// Lets one test make the invitation email fail.
const emailControl = vi.hoisted(() => ({ fail: false }));
vi.mock("@/lib/emails/co-organizer-invite", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/emails/co-organizer-invite")>();
  return {
    sendCoOrganizerInviteEmail: async (params: Parameters<typeof original.sendCoOrganizerInviteEmail>[0]) => {
      if (emailControl.fail) throw new Error("simulated delivery failure");
      return original.sendCoOrganizerInviteEmail(params);
    },
  };
});

const NOW = new Date("2026-12-01T00:00:00Z");
const DURING_JOINING = new Date("2026-12-05T00:00:00Z");

const form = (overrides: RawSettings = {}): RawSettings => ({
  name: "Office Exchange",
  mode: "wishlist",
  budget: "500",
  currency: "PHP",
  timezone: "Asia/Manila",
  joiningOpensAt: "2026-12-01T09:00",
  joiningClosesAt: "2026-12-10T18:00",
  drawAt: "2026-12-11T18:00",
  ...overrides,
});

async function organizer(email: string, emailVerified = true): Promise<OrganizerIdentity> {
  const u = await createUser({ email, emailVerified });
  return { id: u.id, email: u.email, emailVerified: u.emailVerified };
}

async function newEvent(owner: OrganizerIdentity, overrides: RawSettings = {}) {
  const r = await createEvent(owner, form(overrides), NOW);
  if (!r.ok) throw new Error(`fixture failed: ${JSON.stringify(r)}`);
  return r.eventId;
}

let owner: OrganizerIdentity;
let stranger: OrganizerIdentity;

beforeEach(async () => {
  await resetDb();
  devOutbox.length = 0;
  emailControl.fail = false;
  owner = await organizer("owner@example.com");
  stranger = await organizer("stranger@example.com");
});
afterAll(closeDb);

describe("creating events", () => {
  it("creates a draft owned by the creator", async () => {
    const id = await newEvent(owner);
    const access = await getEventAccess(owner, id);
    expect(access?.role).toBe("owner");
    expect(access?.event).toMatchObject({ status: "draft", budgetMinor: 50000, currency: "PHP" });
    expect(access?.event.drawAt.toISOString()).toBe("2026-12-11T10:00:00.000Z");
  });

  it("saves nothing when the form is invalid", async () => {
    const r = await createEvent(owner, form({ drawAt: "2026-12-10T18:30" }), NOW);
    expect(r).toEqual({ ok: false, error: "invalid", fieldErrors: { drawAt: "drawTooSoon" } });
    expect(await db.select().from(events)).toHaveLength(0);
  });

  it("lists only the events you organize", async () => {
    await newEvent(owner);
    await newEvent(stranger, { name: "Someone else's" });
    const mine = await listEventsForOrganizer(owner);
    expect(mine.map((e) => e.event.name)).toEqual(["Office Exchange"]);
  });
});

describe("people who don't organize the event", () => {
  it("can't see, edit, publish, delete or add organizers, and get 'not found'", async () => {
    const id = await newEvent(owner);
    expect(await getEventAccess(stranger, id)).toBeNull();
    expect(await updateEvent(stranger, id, form({ name: "Hacked" }), NOW)).toEqual({ ok: false, error: "notFound" });
    expect(await publishEvent(stranger, id, NOW)).toEqual({ ok: false, error: "notFound" });
    expect(await deleteEvent(stranger, id, "Office Exchange")).toEqual({ ok: false, error: "notFound" });
    expect(await addCoOrganizer(stranger, id, "x@example.com", "en")).toEqual({ ok: false, error: "notFound" });
    expect(await leaveEvent(stranger, id)).toEqual({ ok: false, error: "notFound" });

    const [row] = await db.select().from(events).where(eq(events.id, id));
    expect(row).toMatchObject({ name: "Office Exchange", status: "draft" });
  });

  it("treats malformed ids as not found instead of erroring", async () => {
    expect(await getEventAccess(owner, "not-a-uuid")).toBeNull();
    expect(await updateEvent(owner, "' or 1=1 --", form(), NOW)).toEqual({ ok: false, error: "notFound" });
  });
});

describe("editing and publishing", () => {
  it("lets the owner edit a draft freely", async () => {
    const id = await newEvent(owner);
    const r = await updateEvent(owner, id, form({ mode: "surprise", budget: "750" }), NOW);
    expect(r.ok).toBe(true);
    expect((await getEventAccess(owner, id))?.event).toMatchObject({ mode: "surprise", budgetMinor: 75000 });
  });

  it("publishes once, and locks the mode afterwards", async () => {
    const id = await newEvent(owner);
    expect(await publishEvent(owner, id, NOW)).toEqual({ ok: true });
    expect(await publishEvent(owner, id, NOW)).toEqual({ ok: false, error: "notDraft" });

    const r = await updateEvent(owner, id, form({ mode: "surprise" }), DURING_JOINING);
    expect(r).toMatchObject({ ok: false, error: "invalid", fieldErrors: { mode: "locked" } });

    // Extending the deadline is still fine.
    const extend = await updateEvent(
      owner,
      id,
      form({ joiningClosesAt: "2026-12-12T18:00", drawAt: "2026-12-13T18:00" }),
      DURING_JOINING,
    );
    expect(extend.ok).toBe(true);
  });

  it("won't publish a draft whose dates have passed", async () => {
    const id = await newEvent(owner);
    expect(await publishEvent(owner, id, new Date("2026-12-10T11:00:00Z"))).toEqual({ ok: false, error: "datesPassed" });
  });
});

describe("co-organizers", () => {
  it("emails the invitee and links them when they sign in with a verified email", async () => {
    const id = await newEvent(owner);
    const r = await addCoOrganizer(owner, id, "  Helper@Example.com ", "fil");
    expect(r).toEqual({ ok: true, email: "helper@example.com" });

    const email = devOutbox.at(-1);
    expect(email?.to).toBe("helper@example.com");
    expect(email?.subject).toContain("Office Exchange");
    expect(email?.text).toContain("/fil/login");

    const helper = await organizer("helper@example.com");
    const helperEvents = await listEventsForOrganizer(helper);
    expect(helperEvents.map((e) => [e.event.id, e.role])).toEqual([[id, "co_organizer"]]);

    const organizers = await listOrganizers(owner, (await getEventAccess(owner, id))!);
    expect(organizers.map((o) => [o.email, o.role, o.accepted, o.isYou])).toEqual([
      ["owner@example.com", "owner", true, true],
      ["helper@example.com", "co_organizer", true, false],
    ]);
  });

  it("never claims an invite for an event where the account is already an organizer", async () => {
    const id = await newEvent(owner);
    // The owner signed up as owner@…, later their account email became new@….
    const renamed = { ...owner, email: "new@example.com" };
    await db.insert(eventOrganizers).values({ eventId: id, email: "new@example.com", role: "co_organizer" });
    const other = await newEvent(stranger, { name: "Other" });
    await db.insert(eventOrganizers).values({ eventId: other, email: "new@example.com", role: "co_organizer" });

    const list = await listEventsForOrganizer(renamed); // runs the claim
    expect(list.map((e) => [e.event.name, e.role]).sort()).toEqual([
      ["Office Exchange", "owner"],
      ["Other", "co_organizer"],
    ]);
    const stillPending = await db.select().from(eventOrganizers).where(eq(eventOrganizers.eventId, id));
    expect(stillPending.find((o) => o.email === "new@example.com")?.userId).toBeNull();
  });

  it("does not link an account whose email isn't verified", async () => {
    const id = await newEvent(owner);
    await addCoOrganizer(owner, id, "helper@example.com", "en");
    const unverified = await organizer("helper@example.com", false);
    expect(await getEventAccess(unverified, id)).toBeNull();
  });

  it("can edit and publish, but not delete or manage organizers", async () => {
    const id = await newEvent(owner);
    await addCoOrganizer(owner, id, "helper@example.com", "en");
    const helper = await organizer("helper@example.com");
    await getEventAccess(helper, id); // first visit links the invitation

    expect((await updateEvent(helper, id, form({ name: "Renamed" }), NOW)).ok).toBe(true);
    expect(await publishEvent(helper, id, NOW)).toEqual({ ok: true });
    expect(await deleteEvent(helper, id, "Renamed")).toEqual({ ok: false, error: "forbidden" });
    expect(await addCoOrganizer(helper, id, "another@example.com", "en")).toEqual({ ok: false, error: "forbidden" });

    const ownerRow = (await listOrganizers(owner, (await getEventAccess(owner, id))!)).find((o) => o.role === "owner")!;
    expect(await removeCoOrganizer(helper, id, ownerRow.id)).toEqual({ ok: false, error: "forbidden" });
  });

  it("lets a co-organizer leave, but not the owner", async () => {
    const id = await newEvent(owner);
    await addCoOrganizer(owner, id, "helper@example.com", "en");
    const helper = await organizer("helper@example.com");
    await getEventAccess(helper, id);

    expect(await leaveEvent(owner, id)).toEqual({ ok: false, error: "forbidden" });
    expect(await leaveEvent(helper, id)).toEqual({ ok: true });
    expect(await getEventAccess(helper, id)).toBeNull();
  });

  it("lets the owner remove a co-organizer but never the owner row", async () => {
    const id = await newEvent(owner);
    await addCoOrganizer(owner, id, "helper@example.com", "en");
    const rows = await listOrganizers(owner, (await getEventAccess(owner, id))!);
    const helperRow = rows.find((o) => o.role === "co_organizer")!;
    const ownerRow = rows.find((o) => o.role === "owner")!;

    expect(await removeCoOrganizer(owner, id, ownerRow.id)).toEqual({ ok: false, error: "notFound" });
    expect(await removeCoOrganizer(owner, id, helperRow.id)).toEqual({ ok: true });
    expect(await db.select().from(eventOrganizers).where(eq(eventOrganizers.eventId, id))).toHaveLength(1);
  });

  it(`allows at most ${MAX_CO_ORGANIZERS} co-organizers, no duplicates and only valid emails`, async () => {
    const id = await newEvent(owner);
    for (let i = 1; i <= MAX_CO_ORGANIZERS; i++) {
      expect((await addCoOrganizer(owner, id, `helper${i}@example.com`, "en")).ok).toBe(true);
    }
    expect(await addCoOrganizer(owner, id, "one-more@example.com", "en")).toEqual({ ok: false, error: "limitReached" });
    expect(await addCoOrganizer(owner, id, "HELPER1@example.com", "en")).toEqual({ ok: false, error: "alreadyOrganizer" });
    expect(await addCoOrganizer(owner, id, "owner@example.com", "en")).toEqual({ ok: false, error: "alreadyOrganizer" });
    expect(await addCoOrganizer(owner, id, "not an email", "en")).toEqual({ ok: false, error: "invalidEmail" });
  });

  it("saves nothing if the invitation email can't be sent", async () => {
    const id = await newEvent(owner);
    emailControl.fail = true;
    expect(await addCoOrganizer(owner, id, "helper@example.com", "en")).toEqual({ ok: false, error: "emailFailed" });
    expect(await db.select().from(eventOrganizers).where(eq(eventOrganizers.eventId, id))).toHaveLength(1);
  });
});

describe("deleting", () => {
  it("needs the exact event name and removes everything", async () => {
    const id = await newEvent(owner);
    await addCoOrganizer(owner, id, "helper@example.com", "en");
    expect(await deleteEvent(owner, id, "office exchange")).toEqual({ ok: false, error: "nameMismatch" });
    expect(await deleteEvent(owner, id, " Office Exchange ")).toEqual({ ok: true });
    expect(await db.select().from(events)).toHaveLength(0);
    expect(await db.select().from(eventOrganizers)).toHaveLength(0);
  });
});

describe("abuse limits", () => {
  it(`allows at most ${MAX_UPCOMING_EVENTS} upcoming events per owner; deleting one frees a slot`, async () => {
    const ids: string[] = [];
    for (let i = 0; i < MAX_UPCOMING_EVENTS; i++) ids.push(await newEvent(owner, { name: `Event ${i}` }));
    expect(await createEvent(owner, form({ name: "One too many" }), NOW)).toEqual({ ok: false, error: "eventLimit" });
    // Other organizers are unaffected.
    expect((await createEvent(stranger, form(), NOW)).ok).toBe(true);

    expect(await deleteEvent(owner, ids[0], "Event 0")).toEqual({ ok: true });
    expect((await createEvent(owner, form({ name: "Now it fits" }), NOW)).ok).toBe(true);
  });

  it(`stops after ${INVITE_EMAILS_PER_DAY} invitation emails a day, even when re-inviting the same person`, async () => {
    const id = await newEvent(owner);
    for (let i = 0; i < INVITE_EMAILS_PER_DAY; i++) {
      expect((await addCoOrganizer(owner, id, "helper@example.com", "en")).ok).toBe(true);
      const row = (await listOrganizers(owner, (await getEventAccess(owner, id))!)).find((o) => o.role === "co_organizer")!;
      await removeCoOrganizer(owner, id, row.id);
    }
    const sent = devOutbox.length;
    expect(await addCoOrganizer(owner, id, "helper@example.com", "en")).toEqual({ ok: false, error: "inviteLimit" });
    expect(devOutbox.length).toBe(sent); // nothing more was emailed
    expect(await db.select().from(eventOrganizers).where(eq(eventOrganizers.eventId, id))).toHaveLength(1);
  });
});
