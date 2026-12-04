import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { auth } from "./index";

export type Organizer = {
  id: string;
  email: string;
  name: string;
  /** True once they've signed in through an emailed link (proves they own the address). */
  emailVerified: boolean;
};

/**
 * Data Access Layer entry point for organizer identity. Reads the session
 * cookie at request time, so callers must render behind a <Suspense> boundary.
 * Returns only the fields the app needs.
 */
export async function getOrganizer(): Promise<Organizer | null> {
  const result = await auth.api.getSession({ headers: await headers() });
  if (!result) return null;
  const { id, email, name, emailVerified } = result.user;
  return { id, email, name, emailVerified };
}

/** Like getOrganizer, but sends signed-out visitors to the login page. */
export async function requireOrganizer(): Promise<Organizer> {
  const organizer = await getOrganizer();
  if (!organizer) {
    return redirect({ href: "/login", locale: await getLocale() });
  }
  return organizer;
}
