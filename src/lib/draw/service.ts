/**
 * Exclusion rules, running the draw, and dropouts after the draw.
 *
 * Organizer functions go through the event service's access check. Nobody,
 * organizers included, can read who drew whom through this file: assignments
 * are only ever read here to repair a dropout, and only counts are returned.
 */
import { and, asc, count, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { assignments, events, exclusions, messages, participantSessions, participants } from "@/db/schema";
import { getEditStage } from "@/lib/events/rules";
import { type EventAccess, findAccess, type OrganizerIdentity, type Tx } from "@/lib/events/service";
import { MAX_EXCLUSIONS_PER_EVENT } from "@/lib/limits";
import { lockInvitee } from "@/lib/participants/service";
import { canDraw, makeDraw, MIN_PEOPLE, type Pair, repairDropout } from "./draw";

type NotAllowed = { ok: false; error: "notFound" | "forbidden" };
const notFound = { ok: false, error: "notFound" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Exclusion rules
// ---------------------------------------------------------------------------

export type ExclusionRule = { id: string; aId: string; aName: string; bId: string; bName: string };

/** Rules between active people of an event the caller already has access to. */
export async function listExclusions(access: EventAccess): Promise<ExclusionRule[]> {
  const rows = await db
    .select({ id: exclusions.id, aId: exclusions.participantAId, bId: exclusions.participantBId })
    .from(exclusions)
    .where(eq(exclusions.eventId, access.event.id))
    .orderBy(asc(exclusions.createdAt), asc(exclusions.id));
  if (rows.length === 0) return [];
  const names = new Map(
    (
      await db
        .select({ id: participants.id, name: participants.displayName })
        .from(participants)
        .where(eq(participants.eventId, access.event.id))
    ).map((p) => [p.id, p.name]),
  );
  // Show each pair in name order, so the label doesn't depend on the ids.
  return rows.map((r) => {
    const first = { id: r.aId, name: names.get(r.aId) ?? "" };
    const second = { id: r.bId, name: names.get(r.bId) ?? "" };
    const [x, y] = first.name.localeCompare(second.name) <= 0 ? [first, second] : [second, first];
    return { id: r.id, aId: x.id, aName: x.name, bId: y.id, bName: y.name };
  });
}

export type ExclusionResult =
  | { ok: true }
  | { ok: false; error: "samePerson" | "alreadyExists" | "ruleLimit" | "afterDraw" | "blocksDraw" }
  | NotAllowed;

async function activeIds(tx: Tx, eventId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(and(eq(participants.eventId, eventId), isNull(participants.removedAt)));
  return rows.map((r) => r.id);
}

async function rulesOf(tx: Tx, eventId: string): Promise<Pair[]> {
  const rows = await tx
    .select({ a: exclusions.participantAId, b: exclusions.participantBId })
    .from(exclusions)
    .where(eq(exclusions.eventId, eventId));
  return rows;
}

/** Two people who must not draw each other. Refused if no valid draw would be left. */
export async function addExclusion(
  org: OrganizerIdentity,
  eventId: string,
  personA: string,
  personB: string,
): Promise<ExclusionResult> {
  if (!UUID.test(personA) || !UUID.test(personB)) return notFound;
  if (personA.toLowerCase() === personB.toLowerCase()) return { ok: false, error: "samePerson" };
  const [a, b] = [personA.toLowerCase(), personB.toLowerCase()].sort();

  return db.transaction(async (tx): Promise<ExclusionResult> => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    if (getEditStage(access.event) === "after_draw") return { ok: false, error: "afterDraw" };

    const ids = await activeIds(tx, eventId);
    if (!ids.includes(a) || !ids.includes(b)) return notFound;

    const [{ rules }] = await tx.select({ rules: count() }).from(exclusions).where(eq(exclusions.eventId, eventId));
    if (rules >= MAX_EXCLUSIONS_PER_EVENT) return { ok: false, error: "ruleLimit" };

    const existing = await rulesOf(tx, eventId);
    if (existing.some((r) => r.a === a && r.b === b)) return { ok: false, error: "alreadyExists" };

    // With fewer than 3 people there's nothing to judge yet; the status panel
    // and the draw itself re-check as people join.
    if (ids.length >= MIN_PEOPLE && !canDraw(ids, [...existing, { a, b }])) return { ok: false, error: "blocksDraw" };

    await tx.insert(exclusions).values({ eventId, participantAId: a, participantBId: b });
    return { ok: true };
  });
}

/**
 * Rules can be removed (never added) after the draw, until the exchange day, so
 * a dropout the rules refused isn't a dead end. Pairs already drawn don't change.
 */
export function canRemoveRules(
  event: { status: string; drawnAt: Date | null; exchangeAt: Date | null },
  now: Date,
): boolean {
  if (getEditStage(event as Parameters<typeof getEditStage>[0]) !== "after_draw") return true;
  return event.status === "drawn" && (!event.exchangeAt || now.getTime() < event.exchangeAt.getTime());
}

export async function removeExclusion(
  org: OrganizerIdentity,
  eventId: string,
  exclusionId: string,
  now = new Date(),
): Promise<ExclusionResult> {
  if (!UUID.test(exclusionId)) return notFound;
  return db.transaction(async (tx): Promise<ExclusionResult> => {
    const access = await findAccess(tx, org.id, eventId, true);
    if (!access) return notFound;
    if (!canRemoveRules(access.event, now)) return { ok: false, error: "afterDraw" };
    const deleted = await tx
      .delete(exclusions)
      .where(and(eq(exclusions.id, exclusionId), eq(exclusions.eventId, eventId)))
      .returning({ id: exclusions.id });
    return deleted.length > 0 ? { ok: true } : notFound;
  });
}

// ---------------------------------------------------------------------------
// Status (organizers see whether the draw can run, never who drew whom)
// ---------------------------------------------------------------------------

export type DrawStatus =
  | { state: "drawn"; people: number }
  | { state: "ready" | "tooFew" | "impossible"; joined: number };

export async function getDrawStatus(access: EventAccess): Promise<DrawStatus> {
  const eventId = access.event.id;
  if (access.event.drawnAt) {
    const [{ people }] = await db.select({ people: count() }).from(assignments).where(eq(assignments.eventId, eventId));
    return { state: "drawn", people };
  }
  const joined = await db
    .select({ id: participants.id })
    .from(participants)
    .where(and(eq(participants.eventId, eventId), isNull(participants.removedAt), isNotNull(participants.joinedAt)));
  if (joined.length < MIN_PEOPLE) return { state: "tooFew", joined: joined.length };
  const rules = await db
    .select({ a: exclusions.participantAId, b: exclusions.participantBId })
    .from(exclusions)
    .where(eq(exclusions.eventId, eventId));
  const ok = canDraw(
    joined.map((p) => p.id),
    rules,
  );
  return { state: ok ? "ready" : "impossible", joined: joined.length };
}

// ---------------------------------------------------------------------------
// Running the draw
// ---------------------------------------------------------------------------

export type RunDrawResult =
  | { ok: true; people: number; singleCircle: boolean }
  | { ok: false; error: "notFound" | "notPublished" | "alreadyDrawn" | "notDue" | "tooFew" | "impossible" };

/**
 * Draws the event if it's due. Safe to call from several places at once (the
 * event row is locked, and a second caller sees "alreadyDrawn"). Only people who
 * joined are included. If the draw can't run, nothing changes and the reason is
 * returned, so organizers can add people, drop rules or move the dates.
 *
 * Not an organizer action: the scheduled trigger (step 6) calls this.
 */
export async function runDraw(eventId: string, now = new Date()): Promise<RunDrawResult> {
  if (!UUID.test(eventId)) return { ok: false, error: "notFound" };
  return db.transaction(async (tx): Promise<RunDrawResult> => {
    const [event] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (!event) return { ok: false, error: "notFound" };
    if (event.drawnAt || event.status === "drawn" || event.status === "completed") return { ok: false, error: "alreadyDrawn" };
    if (event.status !== "published") return { ok: false, error: "notPublished" };
    if (now.getTime() < event.drawAt.getTime()) return { ok: false, error: "notDue" };

    const joined = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(and(eq(participants.eventId, eventId), isNull(participants.removedAt), isNotNull(participants.joinedAt)))
      .orderBy(asc(participants.id));
    const draw = makeDraw(
      joined.map((p) => p.id),
      await rulesOf(tx, eventId),
    );
    if (!draw.ok) return { ok: false, error: draw.reason };

    await tx
      .insert(assignments)
      .values(draw.assignments.map((a) => ({ eventId, giverId: a.giver, receiverId: a.receiver })));
    await tx.update(events).set({ status: "drawn", drawnAt: now }).where(eq(events.id, eventId));
    return { ok: true, people: draw.assignments.length, singleCircle: draw.singleCircle };
  });
}

// ---------------------------------------------------------------------------
// Dropouts after the draw
// ---------------------------------------------------------------------------

export type DropOutResult =
  | { ok: true; changed: number }
  | { ok: false; error: "notDrawn" | "closed" | "tooFew" | "cannotRepair" }
  | NotAllowed;

/**
 * Takes someone out after the draw. Usually only their giver's pick changes
 * (A→B→C becomes A→C); if a rule forbids that, the shortest chain of changes
 * that works is used. The person's link stops working and their row is kept.
 * Allowed until the exchange day (no cutoff if there isn't one).
 */
export async function dropOut(
  org: OrganizerIdentity,
  eventId: string,
  participantId: string,
  now = new Date(),
): Promise<DropOutResult> {
  return db.transaction(async (tx): Promise<DropOutResult> => {
    const found = await lockInvitee(tx, org, eventId, participantId);
    if (!found) return notFound;
    const { event } = found.access;
    // Use the id as the database stores it: an uppercase UUID matches in SQL
    // but not in the string comparisons below.
    participantId = found.person.id;
    if (event.status === "completed") return { ok: false, error: "closed" };
    if (event.status !== "drawn") return { ok: false, error: "notDrawn" };
    if (event.exchangeAt && now.getTime() >= event.exchangeAt.getTime()) return { ok: false, error: "closed" };

    const current = await tx
      .select({ giver: assignments.giverId, receiver: assignments.receiverId })
      .from(assignments)
      .where(eq(assignments.eventId, eventId));

    let changed: string[] = [];
    let next = current;
    if (current.some((a) => a.giver === participantId)) {
      const repaired = repairDropout(current, participantId, await rulesOf(tx, eventId));
      if (!repaired.ok) {
        return { ok: false, error: repaired.reason === "tooFew" ? "tooFew" : "cannotRepair" };
      }
      changed = repaired.changedGivers;
      next = repaired.assignments;
    }
    // (Someone who never joined has no pick: they can simply be removed.)

    // Delete first and insert after, so the one-giver and one-receiver
    // uniqueness never sees two rows with the same value at once.
    const stale = [participantId, ...changed];
    // Conversations belong to a pair: when a pair is rewritten or ends, so does its history.
    await tx
      .delete(messages)
      .where(
        and(
          eq(messages.eventId, eventId),
          or(inArray(messages.giverId, stale), eq(messages.receiverId, participantId)),
        ),
      );
    await tx.delete(assignments).where(and(eq(assignments.eventId, eventId), inArray(assignments.giverId, stale)));
    await tx
      .delete(assignments)
      .where(and(eq(assignments.eventId, eventId), eq(assignments.receiverId, participantId)));
    const after = new Map(next.map((a) => [a.giver, a.receiver]));
    if (changed.length > 0) {
      await tx
        .insert(assignments)
        .values(changed.map((giverId) => ({ eventId, giverId, receiverId: after.get(giverId)!, reassignedAt: now })));
    }

    await tx.update(participants).set({ removedAt: now }).where(eq(participants.id, participantId));
    await tx.delete(participantSessions).where(eq(participantSessions.participantId, participantId));
    return { ok: true, changed: changed.length };
  });
}
