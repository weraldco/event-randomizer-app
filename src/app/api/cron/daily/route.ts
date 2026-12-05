import { env } from "@/env";
import { handleDailyCron } from "@/lib/cron";

// Room for a full sweep of due events on a slow database.
export const maxDuration = 60;

// Vercel Cron sends GET. The handler checks the Authorization header itself.
export async function GET(request: Request) {
  return handleDailyCron(request, env.CRON_SECRET);
}
