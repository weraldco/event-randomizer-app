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
