import { createTranslator } from "next-intl";
import en from "../../../messages/en.json";
import fil from "../../../messages/fil.json";
import { env } from "@/env";
import { sendEmail } from "@/lib/email";

const catalogs = { en, fil } as const;

/** Tells someone they were added as a co-organizer and how to sign in. */
export async function sendCoOrganizerInviteEmail(params: {
  to: string;
  eventName: string;
  inviterEmail: string;
  locale: unknown;
}): Promise<void> {
  const locale = params.locale === "fil" ? "fil" : "en";
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "Email.coOrganizerInvite" });
  const url = `${env.BETTER_AUTH_URL}/${locale}/login`;

  await sendEmail({
    to: params.to,
    subject: t("subject", { eventName: params.eventName }),
    text: t("body", { eventName: params.eventName, inviter: params.inviterEmail, url }),
  });
}
