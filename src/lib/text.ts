/**
 * Single-line user text: invisible characters (zero-width, bidi overrides,
 * blank fillers; not the joiner inside a joined emoji) are dropped, and control characters and runs of whitespace
 * become one space. Stops look-alike names ("Santa" vs "Santa​") and
 * keeps line breaks out of things like email subjects.
 */
const ZWJ = "\u200D";

/** A joiner is kept only between two emoji (family, flag and skin-tone emoji need it). */
function joinsEmoji(whole: string, offset: number): boolean {
  return (
    /\p{Extended_Pictographic}\uFE0F?$/u.test(whole.slice(0, offset)) &&
    /^\p{Extended_Pictographic}/u.test(whole.slice(offset + 1))
  );
}

export function cleanLine(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[\p{Cf}⠀ᅟᅠㅤﾠ]/gu, (ch, offset: number, whole: string) =>
      ch === ZWJ && joinsEmoji(whole, offset) ? ch : "",
    )
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
}
