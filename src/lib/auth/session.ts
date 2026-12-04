import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { auth } from "./index";

export type Organizer = {
  id: string;
  email: string;
  name: string;
};

/**
 * Data Access Layer entry point for organizer identity. Reads the session
 * cookie at request time, so callers must render behind a <Suspense> boundary.
 * Returns only the fields the app needs.
 */
export async function getOrganizer(): Promise<Organizer | null> {
  const result = await auth.api.getSession({ headers: await headers() });
  if (!result) return null;
  return { id: result.user.id, email: result.user.email, name: result.user.name };
}

/** Like getOrganizer, but sends signed-out visitors to the login page. */
export async function requireOrganizer(): Promise<Organizer> {
  const organizer = await getOrganizer();
  if (!organizer) {
    return redirect({ href: "/login", locale: await getLocale() });
  }
  return organizer;
}
