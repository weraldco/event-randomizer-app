ALTER TABLE "participants" DROP CONSTRAINT "participants_joined_complete";--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "invite_token_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_pin_only_after_join" CHECK ("participants"."pin_hash" is null or "participants"."joined_at" is not null);--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_invite_version_positive" CHECK ("participants"."invite_token_version" >= 1);--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_joined_complete" CHECK ("participants"."joined_at" is null or ("participants"."nickname" is not null and "participants"."nickname_key" is not null));