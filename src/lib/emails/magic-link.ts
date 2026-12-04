import { createTranslator } from "next-intl";
import en from "../../../messages/en.json";
import fil from "../../../messages/fil.json";
import { sendEmail } from "@/lib/email";

const catalogs = { en, fil } as const;

/**
 * Sends the organizer sign-in email. `requestedLocale` comes from the client,
 * so it is checked against the supported list before use.
 */
export async function sendMagicLinkEmail(params: {
  email: string;
  url: string;
  requestedLocale: unknown;
}): Promise<void> {
  const locale = params.requestedLocale === "fil" ? "fil" : "en";
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "Email.magicLink" });

  await sendEmail({
    to: params.email,
    subject: t("subject"),
    text: t("body", { url: params.url }),
  });
}
