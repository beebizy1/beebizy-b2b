CREATE TABLE "competition_automations" (
	"program_id" text PRIMARY KEY NOT NULL,
	"document" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"approved_revision" integer,
	"approved_program_revision" integer,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"queued_at" timestamp with time zone,
	"lease_token" text,
	"lease_until" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"last_error" text,
	"last_result" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "competition_messages" ADD COLUMN "automation_revision" integer;--> statement-breakpoint
ALTER TABLE "competition_messages" ADD COLUMN "automation_program_revision" integer;--> statement-breakpoint
ALTER TABLE "competition_messages" ADD COLUMN "attempt_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_messages" ADD COLUMN "first_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "competition_automations" ADD CONSTRAINT "competition_automations_program_id_competition_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."competition_programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competition_automation_due_idx" ON "competition_automations" USING btree ("enabled","last_run_at");