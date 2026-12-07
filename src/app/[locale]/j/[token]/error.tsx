"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** Personal-link page failure. Says nothing about the link, the person or the pick. */
export default function InviteErrorPage({ retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("ErrorPage");
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-sm text-muted-foreground">{t("inviteBody")}</p>
      <Button type="button" onClick={() => retry()}>
        {t("retry")}
      </Button>
    </main>
  );
}
