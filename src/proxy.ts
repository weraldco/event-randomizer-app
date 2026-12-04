import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

/**
 * Adds the locale prefix (/en, /fil) to every page URL.
 * Authorization is NOT done here; every page and action checks the session itself.
 */
export default createMiddleware(routing);

export const config = {
  // Skip API routes, Next.js internals and files with an extension (favicon, images).
  matcher: "/((?!api|_next|_vercel|.*\\..*).*)",
};
