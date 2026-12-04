/**
 * The draw: who gives to whom. Pure (no database), so it is easy to test with
 * thousands of random cases.
 *
 * Rules every result follows:
 * - nobody draws themselves
 * - nobody draws someone they're excluded with (in either direction)
 * - everyone gives to exactly one person and receives from exactly one person
 *
 * The draw prefers ONE big circle (A→B→C→…→A). If the exclusion rules make
 * that impossible it falls back to several smaller circles (a circle can be
 * as small as two people who draw each other). If even that is impossible
 * there is no valid draw.
 */
import { randomInt } from "node:crypto";
import { MIN_PEOPLE } from "@/lib/limits";

export { MIN_PEOPLE };

/** Two people who must not draw each other. Order doesn't matter. */
export type Pair = { a: string; b: string };
export type Assignment = { giver: string; receiver: string };

/** Returns a whole number from 0 up to (but not including) `max`. */
export type Rand = (max: number) => number;

/** Cryptographic randomness, so a draw can't be predicted or replayed. */
export const secureRand: Rand = (max) => randomInt(max);

export type DrawResult =
  | { ok: true; assignments: Assignment[]; singleCircle: boolean }
  | { ok: false; reason: "tooFew" | "impossible" };

export type RepairResult =
  | { ok: true; assignments: Assignment[]; changedGivers: string[] }
  | { ok: false; reason: "tooFew" | "impossible" | "notFound" };

/** How many steps the circle search may take before giving up and using smaller circles. */
const CIRCLE_SEARCH_BUDGET = 20_000;

function shuffled<T>(items: readonly T[], rand: Rand): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Who may give to whom, among `ids` only (rules about other people are ignored). */
function allowedMap(ids: readonly string[], rules: readonly Pair[]) {
  const inDraw = new Set(ids);
  const banned = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  for (const { a, b } of rules) {
    if (!inDraw.has(a) || !inDraw.has(b)) continue;
    banned.get(a)!.add(b);
    banned.get(b)!.add(a);
  }
  return (from: string, to: string) => from !== to && !banned.get(from)!.has(to);
}

/** One big circle, found by a randomized search. Null if none was found within the budget. */
function findCircle(ids: readonly string[], allowed: (a: string, b: string) => boolean, rand: Rand): string[] | null {
  const order = shuffled(ids, rand);
  const start = order[0];
  const path = [start];
  const used = new Set(path);
  let budget = CIRCLE_SEARCH_BUDGET;

  const extend = (): boolean => {
    if (path.length === ids.length) return allowed(path[path.length - 1], start);
    if (--budget < 0) return false;
    const last = path[path.length - 1];
    for (const next of shuffled(order, rand)) {
      if (used.has(next) || !allowed(last, next)) continue;
      path.push(next);
      used.add(next);
      if (extend()) return true;
      path.pop();
      used.delete(next);
      if (budget < 0) return false;
    }
    return false;
  };

  return extend() ? path : null;
}

/** A random valid draw using any circle sizes (a perfect matching). Null if none exists. */
function findMatching(
  ids: readonly string[],
  allowed: (a: string, b: string) => boolean,
  rand: Rand,
): Map<string, string> | null {
  const options = new Map(ids.map((g) => [g, shuffled(ids.filter((r) => allowed(g, r)), rand)]));
  const giverOf = new Map<string, string>(); // receiver → giver

  const augment = (giver: string, seen: Set<string>): boolean => {
    for (const receiver of options.get(giver)!) {
      if (seen.has(receiver)) continue;
      seen.add(receiver);
      const current = giverOf.get(receiver);
      if (current === undefined || augment(current, seen)) {
        giverOf.set(receiver, giver);
        return true;
      }
    }
    return false;
  };

  for (const giver of shuffled(ids, rand)) {
    if (!augment(giver, new Set())) return null;
  }
  return new Map([...giverOf].map(([receiver, giver]) => [giver, receiver]));
}

function circleCount(assignments: readonly Assignment[]): number {
  const next = new Map(assignments.map((a) => [a.giver, a.receiver]));
  const seen = new Set<string>();
  let circles = 0;
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    circles++;
    for (let at = start; !seen.has(at); at = next.get(at)!) seen.add(at);
  }
  return circles;
}

export function makeDraw(ids: readonly string[], rules: readonly Pair[], rand: Rand = secureRand): DrawResult {
  if (ids.length < MIN_PEOPLE) return { ok: false, reason: "tooFew" };
  const allowed = allowedMap(ids, rules);

  const circle = findCircle(ids, allowed, rand);
  if (circle) {
    const assignments = circle.map((giver, i) => ({ giver, receiver: circle[(i + 1) % circle.length] }));
    return { ok: true, assignments, singleCircle: true };
  }

  const pairs = findMatching(ids, allowed, rand);
  if (!pairs) return { ok: false, reason: "impossible" };
  const assignments = ids.map((giver) => ({ giver, receiver: pairs.get(giver)! }));
  return { ok: true, assignments, singleCircle: circleCount(assignments) === 1 };
}

/** Whether any valid draw exists (circles of any size). */
export function canDraw(ids: readonly string[], rules: readonly Pair[]): boolean {
  if (ids.length < MIN_PEOPLE) return false;
  return findMatching(ids, allowedMap(ids, rules), () => 0) !== null;
}

/**
 * Someone drops out after the draw. Their giver (A) and their receiver (C) are
 * left without a match; the usual fix is A→C, which changes only A's pick. If a
 * rule forbids that, the shortest chain of changes that works is used (for
 * example one extra swap). Everyone else keeps their pick.
 */
export function repairDropout(
  assignments: readonly Assignment[],
  leaving: string,
  rules: readonly Pair[],
  rand: Rand = secureRand,
): RepairResult {
  const asGiver = assignments.find((a) => a.giver === leaving);
  const asReceiver = assignments.find((a) => a.receiver === leaving);
  if (!asGiver || !asReceiver) return { ok: false, reason: "notFound" };
  if (assignments.length - 1 < MIN_PEOPLE) return { ok: false, reason: "tooFew" };

  const remaining = assignments.filter((a) => a.giver !== leaving && a.receiver !== leaving);
  const ids = assignments.map((a) => a.giver).filter((id) => id !== leaving);
  const allowed = allowedMap(ids, rules);

  const freeGiver = asReceiver.giver; // gave to the leaver, now has no pick
  const freeReceiver = asGiver.receiver; // received from the leaver, now has no giver
  const giverOf = new Map(remaining.map((a) => [a.receiver, a.giver]));

  // Shortest chain of re-picks (breadth-first): the free giver takes someone's
  // receiver, that giver takes another, … until someone takes the free receiver.
  // `via[g]` records which giver reached g, and the receiver that giver takes
  // (which is g's current pick, so g must find a new one).
  const via = new Map<string, { previous: string | null; takes: string }>([[freeGiver, { previous: null, takes: "" }]]);
  const queue = [freeGiver];
  let end: string | null = null;
  for (let head = 0; head < queue.length && end === null; head++) {
    const giver = queue[head];
    for (const receiver of shuffled(ids, rand)) {
      if (!allowed(giver, receiver)) continue;
      if (receiver === freeReceiver) {
        end = giver;
        break;
      }
      const owner = giverOf.get(receiver);
      if (owner === undefined || via.has(owner)) continue;
      via.set(owner, { previous: giver, takes: receiver });
      queue.push(owner);
    }
  }
  if (end === null) return { ok: false, reason: "impossible" };

  // Walk back from the end of the chain, collecting each giver's new pick.
  const newPick = new Map<string, string>([[end, freeReceiver]]);
  const chain = [end];
  for (let at = end; via.get(at)!.previous !== null; ) {
    const step = via.get(at)!;
    newPick.set(step.previous!, step.takes);
    chain.unshift(step.previous!);
    at = step.previous!;
  }

  const oldPick = new Map(remaining.map((a) => [a.giver, a.receiver]));
  const result = ids.map((giver) => ({ giver, receiver: newPick.get(giver) ?? oldPick.get(giver)! }));
  return { ok: true, assignments: result, changedGivers: chain };
}
