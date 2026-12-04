import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { consumeQuota, pruneExpiredQuotas } from "@/db/quota";
import { inboxKey } from "@/lib/limits";
import { resetDb } from "../helpers/db";

const HOUR = 60 * 60 * 1000;
const T0 = new Date("2026-12-01T00:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

beforeEach(resetDb);
afterAll(closeDb);

describe("consumeQuota", () => {
  it("allows up to the limit within the window, then refuses", async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await consumeQuota(db, "k", 3, HOUR, at(i * 1000)));
    expect(results).toEqual([true, true, true, false]);
  });

  it("starts a fresh window once the old one has fully passed", async () => {
    for (let i = 0; i < 3; i++) await consumeQuota(db, "k", 3, HOUR, T0);
    expect(await consumeQuota(db, "k", 3, HOUR, at(HOUR - 1))).toBe(false);
    expect(await consumeQuota(db, "k", 3, HOUR, at(HOUR))).toBe(true);
  });

  it("keeps keys independent and counts concurrent calls exactly", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => consumeQuota(db, "burst", 4, HOUR, T0)));
    expect(results.filter(Boolean)).toHaveLength(4);
    expect(await consumeQuota(db, "other", 4, HOUR, T0)).toBe(true);
  });
});

describe("pruneExpiredQuotas", () => {
  it("removes only counters older than two days", async () => {
    await consumeQuota(db, "old", 3, HOUR, T0);
    await consumeQuota(db, "recent", 3, HOUR, at(47 * HOUR));
    expect(await pruneExpiredQuotas(db, at(49 * HOUR))).toBe(1);
    expect(await consumeQuota(db, "recent", 1, 72 * HOUR, at(49 * HOUR))).toBe(false); // still counted
  });
});

describe("inboxKey", () => {
  it("maps address variants that reach the same inbox to one key", () => {
    expect(inboxKey(" Ana+gifts@Example.com ")).toBe("ana@example.com");
    expect(inboxKey("a.n.a+1@googlemail.com")).toBe("ana@gmail.com");
    expect(inboxKey("a.n.a@company.com")).toBe("a.n.a@company.com"); // dots only matter for Gmail
    expect(inboxKey("+tag@example.com")).toBe("+tag@example.com"); // nothing sensible to strip
  });
});
