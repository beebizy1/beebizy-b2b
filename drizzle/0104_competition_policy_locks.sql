ALTER TABLE "competition_programs" ADD COLUMN "questions_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_programs" ADD COLUMN "virtual_rubric_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_programs" ADD COLUMN "live_rubric_locked" boolean DEFAULT false NOT NULL;