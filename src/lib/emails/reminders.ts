import { createTranslator } from "next-intl";
import en from "../../../messages/en.json";
import fil from "../../../messages/fil.json";

const catalogs = { en, fil } as const;

export type ReminderKind =
  | "joining-closing"
  | "draw-done"
  | "reassigned"
  | "exchange-day"
  | "santa-reveal"
  | "organizer-drawn"
  | "organizer-not-drawn";

export type ReminderParams = {
  locale: unknown;
  name: string;
  eventName: string;
  /** The person's own link, or the event page for organizers. */
  url: string;
  /** Joining deadline for "joining-closing"; ignored otherwise. */
  joinBy?: Date;
  timeZone: string;
};

/**
 * The subject and text of a reminder. Never mentions anyone's giftee or Santa:
 * every email only points to the person's own link.
 */
export function buildReminderEmail(kind: ReminderKind, p: ReminderParams): { subject: string; text: string } {
  const locale = p.locale === "fil" ? "fil" : "en";
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "Email.reminders" });
  const deadline = p.joinBy
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: p.timeZone }).format(p.joinBy)
    : "";
  const values = { name: p.name, eventName: p.eventName, url: p.url, deadline };
  const footer = kind.startsWith("organizer") ? t("organizerFooter") : t("footer", { eventName: p.eventName });
  return { subject: t(`${kind}.subject`, values), text: `${t(`${kind}.body`, values)}\n\n${footer}\n` };
}
