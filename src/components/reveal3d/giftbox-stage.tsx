"use client";

import { lazy, Suspense } from "react";
import { loadGiftBoxScene, SceneBoundary } from "./lazy-scene";

const GiftBoxScene = lazy(() => loadGiftBoxScene().then((m) => ({ default: m.GiftBoxScene })));

type Props = { open: boolean; quick: boolean; jump: boolean; onDone: () => void; onFail: () => void };

/** The 3D gift box. Closed until `open` turns true; then the lid lifts off. */
export function GiftBoxStage({ open, quick, jump, onDone, onFail }: Props) {
  return (
    <div className="relative mx-auto aspect-[4/3] w-full max-w-xs" aria-hidden>
      <SceneBoundary onFail={onFail}>
        <Suspense fallback={null}>
          <GiftBoxScene open={open} quick={quick} jump={jump} onDone={onDone} />
        </Suspense>
      </SceneBoundary>
    </div>
  );
}
