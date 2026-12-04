/**
 * Money helpers. Amounts are stored as integers in the currency's minor unit
 * (centavos for PHP, none for JPY) so no floating-point rounding is involved.
 */

export const DEFAULT_CURRENCY = "PHP";
/** Largest budget accepted, in major units (keeps minor units well within int4). */
export const MAX_BUDGET_MAJOR = 1_000_000;

const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));

export function isValidCurrency(code: string): boolean {
  return /^[A-Z]{3}$/.test(code) && supportedCurrencies.has(code);
}

export function listCurrencies(): string[] {
  return Intl.supportedValuesOf("currency");
}

export function fractionDigits(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/**
 * Parses a user-typed amount ("500", "1,500.50") into minor units.
 * Returns null if it isn't a plain non-negative number with at most the
 * currency's number of decimals, or exceeds MAX_BUDGET_MAJOR.
 */
export function toMinor(input: string, currency: string): number | null {
  const digits = fractionDigits(currency);
  const cleaned = input.trim().replace(/,/g, "");
  const m = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!m) return null;
  const [, whole, frac = ""] = m;
  if (frac.length > digits) return null;
  const major = Number(whole);
  if (!Number.isSafeInteger(major) || major > MAX_BUDGET_MAJOR) return null;
  const minor = major * 10 ** digits + Number(frac.padEnd(digits, "0") || "0");
  if (minor > MAX_BUDGET_MAJOR * 10 ** digits) return null;
  return minor;
}

/** Formats minor units back into a plain input value ("500.50", "500"). */
export function fromMinor(minor: number, currency: string): string {
  const digits = fractionDigits(currency);
  if (digits === 0) return String(minor);
  const major = Math.floor(minor / 10 ** digits);
  const frac = String(minor % 10 ** digits).padStart(digits, "0");
  return /^0+$/.test(frac) ? String(major) : `${major}.${frac}`;
}
