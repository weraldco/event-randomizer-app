"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { acknowledgeChangeAction, type RevealState, revealPickAction } from "./reveal-actions";
import { WishView } from "./wish-editor";

type Props = { token: string; currency: string; budgetMinor: number; budgetLabel: string };

/**
 * "Tap to reveal": the pick is fetched only when tapped and lives only in this
 * component's state, so a reload hides it again and it is never in the page.
 */
export function RevealPanel({ token, currency, budgetMinor, budgetLabel }: Props) {
  const t = useTranslations("Reveal");
  const [state, setState] = useState<RevealState | null>(null);
  const [pending, start] = useTransition();

  const reveal = () =>
    start(async () => {
      setState(await revealPickAction(token));
    });
  const dismiss = () =>
    start(async () => {
      await acknowledgeChangeAction(token);
      setState((s) => (s?.status === "ok" ? { ...s, changed: false } : s));
    });

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-5" aria-labelledby="reveal-title">
      <h2 id="reveal-title" className="text-lg font-semibold">
        {t("title")}
      </h2>

      {state?.status === "ok" ? (
        <>
          {state.changed && (
            <div role="status" className="flex flex-col gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
              <p>{t("changed")}</p>
              <Button type="button" size="sm" variant="outline" className="self-start" onClick={dismiss} disabled={pending}>
                {t("gotIt")}
              </Button>
            </div>
          )}
          <p className="text-sm text-muted-foreground">{t("youGiveTo")}</p>
          <p className="text-2xl font-semibold break-words">{state.name}</p>
          <p className="text-sm">{t("budget", { amount: budgetLabel })}</p>

          <div className="flex flex-col gap-2">
            {state.wishes.length + state.hints.length > 0 ? (
              <h3 className="text-sm font-medium">{state.hints.length > 0 ? t("hintsTitle") : t("wishlistTitle")}</h3>
            ) : (
              <p className="text-sm text-muted-foreground">{t("nothingYet")}</p>
            )}
            <ul className="flex flex-col gap-3">
              {state.wishes.map((w) => (
                <li key={w.id}>
                  <WishView item={w} currency={currency} budgetMinor={budgetMinor} />
                </li>
              ))}
              {state.hints.map((h) => (
                <li key={h.id} className="text-sm break-words">
                  {h.text}
                </li>
              ))}
            </ul>
          </div>
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setState(null)}>
            {t("hide")}
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("hiddenHint")}</p>
          {state?.status === "error" && (
            <p role="alert" className="text-sm text-destructive">
              {t(state.error === "notSignedIn" ? "signedOut" : "failed")}
            </p>
          )}
          <Button type="button" onClick={reveal} disabled={pending} className="self-start">
            {t("tapToReveal")}
          </Button>
        </>
      )}
    </section>
  );
}
