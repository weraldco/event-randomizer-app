import { sql } from "drizzle-orm";
import type { Db } from "./index";

type Executor = Pick<Db, "execute">;

/**
 * Counts one use of `key` and reports whether it is still within `max` uses
 * per `windowMs`. Atomic (a single upsert), so concurrent requests can't both
 * slip under the limit. The window starts at the first use and resets once it
 * has fully passed.
 */
export async function consumeQuota(
  executor: Executor,
  key: string,
  max: number,
  windowMs: number,
  now = new Date(),
): Promise<boolean> {
  const at = now.toISOString();
  const expired = sql`action_limits.window_start <= ${at}::timestamptz - (${windowMs}::int * interval '1 millisecond')`;
  const rows = await executor.execute<{ count: number }>(sql`
    insert into action_limits (key, window_start, count)
    values (${key}, ${at}::timestamptz, 1)
    on conflict (key) do update set
      count = case when ${expired} then 1 else action_limits.count + 1 end,
      window_start = case when ${expired} then ${at}::timestamptz else action_limits.window_start end
    returning count
  `);
  return Number(rows[0]?.count ?? Infinity) <= max;
}

/**
 * Removes counters whose window ended long ago. Every limit window is at most
 * a day, so anything older than two days can't affect a decision. Meant to run
 * from the daily cron (step 6); safe to run any time.
 */
export async function pruneExpiredQuotas(executor: Executor, now = new Date()): Promise<number> {
  const rows = await executor.execute(
    sql`delete from action_limits where window_start < ${now.toISOString()}::timestamptz - interval '2 days' returning key`,
  );
  return rows.length;
}
