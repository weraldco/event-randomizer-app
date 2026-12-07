"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { EnvelopeStage } from "@/components/reveal3d/envelope-stage";
import { loadEnvelopeScene } from "@/components/reveal3d/lazy-scene";
import { usePrefers3D } from "@/components/reveal3d/use-prefers-3d";
import { useRevealSequence } from "@/components/reveal3d/use-reveal-sequence";
import { Button } from "@/components/ui/button";
import { type SantaState, revealSantaAction } from "./reveal-actions";

const isOk = (r: SantaState) => r.status === "ok";

/** "Who was my Santa?": shown only once the organizer's reveal time has passed; the name is fetched only on tap. */
export function SantaPanel({ token }: { token: string }) {
  const t = useTranslations("Santa");
  const [broken, setBroken] = useState(false);
  const use3D = usePrefers3D() && !broken;
  const load = useCallback(() => revealSantaAction(token), [token]);
  const seq = useRevealSequence(load, isOk, use3D);
  // If the 3D fails part-way, show the plain reveal right away instead of waiting.
  const fallBack = () => {
    setBroken(true);
    seq.skip();
  };

  const ok = seq.result?.status === "ok" ? seq.result : null;
  const failed = seq.phase === "failed" && seq.result?.status === "error" ? seq.result : null;
  const opening = seq.phase === "opening";
  const shown = seq.phase === "shown";
  const stage3D = use3D && (opening || (shown && ok !== null));

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-5" aria-labelledby="santa-title">
      <h2 id="santa-title" className="text-lg font-semibold">
        {t("title")}
      </h2>
      {stage3D ? (
        <>
          <EnvelopeStage quick={seq.quick} jump={seq.animationDone} onDone={seq.finishAnimation} onFail={fallBack}>
            {shown && ok && (
              <>
                <span className="text-[0.7em] opacity-80">{t("santaIs")}</span>
                <span className="line-clamp-2 break-words font-semibold leading-tight">{ok.name}</span>
              </>
            )}
          </EnvelopeStage>
          {opening ? (
            <>
              <p role="status" className="sr-only">
                {t("opening")}
              </p>
              <Button type="button" variant="outline" size="sm" className="self-center" onClick={seq.skip}>
                {t("skip")}
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" size="sm" className="self-start" onClick={seq.hide}>
              {t("hide")}
            </Button>
          )}
        </>
      ) : shown && ok ? (
        <>
          <p className="text-sm text-muted-foreground">{t("santaIs")}</p>
          <p className="text-2xl font-semibold break-words">{ok.name}</p>
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={seq.hide}>
            {t("hide")}
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("hiddenHint")}</p>
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t(failed.error === "notSignedIn" ? "signedOut" : "failed")}
            </p>
          )}
          <Button
            type="button"
            onClick={seq.tap}
            onPointerEnter={() => void loadEnvelopeScene().catch(() => {})}
            onFocus={() => void loadEnvelopeScene().catch(() => {})}
            disabled={opening}
            className="self-start"
          >
            {t("tapToReveal")}
          </Button>
        </>
      )}
    </section>
  );
}
