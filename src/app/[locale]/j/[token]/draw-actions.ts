"use server";

/**
 * First-visit draw trigger for an invitee. A public POST endpoint, authorized
 * only by the personal link token: it can start the draw for that person's
 * own event and nothing else, and only if the event is already due.
 */
import { refresh } from "next/cache";
import { drawOnVisit } from "@/lib/draw/scheduler";
import { resolveInvite } from "@/lib/participants/service";

export async function drawOnVisitAction(token: string): Promise<void> {
  const invite = await resolveInvite(token);
  if (!invite) return;
  await drawOnVisit(invite.event.id);
  refresh(); // shows the drawn state if the draw just ran (or another trigger got there first)
}
