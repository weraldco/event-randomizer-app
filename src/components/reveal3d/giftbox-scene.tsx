import { Canvas, useFrame } from "@react-three/fiber";
import { useRef, useState } from "react";
import type { Group } from "three";
import { boxAt, durationMs } from "@/lib/reveal/timeline";
import { Sparkles } from "./sparkles";
import { useProgress } from "./use-progress";

const RED = "#b3202a";
const GOLD = "#d4a72c";

type Props = { open: boolean; quick: boolean; jump: boolean; onDone: () => void };

function Ribbon({ y, h, size }: { y: number; h: number; size: number }) {
  return (
    <>
      <mesh position={[0, y, 0]}>
        <boxGeometry args={[0.34, h, size + 0.02]} />
        <meshStandardMaterial color={GOLD} metalness={0.5} roughness={0.4} />
      </mesh>
      <mesh position={[0, y, 0]}>
        <boxGeometry args={[size + 0.02, h, 0.34]} />
        <meshStandardMaterial color={GOLD} metalness={0.5} roughness={0.4} />
      </mesh>
    </>
  );
}

function GiftBox({ open, quick, jump, onDone, onFinished }: Props & { onFinished: () => void }) {
  const whole = useRef<Group>(null);
  const lid = useRef<Group>(null);
  const progress = useProgress({
    running: open,
    jump,
    ms: durationMs(quick),
    onDone: () => {
      onDone();
      onFinished();
    },
  });

  useFrame(() => {
    const { shake, lid: l } = boxAt(progress.current);
    if (whole.current) whole.current.rotation.z = shake;
    if (lid.current) {
      lid.current.position.set(l * 1.5, l * 1.7, 0);
      lid.current.rotation.z = -l * 0.7;
    }
  });

  return (
    <group position={[0, -0.6, 0]}>
      <group ref={whole}>
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[2.1, 1.3, 2.1]} />
          <meshStandardMaterial color={RED} roughness={0.65} />
        </mesh>
        <Ribbon y={0} h={1.32} size={2.1} />
        <group ref={lid} position={[0, 0.85, 0]}>
          <mesh>
            <boxGeometry args={[2.3, 0.42, 2.3]} />
            <meshStandardMaterial color={RED} roughness={0.65} />
          </mesh>
          <Ribbon y={0} h={0.44} size={2.3} />
          <mesh position={[-0.28, 0.32, 0]} rotation={[0, 0, 0.5]} scale={[1, 0.55, 0.55]}>
            <torusGeometry args={[0.3, 0.1, 12, 24]} />
            <meshStandardMaterial color={GOLD} metalness={0.5} roughness={0.4} />
          </mesh>
          <mesh position={[0.28, 0.32, 0]} rotation={[0, 0, -0.5]} scale={[1, 0.55, 0.55]}>
            <torusGeometry args={[0.3, 0.1, 12, 24]} />
            <meshStandardMaterial color={GOLD} metalness={0.5} roughness={0.4} />
          </mesh>
        </group>
        <Sparkles progress={progress} origin={[0, 0.9, 0]} />
      </group>
    </group>
  );
}

/** A red gift box with a gold ribbon. When `open` turns true the lid lifts off with a burst of sparkles. */
export function GiftBoxScene(props: Props) {
  const [finished, setFinished] = useState(false);
  const live = props.open && !finished;
  return (
    <Canvas
      dpr={[1, 1.5]}
      frameloop={live ? "always" : "demand"}
      camera={{ position: [0, 1.5, 6.2], fov: 38 }}
      gl={{ antialias: true, powerPreference: "low-power" }}
      aria-hidden
    >
      <ambientLight intensity={1.15} />
      <directionalLight position={[2, 5, 5]} intensity={1.4} />
      <GiftBox {...props} onFinished={() => setFinished(true)} />
    </Canvas>
  );
}
