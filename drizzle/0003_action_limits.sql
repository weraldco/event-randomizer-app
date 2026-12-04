CREATE TABLE "action_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "action_limits_count_positive" CHECK ("action_limits"."count" > 0)
);
--> statement-breakpoint
CREATE INDEX "action_limits_window_start_index" ON "action_limits" USING btree ("window_start");