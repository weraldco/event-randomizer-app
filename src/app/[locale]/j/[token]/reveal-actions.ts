"use server";

/**
 * Reveal and Q&A actions for an invitee. Public POST endpoints: each one
 * passes the personal link token and this browser's device cookie to the
 * reveal service, which requires both to match a signed-in person.
 * The pick is returned only to the person who taps "reveal"; it is never
 * part of the page itself.
 */
import { refresh } from "next/cache";
import { readDeviceToken } from "@/lib/participants/device-cookie";
import type { Hint, Wish } from "@/lib/participants/wishes";
import { acknowledgeChange, getMyPick, getMySanta, type Role, sendMessage } from "@/lib/reveal/service";

export type RevealState =
  | { status: "ok"; name: string; changed: boolean; wishes: Wish[]; hints: Hint[] }
  | { status: "error"; error: string };

export async function revealPickAction(token: string): Promise<RevealState> {
  const pick = await getMyPick(token, readDeviceToken);
  if (!pick.ok) return { status: "error", error: pick.error };
  return { status: "ok", name: pick.receiver.name, changed: pick.changed, wishes: pick.wishes, hints: pick.hints };
}

export async function acknowledgeChangeAction(token: string): Promise<void> {
  await acknowledgeChange(token, readDeviceToken);
}

export type MessageFormState = { status: "idle" | "sent" | "error"; error?: string; text?: string };

const asRole = (value: string): Role | null => (value === "giver" || value === "receiver" ? value : null);

export async function sendMessageAction(
  token: string,
  role: string,
  _prev: MessageFormState,
  form: FormData,
): Promise<MessageFormState> {
  const side = asRole(role);
  const raw = form.get("body");
  const text = typeof raw === "string" ? raw : "";
  if (!side) return { status: "error", error: "notFound", text };
  const result = await sendMessage(token, readDeviceToken, side, text);
  if (!result.ok) return { status: "error", error: result.error, text };
  refresh();
  return { status: "sent" };
}

export type SantaState = { status: "ok"; name: string } | { status: "error"; error: string };

/** The giver's name, for the person they gave to, once the reveal is open. Never part of the page itself. */
export async function revealSantaAction(token: string): Promise<SantaState> {
  const r = await getMySanta(token, readDeviceToken);
  if (!r.ok) return { status: "error", error: r.error };
  return { status: "ok", name: r.santa.name };
}
