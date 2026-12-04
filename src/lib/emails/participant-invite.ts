import { createTranslator } from "next-intl";
import en from "../../../messages/en.json";
import fil from "../../../messages/fil.json";
import { sendEmail } from "@/lib/email";

const catalogs = { en, fil } as const;

/** Sends a person their personal link to join an event. */
export async function sendParticipantInviteEmail(params: {
  to: string;
  displayName: string;
  eventName: string;
  url: string;
  joinBy: Date;
  timeZone: string;
  locale: unknown;
}): Promise<void> {
  const locale = params.locale === "fil" ? "fil" : "en";
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "Email.participantInvite" });
  const deadline = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: params.timeZone,
  }).format(params.joinBy);

  await sendEmail({
    to: params.to,
    subject: t("subject", { eventName: params.eventName }),
    text: t("body", { name: params.displayName, eventName: params.eventName, url: params.url, deadline }),
  });
}
