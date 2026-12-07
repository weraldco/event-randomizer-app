/**
 * The daily cron job (Vercel Cron). Vercel calls it with
 * `Authorization: Bearer <CRON_SECRET>`; anything else is refused, and while
 * no secret is configured every request is refused.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/db";
import { pruneExpiredQuotas } from "@/db/quota";
import { completeFinishedEvents, runDueDraws } from "@/lib/draw/scheduler";
import { runDueReminders } from "@/lib/reminders/service";

export const MIN_CRON_SECRET_LENGTH = 32;

/** Compares the Authorization header with the secret without leaking where they differ. */
export function isCronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < MIN_CRON_SECRET_LENGTH || !header) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

export async function handleDailyCron(request: Request, secret: string | undefined, now = new Date()): Promise<Response> {
  if (!isCronAuthorized(request.headers.get("authorization"), secret)) {
    return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const draws = await runDueDraws(now);
  // Reminders run after the draws, so "draw done" goes out the same day. A mail
  // problem must not hide the draw results, so it is reported as a count only.
  let reminders: { sent: number; failed: number; skipped: number } | { error: true };
  try {
    reminders = await runDueReminders(now);
  } catch {
    console.error("Reminder run failed");
    reminders = { error: true };
  }
  let completed: number | { error: true };
  try {
    completed = await completeFinishedEvents(now);
  } catch {
    console.error("Completing finished events failed");
    completed = { error: true };
  }
  const prunedCounters = await pruneExpiredQuotas(db, now);
  // Counts only: nothing about who drew whom or who is in which event.
  return Response.json({ draws, reminders, completed, prunedCounters }, { headers: { "Cache-Control": "no-store" } });
}
