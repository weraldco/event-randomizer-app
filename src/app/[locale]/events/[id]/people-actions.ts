"use server";

/**
 * Organizer actions for the People panel. Public POST endpoints: each one
 * re-reads the session, and the participants service re-checks in the
 * database that the caller organizes the event.
 */
import { refresh } from "next/cache";
import { getOrganizer } from "@/lib/auth/session";
import { dropOut } from "@/lib/draw/service";
import { addInvitee, emailInvite, newInviteLink, removeInvitee, resetPin } from "@/lib/participants/service";

export type PeopleState = {
  status: "idle" | "done" | "error";
  /** Which action finished, so the panel can show the right message. */
  kind?: "added" | "emailSent" | "newLinkDone" | "resetPinDone" | "removed" | "droppedOut";
  error?: string;
  /** The added person's name, for the "added" message. */
  message?: string;
  /** What was typed, so the add form keeps it after an error. */
  values?: { displayName: string; email: string };
};

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function addInviteeAction(eventId: string, _prev: PeopleState, form: FormData): Promise<PeopleState> {
  const values = { displayName: text(form, "displayName"), email: text(form, "email") };
  const org = await getOrganizer();
  if (!org) return { status: "error", error: "signedOut", values };
  const result = await addInvitee(org, eventId, values);
  if (!result.ok) return { status: "error", error: result.error, values };
  refresh();
  return { status: "done", kind: "added", message: values.displayName.replace(/\s+/g, " ").trim() };
}

const INTENTS = {
  email: "emailSent",
  newLink: "newLinkDone",
  resetPin: "resetPinDone",
  remove: "removed",
  dropOut: "droppedOut",
} as const;
type Intent = keyof typeof INTENTS;

/** One endpoint for the per-person buttons; the pressed button's `intent` picks the action. */
export async function personAction(
  eventId: string,
  participantId: string,
  locale: string,
  _prev: PeopleState,
  form: FormData,
): Promise<PeopleState> {
  const org = await getOrganizer();
  if (!org) return { status: "error", error: "signedOut" };
  const raw = text(form, "intent");
  if (!Object.hasOwn(INTENTS, raw)) return { status: "error", error: "generic" };
  const intent = raw as Intent;

  const result =
    intent === "email"
      ? await emailInvite(org, eventId, participantId, locale === "fil" ? "fil" : "en")
      : intent === "newLink"
        ? await newInviteLink(org, eventId, participantId)
        : intent === "resetPin"
          ? await resetPin(org, eventId, participantId)
          : intent === "dropOut"
            ? await dropOut(org, eventId, participantId)
            : await removeInvitee(org, eventId, participantId);
  if (!result.ok) return { status: "error", error: result.error };
  refresh();
  return { status: "done", kind: INTENTS[intent] };
}
