import { describe, expect, it } from "vitest";
import { shouldUse3D } from "@/lib/reveal/capability";
import { initialSequence, isQuick, type SequenceAction, sequenceReducer } from "@/lib/reveal/sequence";
import { boxAt, durationMs, envelopeAt, FULL_MS, QUICK_MS } from "@/lib/reveal/timeline";

const run = (...actions: SequenceAction[]) => actions.reduce(sequenceReducer, initialSequence);

describe("sequence (tap -> animation + fetch -> shown)", () => {
  it("shows only when both the fetch and the animation are done, in either order", () => {
    expect(run({ type: "tap" }, { type: "fetched" }).phase).toBe("opening");
    expect(run({ type: "tap" }, { type: "fetched" }, { type: "animationDone" }).phase).toBe("shown");
    expect(run({ type: "tap" }, { type: "animationDone" }).phase).toBe("opening");
    expect(run({ type: "tap" }, { type: "animationDone" }, { type: "fetched" }).phase).toBe("shown");
  });

  it("skip counts as the animation being done", () => {
    expect(run({ type: "tap" }, { type: "skip" }, { type: "fetched" }).phase).toBe("shown");
    expect(run({ type: "tap" }, { type: "fetched" }, { type: "skip" }).phase).toBe("shown");
  });

  it("a failed fetch closes the envelope and can be retried", () => {
    const failed = run({ type: "tap" }, { type: "animationDone" }, { type: "fetchFailed" });
    expect(failed.phase).toBe("failed");
    expect(sequenceReducer(failed, { type: "tap" }).phase).toBe("opening");
  });

  it("hide re-seals, and a result that arrives afterwards is ignored", () => {
    const hidden = run({ type: "tap" }, { type: "fetched" }, { type: "animationDone" }, { type: "hide" });
    expect(hidden.phase).toBe("sealed");
    expect(sequenceReducer(hidden, { type: "fetched" }).phase).toBe("sealed");
    expect(sequenceReducer(hidden, { type: "fetchFailed" }).phase).toBe("sealed");
  });

  it("ignores a second tap while opening, and starts fresh on the next tap", () => {
    const opening = run({ type: "tap" }, { type: "fetched" });
    expect(sequenceReducer(opening, { type: "tap" })).toBe(opening);
    const again = run({ type: "tap" }, { type: "fetched" }, { type: "animationDone" }, { type: "hide" }, { type: "tap" });
    expect(again).toMatchObject({ phase: "opening", fetched: false, animationDone: false });
  });

  it("the first play is full, later plays are quick", () => {
    expect(isQuick(run({ type: "tap" }))).toBe(false);
    expect(isQuick(run({ type: "tap" }, { type: "skip" }, { type: "fetched" }, { type: "hide" }, { type: "tap" }))).toBe(true);
    expect(durationMs(false)).toBe(FULL_MS);
    expect(durationMs(true)).toBe(QUICK_MS);
    expect(QUICK_MS).toBeLessThan(FULL_MS);
  });
});

describe("timeline", () => {
  const steps = Array.from({ length: 101 }, (_, i) => i / 100);

  it("starts closed and ends fully open", () => {
    expect(envelopeAt(0)).toEqual({ tilt: 0, flap: 0, card: 0 });
    expect(envelopeAt(1)).toEqual({ tilt: 0, flap: 1, card: 1 });
    expect(boxAt(0)).toEqual({ shake: 0, lid: 0, sparkle: 0 });
    expect(boxAt(1)).toMatchObject({ shake: 0, lid: 1, sparkle: 1 });
  });

  it("flap, card and lid only ever move forward and stay within 0..1", () => {
    for (const key of ["flap", "card"] as const) {
      let last = 0;
      for (const t of steps) {
        const v = envelopeAt(t)[key];
        expect(v).toBeGreaterThanOrEqual(last);
        expect(v).toBeLessThanOrEqual(1);
        last = v;
      }
    }
    let lid = 0;
    for (const t of steps) {
      const v = boxAt(t).lid;
      expect(v).toBeGreaterThanOrEqual(lid);
      lid = v;
    }
  });

  it("the card comes out after the flap has started opening", () => {
    expect(envelopeAt(0.3).card).toBe(0);
    expect(envelopeAt(0.3).flap).toBeGreaterThan(0);
  });

  it("clamps times outside 0..1", () => {
    expect(envelopeAt(-5)).toEqual(envelopeAt(0));
    expect(envelopeAt(9)).toEqual(envelopeAt(1));
  });
});

describe("shouldUse3D", () => {
  it("needs WebGL, no reduce-motion, and not a very low-powered device", () => {
    expect(shouldUse3D({ reducedMotion: false, webgl: true, cores: 8 })).toBe(true);
    expect(shouldUse3D({ reducedMotion: false, webgl: true, cores: undefined })).toBe(true);
    expect(shouldUse3D({ reducedMotion: true, webgl: true, cores: 8 })).toBe(false);
    expect(shouldUse3D({ reducedMotion: false, webgl: false, cores: 8 })).toBe(false);
    expect(shouldUse3D({ reducedMotion: false, webgl: true, cores: 2 })).toBe(false);
    expect(shouldUse3D({ reducedMotion: false, webgl: true, cores: 1 })).toBe(false);
    expect(shouldUse3D({ reducedMotion: false, webgl: true, cores: 4 })).toBe(true);
  });
});
