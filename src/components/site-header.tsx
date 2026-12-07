import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { buttonVariants } from "./ui/button";

export function SiteHeader({ children }: { children?: ReactNode }) {
  const t = useTranslations("Common");
  return (
    <header className="border-b">
      <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <Link href="/" className="font-semibold tracking-tight">
          {t("appName")}
        </Link>
        <nav aria-label={t("mainNav")} className="flex flex-wrap items-center gap-2">
          <Link href="/events/new" className={buttonVariants({ size: "sm" })}>
            {t("createEvent")}
          </Link>
          <Link href="/join" className={buttonVariants({ size: "sm", variant: "outline" })}>
            {t("joinEvent")}
          </Link>
          {children}
        </nav>
      </div>
    </header>
  );
}
