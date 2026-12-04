/**
 * People in an event: invitations (organizer side) and joining with a personal
 * link, nickname and PIN (participant side).
 *
 * Organizer functions go through the event service's access check and lock the
 * event row. Participant functions are authorized by the personal link token
 * (and, after joining, by the PIN or a device token).
 */
import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gt, isNull, notInArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { consumeQuota } from "@/db/quota";
import { events, participantSessions, participants, surpriseHints, wishlistItems } from "@/db/schema";
import { env } from "@/env";
import { sendParticipantInviteEmail } from "@/lib/emails/participant-invite";
import { getEditStage, getPhase } from "@/lib/events/rules";
import { type EventAccess, type EventRow, findAccess, type OrganizerIdentity, type Tx } from "@/lib/events/service";
import {
  LINK_ATTEMPT_WINDOW_MS,
  LINK_ATTEMPTS_PER_HOUR,
  MAX_PARTICIPANTS_PER_EVENT,
  PARTICIPANT_EMAIL_WINDOW_MS,
  PARTICIPANT_EMAILS_PER_DAY,
} from "@/lib/limits";
import { cleanLine } from "@/lib/text";
import { hashPin, hashToken, inviteToken, newDeviceToken, PIN_PATTERN, TOKEN_PATTERN, verifyPin } from "./crypto";

export const DISPLAY_NAME_MAX = 80;
export const NICKNAME_MAX = 40;
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MS = 15 * 60 * 1000;
const PIN_LOCK_MAX_MS = 24 * 60 * 60 * 1000;
export const DEVICE_SESSION_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_DEVICES_PER_PERSON = 10;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cleanText = cleanLine;

/** Nicknames that look the same count as the same ("Santa", " santa ", "ＳＡＮＴＡ"). */
export const nicknameKey = (nickname: string) => cleanText(nickname).normalize("NFKC").toLowerCase();

export function inviteUrl(token: string, locale: string): string {
  return `${env.BETTER_AUTH_URL}/${locale}/j/${token}`;
}

type ParticipantRow = typeof participants.$inferSelect;
type NotAllowed = { ok: false; error: "notFound" };
const notFound = { ok: false, error: "notFound" } as const;
const isUniqueViolation = (error: unknown) => (error as { cause?: { code?: string } }).cause?.code === "23505";

export type InviteeStatus = "invited" | "joined" | "needsPin";

export function statusOf(p: Pick<ParticipantRow, "joinedAt" | "pinHash">): InviteeStatus {
  if (!p.joinedAt) return "invited";
  return p.pinHash ? "joined" : "needsPin";
}

// ---------------------------------------------------------------------------
// Organizer side
// ---------------------------------------------------------------------------

export type Invitee = {
  id: string;
  displayName: string;
  email: string | null;
  nickname: string | null;
  status: InviteeStatus;
  /** The personal link token, so the organizer can copy it or show a QR code. */
  token: string;
  /** How many wishlist items (or hints, in Surprise mode) they've added. Never the contents. */
  ideas: number;
};

/** People in an event the caller already has access to (from getEventAccess). */
export async function listInvitees(access: EventAccess): Promise<Invitee[]> {
  const rows = await db
    .select()
    .from(participants)
    .where(and(eq(participants.eventId, access.event.id), isNull(participants.removedAt)))
    .orderBy(asc(participants.invitedAt), asc(participants.id));
  const ideas = access.event.mode === "wishlist" ? wishlistItems : surpriseHints;
  const counts = await db
    .select({ participantId: ideas.participantId, n: count() })
    .from(ideas)
    .innerJoin(participants, eq(participants.id, ideas.participantId))
    .where(eq(participants.eventId, access.event.id))
    .groupBy(ideas.participantId);
  const ideasOf = new Map(counts.map((c) => [c.participantId, c.n]));
  return rows.map((p) => ({
    id: p.id,
    displayName: p.displayName,
    email: p.email,
    nickname: p.nickname,
    status: statusOf(p),
    token: inviteToken(p.id, p.inviteTokenVersion),
    ideas: ideasOf.get(p.id) ?? 0,
  }));
}

/** People can be added and removed until the draw; after it, dropouts are handled separately. */
const canChangePeople = (event: EventRow) => getEditStage(event) !== "after_draw";

export type AddInviteeResult =
  | { ok: true; id: string }
  | { ok: false; error: "invalidName" | "invalidEmail" | "duplicateEmail" | "peopleLimit" | "afterDraw" }
  | NotAllowed;

export async function addInvitee(
  org: OrganizerIdentity,
  eventId: string,
  input: { displayName: string; email: string },
): Promise<AddInviteeResult> {
  const displayName = cleanText(input.displayName);
  if (displayName.length === 0 || displayName.length > DISPLAY_NAME_MAX) return { ok: false, error: "invalidName" };
  const emailText = input.email.trim().toLowerCase();
  if (emailText && !z.email().max(254).safeParse(emailText).success) return { ok: false, error: "invalidEmail" };
  const email = emailText || null;

  return db.transaction(async (tx): Promise<AddInviteeResult> => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    if (!canChangePeople(access.event)) return { ok: false, error: "afterDraw" };

    const active = and(eq(participants.eventId, eventId), isNull(participants.removedAt));
    const [{ people }] = await tx.select({ people: count() }).from(participants).where(active);
    if (people >= MAX_PARTICIPANTS_PER_EVENT) return { ok: false, error: "peopleLimit" };
    if (email) {
      const same = await tx
        .select({ id: participants.id })
        .from(participants)
        .where(and(active, eq(participants.email, email)))
        .limit(1);
      if (same.length > 0) return { ok: false, error: "duplicateEmail" };
    }

    const id = randomUUID();
    await tx.insert(participants).values({
      id,
      eventId,
      displayName,
      email,
      inviteTokenVersion: 1,
      inviteTokenHash: hashToken(inviteToken(id, 1)),
    });
    return { ok: true, id };
  });
}

/** Locks the event (checking access) and the person; null if either isn't found. */
export async function lockInvitee(tx: Tx, org: OrganizerIdentity, eventId: string, participantId: string) {
  if (!UUID.test(participantId)) return null;
  const access = await findAccess(tx, org.id, eventId, true);
  if (!access) return null;
  const [person] = await tx
    .select()
    .from(participants)
    .where(and(eq(participants.id, participantId), eq(participants.eventId, eventId), isNull(participants.removedAt)))
    .for("update");
  return person ? { access, person } : null;
}

export type PeopleResult<E extends string = never> = { ok: true } | { ok: false; error: E } | NotAllowed;

export async function removeInvitee(
  org: OrganizerIdentity,
  eventId: string,
  participantId: string,
): Promise<PeopleResult<"afterDraw">> {
  return db.transaction(async (tx): Promise<PeopleResult<"afterDraw">> => {
    const found = await lockInvitee(tx, org, eventId, participantId);
    if (!found) return notFound;
    if (!canChangePeople(found.access.event)) return { ok: false, error: "afterDraw" };
    await tx.delete(participants).where(eq(participants.id, participantId));
    return { ok: true };
  });
}

/** Makes a new personal link; the old one stops working. Devices already signed in stay signed in. */
export async function newInviteLink(
  org: OrganizerIdentity,
  eventId: string,
  participantId: string,
): Promise<PeopleResult> {
  return db.transaction(async (tx): Promise<PeopleResult> => {
    const found = await lockInvitee(tx, org, eventId, participantId);
    if (!found) return notFound;
    const version = found.person.inviteTokenVersion + 1;
    await tx
      .update(participants)
      .set({ inviteTokenVersion: version, inviteTokenHash: hashToken(inviteToken(participantId, version)) })
      .where(eq(participants.id, participantId));
    return { ok: true };
  });
}

/**
 * Clears a joined person's PIN and signs out all their devices. The next
 * person to open their link sets a new PIN.
 */
export async function resetPin(
  org: OrganizerIdentity,
  eventId: string,
  participantId: string,
): Promise<PeopleResult<"notJoined">> {
  return db.transaction(async (tx): Promise<PeopleResult<"notJoined">> => {
    const found = await lockInvitee(tx, org, eventId, participantId);
    if (!found) return notFound;
    if (!found.person.joinedAt) return { ok: false, error: "notJoined" };
    await tx
      .update(participants)
      .set({ pinHash: null, pinFailedAttempts: 0, pinLockedUntil: null })
      .where(eq(participants.id, participantId));
    await tx.delete(participantSessions).where(eq(participantSessions.participantId, participantId));
    return { ok: true };
  });
}

type EmailError = "noEmail" | "notPublished" | "emailLimit" | "emailFailed";

/** Emails a person their link. The event must be published so the link leads somewhere useful. */
export async function emailInvite(
  org: OrganizerIdentity,
  eventId: string,
  participantId: string,
  locale: "en" | "fil",
): Promise<PeopleResult<EmailError>> {
  const prepared = await db.transaction(async (tx) => {
    const found = await lockInvitee(tx, org, eventId, participantId);
    if (!found) return notFound;
    const { access, person } = found;
    if (!person.email) return { ok: false, error: "noEmail" } as const;
    if (access.event.status === "draft") return { ok: false, error: "notPublished" } as const;
    const key = `participant-email:${org.id}`;
    if (!(await consumeQuota(tx, key, PARTICIPANT_EMAILS_PER_DAY, PARTICIPANT_EMAIL_WINDOW_MS))) {
      return { ok: false, error: "emailLimit" } as const;
    }
    return { ok: true, event: access.event, person } as const;
  });
  if (!prepared.ok) return prepared;

  const { event, person } = prepared;
  try {
    // Sent after the transaction, so a slow mail provider never holds the lock.
    await sendParticipantInviteEmail({
      to: person.email!,
      displayName: person.displayName,
      eventName: event.name,
      url: inviteUrl(inviteToken(person.id, person.inviteTokenVersion), locale),
      joinBy: event.joiningClosesAt,
      timeZone: event.timezone,
      locale,
    });
  } catch {
    return { ok: false, error: "emailFailed" };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Participant side
// ---------------------------------------------------------------------------

export type Invite = { participant: ParticipantRow; event: EventRow };

/** The person and event behind a personal link, or null for an unknown or retired link. */
export async function resolveInvite(token: string): Promise<Invite | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const rows = await db
    .select({ participant: participants, event: events })
    .from(participants)
    .innerJoin(events, eq(events.id, participants.eventId))
    .where(and(eq(participants.inviteTokenHash, hashToken(token)), isNull(participants.removedAt)));
  return rows[0] ?? null;
}

/**
 * Cheap checks before any slow PIN hashing: the link must be real, and within
 * its per-link attempt limit. Fake links never reach scrypt, and one real link
 * can't be used to keep the server busy.
 */
async function admitLinkAttempt(token: string, now: Date): Promise<Invite | null | "tooManyAttempts"> {
  const invite = await resolveInvite(token);
  if (!invite) return null;
  const key = `link-attempt:${invite.participant.id}`;
  const allowed = await consumeQuota(db, key, LINK_ATTEMPTS_PER_HOUR, LINK_ATTEMPT_WINDOW_MS, now);
  return allowed ? invite : "tooManyAttempts";
}

const tooManyAttempts = { ok: false, error: "tooManyAttempts" } as const;

async function lockByToken(tx: Tx, token: string): Promise<Invite | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const rows = await tx
    .select({ participant: participants, event: events })
    .from(participants)
    .innerJoin(events, eq(events.id, participants.eventId))
    .where(and(eq(participants.inviteTokenHash, hashToken(token)), isNull(participants.removedAt)))
    .for("update", { of: participants });
  return rows[0] ?? null;
}

/** Creates a device sign-in and keeps only the newest few per person. */
async function createDevice(tx: Tx, participantId: string, now: Date): Promise<string> {
  const token = newDeviceToken();
  await tx.insert(participantSessions).values({
    participantId,
    tokenHash: hashToken(token),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + DEVICE_SESSION_MS),
  });
  const keep = tx
    .select({ id: participantSessions.id })
    .from(participantSessions)
    .where(eq(participantSessions.participantId, participantId))
    .orderBy(desc(participantSessions.createdAt), desc(participantSessions.id))
    .limit(MAX_DEVICES_PER_PERSON);
  await tx
    .delete(participantSessions)
    .where(and(eq(participantSessions.participantId, participantId), notInArray(participantSessions.id, keep)));
  return token;
}

/** True if this device token signs in this person. */
export async function isDeviceSignedIn(
  participantId: string,
  deviceToken: string | undefined,
  now = new Date(),
  executor: Tx | typeof db = db,
) {
  if (!deviceToken || !TOKEN_PATTERN.test(deviceToken) || !UUID.test(participantId)) return false;
  const rows = await executor
    .select({ id: participantSessions.id })
    .from(participantSessions)
    .where(
      and(
        eq(participantSessions.participantId, participantId),
        eq(participantSessions.tokenHash, hashToken(deviceToken)),
        gt(participantSessions.expiresAt, now),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function signOutDevice(participantId: string, deviceToken: string): Promise<void> {
  if (!TOKEN_PATTERN.test(deviceToken) || !UUID.test(participantId)) return;
  await db
    .delete(participantSessions)
    .where(
      and(eq(participantSessions.participantId, participantId), eq(participantSessions.tokenHash, hashToken(deviceToken))),
    );
}

export type PinError = "required" | "invalid" | "mismatch";
export type NicknameError = "required" | "tooLong" | "taken";

function checkNewPin(pin: string, confirm: string): PinError | null {
  if (!pin) return "required";
  if (!PIN_PATTERN.test(pin)) return "invalid";
  if (pin !== confirm) return "mismatch";
  return null;
}

export type SignedIn = { ok: true; participantId: string; deviceToken: string };

export type JoinResult =
  | SignedIn
  | { ok: false; error: "invalid"; fieldErrors: { nickname?: NicknameError; pin?: PinError } }
  | { ok: false; error: "notOpen" | "closed" | "alreadyJoined" | "tooManyAttempts" }
  | NotAllowed;

function joinBlocker({ participant, event }: Invite, now: Date): "alreadyJoined" | "notOpen" | "closed" | null {
  if (participant.joinedAt) return "alreadyJoined";
  const phase = getPhase(event, now);
  if (phase === "draft" || phase === "scheduled") return "notOpen";
  if (phase !== "joining_open") return "closed";
  return null;
}

export async function joinEvent(
  token: string,
  input: { nickname: string; pin: string; pinConfirm: string },
  locale: "en" | "fil",
  now = new Date(),
): Promise<JoinResult> {
  const nickname = cleanText(input.nickname);
  const fieldErrors: { nickname?: NicknameError; pin?: PinError } = {};
  if (!nickname) fieldErrors.nickname = "required";
  else if (nickname.length > NICKNAME_MAX) fieldErrors.nickname = "tooLong";
  const pinError = checkNewPin(input.pin, input.pinConfirm);
  if (pinError) fieldErrors.pin = pinError;
  if (fieldErrors.nickname || fieldErrors.pin) return { ok: false, error: "invalid", fieldErrors };

  const admitted = await admitLinkAttempt(token, now);
  if (admitted === null) return notFound;
  if (admitted === "tooManyAttempts") return tooManyAttempts;
  const early = joinBlocker(admitted, now);
  if (early) return { ok: false, error: early };

  const pinHash = await hashPin(input.pin); // slow on purpose; done before taking any lock
  const key = nicknameKey(nickname);
  try {
    return await db.transaction(async (tx): Promise<JoinResult> => {
      // Lock the event first (the same order the draw and dropouts use), so a
      // join can't commit after the draw has already read who joined.
      const [owner] = await tx
        .select({ eventId: participants.eventId })
        .from(participants)
        .where(eq(participants.inviteTokenHash, hashToken(token)));
      if (owner) await tx.select({ id: events.id }).from(events).where(eq(events.id, owner.eventId)).for("update");
      const invite = await lockByToken(tx, token);
      if (!invite) return notFound;
      const { participant, event } = invite;
      const blocker = joinBlocker(invite, now); // re-checked under the lock
      if (blocker) return { ok: false, error: blocker };

      const taken = await tx
        .select({ id: participants.id })
        .from(participants)
        .where(and(eq(participants.eventId, event.id), eq(participants.nicknameKey, key)))
        .limit(1);
      if (taken.length > 0) return { ok: false, error: "invalid", fieldErrors: { nickname: "taken" } };

      await tx
        .update(participants)
        .set({ nickname, nicknameKey: key, pinHash, joinedAt: now, locale, pinFailedAttempts: 0, pinLockedUntil: null })
        .where(eq(participants.id, participant.id));
      return { ok: true, participantId: participant.id, deviceToken: await createDevice(tx, participant.id, now) };
    });
  } catch (error) {
    // Someone else took the same nickname at the same moment.
    if (isUniqueViolation(error)) return { ok: false, error: "invalid", fieldErrors: { nickname: "taken" } };
    throw error;
  }
}

export type NewPinResult =
  | SignedIn
  | { ok: false; error: "invalid"; fieldErrors: { pin: PinError } }
  | { ok: false; error: "notJoined" | "pinAlreadySet" | "tooManyAttempts" }
  | NotAllowed;

/** After an organizer reset, whoever opens the link sets a new PIN. */
export async function setNewPin(
  token: string,
  input: { pin: string; pinConfirm: string },
  now = new Date(),
): Promise<NewPinResult> {
  const pinError = checkNewPin(input.pin, input.pinConfirm);
  if (pinError) return { ok: false, error: "invalid", fieldErrors: { pin: pinError } };
  const admitted = await admitLinkAttempt(token, now);
  if (admitted === null) return notFound;
  if (admitted === "tooManyAttempts") return tooManyAttempts;
  if (!admitted.participant.joinedAt) return { ok: false, error: "notJoined" };
  if (admitted.participant.pinHash) return { ok: false, error: "pinAlreadySet" };

  const pinHash = await hashPin(input.pin);
  return db.transaction(async (tx): Promise<NewPinResult> => {
    const invite = await lockByToken(tx, token);
    if (!invite) return notFound;
    const { participant } = invite;
    if (!participant.joinedAt) return { ok: false, error: "notJoined" };
    if (participant.pinHash) return { ok: false, error: "pinAlreadySet" };
    await tx
      .update(participants)
      .set({ pinHash, pinFailedAttempts: 0, pinLockedUntil: null })
      .where(eq(participants.id, participant.id));
    return { ok: true, participantId: participant.id, deviceToken: await createDevice(tx, participant.id, now) };
  });
}

export type PinSignInResult =
  | SignedIn
  | { ok: false; error: "wrongPin"; attemptsLeft: number }
  | { ok: false; error: "locked"; until: Date }
  | { ok: false; error: "invalid" | "notJoined" | "needsNewPin" | "tooManyAttempts" }
  | NotAllowed;

/**
 * Signs in a new device with the PIN. Every PIN_MAX_ATTEMPTS wrong tries in a
 * row lock PIN entry, for 15 minutes at first and doubling each time (up to a
 * day), so guessing all 10,000 PINs takes months. The row lock also stops
 * parallel guesses from skipping the count.
 */
export async function signInWithPin(token: string, pin: string, now = new Date()): Promise<PinSignInResult> {
  if (!PIN_PATTERN.test(pin)) return { ok: false, error: "invalid" };
  const admitted = await admitLinkAttempt(token, now);
  if (admitted === null) return notFound;
  if (admitted === "tooManyAttempts") return tooManyAttempts;
  return db.transaction(async (tx): Promise<PinSignInResult> => {
    const invite = await lockByToken(tx, token);
    if (!invite) return notFound;
    const { participant: p } = invite;
    if (!p.joinedAt) return { ok: false, error: "notJoined" };
    if (!p.pinHash) return { ok: false, error: "needsNewPin" };
    if (p.pinLockedUntil && p.pinLockedUntil > now) return { ok: false, error: "locked", until: p.pinLockedUntil };

    if (await verifyPin(pin, p.pinHash)) {
      await tx
        .update(participants)
        .set({ pinFailedAttempts: 0, pinLockedUntil: null })
        .where(eq(participants.id, p.id));
      return { ok: true, participantId: p.id, deviceToken: await createDevice(tx, p.id, now) };
    }

    const attempts = p.pinFailedAttempts + 1;
    if (attempts % PIN_MAX_ATTEMPTS === 0) {
      const lockMs = Math.min(PIN_LOCK_MS * 2 ** (attempts / PIN_MAX_ATTEMPTS - 1), PIN_LOCK_MAX_MS);
      const until = new Date(now.getTime() + lockMs);
      await tx
        .update(participants)
        .set({ pinFailedAttempts: attempts, pinLockedUntil: until })
        .where(eq(participants.id, p.id));
      return { ok: false, error: "locked", until };
    }
    await tx.update(participants).set({ pinFailedAttempts: attempts }).where(eq(participants.id, p.id));
    return { ok: false, error: "wrongPin", attemptsLeft: PIN_MAX_ATTEMPTS - (attempts % PIN_MAX_ATTEMPTS) };
  });
}
