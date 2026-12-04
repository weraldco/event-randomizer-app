import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/**
 * Loads .env.test, overriding anything already in the shell, and refuses to
 * continue unless the target database name ends in "_test".
 */
export function loadTestEnv(): string {
  const parsed = parseEnv(readFileSync(new URL("../.env.test", import.meta.url), "utf8"));
  for (const [key, value] of Object.entries(parsed)) process.env[key] = value;

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL missing from .env.test");
  const parsedUrl = new URL(url);
  const dbName = parsedUrl.pathname.replace(/^\//, "");
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to run tests against non-test database "${dbName}"`);
  }
  if (!["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname)) {
    throw new Error(`Refusing to run tests against non-local database host "${parsedUrl.hostname}"`);
  }
  return url;
}
