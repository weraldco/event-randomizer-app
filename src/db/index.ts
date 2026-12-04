import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/env";
import * as schema from "./schema";

/**
 * One connection pool per process. In development, Next.js hot reload would
 * otherwise create a new pool on every change.
 */
const globalForDb = globalThis as unknown as { pgClient?: ReturnType<typeof postgres> };

const client = globalForDb.pgClient ?? postgres(env.DATABASE_URL, { max: 10 });
if (env.NODE_ENV !== "production") globalForDb.pgClient = client;

export const db = drizzle(client, { schema, casing: "snake_case" });
export type Db = typeof db;

/** Close the pool (used by tests and scripts). */
export async function closeDb() {
  await client.end({ timeout: 5 });
  globalForDb.pgClient = undefined;
}
