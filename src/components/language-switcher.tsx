"use client";

import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { routing, type AppLocale } from "@/i18n/routing";

const labelKey = { en: "english", fil: "filipino" } as const;

export function LanguageSwitcher() {
  const t = useTranslations("Common");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();

  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="sr-only">{t("language")}</span>
      <select
        className="rounded-md border bg-background px-2 py-1 text-sm"
        value={locale}
        disabled={isPending}
        onChange={(e) => {
          const next = e.target.value as AppLocale;
          startTransition(() => router.replace(pathname, { locale: next }));
        }}
      >
        {routing.locales.map((l) => (
          <option key={l} value={l}>
            {t(labelKey[l])}
          </option>
        ))}
      </select>
    </label>
  );
}
