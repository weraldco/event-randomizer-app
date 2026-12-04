import { describe, expect, it } from "vitest";
import {
  type Assignment,
  type Pair,
  canDraw,
  makeDraw,
  MIN_PEOPLE,
  repairDropout,
} from "@/lib/draw/draw";

/** Small seeded generator so a failing case can be replayed. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return (max: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * max);
  };
}

const people = (n: number) => Array.from({ length: n }, (_, i) => `p${String(i).padStart(3, "0")}`);

function randomRules(ids: string[], count: number, rand: (n: number) => number): Pair[] {
  const seen = new Set<string>();
  const rules: Pair[] = [];
  for (let tries = 0; rules.length < count && tries < count * 20; tries++) {
    const a = ids[rand(ids.length)];
    const b = ids[rand(ids.length)];
    if (a === b) continue;
    const key = [a, b].sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    rules.push({ a, b });
  }
  return rules;
}

/** The properties every valid draw (or repaired draw) must have. */
function expectValid(ids: string[], rules: Pair[], draw: Assignment[]) {
  const banned = new Set(rules.flatMap((r) => [`${r.a}>${r.b}`, `${r.b}>${r.a}`]));
  expect(draw).toHaveLength(ids.length);
  expect(new Set(draw.map((d) => d.giver))).toEqual(new Set(ids));
  expect(new Set(draw.map((d) => d.receiver))).toEqual(new Set(ids));
  for (const { giver, receiver } of draw) {
    expect(giver).not.toBe(receiver);
    expect(banned.has(`${giver}>${receiver}`)).toBe(false);
  }
}

const cycles = (draw: Assignment[]) => {
  const next = new Map(draw.map((d) => [d.giver, d.receiver]));
  const seen = new Set<string>();
  let count = 0;
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    count++;
    for (let at = start; !seen.has(at); at = next.get(at)!) seen.add(at);
  }
  return count;
};

describe("makeDraw", () => {
  it(`needs at least ${MIN_PEOPLE} people`, () => {
    expect(makeDraw([], [])).toEqual({ ok: false, reason: "tooFew" });
    expect(makeDraw(["a", "b"], [])).toEqual({ ok: false, reason: "tooFew" });
    expect(makeDraw(["a", "b", "c"], []).ok).toBe(true);
  });

  it("makes one circle when there are no rules", () => {
    for (const n of [3, 4, 5, 10, 50]) {
      const ids = people(n);
      const r = makeDraw(ids, [], seeded(n));
      if (!r.ok) throw new Error("expected a draw");
      expectValid(ids, [], r.assignments);
      expect(r.singleCircle).toBe(true);
      expect(cycles(r.assignments)).toBe(1);
    }
  });

  it("is valid for every group size from 3 to 200 with random rules", () => {
    for (let n = 3; n <= 200; n++) {
      const rand = seeded(n * 7919);
      const ids = people(n);
      const rules = randomRules(ids, Math.min(50, Math.floor(n / 2)), rand);
      const r = makeDraw(ids, rules, rand);
      if (!r.ok) {
        // Only acceptable if the independent feasibility check agrees.
        expect(canDraw(ids, rules), `n=${n}`).toBe(false);
        continue;
      }
      expectValid(ids, rules, r.assignments);
    }
  });

  it("ignores rules about people who aren't in the draw", () => {
    const r = makeDraw(["a", "b", "c"], [{ a: "a", b: "zzz" }], seeded(1));
    expect(r.ok).toBe(true);
  });

  it("falls back to several smaller circles when one circle can't satisfy the rules", () => {
    // 6 people in two triangles that may not mix with each other: a
    // single circle is impossible, two circles are fine.
    const ids = ["a", "b", "c", "d", "e", "f"];
    const rules: Pair[] = [];
    for (const x of ["a", "b", "c"]) for (const y of ["d", "e", "f"]) rules.push({ a: x, b: y });
    const r = makeDraw(ids, rules, seeded(3));
    if (!r.ok) throw new Error("expected a draw");
    expectValid(ids, rules, r.assignments);
    expect(r.singleCircle).toBe(false);
    expect(cycles(r.assignments)).toBe(2);
  });

  it("allows two people to draw each other only when the fallback needs it", () => {
    // a-b and c-d are the only allowed pairs: the only valid draws are two 2-circles.
    const ids = ["a", "b", "c", "d"];
    const rules: Pair[] = [
      { a: "a", b: "c" },
      { a: "a", b: "d" },
      { a: "b", b: "c" },
      { a: "b", b: "d" },
    ];
    const r = makeDraw(ids, rules, seeded(5));
    if (!r.ok) throw new Error("expected a draw");
    expectValid(ids, rules, r.assignments);
    expect(r.singleCircle).toBe(false);
  });

  it("reports an impossible draw", () => {
    // a can't draw anyone.
    const ids = ["a", "b", "c"];
    const rules: Pair[] = [
      { a: "a", b: "b" },
      { a: "a", b: "c" },
    ];
    expect(makeDraw(ids, rules)).toEqual({ ok: false, reason: "impossible" });
    expect(canDraw(ids, rules)).toBe(false);
    // Everyone excluded from everyone.
    expect(canDraw(ids, [...rules, { a: "b", b: "c" }])).toBe(false);
  });

  it("uses different results for different random draws", () => {
    const ids = people(10);
    const seen = new Set<string>();
    for (let i = 1; i <= 20; i++) {
      const r = makeDraw(ids, [], seeded(i * 31));
      if (r.ok) seen.add(r.assignments.map((a) => `${a.giver}>${a.receiver}`).join(","));
    }
    expect(seen.size).toBeGreaterThan(15);
  });

  it("works with the real random source", () => {
    const ids = people(30);
    const r = makeDraw(ids, []);
    if (!r.ok) throw new Error("expected a draw");
    expectValid(ids, [], r.assignments);
  });
});

describe("repairDropout", () => {
  it("joins the circle back up: A→B→C becomes A→C and only A's pick changes", () => {
    const draw: Assignment[] = [
      { giver: "a", receiver: "b" },
      { giver: "b", receiver: "c" },
      { giver: "c", receiver: "d" },
      { giver: "d", receiver: "a" },
    ];
    const r = repairDropout(draw, "b", [], seeded(1));
    if (!r.ok) throw new Error("expected a repair");
    expect(r.changedGivers).toEqual(["a"]);
    expect(r.assignments).toHaveLength(3);
    expect(r.assignments).toContainEqual({ giver: "a", receiver: "c" });
    expect(r.assignments).toContainEqual({ giver: "c", receiver: "d" });
    expect(r.assignments).toContainEqual({ giver: "d", receiver: "a" });
  });

  it("respects the rules, swapping one more link when it has to", () => {
    // a→b→c→d→e→a, b drops out; a and c are excluded, so a→c is not allowed.
    const draw: Assignment[] = [
      { giver: "a", receiver: "b" },
      { giver: "b", receiver: "c" },
      { giver: "c", receiver: "d" },
      { giver: "d", receiver: "e" },
      { giver: "e", receiver: "a" },
    ];
    const rules: Pair[] = [{ a: "a", b: "c" }];
    const r = repairDropout(draw, "b", rules, seeded(2));
    if (!r.ok) throw new Error("expected a repair");
    expectValid(["a", "c", "d", "e"], rules, r.assignments);
    expect(r.changedGivers[0]).toBe("a");
    expect(r.changedGivers.length).toBeGreaterThan(1);
  });

  it("handles two people who drew each other", () => {
    // a↔b, c→d→e→c. If b leaves, a has nobody to give to and nobody gives to a.
    const draw: Assignment[] = [
      { giver: "a", receiver: "b" },
      { giver: "b", receiver: "a" },
      { giver: "c", receiver: "d" },
      { giver: "d", receiver: "e" },
      { giver: "e", receiver: "c" },
    ];
    const r = repairDropout(draw, "b", [], seeded(4));
    if (!r.ok) throw new Error("expected a repair");
    expectValid(["a", "c", "d", "e"], [], r.assignments);
    expect(r.changedGivers).toContain("a");
  });

  it("refuses when fewer than 3 people would be left", () => {
    const draw: Assignment[] = [
      { giver: "a", receiver: "b" },
      { giver: "b", receiver: "c" },
      { giver: "c", receiver: "a" },
    ];
    expect(repairDropout(draw, "b", [])).toEqual({ ok: false, reason: "tooFew" });
  });

  it("says so when the person isn't in the draw", () => {
    const draw: Assignment[] = [
      { giver: "a", receiver: "b" },
      { giver: "b", receiver: "c" },
      { giver: "c", receiver: "d" },
      { giver: "d", receiver: "a" },
    ];
    expect(repairDropout(draw, "zzz", [])).toEqual({ ok: false, reason: "notFound" });
  });

  it("reports when the rules leave no valid repair", () => {
    // a→b→c→d→a. After b leaves, a, c and d must pair up around the rules:
    // a can only draw c or d, but c and d can't draw a, and a can't be drawn by c or d.
    const draw: Assignment[] = [
      { giver: "a", receiver: "b" },
      { giver: "b", receiver: "c" },
      { giver: "c", receiver: "d" },
      { giver: "d", receiver: "a" },
    ];
    const rules: Pair[] = [
      { a: "a", b: "c" },
      { a: "a", b: "d" },
    ];
    expect(repairDropout(draw, "b", rules)).toEqual({ ok: false, reason: "impossible" });
  });

  it("stays valid and changes as little as possible, over many random draws", () => {
    for (let n = 3; n <= 60; n++) {
      const rand = seeded(n * 104729);
      const ids = people(n);
      const rules = randomRules(ids, Math.min(30, Math.floor(n / 2)), rand);
      const first = makeDraw(ids, rules, rand);
      if (!first.ok) continue;
      const leaving = ids[rand(ids.length)];
      const r = repairDropout(first.assignments, leaving, rules, rand);
      if (!r.ok) {
        if (r.reason === "tooFew") expect(n - 1).toBeLessThan(MIN_PEOPLE);
        else expect(canDraw(ids.filter((i) => i !== leaving), rules), `n=${n}`).toBe(false);
        continue;
      }
      const remaining = ids.filter((i) => i !== leaving);
      expectValid(remaining, rules, r.assignments);

      // Everyone not listed as changed keeps exactly their old pick.
      const before = new Map(first.assignments.map((a) => [a.giver, a.receiver]));
      const after = new Map(r.assignments.map((a) => [a.giver, a.receiver]));
      for (const id of remaining) {
        if (!r.changedGivers.includes(id)) expect(after.get(id), `${id} n=${n}`).toBe(before.get(id));
        else expect(after.get(id)).not.toBe(before.get(id));
      }
      // The giver who had the leaver is always changed.
      const giverOfLeaver = first.assignments.find((a) => a.receiver === leaving)!.giver;
      expect(r.changedGivers).toContain(giverOfLeaver);
    }
  });

  it("changes exactly one pick when no rules get in the way", () => {
    for (let n = 4; n <= 40; n++) {
      const rand = seeded(n);
      const ids = people(n);
      const first = makeDraw(ids, [], rand);
      if (!first.ok) throw new Error("expected a draw");
      expect(first.singleCircle).toBe(true);
      const r = repairDropout(first.assignments, ids[rand(n)], [], rand);
      if (!r.ok) throw new Error("expected a repair");
      expect(r.changedGivers).toHaveLength(1);
    }
  });
});
