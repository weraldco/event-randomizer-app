import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// drizzle-kit runs outside Next.js, so load the env file ourselves.
// DRIZZLE_ENV_FILE lets the test setup point at .env.test.
const envFile = process.env.DRIZZLE_ENV_FILE ?? ".env.local";
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

if (!process.env.DATABASE_URL) throw new Error(`DATABASE_URL is not set (looked in ${envFile})`);

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  casing: "snake_case",
  dbCredentials: { url: process.env.DATABASE_URL },
  strict: true,
  verbose: true,
});
