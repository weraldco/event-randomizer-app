import { describe, expect, it } from "vitest";
import { extractInviteToken } from "@/lib/participants/token-input";

const TOKEN = "RiQTpWxxeDEU0alA7gqGDkUJjcv4sN0QAkSIF0yeCtc"; // 43 characters

describe("extractInviteToken", () => {
  it("accepts the whole link, in either language, with extras", () => {
    expect(extractInviteToken(`https://example.com/en/j/${TOKEN}`)).toBe(TOKEN);
    expect(extractInviteToken(`http://localhost:3000/fil/j/${TOKEN}?x=1#y`)).toBe(TOKEN);
    expect(extractInviteToken(`  /en/j/${TOKEN}/  `)).toBe(TOKEN);
  });

  it("accepts just the code", () => {
    expect(extractInviteToken(TOKEN)).toBe(TOKEN);
    expect(extractInviteToken(`\n${TOKEN} `)).toBe(TOKEN);
  });

  it("rejects anything else", () => {
    expect(extractInviteToken("")).toBeNull();
    expect(extractInviteToken("hello")).toBeNull();
    expect(extractInviteToken(TOKEN.slice(1))).toBeNull();
    expect(extractInviteToken(`${TOKEN}x`)).toBeNull();
    expect(extractInviteToken(`https://example.com/en/events/${TOKEN}`)).toBeNull();
    expect(extractInviteToken(`/j/${TOKEN}extra`)).toBeNull();
    expect(extractInviteToken("a".repeat(100000))).toBeNull();
  });
});
