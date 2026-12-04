import type { BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { magicLink } from "better-auth/plugins/magic-link";
import { db } from "@/db";
import { consumeQuota } from "@/db/quota";
import { account, rateLimit, session, user, verification } from "@/db/schema";
import { env } from "@/env";
import { sendMagicLinkEmail } from "@/lib/emails/magic-link";
import { inboxKey, MAGIC_LINK_WINDOW_MS, MAGIC_LINKS_PER_HOUR } from "@/lib/limits";

export const MAGIC_LINK_TTL_SECONDS = 15 * 60;

/**
 * Framework-independent Better Auth options for organizer accounts.
 * `src/lib/auth/index.ts` adds the Next.js cookie plugin; tests use these directly.
 */
export const authOptions = {
  appName: "Gift Exchange Draw",
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user, session, account, verification, rateLimit },
  }),
  // Production only. The magic-link plugin adds 5 requests / 60s per IP for its endpoints.
  rateLimit: {
    enabled: env.NODE_ENV === "production",
    storage: "database",
  },
  advanced: {
    ipAddress: {
      // Vercel sets this header itself, so clients can't spoof their IP via X-Forwarded-For.
      ipAddressHeaders: ["x-vercel-forwarded-for"],
    },
  },
  plugins: [
    magicLink({
      expiresIn: MAGIC_LINK_TTL_SECONDS,
      // Only a hash of the token is stored, so a database leak can't be used to sign in.
      storeToken: "hashed",
      sendMagicLink: async ({ email, url, metadata }) => {
        // Per-address limit (always on, unlike the per-IP limit), so nobody can
        // flood one inbox from many IPs. The same answer is given whether or not
        // an account exists, so it doesn't reveal who has signed up.
        const key = `magic-link:${inboxKey(email)}`;
        if (!(await consumeQuota(db, key, MAGIC_LINKS_PER_HOUR, MAGIC_LINK_WINDOW_MS))) {
          throw new APIError("TOO_MANY_REQUESTS", { message: "Too many sign-in links requested. Try again later." });
        }
        await sendMagicLinkEmail({ email, url, requestedLocale: metadata?.locale });
      },
    }),
  ],
} satisfies BetterAuthOptions;
