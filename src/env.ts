import { z } from "zod";

/**
 * Server-side environment, validated once at startup.
 * Never import this from a Client Component.
 */
const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z.url(),
  // Optional so the app can build before email is set up. In production,
  // sending an email without it fails loudly (see src/lib/email.ts).
  RESEND_API_KEY: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
  EMAIL_FROM: z.string().min(3),
  // Secret the daily cron job must send. Optional so the app can build; while it
  // is unset or shorter than 32 characters the cron endpoint refuses every request.
  // Length is checked by the cron endpoint, which refuses a short secret
  // (a wrong value must not stop the whole site from starting).
  CRON_SECRET: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    // Report which variables are wrong without echoing their values.
    const problems = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  return result.data;
}

export const env: ServerEnv = parseServerEnv(process.env);
