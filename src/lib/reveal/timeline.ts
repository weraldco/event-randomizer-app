/**
 * The animations as plain functions of time (0 = start, 1 = end), so the 3D
 * scenes just read them every frame and the shape of each can be tested.
 */
export const FULL_MS = 1800;
export const QUICK_MS = 800;
export const durationMs = (quick: boolean) => (quick ? QUICK_MS : FULL_MS);

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** 0 before `a`, 1 after `b`, a smooth ramp in between. */
function ramp(t: number, a: number, b: number): number {
  const x = clamp01((t - a) / (b - a));
  return x * x * (3 - 2 * x);
}
/** The same ramp without easing, for wiggles. */
const linear = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));

/** Envelope: a little tilt, then the flap opens (0..1), then the card slides out (0..1). */
export function envelopeAt(time: number) {
  const t = clamp01(time);
  const wiggle = linear(t, 0, 0.2);
  return {
    tilt: wiggle >= 1 ? 0 : Math.sin(wiggle * Math.PI * 2) * 0.08,
    flap: ramp(t, 0.2, 0.55),
    card: ramp(t, 0.5, 0.92),
  };
}

/** Gift box: a shake, then the lid lifts off (0..1), with sparkles (0..1) rising from the middle of it. */
export function boxAt(time: number) {
  const t = clamp01(time);
  const s = linear(t, 0, 0.3);
  return {
    shake: s >= 1 ? 0 : Math.sin(s * Math.PI * 6) * 0.05 * (1 - s),
    lid: ramp(t, 0.3, 0.7),
    sparkle: linear(t, 0.4, 1),
  };
}
