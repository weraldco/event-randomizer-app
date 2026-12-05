import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { actionLimits, assignments } from "@/db/schema";
import { handleDailyCron, isCronAuthorized } from "@/lib/cron";
import { createEvent, getEventAccess, type OrganizerIdentity, publishEvent } from "@/lib/events/service";
import { addInvitee, joinEvent, listInvitees } from "@/lib/participants/service";
import { createUser, resetDb } from "./helpers/db";

const SECRET = "s".repeat(40);
const NOW = new Date("2026-11-30T00:00:00Z");
const AFTER = new Date("2026-12-11T11:00:00Z");
const req = (auth?: string) => new Request("http://x/api/cron/daily", { headers: auth ? { authorization: auth } : {} });

let owner: OrganizerIdentity;
beforeEach(async () => {
  await resetDb();
  const u = await createUser({ email: "owner@example.com", emailVerified: true });
  owner = { id: u.id, email: u.email, emailVerified: true };
});
afterAll(closeDb);

describe("isCronAuthorized", () => {
  it("accepts only the exact bearer secret", () => {
    expect(isCronAuthorized(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(isCronAuthorized(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(isCronAuthorized(SECRET, SECRET)).toBe(false);
    expect(isCronAuthorized(null, SECRET)).toBe(false);
    expect(isCronAuthorized("Bearer ", SECRET)).toBe(false);
  });
  it("refuses everything while no secret is set", () => {
    expect(isCronAuthorized("Bearer undefined", undefined)).toBe(false);
    expect(isCronAuthorized("Bearer ", "")).toBe(false);
    expect(isCronAuthorized("Bearer short", "short")).toBe(false); // too short to be a real secret
    expect(isCronAuthorized(null, undefined)).toBe(false);
  });
});

describe("handleDailyCron", () => {
  async function dueEvent() {
    const r = await createEvent(
      owner,
      {
        name: "Cron Exchange", mode: "wishlist", budget: "500", currency: "PHP", timezone: "Asia/Manila",
        joiningOpensAt: "2026-12-01T09:00", joiningClosesAt: "2026-12-10T18:00",
        drawAt: "2026-12-11T18:00", exchangeAt: "2026-12-25T17:00",
      },
      NOW,
    );
    if (!r.ok) throw new Error("fixture");
    await publishEvent(owner, r.eventId, NOW);
    for (let i = 0; i < 4; i++) {
      const a = await addInvitee(owner, r.eventId, { displayName: `P${i}`, email: "" });
      if (!a.ok) throw new Error("fixture");
      const row = (await listInvitees((await getEventAccess(owner, r.eventId))!)).find((p) => p.id === a.id)!;
      await joinEvent(row.token, { nickname: `n${i}`, pin: "1234", pinConfirm: "1234" }, "en", new Date("2026-12-05T00:00:00Z"));
    }
    return r.eventId;
  }

  it("refuses without the right secret and does nothing", async () => {
    const id = await dueEvent();
    for (const r of [req(), req("Bearer wrong"), req(`Bearer ${SECRET}`)]) {
      const res = await handleDailyCron(r, r.headers.get("authorization") === `Bearer ${SECRET}` ? undefined : SECRET, AFTER);
      expect(res.status).toBe(401);
    }
    expect(await db.select().from(assignments).where(eq(assignments.eventId, id))).toHaveLength(0);
  });

  it("draws due events and prunes old counters, returning counts only", async () => {
    const id = await dueEvent();
    await db.insert(actionLimits).values({ key: "old", windowStart: new Date("2026-12-01T00:00:00Z"), count: 1 });
    const res = await handleDailyCron(req(`Bearer ${SECRET}`), SECRET, AFTER);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ draws: { due: 1, drawn: 1, couldNotRun: 0 } });
    expect(await db.select().from(actionLimits).where(eq(actionLimits.key, "old"))).toHaveLength(0);
    expect(await db.select().from(assignments).where(eq(assignments.eventId, id))).toHaveLength(4);
    const again = await handleDailyCron(req(`Bearer ${SECRET}`), SECRET, AFTER);
    expect((await again.json()).draws).toEqual({ due: 0, drawn: 0, couldNotRun: 0 });
  });
});
