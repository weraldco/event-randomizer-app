import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect } from "vitest";
import { db } from "@/db";
import { events, participants, user } from "@/db/schema";

/** Empties every app table in the test database (schema stays). */
export async function resetDb() {
  // Second line of defence after loadTestEnv(): never truncate a non-test database.
  const [{ name }] = await db.execute<{ name: string }>(sql`select current_database() as name`);
  if (!name.endsWith("_test")) throw new Error(`resetDb refused to run on "${name}"`);

  const rows = await db.execute<{ tablename: string }>(
    sql`select tablename from pg_tables where schemaname = 'public'`,
  );
  if (rows.length === 0) return;
  const list = sql.join(
    rows.map((r) => sql.identifier(r.tablename)),
    sql`, `,
  );
  await db.execute(sql`truncate table ${list} restart identity cascade`);
}

export async function createUser(overrides: Partial<typeof user.$inferInsert> = {}) {
  const id = overrides.id ?? `u_${randomUUID()}`;
  const [row] = await db
    .insert(user)
    .values({ id, name: "Test Organizer", email: `${id}@example.com`, ...overrides })
    .returning();
  return row;
}

const HOUR = 60 * 60 * 1000;

/** Valid event timings: joining open now for 2 days, draw 1 day after close. */
export function eventTimes(base = new Date("2026-12-01T00:00:00Z")) {
  const joiningOpensAt = base;
  const joiningClosesAt = new Date(base.getTime() + 48 * HOUR);
  const drawAt = new Date(joiningClosesAt.getTime() + 24 * HOUR);
  return { joiningOpensAt, joiningClosesAt, drawAt };
}

export async function createEvent(overrides: Partial<typeof events.$inferInsert> = {}) {
  const [row] = await db
    .insert(events)
    .values({ name: "Office Exchange", budgetMinor: 50000, ...eventTimes(), ...overrides })
    .returning();
  return row;
}

export async function createParticipant(
  eventId: string,
  overrides: Partial<typeof participants.$inferInsert> = {},
) {
  const [row] = await db
    .insert(participants)
    .values({ eventId, displayName: "Guest", inviteTokenHash: randomUUID(), ...overrides })
    .returning();
  return row;
}

/** Asserts that a query fails because of the named Postgres constraint. */
export async function expectConstraintViolation(query: Promise<unknown>, constraint: string) {
  const error: unknown = await query.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, `expected violation of ${constraint}`).not.toBeNull();
  const cause = (error as { cause?: unknown }).cause ?? error;
  expect((cause as { constraint_name?: string }).constraint_name).toBe(constraint);
}
