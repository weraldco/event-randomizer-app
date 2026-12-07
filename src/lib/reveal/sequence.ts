/**
 * The steps of a reveal: tap, then the animation and the request run together,
 * and the result shows only when both are finished. Pure, so it is easy to test.
 */
export type Phase = "sealed" | "opening" | "shown" | "failed";

export type Sequence = { phase: Phase; fetched: boolean; animationDone: boolean; plays: number };

export type SequenceAction =
  | { type: "tap" }
  | { type: "fetched" }
  | { type: "fetchFailed" }
  | { type: "animationDone" }
  | { type: "skip" }
  | { type: "hide" };

export const initialSequence: Sequence = { phase: "sealed", fetched: false, animationDone: false, plays: 0 };

/** The first play is the full animation; replays are shorter. */
export const isQuick = (s: Sequence) => s.plays > 1;

function settle(s: Sequence): Sequence {
  return s.fetched && s.animationDone ? { ...s, phase: "shown" } : s;
}

export function sequenceReducer(s: Sequence, action: SequenceAction): Sequence {
  switch (action.type) {
    case "tap":
      if (s.phase === "opening") return s;
      return { phase: "opening", fetched: false, animationDone: false, plays: s.plays + 1 };
    case "fetched":
      return s.phase === "opening" ? settle({ ...s, fetched: true }) : s;
    case "fetchFailed":
      return s.phase === "opening" ? { ...s, phase: "failed" } : s;
    case "animationDone":
    case "skip":
      return s.phase === "opening" ? settle({ ...s, animationDone: true }) : s;
    case "hide":
      return { ...s, phase: "sealed", fetched: false, animationDone: false };
  }
}
