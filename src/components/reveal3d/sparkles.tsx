import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import type { BufferAttribute, Points } from "three";

const COUNT = 30;

// Fixed pseudo-random directions, so every burst looks the same and rendering stays pure.
const DIRS = (() => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  return Array.from({ length: COUNT }, () => [(rnd() - 0.5) * 3, rnd() * 2.2 + 0.4, (rnd() - 0.5) * 1.6] as const);
})();

/** A small burst of gold specks: flies out and fades. `progress` is a 0..1 ref. */
export function Sparkles({ progress, origin }: { progress: { current: number }; origin: [number, number, number] }) {
  const points = useRef<Points>(null);
  const initial = useMemo(() => new Float32Array(COUNT * 3), []);

  useFrame(() => {
    const mesh = points.current;
    if (!mesh) return;
    const p = progress.current;
    const position = mesh.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < COUNT; i++) {
      const [dx, dy, dz] = DIRS[i];
      position.setXYZ(i, origin[0] + dx * p, origin[1] + dy * p - 1.4 * p * p, origin[2] + dz * p);
    }
    position.needsUpdate = true;
    (mesh.material as { opacity: number }).opacity = p <= 0 || p >= 1 ? 0 : 1 - p;
  });

  return (
    <points ref={points} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[initial, 3]} />
      </bufferGeometry>
      <pointsMaterial color="#f2c94c" size={0.09} transparent opacity={0} depthWrite={false} />
    </points>
  );
}
