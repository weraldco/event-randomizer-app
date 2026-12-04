"use server";

/**
 * Wishlist and hint actions for an invitee. Public POST endpoints: each one
 * passes the personal link token and this browser's device cookie to the
 * wishes service, which requires both to match a signed-in person.
 */
import { refresh } from "next/cache";
import { readDeviceToken } from "@/lib/participants/device-cookie";
import { deleteHint, deleteWish, moveHint, moveWish, saveHint, saveWish } from "@/lib/participants/wishes";

export type WishFormState = {
  status: "idle" | "saved" | "error";
  error?: string;
  fieldErrors?: Partial<Record<"title" | "url" | "priceMin" | "priceMax" | "text", string>>;
  /** What was typed, so the form keeps it after an error. */
  values?: { title?: string; url?: string; priceMin?: string; priceMax?: string; chipIn?: boolean; text?: string };
};

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};
const direction = (value: string) => (value === "up" ? "up" : "down");

export async function saveWishAction(
  token: string,
  itemId: string | null,
  _prev: WishFormState,
  form: FormData,
): Promise<WishFormState> {
  const values = {
    title: text(form, "title"),
    url: text(form, "url"),
    priceMin: text(form, "priceMin"),
    priceMax: text(form, "priceMax"),
    chipIn: form.get("chipIn") === "on",
  };
  const result = await saveWish(token, readDeviceToken, itemId, values);
  if (!result.ok) {
    if (result.error === "invalid") return { status: "error", error: "invalid", fieldErrors: result.fieldErrors, values };
    if (result.error !== "limitReached") refresh(); // signed out, closed, …: show the page's current state
    return { status: "error", error: result.error, values };
  }
  refresh();
  return { status: "saved" };
}

export async function saveHintAction(
  token: string,
  hintId: string | null,
  _prev: WishFormState,
  form: FormData,
): Promise<WishFormState> {
  const values = { text: text(form, "text") };
  const result = await saveHint(token, readDeviceToken, hintId, values.text);
  if (!result.ok) {
    if (result.error === "invalid") return { status: "error", error: "invalid", fieldErrors: result.fieldErrors, values };
    if (result.error !== "limitReached") refresh();
    return { status: "error", error: result.error, values };
  }
  refresh();
  return { status: "saved" };
}

export async function removeWishAction(token: string, itemId: string): Promise<void> {
  await deleteWish(token, readDeviceToken, itemId);
  refresh();
}

export async function moveWishAction(token: string, itemId: string, to: string): Promise<void> {
  await moveWish(token, readDeviceToken, itemId, direction(to));
  refresh();
}

export async function removeHintAction(token: string, hintId: string): Promise<void> {
  await deleteHint(token, readDeviceToken, hintId);
  refresh();
}

export async function moveHintAction(token: string, hintId: string, to: string): Promise<void> {
  await moveHint(token, readDeviceToken, hintId, direction(to));
  refresh();
}
