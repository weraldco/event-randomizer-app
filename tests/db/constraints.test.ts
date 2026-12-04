import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { assignments, eventOrganizers, exclusions } from "@/db/schema";
import {
  createEvent,
  createParticipant,
  eventTimes,
  expectConstraintViolation,
  resetDb,
} from "../helpers/db";

const MINUTE = 60 * 1000;

beforeEach(resetDb);
afterAll(closeDb);

describe("events", () => {
  it("requires at least 1 hour between joining closing and the draw", async () => {
    const { joiningOpensAt, joiningClosesAt } = eventTimes();

    await expectConstraintViolation(
      createEvent({ joiningOpensAt, joiningClosesAt, drawAt: new Date(joiningClosesAt.getTime() + 59 * MINUTE) }),
      "events_draw_gap",
    );
    await expect(
      createEvent({ joiningOpensAt, joiningClosesAt, drawAt: new Date(joiningClosesAt.getTime() + 60 * MINUTE) }),
    ).resolves.toBeDefined();
  });

  it("requires joining to open before it closes", async () => {
    const { joiningClosesAt, drawAt } = eventTimes();
    await expectConstraintViolation(
      createEvent({ joiningOpensAt: joiningClosesAt, joiningClosesAt, drawAt }),
      "events_joining_window",
    );
  });

  it("requires a reveal time on or after the draw when reveal is enabled", async () => {
    const { drawAt } = eventTimes();
    await expectConstraintViolation(createEvent({ revealEnabled: true }), "events_reveal_consistent");
    await expectConstraintViolation(
      createEvent({ revealEnabled: true, revealAt: new Date(drawAt.getTime() - MINUTE) }),
      "events_reveal_consistent",
    );
    await expect(createEvent({ revealEnabled: true, revealAt: drawAt })).resolves.toBeDefined();
  });

  it("keeps drawn status and drawnAt in sync", async () => {
    await expectConstraintViolation(createEvent({ status: "drawn" }), "events_drawn_consistent");
  });

  it("accepts only 3-letter uppercase currency codes", async () => {
    await expectConstraintViolation(createEvent({ currency: "php" }), "events_currency_format");
    await expect(createEvent({ currency: "USD" })).resolves.toBeDefined();
  });
});

describe("event organizers", () => {
  it("allows only one owner per event", async () => {
    const event = await createEvent();
    await db.insert(eventOrganizers).values({ eventId: event.id, email: "a@example.com", role: "owner" });
    await expectConstraintViolation(
      db.insert(eventOrganizers).values({ eventId: event.id, email: "b@example.com", role: "owner" }),
      "event_organizers_one_owner",
    );
    await expect(
      db.insert(eventOrganizers).values({ eventId: event.id, email: "c@example.com", role: "co_organizer" }),
    ).resolves.toBeDefined();
  });
});

describe("participants", () => {
  it("keeps nicknames unique within an event but not across events", async () => {
    const eventA = await createEvent();
    const eventB = await createEvent();
    await createParticipant(eventA.id, { nickname: "Santa", nicknameKey: "santa" });
    await expectConstraintViolation(
      createParticipant(eventA.id, { nickname: "SANTA", nicknameKey: "santa" }),
      "participants_event_nickname",
    );
    await expect(createParticipant(eventB.id, { nickname: "Santa", nicknameKey: "santa" })).resolves.toBeDefined();
  });

  it("cannot be marked joined without a nickname", async () => {
    const event = await createEvent();
    await expectConstraintViolation(
      createParticipant(event.id, { joinedAt: new Date(), pinHash: "x" }),
      "participants_joined_complete",
    );
  });

  it("allows a joined person without a PIN (after a reset) but not a PIN before joining", async () => {
    const event = await createEvent();
    await expect(
      createParticipant(event.id, { joinedAt: new Date(), nickname: "Elf", nicknameKey: "elf" }),
    ).resolves.toBeDefined();
    await expectConstraintViolation(createParticipant(event.id, { pinHash: "x" }), "participants_pin_only_after_join");
  });
});

describe("assignments and exclusions", () => {
  it("never lets someone be assigned to themselves", async () => {
    const event = await createEvent();
    const p = await createParticipant(event.id);
    await expectConstraintViolation(
      db.insert(assignments).values({ eventId: event.id, giverId: p.id, receiverId: p.id }),
      "assignments_not_self",
    );
  });

  it("never pairs people from different events", async () => {
    const eventA = await createEvent();
    const eventB = await createEvent();
    const giver = await createParticipant(eventA.id);
    const outsider = await createParticipant(eventB.id);
    await expectConstraintViolation(
      db.insert(assignments).values({ eventId: eventA.id, giverId: giver.id, receiverId: outsider.id }),
      "assignments_receiver_fk",
    );
  });

  it("gives each person at most one giftee and one giver", async () => {
    const event = await createEvent();
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => createParticipant(event.id)));
    await db.insert(assignments).values({ eventId: event.id, giverId: a.id, receiverId: b.id });
    await expectConstraintViolation(
      db.insert(assignments).values({ eventId: event.id, giverId: a.id, receiverId: c.id }),
      "assignments_giver",
    );
    await expectConstraintViolation(
      db.insert(assignments).values({ eventId: event.id, giverId: c.id, receiverId: b.id }),
      "assignments_receiver",
    );
  });

  it("stores exclusion pairs in one canonical order", async () => {
    const event = await createEvent();
    const [x, y] = await Promise.all([1, 2].map(() => createParticipant(event.id)));
    const [lo, hi] = [x.id, y.id].sort();
    await expectConstraintViolation(
      db.insert(exclusions).values({ eventId: event.id, participantAId: hi, participantBId: lo }),
      "exclusions_ordered_pair",
    );
    await expect(
      db.insert(exclusions).values({ eventId: event.id, participantAId: lo, participantBId: hi }),
    ).resolves.toBeDefined();
  });
});
