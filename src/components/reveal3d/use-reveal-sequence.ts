"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { initialSequence, isQuick, sequenceReducer } from "@/lib/reveal/sequence";

/** If the animation never reports back (slow download, hidden tab), show the result anyway after this long. */
const GIVE_UP_MS = 7000;
/** A request that hasn't answered by now counts as failed, so the person can try again. */
const REQUEST_TIMEOUT_MS = 15000;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), REQUEST_TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Runs one reveal: tap -> the request and (if animated) the animation start
 * together -> the result is shown when both are done. The result lives only here,
 * so hiding it (or reloading) removes it.
 */
export function useRevealSequence<R>(load: () => Promise<R>, isOk: (result: R) => boolean, animated: boolean) {
  const [seq, dispatch] = useReducer(sequenceReducer, initialSequence);
  const [result, setResult] = useState<R | null>(null);
  const latest = useRef(0);

  const tap = useCallback(() => {
    const id = ++latest.current;
    setResult(null);
    dispatch({ type: "tap" });
    if (!animated) dispatch({ type: "skip" });
    withTimeout(load()).then(
      (r) => {
        if (id !== latest.current) return; // a newer tap or a hide replaced this request
        setResult(r);
        dispatch(isOk(r) ? { type: "fetched" } : { type: "fetchFailed" });
      },
      () => {
        if (id !== latest.current) return;
        dispatch({ type: "fetchFailed" });
      },
    );
  }, [load, isOk, animated]);

  const hide = useCallback(() => {
    latest.current++;
    setResult(null);
    dispatch({ type: "hide" });
  }, []);

  const finishAnimation = useCallback(() => dispatch({ type: "animationDone" }), []);
  const skip = useCallback(() => dispatch({ type: "skip" }), []);

  useEffect(() => {
    if (seq.phase !== "opening" || seq.animationDone) return;
    const timer = setTimeout(() => dispatch({ type: "skip" }), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [seq.phase, seq.animationDone]);

  return { phase: seq.phase, animationDone: seq.animationDone, quick: isQuick(seq), result, setResult, tap, hide, skip, finishAnimation };
}
