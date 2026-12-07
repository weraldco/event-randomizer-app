"use client";

import { lazy, type ReactNode, Suspense } from "react";
import { loadEnvelopeScene, SceneBoundary } from "./lazy-scene";

const EnvelopeScene = lazy(() => loadEnvelopeScene().then((m) => ({ default: m.EnvelopeScene })));

type Props = {
  quick: boolean;
  /** Finish the animation at once (skip, or the result is already waiting). */
  jump: boolean;
  onDone: () => void;
  onFail: () => void;
  /** The text on the card (the name). Real page text laid over the 3D card, shown when it is open. */
  children?: ReactNode;
};

/** The 3D envelope. Mounting it starts the animation; the name is plain text, never part of the 3D. */
export function EnvelopeStage({ quick, jump, onDone, onFail, children }: Props) {
  return (
    <div className="reveal-stage relative mx-auto aspect-[4/3] w-full max-w-sm">
      <div className="absolute inset-0" aria-hidden>
        <SceneBoundary onFail={onFail}>
          <Suspense fallback={null}>
            <EnvelopeScene quick={quick} jump={jump} onDone={onDone} />
          </Suspense>
        </SceneBoundary>
      </div>
      {children && (
        <div className="reveal-fade pointer-events-none absolute left-1/2 top-[8%] flex h-[26%] w-[54%] -translate-x-1/2 flex-col items-center justify-center gap-0.5 text-center text-[#3b2a1a]">
          {children}
        </div>
      )}
    </div>
  );
}
