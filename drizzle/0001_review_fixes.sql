CREATE TABLE "rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_owner_id_user_id_fk";
--> statement-breakpoint
DROP INDEX "events_owner_id_index";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "owner_id";--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_currency_format" CHECK ("events"."currency" ~ '^[A-Z]{3}$');