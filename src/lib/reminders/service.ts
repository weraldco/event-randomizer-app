/**
 * Reminder emails, sent by the daily job. Each email has a key in
 * `notification_log`; a send first claims its key, so the same email never goes
 * out twice, even if two runs overlap. A failed send releases its key, so the
 * next run tries again. No email ever says who is giving to whom: it only
 * points to the person's own link.
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, gte, isNotNull, isNull, lte, ne, notExists, or, type SQL, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignments, eventOrganizers, events, notificationLog, participants } from "@/db/schema";
import { env } from "@/env";
import { type EmailSender, sendEmail } from "@/lib/email";
import { buildReminderEmail, type ReminderKind } from "@/lib/emails/reminders";
import {
  JOINING_REMINDER_LEAD_MS,
  MAX_EMAILS_PER_SWEEP,
  MAX_FAILURES_IN_A_ROW,
  MAX_SEND_ATTEMPTS,
  REMINDER_FRESH_MS,
} from "@/lib/limits";
import { inviteToken } from "@/lib/participants/crypto";
import { inviteUrl } from "@/lib/participants/service";

export type ReminderSummary = { sent: number; failed: number; skipped: number };

type Candidate = {
  kind: ReminderKind;
  key: string;
  eventId: string;
  participantId: string | null;
  userId: string | null;
  to: string;
  message: { subject: string; text: string };
};

const DAY = 24 * 60 * 60 * 1000;

/** Not sent yet, and not given up on after repeated failures (those leave "send-failed" markers). */
const notSentYet = (key: SQL) =>
  and(
    notExists(db.select({ one: sql`1` }).from(notificationLog).where(eq(notificationLog.dedupeKey, key))),
    sql`(select count(*) from ${notificationLog} where ${notificationLog.kind} = 'send-failed' and ${notificationLog.dedupeKey} like concat('failed:', ${key}, ':%')) < ${MAX_SEND_ATTEMPTS}`,
  ) as SQL;

const personCols = {
  participantId: participants.id,
  version: participants.inviteTokenVersion,
  email: participants.email,
  name: participants.displayName,
  locale: participants.locale,
  eventId: events.id,
  eventName: events.name,
  timeZone: events.timezone,
  joiningClosesAt: events.joiningClosesAt,
};
type PersonRow = {
  participantId: string;
  version: number;
  email: string | null;
  name: string;
  locale: string;
  eventId: string;
  eventName: string;
  timeZone: string;
  joiningClosesAt: Date;
};

const reachable = and(isNotNull(participants.email), isNull(participants.removedAt));
const personKey = (kind: ReminderKind) => sql`concat(${kind}::text, ':', ${participants.id}::text)`;

function toCandidate(kind: ReminderKind, r: PersonRow, key: string): Candidate {
  const url = inviteUrl(inviteToken(r.participantId, r.version), r.locale);
  return {
    kind,
    key,
    eventId: r.eventId,
    participantId: r.participantId,
    userId: null,
    to: r.email as string,
    message: buildReminderEmail(kind, {
      locale: r.locale,
      name: r.name,
      eventName: r.eventName,
      url,
      joinBy: r.joiningClosesAt,
      timeZone: r.timeZone,
    }),
  };
}

type Finder = (now: Date, room: number) => Promise<Candidate[]>;

const joiningClosing: Finder = async (now, room) => {
  const rows = await db
    .select(personCols)
    .from(participants)
    .innerJoin(events, eq(events.id, participants.eventId))
    .where(
      and(
        reachable,
        isNull(participants.joinedAt),
        eq(events.status, "published"),
        isNull(events.drawnAt),
        lte(events.joiningOpensAt, now),
        gt(events.joiningClosesAt, now),
        lte(events.joiningClosesAt, new Date(now.getTime() + JOINING_REMINDER_LEAD_MS)),
        notSentYet(personKey("joining-closing")),
      ),
    )
    .orderBy(asc(participants.id))
    .limit(room);
  return rows.map((r) => toCandidate("joining-closing", r, `joining-closing:${r.participantId}`));
};

const fresh = (now: Date) => new Date(now.getTime() - REMINDER_FRESH_MS);
const exchangeNotPassed = (now: Date) => or(isNull(events.exchangeAt), gt(events.exchangeAt, now));

const drawDone: Finder = async (now, room) => {
  const rows = await db
    .select(personCols)
    .from(participants)
    .innerJoin(events, eq(events.id, participants.eventId))
    .where(
      and(
        reachable,
        isNotNull(participants.joinedAt),
        eq(events.status, "drawn"),
        gte(events.drawnAt, fresh(now)),
        exchangeNotPassed(now),
        notSentYet(personKey("draw-done")),
      ),
    )
    .orderBy(asc(participants.id))
    .limit(room);
  return rows.map((r) => toCandidate("draw-done", r, `draw-done:${r.participantId}`));
};

const reassigned: Finder = async (now, room) => {
  const rows = await db
    .select({ ...personCols, changedAt: assignments.reassignedAt })
    .from(assignments)
    .innerJoin(participants, eq(participants.id, assignments.giverId))
    .innerJoin(events, eq(events.id, participants.eventId))
    .where(
      and(
        reachable,
        eq(events.status, "drawn"),
        isNotNull(assignments.reassignedAt),
        isNull(assignments.reassignmentAckedAt),
        gte(assignments.reassignedAt, fresh(now)),
        exchangeNotPassed(now),
        notSentYet(
          sql`concat('reassigned:', ${participants.id}::text, ':', floor(extract(epoch from ${assignments.reassignedAt}) * 1000)::bigint::text)`,
        ),
      ),
    )
    .orderBy(asc(participants.id))
    .limit(room);
  return rows.map((r) => toCandidate("reassigned", r, `reassigned:${r.participantId}:${(r.changedAt as Date).getTime()}`));
};

const exchangeDay: Finder = async (now, room) => {
  const rows = await db
    .select(personCols)
    .from(participants)
    .innerJoin(events, eq(events.id, participants.eventId))
    .where(
      and(
        reachable,
        isNotNull(participants.joinedAt),
        eq(events.status, "drawn"),
        isNotNull(events.exchangeAt),
        gt(events.exchangeAt, now),
        // The same calendar day in the event's own time zone.
        sql`(${events.exchangeAt} at time zone ${events.timezone})::date = (${now.toISOString()}::timestamptz at time zone ${events.timezone})::date`,
        notSentYet(personKey("exchange-day")),
      ),
    )
    .orderBy(asc(participants.id))
    .limit(room);
  return rows.map((r) => toCandidate("exchange-day", r, `exchange-day:${r.participantId}`));
};

const santaReveal: Finder = async (now, room) => {
  const rows = await db
    .select(personCols)
    .from(participants)
    .innerJoin(events, eq(events.id, participants.eventId))
    .where(
      and(
        reachable,
        isNotNull(participants.joinedAt),
        ne(events.status, "draft"),
        isNotNull(events.drawnAt),
        eq(events.revealEnabled, true),
        isNotNull(events.revealAt),
        lte(events.revealAt, now),
        gte(events.revealAt, fresh(now)),
        notSentYet(personKey("santa-reveal")),
      ),
    )
    .orderBy(asc(participants.id))
    .limit(room);
  return rows.map((r) => toCandidate("santa-reveal", r, `santa-reveal:${r.participantId}`));
};

/** Owners and co-organizers who have signed in (a pending invitation isn't emailed). */
const organizerCols = {
  organizerId: eventOrganizers.id,
  userId: eventOrganizers.userId,
  email: eventOrganizers.email,
  eventId: events.id,
  eventName: events.name,
  timeZone: events.timezone,
  drawAt: events.drawAt,
};

function organizerCandidate(
  kind: "organizer-drawn" | "organizer-not-drawn",
  r: { userId: string | null; email: string; eventId: string; eventName: string; timeZone: string },
  key: string,
): Candidate {
  return {
    kind,
    key,
    eventId: r.eventId,
    participantId: null,
    userId: r.userId,
    to: r.email,
    message: buildReminderEmail(kind, {
      locale: "en",
      name: "",
      eventName: r.eventName,
      url: `${env.BETTER_AUTH_URL}/en/events/${r.eventId}`,
      timeZone: r.timeZone,
    }),
  };
}

const organizerDrawn: Finder = async (now, room) => {
  const rows = await db
    .select(organizerCols)
    .from(eventOrganizers)
    .innerJoin(events, eq(events.id, eventOrganizers.eventId))
    .where(
      and(
        isNotNull(eventOrganizers.userId),
        isNotNull(events.drawnAt),
        gte(events.drawnAt, fresh(now)),
        notSentYet(sql`concat('organizer-drawn:', ${eventOrganizers.id}::text)`),
      ),
    )
    .orderBy(asc(eventOrganizers.id))
    .limit(room);
  return rows.map((r) => organizerCandidate("organizer-drawn", r, `organizer-drawn:${r.organizerId}`));
};

const organizerNotDrawn: Finder = async (now, room) => {
  const rows = await db
    .select(organizerCols)
    .from(eventOrganizers)
    .innerJoin(events, eq(events.id, eventOrganizers.eventId))
    .where(
      and(
        isNotNull(eventOrganizers.userId),
        eq(events.status, "published"),
        isNull(events.drawnAt),
        lte(events.drawAt, now),
        gte(events.drawAt, new Date(now.getTime() - 14 * DAY)),
        notSentYet(
          sql`concat('organizer-not-drawn:', ${eventOrganizers.id}::text, ':', floor(extract(epoch from ${events.drawAt}) * 1000)::bigint::text)`,
        ),
      ),
    )
    .orderBy(asc(eventOrganizers.id))
    .limit(room);
  return rows.map((r) => organizerCandidate("organizer-not-drawn", r, `organizer-not-drawn:${r.organizerId}:${r.drawAt.getTime()}`));
};

// Most urgent first, so a busy day never pushes the important ones out.
const FINDERS: Finder[] = [
  joiningClosing,
  reassigned,
  drawDone,
  exchangeDay,
  santaReveal,
  organizerNotDrawn,
  organizerDrawn,
];

async function deliver(c: Candidate, send: EmailSender): Promise<"sent" | "failed" | "skipped"> {
  const claimed = await db
    .insert(notificationLog)
    .values({ eventId: c.eventId, dedupeKey: c.key, kind: c.kind, participantId: c.participantId, userId: c.userId })
    .onConflictDoNothing()
    .returning({ id: notificationLog.id });
  if (claimed.length === 0) return "skipped"; // another run already has it
  try {
    await send({ to: c.to, subject: c.message.subject, text: c.message.text });
    return "sent";
  } catch {
    // Release the claim so the next run retries. Nothing about the recipient is logged.
    try {
      await db.delete(notificationLog).where(eq(notificationLog.id, claimed[0].id));
    } catch {
      // The database failed too; the next run sorts it out.
    }
    return "failed";
  }
}

/** True if any email went out in the past week (a failed send leaves no row, so every row here is a success). */
async function sentRecently(now: Date): Promise<boolean> {
  const rows = await db
    .select({ id: notificationLog.id })
    .from(notificationLog)
    .where(and(ne(notificationLog.kind, "send-failed"), gte(notificationLog.sentAt, new Date(now.getTime() - 7 * DAY))))
    .limit(1);
  return rows.length > 0;
}

/**
 * If other emails have gone out lately, the failed addresses are the likely
 * problem: leave one marker per failed try, and an address is given up on after
 * a few. If nothing has gone out, it's the provider or its setup, so no marker is
 * left and everything is retried next time.
 */
async function markFailures(failed: Candidate[]): Promise<void> {
  for (const c of failed) {
    try {
      await db
        .insert(notificationLog)
        .values({
          eventId: c.eventId,
          dedupeKey: `failed:${c.key}:${randomUUID()}`,
          kind: "send-failed",
          participantId: c.participantId,
          userId: c.userId,
        })
        .onConflictDoNothing();
    } catch {
      // Not worth stopping the run for.
    }
  }
}

/** Sends every reminder that is due, up to `limit` attempts. Returns counts only. */
export async function runDueReminders(
  now = new Date(),
  send: EmailSender = sendEmail,
  limit = MAX_EMAILS_PER_SWEEP,
): Promise<ReminderSummary> {
  const summary: ReminderSummary = { sent: 0, failed: 0, skipped: 0 };
  const failed: Candidate[] = [];
  let failuresInARow = 0;
  run: for (const find of FINDERS) {
    const room = limit - summary.sent - summary.failed;
    if (room <= 0) break;
    for (const candidate of await find(now, room)) {
      if (summary.sent + summary.failed >= limit) break run;
      const outcome = await deliver(candidate, send);
      summary[outcome]++;
      if (outcome === "sent") failuresInARow = 0;
      if (outcome === "failed") {
        failed.push(candidate);
        if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) break run;
      }
    }
  }
  if (failed.length > 0 && (summary.sent > 0 || (await sentRecently(now)))) await markFailures(failed);
  return summary;
}
