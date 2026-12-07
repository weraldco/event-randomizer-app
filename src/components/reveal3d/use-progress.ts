import { useFrame } from "@react-three/fiber";
import { useRef } from "react";

/**
 * Time within an animation, 0..1, advanced each frame while `running`.
 * `jump` finishes it at once. Calls `onDone` one time when it reaches the end.
 */
export function useProgress(opts: { running: boolean; jump: boolean; ms: number; onDone?: () => void }) {
  const t = useRef(0);
  const done = useRef(false);
  useFrame((_, delta) => {
    if (done.current || (!opts.running && !opts.jump)) return;
    t.current = opts.jump ? 1 : Math.min(1, t.current + (delta * 1000) / opts.ms);
    if (t.current >= 1) {
      done.current = true;
      opts.onDone?.();
    }
  });
  return t;
}
