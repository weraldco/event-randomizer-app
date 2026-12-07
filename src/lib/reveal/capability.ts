/**
 * Whether to show the 3D reveal. Anyone who asked for less motion, has no
 * WebGL, or is on a very low-powered device gets the plain reveal instead.
 */
export function shouldUse3D(env: { reducedMotion: boolean; webgl: boolean; cores: number | undefined }): boolean {
  if (env.reducedMotion || !env.webgl) return false;
  return env.cores === undefined || env.cores > 2;
}
