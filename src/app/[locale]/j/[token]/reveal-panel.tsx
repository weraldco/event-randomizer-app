"use client";

import { useTranslations } from "next-intl";
import { useCallback, useReducer, useState } from "react";
import { EnvelopeStage } from "@/components/reveal3d/envelope-stage";
import { GiftBoxStage } from "@/components/reveal3d/giftbox-stage";
import { loadEnvelopeScene } from "@/components/reveal3d/lazy-scene";
import { usePrefers3D } from "@/components/reveal3d/use-prefers-3d";
import { useRevealSequence } from "@/components/reveal3d/use-reveal-sequence";
import { Button } from "@/components/ui/button";
import { initialSequence, isQuick, sequenceReducer } from "@/lib/reveal/sequence";
import { acknowledgeChangeAction, type RevealState, revealPickAction } from "./reveal-actions";
import { WishView } from "./wish-editor";

type Props = { token: string; currency: string; budgetMinor: number; budgetLabel: string };

const isOk = (r: RevealState) => r.status === "ok";

/**
 * "Tap to reveal": the pick is fetched only when tapped and lives only in this
 * component's state, so a reload hides it again and it is never in the page.
 * With 3D (when the device allows it) the tap opens an envelope and the wishlist
 * sits in a gift box; otherwise the same content just appears.
 */
export function RevealPanel({ token, currency, budgetMinor, budgetLabel }: Props) {
  const t = useTranslations("Reveal");
  const [broken, setBroken] = useState(false);
  const use3D = usePrefers3D() && !broken;
  const load = useCallback(() => revealPickAction(token), [token]);
  const seq = useRevealSequence(load, isOk, use3D);
  // If the 3D fails part-way, show the plain reveal right away instead of waiting.
  const fallBack = () => {
    setBroken(true);
    seq.skip();
  };
  // The gift box is its own tiny sequence: tap, lid lifts, list shown (no request involved).
  const [box, dispatchBox] = useReducer(sequenceReducer, initialSequence);

  const state = seq.result;
  const ok = state?.status === "ok" ? state : null;
  const opening = seq.phase === "opening";
  const failed = seq.phase === "failed" && state?.status === "error" ? state : null;
  const hasList = ok ? ok.wishes.length + ok.hints.length > 0 : false;
  const shown = seq.phase === "shown";
  const stage3D = use3D && (opening || (shown && ok !== null));
  const listShown = box.phase === "shown";

  const hide = () => {
    dispatchBox({ type: "hide" });
    seq.hide();
  };
  const openBox = () => {
    dispatchBox({ type: "tap" });
    dispatchBox({ type: "fetched" });
  };
  const dismiss = async () => {
    await acknowledgeChangeAction(token);
    seq.setResult((s) => (s?.status === "ok" ? { ...s, changed: false } : s));
  };

  const changedNote = ok?.changed ? (
    <div role="status" className="flex flex-col gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
      <p>{t("changed")}</p>
      <Button type="button" size="sm" variant="outline" className="self-start" onClick={dismiss}>
        {t("gotIt")}
      </Button>
    </div>
  ) : null;

  const list = ok && (
    <div className="flex flex-col gap-2">
      {hasList ? (
        <h3 className="text-sm font-medium">{ok.hints.length > 0 ? t("hintsTitle") : t("wishlistTitle")}</h3>
      ) : (
        <p className="text-sm text-muted-foreground">{t("nothingYet")}</p>
      )}
      <ul className="flex flex-col gap-3">
        {ok.wishes.map((w) => (
          <li key={w.id}>
            <WishView item={w} currency={currency} budgetMinor={budgetMinor} />
          </li>
        ))}
        {ok.hints.map((h) => (
          <li key={h.id} className="text-sm break-words">
            {h.text}
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-5" aria-labelledby="reveal-title">
      <h2 id="reveal-title" className="text-lg font-semibold">
        {t("title")}
      </h2>

      {stage3D ? (
        <>
          {shown && ok?.changed && changedNote}
          {/* One stage for opening and shown, so the card visibly slides out and then stays. */}
          <EnvelopeStage quick={seq.quick} jump={seq.animationDone} onDone={seq.finishAnimation} onFail={fallBack}>
            {shown && ok && (
              <>
                <span className="text-[0.7em] opacity-80">{t("youGiveTo")}</span>
                <span className="line-clamp-2 break-words font-semibold leading-tight">{ok.name}</span>
              </>
            )}
          </EnvelopeStage>
          {opening && (
            <>
              <p role="status" className="sr-only">
                {t("opening")}
              </p>
              <Button type="button" variant="outline" size="sm" className="self-center" onClick={seq.skip}>
                {t("skip")}
              </Button>
            </>
          )}
          {shown && ok && (
            <>
              <p className="text-sm">{t("budget", { amount: budgetLabel })}</p>
              {hasList ? (
                <div className="flex flex-col gap-3">
                  {/* The box stays on screen, open, with the list under it. */}
                  <GiftBoxStage
                    open={box.phase !== "sealed"}
                    quick={isQuick(box)}
                    jump={box.animationDone}
                    onDone={() => dispatchBox({ type: "animationDone" })}
                    onFail={fallBack}
                  />
                  {box.phase === "sealed" && (
                    <div className="flex flex-col items-center gap-2">
                      <p className="text-sm text-muted-foreground">{ok.hints.length > 0 ? t("boxHintHints") : t("boxHintWishlist")}</p>
                      <Button type="button" onClick={openBox}>
                        {t("openBox")}
                      </Button>
                    </div>
                  )}
                  {box.phase === "opening" && (
                    <Button type="button" variant="outline" size="sm" className="self-center" onClick={() => dispatchBox({ type: "skip" })}>
                      {t("skip")}
                    </Button>
                  )}
                  {listShown && list}
                </div>
              ) : (
                list
              )}
              <Button type="button" variant="outline" size="sm" className="self-start" onClick={hide}>
                {t("hide")}
              </Button>
            </>
          )}
        </>
      ) : shown && ok ? (
        <>
          {ok.changed && changedNote}
          <p className="text-sm text-muted-foreground">{t("youGiveTo")}</p>
          <p className="text-2xl font-semibold break-words">{ok.name}</p>
          <p className="text-sm">{t("budget", { amount: budgetLabel })}</p>
          {list}
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={hide}>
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
            // Start downloading the 3D code as soon as a finger or pointer is near.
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
