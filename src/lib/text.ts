/**
 * Single-line user text: invisible characters (zero-width, bidi overrides,
 * blank fillers) are dropped, and control characters and runs of whitespace
 * become one space. Stops look-alike names ("Santa" vs "Santa​") and
 * keeps line breaks out of things like email subjects.
 */
export function cleanLine(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[\p{Cf}⠀ᅟᅠㅤﾠ]/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
}
