/**
 * Pulls the personal-link code out of whatever someone pasted: the whole link
 * (any language, with or without extras) or just the code. Pure and client-safe;
 * nothing here checks the code is real, the invite page does that.
 */
const CODE = "[A-Za-z0-9_-]{43}";
const BARE = new RegExp(`^${CODE}$`);
const IN_LINK = new RegExp(`/j/(${CODE})(?:[/?#]|$)`);

export function extractInviteToken(input: string): string | null {
  const text = input.trim();
  if (text.length === 0 || text.length > 2048) return null;
  if (BARE.test(text)) return text;
  return IN_LINK.exec(text)?.[1] ?? null;
}
