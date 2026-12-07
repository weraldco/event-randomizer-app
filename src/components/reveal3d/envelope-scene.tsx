import { Canvas, useFrame } from "@react-three/fiber";
import { useRef, useState } from "react";
import { DoubleSide, type Group, Shape } from "three";
import { durationMs, envelopeAt } from "@/lib/reveal/timeline";
import { Sparkles } from "./sparkles";
import { useProgress } from "./use-progress";

const RED = "#b3202a";
const RED_DARK = "#8f1820";
const RED_LIGHT = "#c8323c";
const CREAM = "#f6ecd9";
const GOLD = "#d4a72c";

const W = 3.2; // envelope width
const H = 2.0; // envelope height

// The flap is a triangle hanging from the top edge (its pivot).
const flapShape = new Shape();
flapShape.moveTo(-W / 2, 0);
flapShape.lineTo(W / 2, 0);
flapShape.lineTo(0, -H * 0.58);
flapShape.closePath();

// The folds on the front: two side triangles and a bottom one meeting just above the middle.
const fold = (points: [number, number][]) => {
  const shape = new Shape();
  shape.moveTo(...points[0]);
  points.slice(1).forEach(([x, y]) => shape.lineTo(x, y));
  shape.closePath();
  return shape;
};
const LEFT_FOLD = fold([[-W / 2, H / 2], [-W / 2, -H / 2], [0, 0.02]]);
const RIGHT_FOLD = fold([[W / 2, H / 2], [W / 2, -H / 2], [0, 0.02]]);
const BOTTOM_FOLD = fold([[-W / 2, -H / 2], [W / 2, -H / 2], [0, 0.02]]);

type Props = { quick: boolean; jump: boolean; onDone: () => void };

function Envelope({ quick, jump, onDone, onFinished }: Props & { onFinished: () => void }) {
  const body = useRef<Group>(null);
  const flap = useRef<Group>(null);
  const card = useRef<Group>(null);
  const progress = useProgress({
    running: true,
    jump,
    ms: durationMs(quick),
    onDone: () => {
      onDone();
      onFinished();
    },
  });

  // Sparkles start when the card starts to rise.
  const sparkleProgress = {
    get current() {
      return Math.max(0, (progress.current - 0.45) / 0.55);
    },
  };

  useFrame(() => {
    const { tilt, flap: f, card: c } = envelopeAt(progress.current);
    if (body.current) body.current.rotation.z = tilt;
    if (flap.current) {
      flap.current.rotation.x = f * Math.PI * 0.97;
      flap.current.position.z = 0.065 - f * 0.11; // in front of the envelope when closed, behind the card when open
    }
    if (card.current) card.current.position.y = -0.2 + c * 1.55;
  });

  return (
    <group position={[0, -0.7, 0]}>
      <group ref={body}>
        <mesh position={[0, 0, -0.03]}>
          <boxGeometry args={[W, H, 0.04]} />
          <meshStandardMaterial color={RED_DARK} roughness={0.75} />
        </mesh>
        <group ref={card}>
          <mesh>
            <boxGeometry args={[W * 0.88, H * 0.8, 0.02]} />
            <meshBasicMaterial color={CREAM} />
          </mesh>
        </group>
        <mesh position={[0, 0, 0.03]}>
          <boxGeometry args={[W, H, 0.04]} />
          <meshStandardMaterial color={RED} roughness={0.7} />
        </mesh>
        <mesh position={[0, 0, 0.0505]}>
          <shapeGeometry args={[LEFT_FOLD]} />
          <meshStandardMaterial color="#a31c25" roughness={0.7} />
        </mesh>
        <mesh position={[0, 0, 0.0505]}>
          <shapeGeometry args={[RIGHT_FOLD]} />
          <meshStandardMaterial color="#a31c25" roughness={0.7} />
        </mesh>
        <mesh position={[0, 0, 0.0515]}>
          <shapeGeometry args={[BOTTOM_FOLD]} />
          <meshStandardMaterial color="#c42a35" roughness={0.7} />
        </mesh>
        <group ref={flap} position={[0, H / 2, 0.065]}>
          <mesh>
            <shapeGeometry args={[flapShape]} />
            <meshStandardMaterial color={RED_LIGHT} roughness={0.7} side={DoubleSide} />
          </mesh>
          <mesh position={[0, -H * 0.4, 0.02]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.2, 0.2, 0.05, 32]} />
            <meshStandardMaterial color={GOLD} metalness={0.6} roughness={0.35} />
          </mesh>
        </group>
        <Sparkles progress={sparkleProgress} origin={[0, 0.6, 0.3]} />
      </group>
    </group>
  );
}

/** A red envelope whose flap opens and whose card slides out. Decorative: the name is plain text laid over it. */
export function EnvelopeScene(props: Props) {
  const [live, setLive] = useState(true);
  return (
    <Canvas
      dpr={[1, 1.5]}
      frameloop={live ? "always" : "demand"}
      camera={{ position: [0, -0.1, 5.0], fov: 40 }}
      gl={{ antialias: true, powerPreference: "low-power" }}
      aria-hidden
    >
      <ambientLight intensity={1.15} />
      <directionalLight position={[2, 4, 5]} intensity={1.4} />
      <Envelope {...props} onFinished={() => setLive(false)} />
    </Canvas>
  );
}
