"use client";

import { useEffect, useState } from "react";
import { shouldUse3D } from "@/lib/reveal/capability";

let webglCache: boolean | undefined;
function hasWebGL(): boolean {
  if (webglCache !== undefined) return webglCache;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    webglCache = gl !== null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglCache = false;
  }
  return webglCache;
}

/**
 * True when this device can and should show the 3D reveal. False on the server
 * and for the first render, so the page never differs between server and client.
 */
export function usePrefers3D(): boolean {
  const [use3D, setUse3D] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () =>
      setUse3D(
        shouldUse3D({
          reducedMotion: query.matches,
          webgl: hasWebGL(),
          cores: navigator.hardwareConcurrency || undefined,
        }),
      );
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return use3D;
}
