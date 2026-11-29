CREATE TABLE "competition_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"program_id" text NOT NULL,
	"email" text NOT NULL,
	"access_hash" text NOT NULL,
	"document" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"submitted_at" timestamp with time zone,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decision" text DEFAULT 'pending' NOT NULL,
	"feedback_released" boolean DEFAULT false NOT NULL,
	"award" jsonb NOT NULL,
	"survey" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "competition_judges" (
	"id" text PRIMARY KEY NOT NULL,
	"program_id" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"access_hash" text NOT NULL,
	"rounds" jsonb NOT NULL,
	"conflicts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"survey" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "competition_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"program_id" text NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "competition_programs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"public_token" text NOT NULL,
	"config" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competition_programs_public_token_unique" UNIQUE("public_token")
);
--> statement-breakpoint
CREATE TABLE "competition_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"program_id" text NOT NULL,
	"entry_id" text NOT NULL,
	"judge_id" text NOT NULL,
	"round" text NOT NULL,
	"rubric" jsonb NOT NULL,
	"document" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"submitted_at" timestamp with time zone,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "competition_entries" ADD CONSTRAINT "competition_entries_program_id_competition_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."competition_programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_judges" ADD CONSTRAINT "competition_judges_program_id_competition_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."competition_programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_messages" ADD CONSTRAINT "competition_messages_program_id_competition_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."competition_programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_programs" ADD CONSTRAINT "competition_programs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_reviews" ADD CONSTRAINT "competition_reviews_program_id_competition_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."competition_programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_reviews" ADD CONSTRAINT "competition_reviews_entry_id_competition_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."competition_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_reviews" ADD CONSTRAINT "competition_reviews_judge_id_competition_judges_id_fk" FOREIGN KEY ("judge_id") REFERENCES "public"."competition_judges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "competition_entry_email_idx" ON "competition_entries" USING btree ("program_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_judge_email_idx" ON "competition_judges" USING btree ("program_id","email");--> statement-breakpoint
CREATE INDEX "competition_program_workspace_idx" ON "competition_programs" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_review_assignment_idx" ON "competition_reviews" USING btree ("entry_id","judge_id","round");