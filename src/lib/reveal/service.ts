/**
 * What a person sees after the draw: who they give a gift to, that person's
 * wishlist or hints, and the anonymous Q&A between a giver and their giftee.
 *
 * Every call needs the personal link AND a device signed in for that person
 * (the link alone isn't enough). A giver can read only their own pick; a
 * giftee never learns who their giver is (their side of the thread says only
 * "your Santa"), and organizers have no access here at all.
 */
import { and, count, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { consumeQuota } from "@/db/quota";
import { assignments, events, messages, participants } from "@/db/schema";
import {
  MAX_MESSAGES_PER_PAIR,
  MESSAGE_MAX_LENGTH,
  MESSAGE_WINDOW_MS,
  MESSAGES_PER_WINDOW,
  THREAD_SHOWN,
} from "@/lib/limits";
import { type Invite, isDeviceSignedIn, resolveInvite } from "@/lib/participants/service";
import { type DeviceLookup, type Hint, listHints, listWishes, type Wish } from "@/lib/participants/wishes";
import { cleanLine } from "@/lib/text";

export type RevealError = "notSignedIn" | "notDrawn" | "closed" | "notFound" | "required" | "tooLong" | "rateLimited" | "full" | "notRevealed";
type Fail = { ok: false; error: RevealError };
const fail = (error: RevealError): Fail => ({ ok: false, error });

/** Which side of a pair the caller is on. */
export type Role = "giver" | "receiver";

/** Messages can be sent from the draw until the exchange day (no cutoff if there isn't one). */
export function canMessage(event: { status: string; drawnAt: Date | null; exchangeAt: Date | null }, now: Date): boolean {
  if (!event.drawnAt || event.status === "completed") return false;
  return !event.exchangeAt || now.getTime() < event.exchangeAt.getTime();
}

/** The Santa reveal is open when it is on for the event, its time has passed and the draw happened. */
export function isSantaRevealed(
  event: { revealEnabled: boolean; revealAt: Date | null; drawnAt: Date | null },
  now: Date,
): boolean {
  return event.revealEnabled && event.revealAt !== null && event.drawnAt !== null && now.getTime() >= event.revealAt.getTime();
}

/** The caller, once the link, the device and the draw all check out. */
async function signedInAfterDraw(token: string, deviceFor: DeviceLookup, now: Date): Promise<Invite | Fail> {
  const invite = await resolveInvite(token);
  const p = invite?.participant;
  if (!invite || !p?.joinedAt || !p.pinHash) return fail("notSignedIn");
  if (!(await isDeviceSignedIn(p.id, await deviceFor(p.id), now))) return fail("notSignedIn");
  if (!invite.event.drawnAt) return fail("notDrawn");
  return invite;
}

const isFail = (v: Invite | Fail): v is Fail => "ok" in v;

export type MyPick = {
  ok: true;
  receiver: { name: string };
  /** True while the "your giftee changed" note hasn't been dismissed. */
  changed: boolean;
  wishes: Wish[];
  hints: Hint[];
};

/** The caller's own pick, with that person's wishlist (Wishlist mode) or hints (Surprise mode). */
export async function getMyPick(token: string, deviceFor: DeviceLookup, now = new Date()): Promise<MyPick | Fail> {
  const me = await signedInAfterDraw(token, deviceFor, now);
  if (isFail(me)) return me;
  const [row] = await db
    .select({
      receiverId: assignments.receiverId,
      name: participants.displayName,
      reassignedAt: assignments.reassignedAt,
      ackedAt: assignments.reassignmentAckedAt,
    })
    .from(assignments)
    .innerJoin(participants, and(eq(participants.id, assignments.receiverId), isNull(participants.removedAt)))
    .where(and(eq(assignments.giverId, me.participant.id), eq(assignments.eventId, me.event.id)));
  if (!row) return fail("notFound");
  const wishlist = me.event.mode === "wishlist";
  return {
    ok: true,
    receiver: { name: row.name },
    changed: row.reassignedAt !== null && row.ackedAt === null,
    wishes: wishlist ? await listWishes(row.receiverId) : [],
    hints: wishlist ? [] : await listHints(row.receiverId),
  };
}

/** Who is giving the caller a gift. Only after the event's reveal time, and only to the giftee themselves. */
export async function getMySanta(
  token: string,
  deviceFor: DeviceLookup,
  now = new Date(),
): Promise<{ ok: true; santa: { name: string } } | Fail> {
  const me = await signedInAfterDraw(token, deviceFor, now);
  if (isFail(me)) return me;
  if (!isSantaRevealed(me.event, now)) return fail("notRevealed");
  const giver = alias(participants, "giver");
  const [row] = await db
    .select({ name: giver.displayName })
    .from(assignments)
    .innerJoin(giver, and(eq(giver.id, assignments.giverId), isNull(giver.removedAt)))
    .where(and(eq(assignments.receiverId, me.participant.id), eq(assignments.eventId, me.event.id)));
  if (!row) return fail("notFound");
  return { ok: true, santa: { name: row.name } };
}

/** Dismisses the "your giftee changed" note. */
export async function acknowledgeChange(
  token: string,
  deviceFor: DeviceLookup,
  now = new Date(),
): Promise<{ ok: true } | Fail> {
  const me = await signedInAfterDraw(token, deviceFor, now);
  if (isFail(me)) return me;
  await db
    .update(assignments)
    .set({ reassignmentAckedAt: now })
    .where(
      and(
        eq(assignments.giverId, me.participant.id),
        eq(assignments.eventId, me.event.id),
        isNotNull(assignments.reassignedAt),
        isNull(assignments.reassignmentAckedAt),
      ),
    );
  return { ok: true };
}

export type ThreadMessage = { id: string; mine: boolean; body: string; createdAt: Date };

/** Finds the pair the caller belongs to on the given side. */
async function myPair(me: Invite, role: Role) {
  const mine = role === "giver" ? assignments.giverId : assignments.receiverId;
  const [pair] = await db
    .select({ giverId: assignments.giverId, receiverId: assignments.receiverId })
    .from(assignments)
    .where(and(eq(mine, me.participant.id), eq(assignments.eventId, me.event.id)));
  return pair ?? null;
}

/** The conversation with the caller's giftee (role "giver") or with their Santa (role "receiver"). */
export async function getThread(
  token: string,
  deviceFor: DeviceLookup,
  role: Role,
  now = new Date(),
): Promise<{ ok: true; messages: ThreadMessage[]; canSend: boolean } | Fail> {
  const me = await signedInAfterDraw(token, deviceFor, now);
  if (isFail(me)) return me;
  const pair = await myPair(me, role);
  if (!pair) return fail("notFound");
  const rows = await db
    .select({ id: messages.id, sender: messages.sender, body: messages.body, createdAt: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.giverId, pair.giverId), eq(messages.receiverId, pair.receiverId)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(THREAD_SHOWN);
  // Newest few, shown oldest first.
  rows.reverse();
  return {
    ok: true,
    messages: rows.map((m) => ({ id: m.id, mine: m.sender === role, body: m.body, createdAt: m.createdAt })),
    canSend: canMessage(me.event, now),
  };
}

/** Sends a message to the caller's giftee (role "giver") or to their Santa (role "receiver"). */
export async function sendMessage(
  token: string,
  deviceFor: DeviceLookup,
  role: Role,
  raw: string,
  now = new Date(),
): Promise<{ ok: true } | Fail> {
  const me = await signedInAfterDraw(token, deviceFor, now);
  if (isFail(me)) return me;
  if (!canMessage(me.event, now)) return fail("closed");
  const body = cleanLine(raw);
  if (!body) return fail("required");
  if (body.length > MESSAGE_MAX_LENGTH) return fail("tooLong");

  return db.transaction(async (tx): Promise<{ ok: true } | Fail> => {
    // Same lock order as a dropout (event row first, then the pair row), so the
    // two can't wait on each other. Messages share the event lock, so they don't
    // block one another; only a dropout, which takes it exclusively, makes them wait.
    await tx.select({ id: events.id }).from(events).where(eq(events.id, me.event.id)).for("share");
    // A shared lock on the pair row: a dropout that rewrites the pair waits for
    // this message (or the other way round), so a message never lands on a pair
    // that no longer exists.
    const mine = role === "giver" ? assignments.giverId : assignments.receiverId;
    const [pair] = await tx
      .select({ giverId: assignments.giverId, receiverId: assignments.receiverId })
      .from(assignments)
      .where(and(eq(mine, me.participant.id), eq(assignments.eventId, me.event.id)))
      .for("share");
    if (!pair) return fail("notFound");
    const [{ n }] = await tx
      .select({ n: count() })
      .from(messages)
      .where(and(eq(messages.giverId, pair.giverId), eq(messages.receiverId, pair.receiverId)));
    if (n >= MAX_MESSAGES_PER_PAIR) return fail("full");
    // Counts per pair and side, with ids only (no names or text in the key).
    const allowed = await consumeQuota(
      tx,
      `message:${role}:${pair.giverId}:${pair.receiverId}`,
      MESSAGES_PER_WINDOW,
      MESSAGE_WINDOW_MS,
      now,
    );
    if (!allowed) return fail("rateLimited");
    await tx.insert(messages).values({
      eventId: me.event.id,
      giverId: pair.giverId,
      receiverId: pair.receiverId,
      sender: role,
      body,
      createdAt: now,
    });
    return { ok: true };
  });
}
