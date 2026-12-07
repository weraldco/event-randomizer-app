"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { type SantaState, revealSantaAction } from "./reveal-actions";

/** "Who was my Santa?": shown only once the organizer's reveal time has passed; the name is fetched only on tap. */
export function SantaPanel({ token }: { token: string }) {
  const t = useTranslations("Santa");
  const [state, setState] = useState<SantaState | null>(null);
  const [pending, start] = useTransition();

  const reveal = () =>
    start(async () => {
      setState(await revealSantaAction(token));
    });

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-5" aria-labelledby="santa-title">
      <h2 id="santa-title" className="text-lg font-semibold">
        {t("title")}
      </h2>
      {state?.status === "ok" ? (
        <>
          <p className="text-sm text-muted-foreground">{t("santaIs")}</p>
          <p className="text-2xl font-semibold break-words">{state.name}</p>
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
