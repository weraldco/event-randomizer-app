import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["en", "fil"],
  defaultLocale: "en",
  localePrefix: "always",
});

export type AppLocale = (typeof routing.locales)[number];
