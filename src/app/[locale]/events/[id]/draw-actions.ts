"use server";

/**
 * Organizer actions for the Draw panel. Public POST endpoints: each one
 * re-reads the session, and the draw service re-checks in the database that
 * the caller organizes the event (anyone else just gets "notFound").
 */
import { refresh } from "next/cache";
import { getOrganizer } from "@/lib/auth/session";
import { drawOnVisit } from "@/lib/draw/scheduler";
import { addExclusion, removeExclusion } from "@/lib/draw/service";
import { getEventAccess } from "@/lib/events/service";

export type RuleFormState = {
  status: "idle" | "done" | "error";
  error?: string;
  /** What was chosen, so the form keeps it after an error. */
  values?: { a: string; b: string };
};

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function addRuleAction(eventId: string, _prev: RuleFormState, form: FormData): Promise<RuleFormState> {
  const values = { a: text(form, "a"), b: text(form, "b") };
  const org = await getOrganizer();
  if (!org) return { status: "error", error: "signedOut", values };
  const result = await addExclusion(org, eventId, values.a, values.b);
  if (!result.ok) return { status: "error", error: result.error, values };
  refresh();
  return { status: "done" };
}

export async function removeRuleAction(eventId: string, ruleId: string): Promise<void> {
  const org = await getOrganizer();
  if (!org) return;
  await removeExclusion(org, eventId, ruleId);
  refresh();
}

/** First-visit draw trigger: an organizer opening the page after the draw time starts the draw. */
export async function drawOnVisitAction(eventId: string): Promise<void> {
  const org = await getOrganizer();
  if (!org || !(await getEventAccess(org, eventId))) return;
  await drawOnVisit(eventId);
  refresh();
}
