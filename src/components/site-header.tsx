import { useTranslations } from "next-intl";
import { type ReactNode, Suspense } from "react";
import { Link } from "@/i18n/navigation";
import { LanguageSwitcher } from "./language-switcher";

export function SiteHeader({ children }: { children?: ReactNode }) {
  const t = useTranslations("Common");
  return (
    <header className="border-b">
      <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="font-semibold tracking-tight">
          {t("appName")}
        </Link>
        <div className="flex items-center gap-3">
          {children}
          {/* Reads the current URL, which on dynamic routes (/events/[id]) is only known at request time. */}
          <Suspense fallback={<div aria-hidden className="h-[30px] w-20" />}>
            <LanguageSwitcher />
          </Suspense>
        </div>
      </div>
    </header>
  );
}
