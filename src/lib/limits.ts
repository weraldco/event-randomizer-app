/**
 * Abuse limits (approved 2026-12-04). Plain constants with no imports, so
 * client components can show the numbers without pulling in server code.
 */

const HOUR = 60 * 60 * 1000;

/** Co-organizer invitation emails one organizer can send per rolling day. */
export const INVITE_EMAILS_PER_DAY = 20;
export const INVITE_EMAIL_WINDOW_MS = 24 * HOUR;

/** Events one organizer can own that haven't been drawn yet (drafts + published). */
export const MAX_UPCOMING_EVENTS = 20;

/** People (invitees) per event. */
export const MAX_PARTICIPANTS_PER_EVENT = 100;

/** The smallest group that can be drawn (and that a dropout may leave behind). */
export const MIN_PEOPLE = 3;

/** Anonymous Q&A: message length, and messages per side of a pair per day. */
export const MESSAGE_MAX_LENGTH = 1000;
export const MESSAGES_PER_WINDOW = 20;
/** Hard cap on all messages ever stored for one pair, and how many of the newest are shown. */
export const MAX_MESSAGES_PER_PAIR = 300;
export const THREAD_SHOWN = 50;
export const MESSAGE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Events the daily job will draw in one run (the rest wait for the next trigger). */
export const MAX_DRAWS_PER_SWEEP = 50;

/** Page-visit draw attempts per event per minute (an event that can't be drawn isn't retried on every view). */
export const DRAW_ATTEMPTS_PER_WINDOW = 1;
export const DRAW_ATTEMPT_WINDOW_MS = 60 * 1000;

/** "Must not draw each other" rules per event. */
export const MAX_EXCLUSIONS_PER_EVENT = 50;

/** Invitation emails to participants one organizer can send per rolling day. */
export const PARTICIPANT_EMAILS_PER_DAY = 100;
export const PARTICIPANT_EMAIL_WINDOW_MS = 24 * HOUR;

/** Join / PIN submissions per personal link per hour (bounds slow PIN hashing). */
export const LINK_ATTEMPTS_PER_HOUR = 20;
export const LINK_ATTEMPT_WINDOW_MS = HOUR;

/** Sign-in links one email address can request per hour. */
export const MAGIC_LINKS_PER_HOUR = 5;
export const MAGIC_LINK_WINDOW_MS = HOUR;

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/**
 * The inbox an address actually delivers to, for per-inbox limits:
 * lowercased, "+tag" removed (name+1@x.com and name@x.com share an inbox),
 * and for Gmail also dots removed and googlemail.com folded into gmail.com.
 */
export function inboxKey(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at < 1) return lower;
  let local = lower.slice(0, at).split("+")[0] || lower.slice(0, at);
  let domain = lower.slice(at + 1);
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

/** Reminder emails one daily run sends (stays inside a free email plan; the rest go out the next day). */
export const MAX_EMAILS_PER_SWEEP = 80;
/** A run gives up after this many failed sends in a row (provider down or email not configured). */
export const MAX_FAILURES_IN_A_ROW = 5;
/** "Joining closes soon" goes out in the last day before joining closes. */
export const JOINING_REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;
/** Notices about something that just happened (draw done, giftee changed, reveal) are skipped once this old. */
export const REMINDER_FRESH_MS = 3 * 24 * 60 * 60 * 1000;
/** After this many failed tries (while other emails do go out), one recipient is skipped for good. */
export const MAX_SEND_ATTEMPTS = 3;
