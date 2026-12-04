/**
 * Event data access layer. Every function takes the signed-in organizer and
 * checks, in the database, that they organize the event before reading or
 * changing it. Server Actions and pages call these; nothing else should touch
 * the events or event_organizers tables directly.
 *
 * Anyone who doesn't organize an event gets "notFound", so they can't tell
 * whether it exists.
 */
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type Db, db } from "@/db";
import { consumeQuota } from "@/db/quota";
import { eventOrganizers, events } from "@/db/schema";
import { sendCoOrganizerInviteEmail } from "@/lib/emails/co-organizer-invite";
import { INVITE_EMAIL_WINDOW_MS, INVITE_EMAILS_PER_DAY, MAX_UPCOMING_EVENTS } from "@/lib/limits";
import { type FieldErrors, parseSettings, publishBlocker, type RawSettings } from "./rules";

export const MAX_CO_ORGANIZERS = 3;

export type OrganizerIdentity = { id: string; email: string; emailVerified: boolean };
export type EventRow = typeof events.$inferSelect;
export type OrganizerRole = (typeof eventOrganizers.$inferSelect)["role"];
export type EventAccess = { event: EventRow; role: OrganizerRole };

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type NotAllowed = { ok: false; error: "notFound" | "forbidden" };
const notFound = { ok: false, error: "notFound" } as const;
const forbidden = { ok: false, error: "forbidden" } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * The event plus the caller's role, or null if they don't organize it. With
 * `lock`, call inside a transaction: the event row stays locked until it ends.
 */
export async function findAccess(executor: Db | Tx, userId: string, eventId: string, lock: boolean) {
  if (!UUID.test(eventId)) return null;
  if (lock) {
    // Lock the event row first (serializes edits with each other and with the
    // draw), then check access in a separate statement. Under READ COMMITTED
    // that second statement sees any organizer removal that committed while we
    // waited for the lock; a single join-and-lock statement would not.
    const locked = await executor.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for("update");
    if (locked.length === 0) return null;
  }
  const rows = await executor
    .select({ event: events, role: eventOrganizers.role })
    .from(events)
    .innerJoin(eventOrganizers, and(eq(eventOrganizers.eventId, events.id), eq(eventOrganizers.userId, userId)))
    .where(eq(events.id, eventId));
  return rows[0] ?? null;
}

/**
 * Links co-organizer invitations sent to this organizer's email to their
 * account. Only verified emails count: signing in through the emailed link is
 * what proves they own the address.
 */
export async function claimOrganizerInvites(org: OrganizerIdentity): Promise<void> {
  if (!org.emailVerified) return;
  const email = normalizeEmail(org.email);
  // Cheap check first, so ordinary page views don't write to the database.
  const pending = await db
    .select({ id: eventOrganizers.id })
    .from(eventOrganizers)
    .where(and(eq(eventOrganizers.email, email), isNull(eventOrganizers.userId)))
    .limit(1);
  if (pending.length === 0) return;
  try {
    await db
      .update(eventOrganizers)
      .set({ userId: org.id, acceptedAt: new Date() })
      .where(
        and(
          eq(eventOrganizers.email, email),
          isNull(eventOrganizers.userId),
          // Skip events where this account is already an organizer under another email.
          sql`not exists (select 1 from ${eventOrganizers} as other where other.event_id = ${eventOrganizers.eventId} and other.user_id = ${org.id})`,
        ),
      );
  } catch (error) {
    // Two requests claiming at the same moment: the other one won, which is fine.
    if ((error as { cause?: { code?: string } }).cause?.code !== "23505") throw error;
  }
}

export async function listEventsForOrganizer(org: OrganizerIdentity): Promise<EventAccess[]> {
  await claimOrganizerInvites(org);
  return db
    .select({ event: events, role: eventOrganizers.role })
    .from(eventOrganizers)
    .innerJoin(events, eq(events.id, eventOrganizers.eventId))
    .where(eq(eventOrganizers.userId, org.id))
    .orderBy(asc(events.drawAt));
}

export async function getEventAccess(org: OrganizerIdentity, eventId: string): Promise<EventAccess | null> {
  if (!UUID.test(eventId)) return null;
  await claimOrganizerInvites(org);
  return findAccess(db, org.id, eventId, false);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type SettingsResult =
  | { ok: true; eventId: string }
  | { ok: false; error: "invalid"; fieldErrors: FieldErrors }
  | { ok: false; error: "eventLimit" }
  | NotAllowed;

export async function createEvent(org: OrganizerIdentity, raw: RawSettings, now = new Date()): Promise<SettingsResult> {
  const parsed = parseSettings(raw, { now });
  if (!parsed.ok) return { ok: false, error: "invalid", fieldErrors: parsed.errors };

  return db.transaction(async (tx): Promise<SettingsResult> => {
    // Abuse limit: at most MAX_UPCOMING_EVENTS owned events not yet drawn. The
    // per-user advisory lock stops two parallel creates from both fitting.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`create-event:${org.id}`}))`);
    const [{ upcoming }] = await tx
      .select({ upcoming: count() })
      .from(eventOrganizers)
      .innerJoin(events, eq(events.id, eventOrganizers.eventId))
      .where(
        and(
          eq(eventOrganizers.userId, org.id),
          eq(eventOrganizers.role, "owner"),
          inArray(events.status, ["draft", "published"]),
        ),
      );
    if (upcoming >= MAX_UPCOMING_EVENTS) return { ok: false, error: "eventLimit" };

    const [row] = await tx
      .insert(events)
      .values({ ...parsed.settings, status: "draft" })
      .returning({ id: events.id });
    await tx.insert(eventOrganizers).values({
      eventId: row.id,
      email: normalizeEmail(org.email),
      userId: org.id,
      role: "owner",
      acceptedAt: now,
    });
    return { ok: true, eventId: row.id };
  });
}

/** Owner and co-organizers may edit; which fields depends on the event's stage. */
export async function updateEvent(
  org: OrganizerIdentity,
  eventId: string,
  raw: RawSettings,
  now = new Date(),
): Promise<SettingsResult> {
  return db.transaction(async (tx): Promise<SettingsResult> => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    const parsed = parseSettings(raw, { now, current: access.event });
    if (!parsed.ok) return { ok: false, error: "invalid", fieldErrors: parsed.errors };
    await tx.update(events).set(parsed.settings).where(eq(events.id, eventId));
    return { ok: true, eventId };
  });
}

export type PublishResult = { ok: true } | { ok: false; error: "notDraft" | "datesPassed" } | NotAllowed;

export async function publishEvent(org: OrganizerIdentity, eventId: string, now = new Date()): Promise<PublishResult> {
  return db.transaction(async (tx): Promise<PublishResult> => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    const blocker = publishBlocker(access.event, now);
    if (blocker) return { ok: false, error: blocker };
    await tx.update(events).set({ status: "published" }).where(eq(events.id, eventId));
    return { ok: true };
  });
}

export type DeleteResult = { ok: true } | { ok: false; error: "nameMismatch" } | NotAllowed;

/** Owner only, and they must retype the event name. Cascades to everything in the event. */
export async function deleteEvent(org: OrganizerIdentity, eventId: string, confirmName: string): Promise<DeleteResult> {
  return db.transaction(async (tx): Promise<DeleteResult> => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    if (access.role !== "owner") return forbidden;
    if (confirmName.trim() !== access.event.name) return { ok: false, error: "nameMismatch" };
    await tx.delete(events).where(eq(events.id, eventId));
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Organizers
// ---------------------------------------------------------------------------

export type OrganizerEntry = {
  id: string;
  email: string;
  role: OrganizerRole;
  /** False until they sign in for the first time with that email. */
  accepted: boolean;
  isYou: boolean;
};

/** Requires an EventAccess, so it can only be called after the access check. */
export async function listOrganizers(org: OrganizerIdentity, access: EventAccess): Promise<OrganizerEntry[]> {
  const rows = await db
    .select()
    .from(eventOrganizers)
    .where(eq(eventOrganizers.eventId, access.event.id))
    .orderBy(asc(eventOrganizers.role), asc(eventOrganizers.invitedAt));
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    accepted: r.userId !== null,
    isYou: r.userId === org.id,
  }));
}

export type AddOrganizerResult =
  | { ok: true; email: string }
  | { ok: false; error: "invalidEmail" | "alreadyOrganizer" | "limitReached" | "inviteLimit" | "emailFailed" }
  | NotAllowed;

/**
 * Owner only. Saves the invitation, then sends the email outside the
 * transaction (so a slow email provider never holds the event lock). If the
 * email can't be sent, the invitation is removed again.
 */
export async function addCoOrganizer(
  org: OrganizerIdentity,
  eventId: string,
  emailInput: string,
  locale: string,
): Promise<AddOrganizerResult> {
  const parsedEmail = z.email().max(254).safeParse(normalizeEmail(emailInput));
  if (!parsedEmail.success) return { ok: false, error: "invalidEmail" };
  const email = parsedEmail.data;

  const saved = await db.transaction(async (tx) => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    if (access.role !== "owner") return forbidden;

    const current = await tx
      .select({ email: eventOrganizers.email, role: eventOrganizers.role })
      .from(eventOrganizers)
      .where(eq(eventOrganizers.eventId, eventId));
    if (current.some((o) => o.email === email)) return { ok: false, error: "alreadyOrganizer" } as const;
    if (current.filter((o) => o.role === "co_organizer").length >= MAX_CO_ORGANIZERS) {
      return { ok: false, error: "limitReached" } as const;
    }
    // Abuse limit on invitation emails per organizer. Counted per send (not per
    // row), so adding and removing the same person doesn't get around it.
    if (!(await consumeQuota(tx, `invite-email:${org.id}`, INVITE_EMAILS_PER_DAY, INVITE_EMAIL_WINDOW_MS))) {
      return { ok: false, error: "inviteLimit" } as const;
    }

    const [row] = await tx
      .insert(eventOrganizers)
      .values({ eventId, email, role: "co_organizer" })
      .returning({ id: eventOrganizers.id });
    return { ok: true, rowId: row.id, eventName: access.event.name } as const;
  });
  if (!saved.ok) return saved;

  try {
    await sendCoOrganizerInviteEmail({ to: email, eventName: saved.eventName, inviterEmail: org.email, locale });
  } catch {
    // Only remove it if nobody has claimed it in the meantime.
    await db
      .delete(eventOrganizers)
      .where(and(eq(eventOrganizers.id, saved.rowId), isNull(eventOrganizers.userId)));
    return { ok: false, error: "emailFailed" };
  }
  return { ok: true, email };
}

export type RemoveResult = { ok: true } | NotAllowed;

/** Owner only; the owner row itself can't be removed. */
export async function removeCoOrganizer(
  org: OrganizerIdentity,
  eventId: string,
  organizerId: string,
): Promise<RemoveResult> {
  if (!UUID.test(organizerId)) return notFound;
  return db.transaction(async (tx): Promise<RemoveResult> => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    if (access.role !== "owner") return forbidden;
    const removed = await tx
      .delete(eventOrganizers)
      .where(
        and(
          eq(eventOrganizers.id, organizerId),
          eq(eventOrganizers.eventId, eventId),
          eq(eventOrganizers.role, "co_organizer"),
        ),
      )
      .returning({ id: eventOrganizers.id });
    return removed.length > 0 ? { ok: true } : notFound;
  });
}

/** A co-organizer removing themselves. The owner can't leave their own event. */
export async function leaveEvent(org: OrganizerIdentity, eventId: string): Promise<RemoveResult> {
  return db.transaction(async (tx): Promise<RemoveResult> => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    if (access.role !== "co_organizer") return forbidden;
    await tx
      .delete(eventOrganizers)
      .where(and(eq(eventOrganizers.eventId, eventId), eq(eventOrganizers.userId, org.id)));
    return { ok: true };
  });
}
