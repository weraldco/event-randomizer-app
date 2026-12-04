import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { locale as rootLocale } from "next/root-params";
import { routing } from "./routing";

/**
 * Locale comes from the `[locale]` root segment via `next/root-params`, which
 * keeps pages prerenderable with Cache Components. Server Actions and Route
 * Handlers cannot read root params, so they must pass `locale` explicitly
 * (e.g. `getTranslations({ locale, namespace })`).
 */
export default getRequestConfig(async ({ locale }) => {
  const candidate = locale ?? (await rootLocale());
  const resolved = hasLocale(routing.locales, candidate) ? candidate : routing.defaultLocale;

  return {
    locale: resolved,
    messages: (await import(`../../messages/${resolved}.json`)).default,
  };
});
