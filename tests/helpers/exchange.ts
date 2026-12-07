import { runDraw } from "@/lib/draw/service";
import type { RawSettings } from "@/lib/events/rules";
import { createEvent, getEventAccess, type OrganizerIdentity, publishEvent } from "@/lib/events/service";
import { addInvitee, joinEvent, listInvitees } from "@/lib/participants/service";

/** A fixed timeline (event time zone Asia/Manila, UTC+8) shared by the step 8 tests. */
export const NOW = new Date("2026-11-30T00:00:00Z");
export const JOINING = new Date("2026-12-05T00:00:00Z");
export const DRAW_TIME = new Date("2026-12-11T10:00:00Z");

export const form = (overrides: RawSettings = {}): RawSettings => ({
  name: "Office Exchange",
  mode: "wishlist",
  budget: "500",
  currency: "PHP",
  timezone: "Asia/Manila",
  joiningOpensAt: "2026-12-01T09:00",
  joiningClosesAt: "2026-12-10T18:00",
  drawAt: "2026-12-11T18:00",
  exchangeAt: "2026-12-25T17:00",
  ...overrides,
});

export type Person = { id: string; name: string; email: string; token: string };

/**
 * A published event with `count` joined, signed-in people who each have an
 * email (p0@example.com, ...). Drawn at DRAW_TIME unless `draw` is false.
 */
export async function setupExchange(
  owner: OrganizerIdentity,
  devices: Map<string, string>,
  count: number,
  opts: { overrides?: RawSettings; draw?: boolean; emails?: boolean } = {},
) {
  const r = await createEvent(owner, form(opts.overrides), NOW);
  if (!r.ok) throw new Error("fixture");
  await publishEvent(owner, r.eventId, NOW);
  const people: Person[] = [];
  for (let i = 0; i < count; i++) {
    const email = opts.emails === false ? "" : `p${i}@example.com`;
    const added = await addInvitee(owner, r.eventId, { displayName: `Person ${i}`, email });
    if (!added.ok) throw new Error("fixture");
    const row = (await listInvitees((await getEventAccess(owner, r.eventId))!)).find((p) => p.id === added.id)!;
    const j = await joinEvent(row.token, { nickname: `nick${i}`, pin: "1234", pinConfirm: "1234" }, "en", JOINING);
    if (!j.ok) throw new Error("fixture");
    devices.set(row.id, j.deviceToken);
    people.push({ id: row.id, name: `Person ${i}`, email, token: row.token });
  }
  if (opts.draw !== false && !(await runDraw(r.eventId, DRAW_TIME)).ok) throw new Error("fixture");
  return { eventId: r.eventId, people };
}
