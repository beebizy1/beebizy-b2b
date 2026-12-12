CREATE TABLE "conference_people" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"registration_id" text NOT NULL,
	"networking" boolean DEFAULT false NOT NULL,
	"speaker" boolean DEFAULT false NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"photo" text DEFAULT '' NOT NULL,
	"session_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "conference_people_registration_id_unique" UNIQUE("registration_id")
);
--> statement-breakpoint
CREATE TABLE "conference_posts" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"author" text NOT NULL,
	"recipient" text,
	"session_id" text,
	"parent" text,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conference_people" ADD CONSTRAINT "conference_people_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_people" ADD CONSTRAINT "conference_people_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_posts" ADD CONSTRAINT "conference_posts_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_posts" ADD CONSTRAINT "conference_posts_author_registrations_id_fk" FOREIGN KEY ("author") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_posts" ADD CONSTRAINT "conference_posts_recipient_registrations_id_fk" FOREIGN KEY ("recipient") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_posts" ADD CONSTRAINT "conference_posts_session_id_event_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."event_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conference_people_event_idx" ON "conference_people" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "conference_posts_event_time_idx" ON "conference_posts" USING btree ("event_id","created_at");