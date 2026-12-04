/**
 * Wishlist items and Surprise-mode hints: validation and editing rules.
 * Pure (no database), so the editor UI and tests can use it too.
 */
import { toMinor } from "@/lib/events/money";
import { cleanLine } from "@/lib/text";

export const WISH_TITLE_MAX = 200;
export const WISH_URL_MAX = 2048;
export const HINT_MAX = 200;
export const MAX_WISHLIST_ITEMS = 10;
export const MAX_HINTS = 5;

export type WishFieldError = "required" | "tooLong" | "invalidUrl" | "invalidPrice" | "priceRange";
export type WishField = "title" | "url" | "priceMin" | "priceMax";
export type WishInput = { title: string; url: string; priceMin: string; priceMax: string; chipIn: boolean };
export type ParsedWish = {
  title: string;
  url: string | null;
  priceMinMinor: number | null;
  priceMaxMinor: number | null;
  willingToCoverExcess: boolean;
};

/**
 * A web link the browser can open: http(s) only, no embedded credentials.
 * "shop.example.com/item" is read as https. Returns null for an empty value.
 */
export function parseWishUrl(raw: string): { ok: true; url: string | null } | { ok: false; error: WishFieldError } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, url: null };
  if (trimmed.length > WISH_URL_MAX) return { ok: false, error: "tooLong" };
  if (/\s/.test(trimmed)) return { ok: false, error: "invalidUrl" };
  // "shop.ph:8080/x" has a port, not a scheme: a scheme's colon isn't followed by a digit.
  const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: "invalidUrl" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "invalidUrl" };
  if (url.username || url.password || !url.hostname.includes(".")) return { ok: false, error: "invalidUrl" };
  if (url.href.length > WISH_URL_MAX) return { ok: false, error: "tooLong" };
  return { ok: true, url: url.href };
}

export function parseWish(
  input: WishInput,
  currency: string,
): { ok: true; wish: ParsedWish } | { ok: false; errors: Partial<Record<WishField, WishFieldError>> } {
  const errors: Partial<Record<WishField, WishFieldError>> = {};
  const title = cleanLine(input.title);
  if (!title) errors.title = "required";
  else if (title.length > WISH_TITLE_MAX) errors.title = "tooLong";

  const url = parseWishUrl(input.url);
  if (!url.ok) errors.url = url.error;

  const price = (raw: string, field: "priceMin" | "priceMax") => {
    if (!raw.trim()) return null;
    const minor = toMinor(raw, currency);
    if (minor === null) errors[field] = "invalidPrice";
    return minor;
  };
  const priceMinMinor = price(input.priceMin, "priceMin");
  const priceMaxMinor = price(input.priceMax, "priceMax");
  if (priceMinMinor !== null && priceMaxMinor !== null && priceMaxMinor < priceMinMinor) errors.priceMax = "priceRange";

  if (Object.keys(errors).length > 0 || !url.ok) return { ok: false, errors };
  return {
    ok: true,
    wish: { title, url: url.url, priceMinMinor, priceMaxMinor, willingToCoverExcess: input.chipIn },
  };
}

export function parseHint(raw: string): { ok: true; text: string } | { ok: false; error: WishFieldError } {
  const text = cleanLine(raw);
  if (!text) return { ok: false, error: "required" };
  if (text.length > HINT_MAX) return { ok: false, error: "tooLong" };
  return { ok: true, text };
}

/** Lists can be edited once published, until the exchange day (no cutoff if there isn't one). */
export function canEditWishes(event: { status: string; exchangeAt: Date | null }, now: Date): boolean {
  if (event.status === "draft" || event.status === "completed") return false;
  return !event.exchangeAt || now.getTime() < event.exchangeAt.getTime();
}

/** True when even the cheapest price given is above the gift budget. */
export function isOverBudget(wish: { priceMinMinor: number | null; priceMaxMinor: number | null }, budgetMinor: number) {
  const lowest = wish.priceMinMinor ?? wish.priceMaxMinor;
  return lowest !== null && lowest > budgetMinor;
}
