import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { assignments } from "@/db/schema";
import { dropOut } from "@/lib/draw/service";
import type { OrganizerIdentity } from "@/lib/events/service";
import { getMyPick, getMySanta, isSantaRevealed } from "@/lib/reveal/service";
import { createUser, resetDb } from "../helpers/db";
import { setupExchange } from "../helpers/exchange";

const REVEAL_FORM = { revealEnabled: "on", revealAt: "2026-12-26T09:00" }; // 01:00Z
const BEFORE = new Date("2026-12-26T00:00:00Z");
const AFTER = new Date("2026-12-26T02:00:00Z");

let owner: OrganizerIdentity;
let devices: Map<string, string>;
const device = async (id: string) => devices.get(id);

beforeEach(async () => {
  await resetDb();
  const u = await createUser();
  owner = { id: u.id, email: u.email, emailVerified: true };
  devices = new Map();
});
afterAll(closeDb);

/** Who each person's Santa really is, read straight from the pairs. */
async function santaOf(personId: string) {
  const rows = await db.select().from(assignments);
  return rows.find((r) => r.receiverId === personId)!.giverId;
}

describe("isSantaRevealed", () => {
  const event = (o: object) => ({ revealEnabled: true, revealAt: new Date("2026-12-26T01:00:00Z"), drawnAt: new Date(), ...o });
  it("needs reveal on, a reveal time that has passed, and a draw", () => {
    expect(isSantaRevealed(event({}), AFTER)).toBe(true);
    expect(isSantaRevealed(event({}), BEFORE)).toBe(false);
    expect(isSantaRevealed(event({ revealEnabled: false }), AFTER)).toBe(false);
    expect(isSantaRevealed(event({ revealAt: null }), AFTER)).toBe(false);
    expect(isSantaRevealed(event({ drawnAt: null }), AFTER)).toBe(false);
  });
});

describe("getMySanta", () => {
  it("shows a person who gave them, only after the reveal time", async () => {
    const { people } = await setupExchange(owner, devices, 4, { overrides: REVEAL_FORM });
    const me = people[0];
    expect(await getMySanta(me.token, device, BEFORE)).toEqual({ ok: false, error: "notRevealed" });
    const r = await getMySanta(me.token, device, AFTER);
    expect(r.ok).toBe(true);
    const santaId = await santaOf(me.id);
    expect(r.ok && r.santa.name).toBe(people.find((p) => p.id === santaId)!.name);
  });

  it("is never available when reveal is off", async () => {
    const { people } = await setupExchange(owner, devices, 3);
    expect(await getMySanta(people[0].token, device, AFTER)).toEqual({ ok: false, error: "notRevealed" });
  });

  it("needs the link and a signed-in device", async () => {
    const { people } = await setupExchange(owner, devices, 3, { overrides: REVEAL_FORM });
    expect(await getMySanta(people[0].token, async () => undefined, AFTER)).toEqual({ ok: false, error: "notSignedIn" });
    expect(await getMySanta(people[0].token, async () => devices.get(people[1].id), AFTER)).toEqual({
      ok: false,
      error: "notSignedIn",
    });
    expect(await getMySanta("not-a-token", device, AFTER)).toEqual({ ok: false, error: "notSignedIn" });
  });

  it("follows a dropout repair to the current giver", async () => {
    const { eventId, people } = await setupExchange(owner, devices, 5, { overrides: REVEAL_FORM });
    const leaver = people[2];
    await dropOut(owner, eventId, leaver.id, new Date("2026-12-12T00:00:00Z"));
    for (const p of people.filter((x) => x.id !== leaver.id)) {
      const r = await getMySanta(p.token, device, AFTER);
      expect(r.ok).toBe(true);
      const santaId = await santaOf(p.id);
      const santa = people.find((x) => x.id === santaId)!;
      expect(r.ok && r.santa.name).toBe(santa.name);
      expect(r.ok && r.santa.name).not.toBe(leaver.name);
    }
  });

  it("does not change what a giver can see about their own pick", async () => {
    const { people } = await setupExchange(owner, devices, 3, { overrides: REVEAL_FORM });
    const pick = await getMyPick(people[0].token, device, AFTER);
    expect(pick.ok).toBe(true);
  });
});
