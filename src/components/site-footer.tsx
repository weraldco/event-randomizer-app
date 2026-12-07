import { Suspense } from "react";
import { LanguageSwitcher } from "./language-switcher";

/** The language choice lives here, out of the way of the header's main links. */
export function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex w-full max-w-4xl items-center justify-end px-4 py-3">
        {/* Reads the current URL, which on dynamic routes is only known at request time. */}
        <Suspense fallback={<div aria-hidden className="h-[30px] w-24" />}>
          <LanguageSwitcher />
        </Suspense>
      </div>
    </footer>
  );
}
