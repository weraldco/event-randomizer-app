import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";

const tz = { withTimezone: true } as const;
const createdAt = () => timestamp(tz).notNull().defaultNow();
const updatedAt = () =>
  timestamp(tz)
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const eventMode = pgEnum("event_mode", ["wishlist", "surprise"]);

/**
 * Stored lifecycle status. Time-based phases ("joining open", "joining closed",
 * "revealed") are derived from the event's timestamps, not stored.
 */
export const eventStatus = pgEnum("event_status", ["draft", "published", "drawn", "completed"]);

export const organizerRole = pgEnum("organizer_role", ["owner", "co_organizer"]);

export const messageSender = pgEnum("message_sender", ["giver", "receiver"]);

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export const events = pgTable(
  "events",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    description: text(),
    mode: eventMode().notNull().default("wishlist"),
    /** Budget per gift in minor units (centavos for PHP). */
    budgetMinor: integer().notNull(),
    currency: char({ length: 3 }).notNull().default("PHP"),
    /** IANA time zone used to display the event's dates, e.g. "Asia/Manila". */
    timezone: text().notNull().default("Asia/Manila"),
    joiningOpensAt: timestamp(tz).notNull(),
    joiningClosesAt: timestamp(tz).notNull(),
    drawAt: timestamp(tz).notNull(),
    exchangeAt: timestamp(tz),
    revealEnabled: boolean().notNull().default(false),
    revealAt: timestamp(tz),
    status: eventStatus().notNull().default("draft"),
    drawnAt: timestamp(tz),
    // Ownership lives only in event_organizers (role = 'owner'), created in the
    // same transaction as the event, so there is a single source of truth.
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.status, t.drawAt),
    check("events_currency_format", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("events_name_length", sql`char_length(${t.name}) between 1 and 120`),
    check("events_description_length", sql`${t.description} is null or char_length(${t.description}) <= 1000`),
    check("events_budget_non_negative", sql`${t.budgetMinor} >= 0`),
    check("events_joining_window", sql`${t.joiningOpensAt} < ${t.joiningClosesAt}`),
    // Approved rule: at least 1 hour between joining closing and the draw.
    check("events_draw_gap", sql`${t.drawAt} >= ${t.joiningClosesAt} + interval '1 hour'`),
    check("events_exchange_after_draw", sql`${t.exchangeAt} is null or ${t.exchangeAt} >= ${t.drawAt}`),
    check(
      "events_reveal_consistent",
      sql`${t.revealEnabled} = false or (${t.revealAt} is not null and ${t.revealAt} >= ${t.drawAt})`,
    ),
    check("events_drawn_consistent", sql`(${t.status} in ('drawn', 'completed')) = (${t.drawnAt} is not null)`),
  ],
);

/**
 * Owner and co-organizers. A co-organizer is added by email; `userId` is filled
 * in when they first sign in with that email.
 */
export const eventOrganizers = pgTable(
  "event_organizers",
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid()
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    email: text().notNull(),
    userId: text().references(() => user.id, { onDelete: "cascade" }),
    role: organizerRole().notNull(),
    invitedAt: createdAt(),
    acceptedAt: timestamp(tz),
  },
  (t) => [
    uniqueIndex().on(t.eventId, t.email),
    uniqueIndex().on(t.eventId, t.userId),
    uniqueIndex("event_organizers_one_owner").on(t.eventId).where(sql`${t.role} = 'owner'`),
    index().on(t.userId),
    index().on(t.email),
    check("event_organizers_email_lowercase", sql`${t.email} = lower(${t.email})`),
  ],
);

// ---------------------------------------------------------------------------
// Participants (an invitation becomes a participant once they join)
// ---------------------------------------------------------------------------

export const participants = pgTable(
  "participants",
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid()
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** Name the organizer typed when inviting. Only organizers see it. */
    displayName: text().notNull(),
    /** Optional; only needed for emailed invites and reminders. */
    email: text(),
    /**
     * SHA-256 of the personal invite token. The token itself is derived from a
     * server secret, the participant id and `inviteTokenVersion`, so it is never
     * stored; bumping the version makes a new link and kills the old one.
     */
    inviteTokenHash: text().notNull().unique(),
    inviteTokenVersion: integer().notNull().default(1),
    nickname: text(),
    /** Normalized nickname (trimmed, lowercased) for per-event uniqueness. */
    nicknameKey: text(),
    /** Null before joining, and after an organizer resets the PIN (next visitor sets a new one). */
    pinHash: text(),
    pinFailedAttempts: integer().notNull().default(0),
    pinLockedUntil: timestamp(tz),
    locale: text().notNull().default("en"),
    invitedAt: createdAt(),
    joinedAt: timestamp(tz),
    /** Set when someone drops out; the row is kept for history. */
    removedAt: timestamp(tz),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.eventId),
    // Target for composite foreign keys, so pairings can never cross events.
    unique("participants_event_id_id").on(t.eventId, t.id),
    uniqueIndex("participants_event_nickname").on(t.eventId, t.nicknameKey),
    check("participants_display_name_length", sql`char_length(${t.displayName}) between 1 and 80`),
    check("participants_email_lowercase", sql`${t.email} is null or ${t.email} = lower(${t.email})`),
    check(
      "participants_joined_complete",
      sql`${t.joinedAt} is null or (${t.nickname} is not null and ${t.nicknameKey} is not null)`,
    ),
    check(
      "participants_nickname_length",
      sql`${t.nickname} is null or char_length(${t.nickname}) between 1 and 40`,
    ),
    check("participants_pin_attempts_non_negative", sql`${t.pinFailedAttempts} >= 0`),
    check("participants_pin_only_after_join", sql`${t.pinHash} is null or ${t.joinedAt} is not null`),
    check("participants_invite_version_positive", sql`${t.inviteTokenVersion} >= 1`),
    check("participants_locale", sql`${t.locale} in ('en', 'fil')`),
  ],
);

/** A device that has proven the PIN (or first joined) for a participant. */
export const participantSessions = pgTable(
  "participant_sessions",
  {
    id: uuid().primaryKey().defaultRandom(),
    participantId: uuid()
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    /** SHA-256 of the device cookie token. */
    tokenHash: text().notNull().unique(),
    createdAt: createdAt(),
    lastSeenAt: timestamp(tz).notNull().defaultNow(),
    expiresAt: timestamp(tz).notNull(),
  },
  (t) => [index().on(t.participantId)],
);

// ---------------------------------------------------------------------------
// Wishlist mode / Surprise mode content
// ---------------------------------------------------------------------------

export const wishlistItems = pgTable(
  "wishlist_items",
  {
    id: uuid().primaryKey().defaultRandom(),
    participantId: uuid()
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    title: text().notNull(),
    url: text(),
    priceMinMinor: integer(),
    priceMaxMinor: integer(),
    willingToCoverExcess: boolean().notNull().default(false),
    position: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.participantId, t.position),
    check("wishlist_items_title_length", sql`char_length(${t.title}) between 1 and 200`),
    check("wishlist_items_url_length", sql`${t.url} is null or char_length(${t.url}) <= 2048`),
    check("wishlist_items_price_min", sql`${t.priceMinMinor} is null or ${t.priceMinMinor} >= 0`),
    check(
      "wishlist_items_price_range",
      sql`${t.priceMaxMinor} is null or ${t.priceMinMinor} is null or ${t.priceMaxMinor} >= ${t.priceMinMinor}`,
    ),
  ],
);

export const surpriseHints = pgTable(
  "surprise_hints",
  {
    id: uuid().primaryKey().defaultRandom(),
    participantId: uuid()
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    text: text().notNull(),
    position: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.participantId, t.position),
    check("surprise_hints_text_length", sql`char_length(${t.text}) between 1 and 200`),
  ],
);

// ---------------------------------------------------------------------------
// Draw: exclusions and assignments
// ---------------------------------------------------------------------------

/** A pair who must not draw each other (in either direction). Stored with a < b. */
export const exclusions = pgTable(
  "exclusions",
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid().notNull(),
    participantAId: uuid().notNull(),
    participantBId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex().on(t.eventId, t.participantAId, t.participantBId),
    check("exclusions_ordered_pair", sql`${t.participantAId} < ${t.participantBId}`),
    foreignKey({ columns: [t.eventId], foreignColumns: [events.id] }).onDelete("cascade"),
    foreignKey({
      name: "exclusions_a_fk",
      columns: [t.eventId, t.participantAId],
      foreignColumns: [participants.eventId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "exclusions_b_fk",
      columns: [t.eventId, t.participantBId],
      foreignColumns: [participants.eventId, participants.id],
    }).onDelete("cascade"),
  ],
);

/** Who gives to whom. Visible only to the giver. */
export const assignments = pgTable(
  "assignments",
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid().notNull(),
    giverId: uuid().notNull(),
    receiverId: uuid().notNull(),
    createdAt: createdAt(),
    /** Set when a dropout repair changed this giver's receiver. */
    reassignedAt: timestamp(tz),
    /** Set when the giver dismissed the "your giftee changed" note. */
    reassignmentAckedAt: timestamp(tz),
  },
  (t) => [
    index().on(t.eventId),
    unique("assignments_giver").on(t.giverId),
    unique("assignments_receiver").on(t.receiverId),
    check("assignments_not_self", sql`${t.giverId} <> ${t.receiverId}`),
    foreignKey({ columns: [t.eventId], foreignColumns: [events.id] }).onDelete("cascade"),
    foreignKey({
      name: "assignments_giver_fk",
      columns: [t.eventId, t.giverId],
      foreignColumns: [participants.eventId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "assignments_receiver_fk",
      columns: [t.eventId, t.receiverId],
      foreignColumns: [participants.eventId, participants.id],
    }).onDelete("cascade"),
  ],
);

// ---------------------------------------------------------------------------
// Anonymous Q&A between a giver and their giftee
// ---------------------------------------------------------------------------

export const messages = pgTable(
  "messages",
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid().notNull(),
    giverId: uuid().notNull(),
    receiverId: uuid().notNull(),
    sender: messageSender().notNull(),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.giverId, t.receiverId, t.createdAt),
    check("messages_body_length", sql`char_length(${t.body}) between 1 and 1000`),
    check("messages_not_self", sql`${t.giverId} <> ${t.receiverId}`),
    foreignKey({ columns: [t.eventId], foreignColumns: [events.id] }).onDelete("cascade"),
    foreignKey({
      name: "messages_giver_fk",
      columns: [t.eventId, t.giverId],
      foreignColumns: [participants.eventId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "messages_receiver_fk",
      columns: [t.eventId, t.receiverId],
      foreignColumns: [participants.eventId, participants.id],
    }).onDelete("cascade"),
  ],
);

// ---------------------------------------------------------------------------
// Abuse limits: one fixed-window counter per key (e.g. "invite-email:<userId>").
// Not tied to events, so deleting an event doesn't reset anyone's limit.
// ---------------------------------------------------------------------------

export const actionLimits = pgTable(
  "action_limits",
  {
    key: text().primaryKey(),
    windowStart: timestamp(tz).notNull(),
    count: integer().notNull(),
  },
  (t) => [check("action_limits_count_positive", sql`${t.count} > 0`), index().on(t.windowStart)],
);

// ---------------------------------------------------------------------------
// Reminders: one row per email sent, so nothing goes out twice
// ---------------------------------------------------------------------------

export const notificationLog = pgTable(
  "notification_log",
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid()
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** e.g. "joining-closing:<participantId>" — unique so a reminder is sent once. */
    dedupeKey: text().notNull().unique(),
    kind: text().notNull(),
    participantId: uuid().references(() => participants.id, { onDelete: "cascade" }),
    userId: text().references(() => user.id, { onDelete: "cascade" }),
    sentAt: createdAt(),
  },
  (t) => [index().on(t.eventId)],
);
