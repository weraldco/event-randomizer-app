/**
 * Starting the draw when it's due. Two triggers share this file:
 * - the daily cron job sweeps every due event (`runDueDraws`)
 * - a first visit after the draw time starts that one event (`drawOnVisit`)
 *
 * Both end in `runDraw`, which locks the event and records the pairs once, so
 * it doesn't matter how many triggers fire at the same moment.
 */
import { and, asc, eq, isNull, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { consumeQuota } from "@/db/quota";
import { events, participants } from "@/db/schema";
import { DRAW_ATTEMPT_WINDOW_MS, DRAW_ATTEMPTS_PER_WINDOW, MAX_DRAWS_PER_SWEEP, MIN_PEOPLE } from "@/lib/limits";
import { type RunDrawResult, runDraw } from "./service";

export type SweepSummary = { due: number; drawn: number; couldNotRun: number };

/**
 * Draws every published event whose draw time has passed. Oldest first, a
 * bounded number per run. Events with too few joined people are left out of
 * the sweep (they can't be drawn, and would otherwise fill the batch every
 * day and starve healthy events); the first-visit trigger still reports them.
 */
export async function runDueDraws(now = new Date(), limit = MAX_DRAWS_PER_SWEEP): Promise<SweepSummary> {
  const due = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.status, "published"),
        isNull(events.drawnAt),
        lte(events.drawAt, now),
        sql`(select count(*) from ${participants} where ${participants.eventId} = ${events.id} and ${participants.joinedAt} is not null and ${participants.removedAt} is null) >= ${MIN_PEOPLE}`,
      ),
    )
    .orderBy(asc(events.drawAt), asc(events.id))
    .limit(limit);

  let drawn = 0;
  let couldNotRun = 0;
  for (const { id } of due) {
    try {
      const result = await runDraw(id, now);
      if (result.ok) drawn++;
      // "alreadyDrawn" means another trigger got there first: not a problem.
      else if (result.error !== "alreadyDrawn") couldNotRun++;
    } catch {
      // One failing event must not stop the others. Only the id is logged, never who is in it.
      couldNotRun++;
      console.error(`Scheduled draw failed for event ${id}`);
    }
  }
  return { due: due.length, drawn, couldNotRun };
}

export type VisitResult = { ran: false } | { ran: true; result: RunDrawResult };

/**
 * Called when someone opens a page for an event. Does nothing unless the event
 * is published, undrawn and past its draw time. Attempts are rate-limited per
 * event, so an event that can't be drawn (too few people, impossible rules)
 * isn't retried on every page view.
 */
export async function drawOnVisit(eventId: string, now = new Date()): Promise<VisitResult> {
  const [event] = await db
    .select({ status: events.status, drawnAt: events.drawnAt, drawAt: events.drawAt })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event || event.status !== "published" || event.drawnAt || now.getTime() < event.drawAt.getTime()) {
    return { ran: false };
  }
  const allowed = await consumeQuota(
    db,
    `draw-attempt:${eventId}`,
    DRAW_ATTEMPTS_PER_WINDOW,
    DRAW_ATTEMPT_WINDOW_MS,
    now,
  );
  if (!allowed) return { ran: false };
  return { ran: true, result: await runDraw(eventId, now) };
}
