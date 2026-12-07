import { describe, expect, it } from "vitest";
import { cleanLine } from "@/lib/text";

describe("cleanLine", () => {
  it("drops invisible characters so look-alike names can't be made", () => {
    expect(cleanLine("San​ta")).toBe("Santa");
    expect(cleanLine("San‍‍ta")).toBe("Santa");
    expect(cleanLine("‮evil")).toBe("evil");
  });

  it("keeps the joiner inside joined emoji", () => {
    expect(cleanLine("Gift 👩‍👩‍👧 time")).toBe("Gift 👩‍👩‍👧 time");
    expect(cleanLine("🏳️‍🌈")).toBe("🏳️‍🌈");
  });

  it("drops a joiner that isn't between two emoji", () => {
    expect(cleanLine("a‍b")).toBe("ab");
    expect(cleanLine("👩‍")).toBe("👩");
    expect(cleanLine("‍👩")).toBe("👩");
    expect(cleanLine("👩‍‍👧")).toBe("👩👧");
    expect(cleanLine("a‍👩")).toBe("a👩");
  });

  it("still collapses whitespace and control characters", () => {
    expect(cleanLine("  a \n\t b  ")).toBe("a b");
  });
});
