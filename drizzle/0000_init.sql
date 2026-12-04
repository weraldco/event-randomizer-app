CREATE TYPE "public"."event_mode" AS ENUM('wishlist', 'surprise');--> statement-breakpoint
CREATE TYPE "public"."event_status" AS ENUM('draft', 'published', 'drawn', 'completed');--> statement-breakpoint
CREATE TYPE "public"."message_sender" AS ENUM('giver', 'receiver');--> statement-breakpoint
CREATE TYPE "public"."organizer_role" AS ENUM('owner', 'co_organizer');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"giver_id" uuid NOT NULL,
	"receiver_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reassigned_at" timestamp with time zone,
	CONSTRAINT "assignments_giver" UNIQUE("giver_id"),
	CONSTRAINT "assignments_receiver" UNIQUE("receiver_id"),
	CONSTRAINT "assignments_not_self" CHECK ("assignments"."giver_id" <> "assignments"."receiver_id")
);
--> statement-breakpoint
CREATE TABLE "event_organizers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"email" text NOT NULL,
	"user_id" text,
	"role" "organizer_role" NOT NULL,
	"invited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	CONSTRAINT "event_organizers_email_lowercase" CHECK ("event_organizers"."email" = lower("event_organizers"."email"))
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"mode" "event_mode" DEFAULT 'wishlist' NOT NULL,
	"budget_minor" integer NOT NULL,
	"currency" char(3) DEFAULT 'PHP' NOT NULL,
	"timezone" text DEFAULT 'Asia/Manila' NOT NULL,
	"joining_opens_at" timestamp with time zone NOT NULL,
	"joining_closes_at" timestamp with time zone NOT NULL,
	"draw_at" timestamp with time zone NOT NULL,
	"exchange_at" timestamp with time zone,
	"reveal_enabled" boolean DEFAULT false NOT NULL,
	"reveal_at" timestamp with time zone,
	"status" "event_status" DEFAULT 'draft' NOT NULL,
	"drawn_at" timestamp with time zone,
	"owner_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_name_length" CHECK (char_length("events"."name") between 1 and 120),
	CONSTRAINT "events_budget_non_negative" CHECK ("events"."budget_minor" >= 0),
	CONSTRAINT "events_joining_window" CHECK ("events"."joining_opens_at" < "events"."joining_closes_at"),
	CONSTRAINT "events_draw_gap" CHECK ("events"."draw_at" >= "events"."joining_closes_at" + interval '1 hour'),
	CONSTRAINT "events_exchange_after_draw" CHECK ("events"."exchange_at" is null or "events"."exchange_at" >= "events"."draw_at"),
	CONSTRAINT "events_reveal_consistent" CHECK ("events"."reveal_enabled" = false or ("events"."reveal_at" is not null and "events"."reveal_at" >= "events"."draw_at")),
	CONSTRAINT "events_drawn_consistent" CHECK (("events"."status" in ('drawn', 'completed')) = ("events"."drawn_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "exclusions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"participant_a_id" uuid NOT NULL,
	"participant_b_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exclusions_ordered_pair" CHECK ("exclusions"."participant_a_id" < "exclusions"."participant_b_id")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"giver_id" uuid NOT NULL,
	"receiver_id" uuid NOT NULL,
	"sender" "message_sender" NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_body_length" CHECK (char_length("messages"."body") between 1 and 1000),
	CONSTRAINT "messages_not_self" CHECK ("messages"."giver_id" <> "messages"."receiver_id")
);
--> statement-breakpoint
CREATE TABLE "notification_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"dedupe_key" text NOT NULL,
	"kind" text NOT NULL,
	"participant_id" uuid,
	"user_id" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_log_dedupeKey_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "participant_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"participant_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "participant_sessions_tokenHash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"invite_token_hash" text NOT NULL,
	"nickname" text,
	"nickname_key" text,
	"pin_hash" text,
	"pin_failed_attempts" integer DEFAULT 0 NOT NULL,
	"pin_locked_until" timestamp with time zone,
	"locale" text DEFAULT 'en' NOT NULL,
	"invited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"joined_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "participants_inviteTokenHash_unique" UNIQUE("invite_token_hash"),
	CONSTRAINT "participants_event_id_id" UNIQUE("event_id","id"),
	CONSTRAINT "participants_display_name_length" CHECK (char_length("participants"."display_name") between 1 and 80),
	CONSTRAINT "participants_email_lowercase" CHECK ("participants"."email" is null or "participants"."email" = lower("participants"."email")),
	CONSTRAINT "participants_joined_complete" CHECK ("participants"."joined_at" is null or ("participants"."nickname" is not null and "participants"."nickname_key" is not null and "participants"."pin_hash" is not null)),
	CONSTRAINT "participants_nickname_length" CHECK ("participants"."nickname" is null or char_length("participants"."nickname") between 1 and 40),
	CONSTRAINT "participants_pin_attempts_non_negative" CHECK ("participants"."pin_failed_attempts" >= 0),
	CONSTRAINT "participants_locale" CHECK ("participants"."locale" in ('en', 'fil'))
);
--> statement-breakpoint
CREATE TABLE "surprise_hints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"participant_id" uuid NOT NULL,
	"text" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "surprise_hints_text_length" CHECK (char_length("surprise_hints"."text") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "wishlist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"participant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"price_min_minor" integer,
	"price_max_minor" integer,
	"willing_to_cover_excess" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wishlist_items_title_length" CHECK (char_length("wishlist_items"."title") between 1 and 200),
	CONSTRAINT "wishlist_items_url_length" CHECK ("wishlist_items"."url" is null or char_length("wishlist_items"."url") <= 2048),
	CONSTRAINT "wishlist_items_price_min" CHECK ("wishlist_items"."price_min_minor" is null or "wishlist_items"."price_min_minor" >= 0),
	CONSTRAINT "wishlist_items_price_range" CHECK ("wishlist_items"."price_max_minor" is null or "wishlist_items"."price_min_minor" is null or "wishlist_items"."price_max_minor" >= "wishlist_items"."price_min_minor")
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_giver_fk" FOREIGN KEY ("event_id","giver_id") REFERENCES "public"."participants"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_receiver_fk" FOREIGN KEY ("event_id","receiver_id") REFERENCES "public"."participants"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_organizers" ADD CONSTRAINT "event_organizers_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_organizers" ADD CONSTRAINT "event_organizers_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exclusions" ADD CONSTRAINT "exclusions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exclusions" ADD CONSTRAINT "exclusions_a_fk" FOREIGN KEY ("event_id","participant_a_id") REFERENCES "public"."participants"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exclusions" ADD CONSTRAINT "exclusions_b_fk" FOREIGN KEY ("event_id","participant_b_id") REFERENCES "public"."participants"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_giver_fk" FOREIGN KEY ("event_id","giver_id") REFERENCES "public"."participants"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_receiver_fk" FOREIGN KEY ("event_id","receiver_id") REFERENCES "public"."participants"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participant_sessions" ADD CONSTRAINT "participant_sessions_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "surprise_hints" ADD CONSTRAINT "surprise_hints_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wishlist_items" ADD CONSTRAINT "wishlist_items_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_id_index" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_user_id_index" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_index" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "assignments_event_id_index" ON "assignments" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_organizers_event_id_email_index" ON "event_organizers" USING btree ("event_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "event_organizers_event_id_user_id_index" ON "event_organizers" USING btree ("event_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_organizers_one_owner" ON "event_organizers" USING btree ("event_id") WHERE "event_organizers"."role" = 'owner';--> statement-breakpoint
CREATE INDEX "event_organizers_user_id_index" ON "event_organizers" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "event_organizers_email_index" ON "event_organizers" USING btree ("email");--> statement-breakpoint
CREATE INDEX "events_owner_id_index" ON "events" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "events_status_draw_at_index" ON "events" USING btree ("status","draw_at");--> statement-breakpoint
CREATE UNIQUE INDEX "exclusions_event_id_participant_a_id_participant_b_id_index" ON "exclusions" USING btree ("event_id","participant_a_id","participant_b_id");--> statement-breakpoint
CREATE INDEX "messages_giver_id_receiver_id_created_at_index" ON "messages" USING btree ("giver_id","receiver_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_log_event_id_index" ON "notification_log" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "participant_sessions_participant_id_index" ON "participant_sessions" USING btree ("participant_id");--> statement-breakpoint
CREATE INDEX "participants_event_id_index" ON "participants" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "participants_event_nickname" ON "participants" USING btree ("event_id","nickname_key");--> statement-breakpoint
CREATE INDEX "surprise_hints_participant_id_position_index" ON "surprise_hints" USING btree ("participant_id","position");--> statement-breakpoint
CREATE INDEX "wishlist_items_participant_id_position_index" ON "wishlist_items" USING btree ("participant_id","position");