"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

/** While the draw is due but hasn't happened, ask again this often (the server also rate-limits). */
const RETRY_MS = 60_000;

type Props = {
  /** The draw time, as an ISO string. */
  drawAt: string;
  /** Asks the server to run the draw if it's due. Safe to call repeatedly. */
  onDue: () => Promise<void>;
  /** Show the ticking text. Without it the component only triggers the draw. */
  showCountdown?: boolean;
};

function parts(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

/**
 * Counts down to the draw time and, once it's reached, asks the server to run
 * the draw (the "first visit" trigger). Renders nothing on the server, so the
 * clock never mismatches between server and browser.
 */
export function DrawCountdown({ drawAt, onDue, showCountdown = true }: Props) {
  const t = useTranslations("Countdown");
  const target = new Date(drawAt).getTime();
  const [remaining, setRemaining] = useState<number | null>(null);
  const lastAsk = useRef(0);
  const onDueRef = useRef(onDue);

  useEffect(() => {
    onDueRef.current = onDue;
  }, [onDue]);

  useEffect(() => {
    const tick = () => {
      const left = target - Date.now();
      setRemaining(left);
      if (left <= 0 && Date.now() - lastAsk.current >= RETRY_MS) {
        lastAsk.current = Date.now();
        void onDueRef.current().catch(() => undefined);
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [target]);

  if (remaining === null || !showCountdown) return null;
  if (remaining <= 0) {
    return (
      <p role="status" className="text-sm">
        {t("happening")}
      </p>
    );
  }
  return (
    <p role="timer" className="text-sm font-medium tabular-nums">
      {t("line", parts(remaining))}
    </p>
  );
}
