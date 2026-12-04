"use server";

/**
 * Invitee actions. Public POST endpoints authorized only by the personal link
 * token passed in (and the PIN); the participants service checks both.
 */
import { refresh } from "next/cache";
import { clearDeviceCookie, readDeviceToken, setDeviceCookie } from "@/lib/participants/device-cookie";
import {
  joinEvent,
  type NicknameError,
  type PinError,
  resolveInvite,
  setNewPin,
  signInWithPin,
  signOutDevice,
} from "@/lib/participants/service";

export type InviteFormState = {
  status: "idle" | "error";
  error?: string;
  fieldErrors?: { nickname?: NicknameError; pin?: PinError };
  /** Typed nickname, kept after an error (PINs are never sent back). */
  nickname?: string;
  attemptsLeft?: number;
  /** ISO time the PIN lock ends. */
  until?: string;
};

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function joinAction(
  token: string,
  locale: string,
  _prev: InviteFormState,
  form: FormData,
): Promise<InviteFormState> {
  const input = { nickname: text(form, "nickname"), pin: text(form, "pin"), pinConfirm: text(form, "pinConfirm") };
  const result = await joinEvent(token, input, locale === "fil" ? "fil" : "en");
  if (!result.ok) {
    if (result.error === "invalid") {
      return { status: "error", error: "invalid", fieldErrors: result.fieldErrors, nickname: input.nickname };
    }
    if (result.error === "tooManyAttempts") return { status: "error", error: result.error, nickname: input.nickname };
    refresh(); // the page shows the event's current state (closed, already joined, …)
    return { status: "error", error: result.error, nickname: input.nickname };
  }
  await setDeviceCookie(result.participantId, result.deviceToken);
  refresh();
  return { status: "idle" };
}

export async function pinAction(token: string, _prev: InviteFormState, form: FormData): Promise<InviteFormState> {
  const result = await signInWithPin(token, text(form, "pin"));
  if (!result.ok) {
    if (result.error === "wrongPin") return { status: "error", error: "wrongPin", attemptsLeft: result.attemptsLeft };
    if (result.error === "locked") return { status: "error", error: "locked", until: result.until.toISOString() };
    if (result.error === "invalid") return { status: "error", error: "invalid", fieldErrors: { pin: "invalid" } };
    if (result.error === "tooManyAttempts") return { status: "error", error: result.error };
    refresh();
    return { status: "error", error: result.error };
  }
  await setDeviceCookie(result.participantId, result.deviceToken);
  refresh();
  return { status: "idle" };
}

export async function newPinAction(token: string, _prev: InviteFormState, form: FormData): Promise<InviteFormState> {
  const result = await setNewPin(token, { pin: text(form, "pin"), pinConfirm: text(form, "pinConfirm") });
  if (!result.ok) {
    if (result.error === "invalid") return { status: "error", error: "invalid", fieldErrors: result.fieldErrors };
    if (result.error === "tooManyAttempts") return { status: "error", error: result.error };
    refresh();
    return { status: "error", error: result.error };
  }
  await setDeviceCookie(result.participantId, result.deviceToken);
  refresh();
  return { status: "idle" };
}

export async function signOutAction(token: string): Promise<void> {
  const invite = await resolveInvite(token);
  if (!invite) return;
  const id = invite.participant.id;
  const deviceToken = await readDeviceToken(id);
  if (deviceToken) await signOutDevice(id, deviceToken);
  await clearDeviceCookie(id);
  refresh();
}
