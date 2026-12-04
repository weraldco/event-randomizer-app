import type { BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";
import { db } from "@/db";
import { account, rateLimit, session, user, verification } from "@/db/schema";
import { env } from "@/env";
import { sendMagicLinkEmail } from "@/lib/emails/magic-link";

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
        await sendMagicLinkEmail({ email, url, requestedLocale: metadata?.locale });
      },
    }),
  ],
} satisfies BetterAuthOptions;
