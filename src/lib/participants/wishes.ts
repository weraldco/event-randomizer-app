/**
 * A participant's own wishlist (Wishlist mode) or hints (Surprise mode).
 *
 * Every change needs the personal link AND a device signed in for that
 * person (the link alone isn't enough), happens only in the event's mode and
 * edit window, and locks the person's row so limits and order stay consistent.
 */
import { and, asc, count, eq, isNull, max } from "drizzle-orm";
import { db } from "@/db";
import { events, participants, surpriseHints, wishlistItems } from "@/db/schema";
import type { Tx } from "@/lib/events/service";
import { type Invite, isDeviceSignedIn, resolveInvite } from "./service";
import {
  canEditWishes,
  MAX_HINTS,
  MAX_WISHLIST_ITEMS,
  parseHint,
  parseWish,
  type WishField,
  type WishFieldError,
  type WishInput,
} from "./wish-rules";

/** Reads the device token for a person (the cookie, in the app; a value, in tests). */
export type DeviceLookup = (participantId: string) => Promise<string | undefined>;

export type Wish = {
  id: string;
  title: string;
  url: string | null;
  priceMinMinor: number | null;
  priceMaxMinor: number | null;
  willingToCoverExcess: boolean;
};
export type Hint = { id: string; text: string };

export type ListError = "notSignedIn" | "wrongMode" | "closed" | "notFound" | "limitReached";
type Fail = { ok: false; error: ListError };
const fail = (error: ListError): Fail => ({ ok: false, error });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listWishes(participantId: string): Promise<Wish[]> {
  return db
    .select({
      id: wishlistItems.id,
      title: wishlistItems.title,
      url: wishlistItems.url,
      priceMinMinor: wishlistItems.priceMinMinor,
      priceMaxMinor: wishlistItems.priceMaxMinor,
      willingToCoverExcess: wishlistItems.willingToCoverExcess,
    })
    .from(wishlistItems)
    .where(eq(wishlistItems.participantId, participantId))
    .orderBy(asc(wishlistItems.position), asc(wishlistItems.createdAt), asc(wishlistItems.id));
}

export async function listHints(participantId: string): Promise<Hint[]> {
  return db
    .select({ id: surpriseHints.id, text: surpriseHints.text })
    .from(surpriseHints)
    .where(eq(surpriseHints.participantId, participantId))
    .orderBy(asc(surpriseHints.position), asc(surpriseHints.createdAt), asc(surpriseHints.id));
}

async function withMyList<T>(
  token: string,
  deviceFor: DeviceLookup,
  mode: "wishlist" | "surprise",
  now: Date,
  fn: (tx: Tx, invite: Invite) => Promise<T | Fail>,
): Promise<T | Fail> {
  // Cheap checks first, so bad requests never open a transaction.
  const invite = await resolveInvite(token);
  if (!invite || !invite.participant.joinedAt || !invite.participant.pinHash) return fail("notSignedIn");
  const id = invite.participant.id;
  const deviceToken = await deviceFor(id);
  if (!(await isDeviceSignedIn(id, deviceToken, now))) return fail("notSignedIn");
  if (invite.event.mode !== mode) return fail("wrongMode");
  if (!canEditWishes(invite.event, now)) return fail("closed");

  return db.transaction(async (tx) => {
    // One edit at a time per person, so the item limit and positions hold.
    // A PIN reset or removal locks the same row, so re-checking after the
    // lock means a request that raced one of those can't still write.
    const locked = await tx
      .select({ id: participants.id, pinHash: participants.pinHash })
      .from(participants)
      .where(and(eq(participants.id, id), isNull(participants.removedAt)))
      .for("update");
    if (locked.length === 0 || !locked[0].pinHash) return fail("notSignedIn");
    if (!(await isDeviceSignedIn(id, deviceToken, now, tx))) return fail("notSignedIn");
    const [event] = await tx
      .select({ status: events.status, exchangeAt: events.exchangeAt })
      .from(events)
      .where(eq(events.id, invite.event.id));
    if (!event || !canEditWishes(event, now)) return fail("closed");
    return fn(tx, invite);
  });
}

// ---------------------------------------------------------------------------
// Wishlist items
// ---------------------------------------------------------------------------

export type SaveResult<F extends string = WishField> =
  | { ok: true }
  | { ok: false; error: "invalid"; fieldErrors: Partial<Record<F, WishFieldError>> }
  | Fail;

/** Adds an item (itemId null) or updates one of the caller's own items. */
export async function saveWish(
  token: string,
  deviceFor: DeviceLookup,
  itemId: string | null,
  input: WishInput,
  now = new Date(),
): Promise<SaveResult> {
  if (itemId !== null && !UUID.test(itemId)) return fail("notFound");
  return withMyList<SaveResult>(token, deviceFor, "wishlist", now, async (tx, { participant, event }) => {
    const parsed = parseWish(input, event.currency);
    if (!parsed.ok) return { ok: false, error: "invalid", fieldErrors: parsed.errors };

    if (itemId) {
      const updated = await tx
        .update(wishlistItems)
        .set(parsed.wish)
        .where(and(eq(wishlistItems.id, itemId), eq(wishlistItems.participantId, participant.id)))
        .returning({ id: wishlistItems.id });
      return updated.length > 0 ? { ok: true } : fail("notFound");
    }

    const [{ n, top }] = await tx
      .select({ n: count(), top: max(wishlistItems.position) })
      .from(wishlistItems)
      .where(eq(wishlistItems.participantId, participant.id));
    if (n >= MAX_WISHLIST_ITEMS) return fail("limitReached");
    await tx.insert(wishlistItems).values({ ...parsed.wish, participantId: participant.id, position: (top ?? -1) + 1 });
    return { ok: true };
  });
}

export type SimpleResult = { ok: true } | Fail;

export async function deleteWish(token: string, deviceFor: DeviceLookup, itemId: string, now = new Date()) {
  if (!UUID.test(itemId)) return fail("notFound");
  return withMyList<SimpleResult>(token, deviceFor, "wishlist", now, async (tx, { participant }) => {
    const deleted = await tx
      .delete(wishlistItems)
      .where(and(eq(wishlistItems.id, itemId), eq(wishlistItems.participantId, participant.id)))
      .returning({ id: wishlistItems.id });
    return deleted.length > 0 ? { ok: true } : fail("notFound");
  });
}

/** Renumbers positions 0..n-1 in the given order, writing only rows that moved. */
async function writeOrder(
  current: { id: string; position: number }[],
  order: string[],
  update: (id: string, position: number) => Promise<unknown>,
) {
  const at = new Map(current.map((r) => [r.id, r.position]));
  for (const [position, id] of order.entries()) {
    if (at.get(id) !== position) await update(id, position);
  }
}

function moved(ids: string[], itemId: string, direction: "up" | "down"): string[] | null {
  const i = ids.indexOf(itemId);
  if (i === -1) return null;
  const j = direction === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= ids.length) return ids; // already at the edge: nothing to do
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export async function moveWish(
  token: string,
  deviceFor: DeviceLookup,
  itemId: string,
  direction: "up" | "down",
  now = new Date(),
) {
  if (!UUID.test(itemId)) return fail("notFound");
  return withMyList<SimpleResult>(token, deviceFor, "wishlist", now, async (tx, { participant }) => {
    const rows = await tx
      .select({ id: wishlistItems.id, position: wishlistItems.position })
      .from(wishlistItems)
      .where(eq(wishlistItems.participantId, participant.id))
      .orderBy(asc(wishlistItems.position), asc(wishlistItems.createdAt), asc(wishlistItems.id));
    const order = moved(
      rows.map((r) => r.id),
      itemId,
      direction,
    );
    if (!order) return fail("notFound");
    await writeOrder(rows, order, (id, position) =>
      tx.update(wishlistItems).set({ position }).where(eq(wishlistItems.id, id)),
    );
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Surprise-mode hints
// ---------------------------------------------------------------------------

export async function saveHint(
  token: string,
  deviceFor: DeviceLookup,
  hintId: string | null,
  rawText: string,
  now = new Date(),
): Promise<SaveResult<"text">> {
  if (hintId !== null && !UUID.test(hintId)) return fail("notFound");
  return withMyList<SaveResult<"text">>(token, deviceFor, "surprise", now, async (tx, { participant }) => {
    const parsed = parseHint(rawText);
    if (!parsed.ok) return { ok: false, error: "invalid", fieldErrors: { text: parsed.error } };

    if (hintId) {
      const updated = await tx
        .update(surpriseHints)
        .set({ text: parsed.text })
        .where(and(eq(surpriseHints.id, hintId), eq(surpriseHints.participantId, participant.id)))
        .returning({ id: surpriseHints.id });
      return updated.length > 0 ? { ok: true } : fail("notFound");
    }

    const [{ n, top }] = await tx
      .select({ n: count(), top: max(surpriseHints.position) })
      .from(surpriseHints)
      .where(eq(surpriseHints.participantId, participant.id));
    if (n >= MAX_HINTS) return fail("limitReached");
    await tx.insert(surpriseHints).values({ text: parsed.text, participantId: participant.id, position: (top ?? -1) + 1 });
    return { ok: true };
  });
}

export async function deleteHint(token: string, deviceFor: DeviceLookup, hintId: string, now = new Date()) {
  if (!UUID.test(hintId)) return fail("notFound");
  return withMyList<SimpleResult>(token, deviceFor, "surprise", now, async (tx, { participant }) => {
    const deleted = await tx
      .delete(surpriseHints)
      .where(and(eq(surpriseHints.id, hintId), eq(surpriseHints.participantId, participant.id)))
      .returning({ id: surpriseHints.id });
    return deleted.length > 0 ? { ok: true } : fail("notFound");
  });
}

export async function moveHint(
  token: string,
  deviceFor: DeviceLookup,
  hintId: string,
  direction: "up" | "down",
  now = new Date(),
) {
  if (!UUID.test(hintId)) return fail("notFound");
  return withMyList<SimpleResult>(token, deviceFor, "surprise", now, async (tx, { participant }) => {
    const rows = await tx
      .select({ id: surpriseHints.id, position: surpriseHints.position })
      .from(surpriseHints)
      .where(eq(surpriseHints.participantId, participant.id))
      .orderBy(asc(surpriseHints.position), asc(surpriseHints.createdAt), asc(surpriseHints.id));
    const order = moved(
      rows.map((r) => r.id),
      hintId,
      direction,
    );
    if (!order) return fail("notFound");
    await writeOrder(rows, order, (id, position) =>
      tx.update(surpriseHints).set({ position }).where(eq(surpriseHints.id, id)),
    );
    return { ok: true };
  });
}
