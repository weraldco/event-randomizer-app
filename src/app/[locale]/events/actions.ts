"use server";

/**
 * Server Actions for event pages. Each one is a public POST endpoint, so each
 * re-reads the session and goes through the event service, which checks in the
 * database that the caller organizes the event. Arguments bound on the client
 * (event ids, locale) are untrusted and validated there too.
 *
 * `next/root-params` isn't available in Server Actions, so the client passes
 * its locale and we check it against the supported list.
 */
import { refresh, revalidatePath } from "next/cache";
import { hasLocale } from "next-intl";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getOrganizer } from "@/lib/auth/session";
import { type FieldErrors, type RawSettings, rawSettingsFromForm } from "@/lib/events/rules";
import {
  addCoOrganizer,
  createEvent,
  deleteEvent,
  leaveEvent,
  publishEvent,
  removeCoOrganizer,
  updateEvent,
} from "@/lib/events/service";

const safeLocale = (locale: unknown) => (typeof locale === "string" && hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);

export type SettingsFormState = {
  status: "idle" | "invalid" | "error" | "saved";
  fieldErrors?: FieldErrors;
  /** What was submitted, so the form keeps the input after a failed save. */
  values?: RawSettings;
  error?: "signedOut" | "notFound" | "forbidden" | "eventLimit";
};

export async function createEventAction(
  locale: string,
  _prev: SettingsFormState,
  form: FormData,
): Promise<SettingsFormState> {
  const org = await getOrganizer();
  if (!org) return { status: "error", error: "signedOut" };
  const raw = rawSettingsFromForm(form);
  const result = await createEvent(org, raw);
  if (!result.ok) {
    return result.error === "invalid"
      ? { status: "invalid", fieldErrors: result.fieldErrors, values: raw }
      : { status: "error", error: result.error, values: raw };
  }
  revalidatePath("/[locale]/dashboard", "page");
  return redirect({ href: `/events/${result.eventId}`, locale: safeLocale(locale) });
}

export async function updateEventAction(
  eventId: string,
  _prev: SettingsFormState,
  form: FormData,
): Promise<SettingsFormState> {
  const org = await getOrganizer();
  if (!org) return { status: "error", error: "signedOut" };
  const raw = rawSettingsFromForm(form);
  const result = await updateEvent(org, eventId, raw);
  if (!result.ok) {
    return result.error === "invalid"
      ? { status: "invalid", fieldErrors: result.fieldErrors, values: raw }
      : { status: "error", error: result.error, values: raw };
  }
  refresh();
  return { status: "saved" };
}

export type SimpleState = { status: "idle" | "error" | "done"; error?: string; message?: string };

export async function publishEventAction(eventId: string): Promise<SimpleState> {
  const org = await getOrganizer();
  if (!org) return { status: "error", error: "signedOut" };
  const result = await publishEvent(org, eventId);
  if (!result.ok) return { status: "error", error: result.error };
  refresh();
  return { status: "done" };
}

export async function deleteEventAction(
  eventId: string,
  locale: string,
  _prev: SimpleState,
  form: FormData,
): Promise<SimpleState> {
  const org = await getOrganizer();
  if (!org) return { status: "error", error: "signedOut" };
  const confirmName = form.get("confirmName");
  const result = await deleteEvent(org, eventId, typeof confirmName === "string" ? confirmName : "");
  if (!result.ok) return { status: "error", error: result.error };
  revalidatePath("/[locale]/dashboard", "page");
  return redirect({ href: "/dashboard", locale: safeLocale(locale) });
}

export async function addCoOrganizerAction(
  eventId: string,
  locale: string,
  _prev: SimpleState,
  form: FormData,
): Promise<SimpleState> {
  const org = await getOrganizer();
  if (!org) return { status: "error", error: "signedOut" };
  const email = form.get("email");
  const result = await addCoOrganizer(org, eventId, typeof email === "string" ? email : "", safeLocale(locale));
  if (!result.ok) return { status: "error", error: result.error };
  refresh();
  return { status: "done", message: result.email };
}

export async function removeCoOrganizerAction(eventId: string, organizerId: string): Promise<void> {
  const org = await getOrganizer();
  if (!org) return;
  await removeCoOrganizer(org, eventId, organizerId);
  refresh();
}

export async function leaveEventAction(eventId: string, locale: string): Promise<void> {
  const org = await getOrganizer();
  if (!org) return;
  const result = await leaveEvent(org, eventId);
  if (!result.ok) return;
  revalidatePath("/[locale]/dashboard", "page");
  redirect({ href: "/dashboard", locale: safeLocale(locale) });
}
