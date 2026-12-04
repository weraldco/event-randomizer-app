import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { actionLimits, events, participantSessions, participants } from "@/db/schema";
import { devOutbox } from "@/lib/email";
import type { RawSettings } from "@/lib/events/rules";
import { createEvent, getEventAccess, type OrganizerIdentity, publishEvent } from "@/lib/events/service";
import { LINK_ATTEMPTS_PER_HOUR, MAX_PARTICIPANTS_PER_EVENT, PARTICIPANT_EMAILS_PER_DAY } from "@/lib/limits";
import { hashPin, hashToken, inviteToken, verifyPin } from "@/lib/participants/crypto";
import {
  addInvitee,
  emailInvite,
  type Invitee,
  isDeviceSignedIn,
  joinEvent,
  listInvitees,
  newInviteLink,
  PIN_LOCK_MS,
  removeInvitee,
  resetPin,
  resolveInvite,
  setNewPin,
  signInWithPin,
  signOutDevice,
} from "@/lib/participants/service";
import { createUser, resetDb } from "../helpers/db";

// Event in Asia/Manila (UTC+8): joining 1 Dec 09:00 – 10 Dec 18:00, draw 11 Dec 18:00.
const BEFORE_OPEN = new Date("2026-11-30T00:00:00Z");
const NOW = new Date("2026-11-30T00:00:00Z");
const DURING = new Date("2026-12-05T00:00:00Z");
const AFTER_CLOSE = new Date("2026-12-10T12:00:00Z");
const AFTER_DRAW = new Date("2026-12-12T00:00:00Z");

const form: RawSettings = {
  name: "Office Exchange",
  mode: "wishlist",
  budget: "500",
  currency: "PHP",
  timezone: "Asia/Manila",
  joiningOpensAt: "2026-12-01T09:00",
  joiningClosesAt: "2026-12-10T18:00",
  drawAt: "2026-12-11T18:00",
};

let owner: OrganizerIdentity;
let stranger: OrganizerIdentity;

async function organizer(email: string): Promise<OrganizerIdentity> {
  const u = await createUser({ email, emailVerified: true });
  return { id: u.id, email: u.email, emailVerified: true };
}

async function newEvent({ publish = true } = {}) {
  const r = await createEvent(owner, form, NOW);
  if (!r.ok) throw new Error("fixture");
  if (publish) expect(await publishEvent(owner, r.eventId, NOW)).toEqual({ ok: true });
  return r.eventId;
}

async function people(eventId: string): Promise<Invitee[]> {
  return listInvitees((await getEventAccess(owner, eventId))!);
}

async function invite(eventId: string, displayName = "Ana", email = "") {
  const r = await addInvitee(owner, eventId, { displayName, email });
  if (!r.ok) throw new Error(`fixture: ${JSON.stringify(r)}`);
  return (await people(eventId)).find((p) => p.id === r.id)!;
}

const pin = (p = "1234") => ({ pin: p, pinConfirm: p });

async function joined(eventId: string, nickname = "Santa") {
  const person = await invite(eventId, nickname);
  const r = await joinEvent(person.token, { nickname, ...pin() }, "en", DURING);
  if (!r.ok) throw new Error(`fixture: ${JSON.stringify(r)}`);
  return { person, deviceToken: r.deviceToken };
}

beforeEach(async () => {
  await resetDb();
  devOutbox.length = 0;
  owner = await organizer("owner@example.com");
  stranger = await organizer("stranger@example.com");
});
afterAll(closeDb);

describe("crypto", () => {
  it("derives a stable link per person and version, and stores only its hash", async () => {
    const a = inviteToken("p1", 1);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(inviteToken("p1", 1)).toBe(a);
    expect(inviteToken("p1", 2)).not.toBe(a);
    expect(inviteToken("p2", 1)).not.toBe(a);
    expect(hashToken(a)).not.toContain(a);
  });

  it("hashes PINs with a salt and verifies them", async () => {
    const [h1, h2] = [await hashPin("1234"), await hashPin("1234")];
    expect(h1).not.toBe(h2);
    expect(h1).not.toContain("1234");
    expect(await verifyPin("1234", h1)).toBe(true);
    expect(await verifyPin("1235", h1)).toBe(false);
    expect(await verifyPin("1234", "garbage")).toBe(false);
  });
});

describe("organizer: managing people", () => {
  it("adds people with a working personal link", async () => {
    const id = await newEvent();
    const ana = await invite(id, "  Ana\n from  HR ", "Ana@Example.com");
    expect(ana).toMatchObject({ displayName: "Ana from HR", email: "ana@example.com", status: "invited" });
    const found = await resolveInvite(ana.token);
    expect(found?.participant.id).toBe(ana.id);
    const [row] = await db.select().from(participants).where(eq(participants.id, ana.id));
    expect(row.inviteTokenHash).toBe(hashToken(ana.token));
    expect(JSON.stringify(row)).not.toContain(ana.token);
  });

  it("validates names and emails and rejects a duplicate email", async () => {
    const id = await newEvent();
    expect(await addInvitee(owner, id, { displayName: "  ", email: "" })).toEqual({ ok: false, error: "invalidName" });
    expect(await addInvitee(owner, id, { displayName: "x".repeat(81), email: "" })).toEqual({
      ok: false,
      error: "invalidName",
    });
    expect(await addInvitee(owner, id, { displayName: "Ana", email: "nope" })).toEqual({
      ok: false,
      error: "invalidEmail",
    });
    await invite(id, "Ana", "ana@example.com");
    expect(await addInvitee(owner, id, { displayName: "Ana 2", email: "ANA@example.com" })).toEqual({
      ok: false,
      error: "duplicateEmail",
    });
  });

  it("hides everything from non-organizers", async () => {
    const id = await newEvent();
    const ana = await invite(id);
    expect(await addInvitee(stranger, id, { displayName: "X", email: "" })).toEqual({ ok: false, error: "notFound" });
    expect(await removeInvitee(stranger, id, ana.id)).toEqual({ ok: false, error: "notFound" });
    expect(await newInviteLink(stranger, id, ana.id)).toEqual({ ok: false, error: "notFound" });
    expect(await resetPin(stranger, id, ana.id)).toEqual({ ok: false, error: "notFound" });
    expect(await emailInvite(stranger, id, ana.id, "en")).toEqual({ ok: false, error: "notFound" });
    // A person id from another event is "not found" too.
    const other = await newEvent();
    expect(await removeInvitee(owner, other, ana.id)).toEqual({ ok: false, error: "notFound" });
    expect(await removeInvitee(owner, id, "not-a-uuid")).toEqual({ ok: false, error: "notFound" });
  });

  it(`allows at most ${MAX_PARTICIPANTS_PER_EVENT} people per event`, async () => {
    const id = await newEvent();
    await db.insert(participants).values(
      Array.from({ length: MAX_PARTICIPANTS_PER_EVENT }, (_, i) => ({
        eventId: id,
        displayName: `P${i}`,
        inviteTokenHash: `h${i}`,
      })),
    );
    expect(await addInvitee(owner, id, { displayName: "One more", email: "" })).toEqual({
      ok: false,
      error: "peopleLimit",
    });
  });

  it("removes people before the draw only", async () => {
    const id = await newEvent();
    const ana = await invite(id);
    const ben = await invite(id, "Ben");
    expect(await removeInvitee(owner, id, ana.id)).toEqual({ ok: true });
    expect(await resolveInvite(ana.token)).toBeNull();

    // Once the draw is recorded the list is frozen (dropouts have their own path).
    await db.update(events).set({ status: "drawn", drawnAt: AFTER_DRAW }).where(eq(events.id, id));
    expect(await removeInvitee(owner, id, ben.id)).toEqual({ ok: false, error: "afterDraw" });
    expect(await addInvitee(owner, id, { displayName: "Late", email: "" })).toEqual({
      ok: false,
      error: "afterDraw",
    });
  });

  it("still allows adding and removing people past the draw time if the draw hasn't happened", async () => {
    const id = await newEvent();
    const ana = await invite(id);
    expect((await addInvitee(owner, id, { displayName: "Late", email: "" })).ok).toBe(true);
    expect(await removeInvitee(owner, id, ana.id)).toEqual({ ok: true });
  });

  it("makes a new link that replaces the old one but keeps signed-in devices", async () => {
    const id = await newEvent();
    const { person, deviceToken } = await joined(id);
    expect(await newInviteLink(owner, id, person.id)).toEqual({ ok: true });
    const [fresh] = await people(id);
    expect(fresh.token).not.toBe(person.token);
    expect(await resolveInvite(person.token)).toBeNull();
    expect((await resolveInvite(fresh.token))?.participant.id).toBe(person.id);
    expect(await isDeviceSignedIn(person.id, deviceToken, DURING)).toBe(true);
  });

  it("emails a link only for published events, with a daily limit", async () => {
    const draft = await newEvent({ publish: false });
    const d = await invite(draft, "Dee", "dee@example.com");
    expect(await emailInvite(owner, draft, d.id, "en")).toEqual({ ok: false, error: "notPublished" });

    const id = await newEvent();
    const noEmail = await invite(id, "Ana");
    expect(await emailInvite(owner, id, noEmail.id, "en")).toEqual({ ok: false, error: "noEmail" });

    const ben = await invite(id, "Ben", "ben@example.com");
    expect(await emailInvite(owner, id, ben.id, "fil")).toEqual({ ok: true });
    const mail = devOutbox.at(-1)!;
    expect(mail.to).toBe("ben@example.com");
    expect(mail.subject).toContain("Office Exchange");
    expect(mail.text).toContain(`/fil/j/${ben.token}`);

    for (let i = 1; i < PARTICIPANT_EMAILS_PER_DAY; i++) await emailInvite(owner, id, ben.id, "en");
    const sent = devOutbox.length;
    expect(await emailInvite(owner, id, ben.id, "en")).toEqual({ ok: false, error: "emailLimit" });
    expect(devOutbox.length).toBe(sent);
  });
});

describe("participant: joining", () => {
  it("joins with a nickname and PIN while joining is open, and signs in the device", async () => {
    const id = await newEvent();
    const ana = await invite(id);
    const r = await joinEvent(ana.token, { nickname: " Santa\tClaus ", ...pin() }, "fil", DURING);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [row] = await db.select().from(participants).where(eq(participants.id, ana.id));
    expect(row).toMatchObject({ nickname: "Santa Claus", nicknameKey: "santa claus", locale: "fil" });
    expect(row.pinHash).not.toContain("1234");
    expect(await isDeviceSignedIn(ana.id, r.deviceToken, DURING)).toBe(true);
    expect((await people(id))[0]).toMatchObject({ status: "joined", nickname: "Santa Claus" });
  });

  it("only allows joining while joining is open", async () => {
    const draft = await newEvent({ publish: false });
    const d = await invite(draft);
    expect(await joinEvent(d.token, { nickname: "A", ...pin() }, "en", DURING)).toEqual({ ok: false, error: "notOpen" });

    const id = await newEvent();
    const ana = await invite(id);
    expect(await joinEvent(ana.token, { nickname: "A", ...pin() }, "en", BEFORE_OPEN)).toEqual({
      ok: false,
      error: "notOpen",
    });
    expect(await joinEvent(ana.token, { nickname: "A", ...pin() }, "en", AFTER_CLOSE)).toEqual({
      ok: false,
      error: "closed",
    });
  });

  it("validates the nickname and PIN", async () => {
    const id = await newEvent();
    const ana = await invite(id);
    const bad = await joinEvent(ana.token, { nickname: "", pin: "12a4", pinConfirm: "12a4" }, "en", DURING);
    expect(bad).toEqual({ ok: false, error: "invalid", fieldErrors: { nickname: "required", pin: "invalid" } });
    expect(await joinEvent(ana.token, { nickname: "x".repeat(41), pin: "1234", pinConfirm: "4321" }, "en", DURING)).toEqual({
      ok: false,
      error: "invalid",
      fieldErrors: { nickname: "tooLong", pin: "mismatch" },
    });
  });

  it("keeps nicknames unique within an event, ignoring case, spacing and width", async () => {
    const id = await newEvent();
    await joined(id, "Santa");
    const ben = await invite(id, "Ben");
    expect(await joinEvent(ben.token, { nickname: " ＳＡＮＴＡ ", ...pin() }, "en", DURING)).toEqual({
      ok: false,
      error: "invalid",
      fieldErrors: { nickname: "taken" },
    });
    // The same nickname is fine in another event.
    const other = await newEvent();
    expect((await joinEvent((await invite(other)).token, { nickname: "Santa", ...pin() }, "en", DURING)).ok).toBe(true);
  });

  it("can't join twice, and unknown links are not found", async () => {
    const id = await newEvent();
    const { person } = await joined(id);
    expect(await joinEvent(person.token, { nickname: "Again", ...pin() }, "en", DURING)).toEqual({
      ok: false,
      error: "alreadyJoined",
    });
    expect(await joinEvent("x".repeat(43), { nickname: "A", ...pin() }, "en", DURING)).toEqual({
      ok: false,
      error: "notFound",
    });
    expect(await resolveInvite("../../etc")).toBeNull();
  });
});

describe("participant: PIN on a new device", () => {
  it("signs in a new device with the right PIN, any time after joining", async () => {
    const id = await newEvent();
    const { person } = await joined(id);
    const r = await signInWithPin(person.token, "1234", AFTER_DRAW);
    expect(r.ok).toBe(true);
    if (r.ok) expect(await isDeviceSignedIn(person.id, r.deviceToken, AFTER_DRAW)).toBe(true);
  });

  it("locks PIN entry after 5 wrong tries, longer each time", async () => {
    const id = await newEvent();
    const { person } = await joined(id);
    for (let left = 4; left >= 1; left--) {
      expect(await signInWithPin(person.token, "0000", DURING)).toEqual({ ok: false, error: "wrongPin", attemptsLeft: left });
    }
    const first = await signInWithPin(person.token, "0000", DURING);
    expect(first).toEqual({ ok: false, error: "locked", until: new Date(DURING.getTime() + PIN_LOCK_MS) });
    // Even the right PIN is refused while locked.
    expect((await signInWithPin(person.token, "1234", DURING)).ok).toBe(false);

    const later = new Date(DURING.getTime() + PIN_LOCK_MS);
    for (let i = 0; i < 4; i++) await signInWithPin(person.token, "0000", later);
    const second = await signInWithPin(person.token, "0000", later);
    expect(second).toEqual({ ok: false, error: "locked", until: new Date(later.getTime() + 2 * PIN_LOCK_MS) });

    // After the lock, the right PIN works and clears the count.
    const after = new Date(later.getTime() + 2 * PIN_LOCK_MS);
    expect((await signInWithPin(person.token, "1234", after)).ok).toBe(true);
    const [row] = await db.select().from(participants).where(eq(participants.id, person.id));
    expect(row).toMatchObject({ pinFailedAttempts: 0, pinLockedUntil: null });
  });

  it("counts parallel wrong guesses exactly", async () => {
    const id = await newEvent();
    const { person } = await joined(id);
    const results = await Promise.all(Array.from({ length: 8 }, () => signInWithPin(person.token, "0000", DURING)));
    expect(results.filter((r) => !r.ok && r.error === "locked")).toHaveLength(4);
    const [row] = await db.select().from(participants).where(eq(participants.id, person.id));
    expect(row.pinFailedAttempts).toBe(5);
  });

  it("rejects malformed PINs without counting them", async () => {
    const id = await newEvent();
    const { person } = await joined(id);
    expect(await signInWithPin(person.token, "12345", DURING)).toEqual({ ok: false, error: "invalid" });
    const [row] = await db.select().from(participants).where(eq(participants.id, person.id));
    expect(row.pinFailedAttempts).toBe(0);
  });

  it("signs out one device without affecting others", async () => {
    const id = await newEvent();
    const { person, deviceToken } = await joined(id);
    const second = await signInWithPin(person.token, "1234", DURING);
    if (!second.ok) throw new Error("fixture");
    await signOutDevice(person.id, deviceToken);
    expect(await isDeviceSignedIn(person.id, deviceToken, DURING)).toBe(false);
    expect(await isDeviceSignedIn(person.id, second.deviceToken, DURING)).toBe(true);
  });

  it("doesn't accept another person's device token", async () => {
    const id = await newEvent();
    const a = await joined(id, "A");
    const b = await joined(id, "B");
    expect(await isDeviceSignedIn(b.person.id, a.deviceToken, DURING)).toBe(false);
  });

  it("keeps at most 10 devices per person", async () => {
    const id = await newEvent();
    const { person } = await joined(id);
    for (let i = 0; i < 12; i++) await signInWithPin(person.token, "1234", new Date(DURING.getTime() + i * 1000));
    const rows = await db.select().from(participantSessions).where(eq(participantSessions.participantId, person.id));
    expect(rows).toHaveLength(10);
  });
});

describe("PIN reset", () => {
  it("signs out every device and lets the next visitor choose a new PIN", async () => {
    const id = await newEvent();
    const { person, deviceToken } = await joined(id);
    expect(await resetPin(owner, id, person.id)).toEqual({ ok: true });
    expect(await isDeviceSignedIn(person.id, deviceToken, DURING)).toBe(false);
    expect((await people(id))[0].status).toBe("needsPin");
    expect(await signInWithPin(person.token, "1234", DURING)).toEqual({ ok: false, error: "needsNewPin" });

    expect(await setNewPin(person.token, { pin: "1", pinConfirm: "1" }, DURING)).toEqual({
      ok: false,
      error: "invalid",
      fieldErrors: { pin: "invalid" },
    });
    const r = await setNewPin(person.token, pin("9876"), AFTER_DRAW);
    expect(r.ok).toBe(true);
    // Only once: the next visitor can't overwrite it.
    expect(await setNewPin(person.token, pin("1111"), AFTER_DRAW)).toEqual({ ok: false, error: "pinAlreadySet" });
    expect((await signInWithPin(person.token, "9876", AFTER_DRAW)).ok).toBe(true);
  });

  it("only applies to people who have joined", async () => {
    const id = await newEvent();
    const ana = await invite(id);
    expect(await resetPin(owner, id, ana.id)).toEqual({ ok: false, error: "notJoined" });
    expect(await setNewPin(ana.token, pin(), DURING)).toEqual({ ok: false, error: "notJoined" });
  });
});

describe("review fixes", () => {
  it("never hashes a PIN or counts attempts for a fake link", async () => {
    const fake = "y".repeat(43);
    expect(await joinEvent(fake, { nickname: "A", ...pin() }, "en", DURING)).toEqual({ ok: false, error: "notFound" });
    expect(await setNewPin(fake, pin(), DURING)).toEqual({ ok: false, error: "notFound" });
    expect(await signInWithPin(fake, "1234", DURING)).toEqual({ ok: false, error: "notFound" });
    expect(await db.select().from(actionLimits)).toHaveLength(0);
  });

  it("turns away early, before hashing, when joining isn't possible", async () => {
    const id = await newEvent();
    const ana = await invite(id);
    expect(await joinEvent(ana.token, { nickname: "A", ...pin() }, "en", AFTER_CLOSE)).toEqual({
      ok: false,
      error: "closed",
    });
  });

  it(`limits join and PIN submissions to ${LINK_ATTEMPTS_PER_HOUR} per link per hour`, async () => {
    const id = await newEvent();
    const { person } = await joined(id); // 1 attempt
    for (let i = 1; i < LINK_ATTEMPTS_PER_HOUR; i++) {
      // Correct PIN each time, so only the per-link limit can stop these.
      await signInWithPin(person.token, "1234", DURING);
    }
    expect(await signInWithPin(person.token, "1234", DURING)).toEqual({ ok: false, error: "tooManyAttempts" });
    expect(await setNewPin(person.token, pin(), DURING)).toEqual({ ok: false, error: "tooManyAttempts" });
    // An hour later it works again.
    expect((await signInWithPin(person.token, "1234", new Date(DURING.getTime() + 60 * 60 * 1000))).ok).toBe(true);
  });

  it("drops invisible characters so look-alike nicknames and names can't coexist", async () => {
    const id = await newEvent();
    await joined(id, "Santa");
    const ben = await invite(id, "Ben​‮");
    expect(ben.displayName).toBe("Ben");
    expect(await joinEvent(ben.token, { nickname: "San‍ta⠀", ...pin() }, "en", DURING)).toEqual({
      ok: false,
      error: "invalid",
      fieldErrors: { nickname: "taken" },
    });
    expect(await joinEvent(ben.token, { nickname: "​⠀", ...pin() }, "en", DURING)).toEqual({
      ok: false,
      error: "invalid",
      fieldErrors: { nickname: "required" },
    });
  });
});
