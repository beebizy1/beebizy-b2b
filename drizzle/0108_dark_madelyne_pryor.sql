CREATE TABLE "attendee_agenda_access" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"event_id" text NOT NULL,
	"registration_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"feed_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"oauth_nonce_hash" text,
	"oauth_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendee_agenda_access_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "attendee_agenda_access_feed_hash_unique" UNIQUE("feed_hash")
);
--> statement-breakpoint
CREATE TABLE "attendee_agenda_requests" (
	"key" text PRIMARY KEY NOT NULL,
	"window_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendee_calendar_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"event_id" text NOT NULL,
	"registration_id" text NOT NULL,
	"google_email" text NOT NULL,
	"refresh_token_ciphertext" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"wanted_revision" integer DEFAULT 1 NOT NULL,
	"synced_revision" integer DEFAULT 0 NOT NULL,
	"lease_token" text,
	"lease_until" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendee_calendar_connections_registration_id_unique" UNIQUE("registration_id")
);
--> statement-breakpoint
CREATE TABLE "attendee_calendar_events" (
	"connection_id" text NOT NULL,
	"session_id" text NOT NULL,
	"generation" integer DEFAULT 0 NOT NULL,
	"google_id" text NOT NULL,
	"payload_hash" text,
	"active" boolean DEFAULT false NOT NULL,
	CONSTRAINT "attendee_calendar_events_connection_id_session_id_pk" PRIMARY KEY("connection_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "conference_announcement_recipients" (
	"announcement_id" text NOT NULL,
	"registration_id" text NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "conference_announcement_recipients_announcement_id_registration_id_pk" PRIMARY KEY("announcement_id","registration_id")
);
--> statement-breakpoint
CREATE TABLE "conference_announcements" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"session_id" text,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conference_content" (
	"event_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"document" jsonb NOT NULL,
	"setup_draft" jsonb,
	"published_document" jsonb,
	"revision" integer DEFAULT 1 NOT NULL,
	"published_revision" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conference_invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"registration_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"to" text NOT NULL,
	"subject" text NOT NULL,
	"body_ciphertext" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conference_invitation_status_check" CHECK ("conference_invitations"."status" in ('draft','sending','sent','failed'))
);
--> statement-breakpoint
CREATE TABLE "conference_ratings" (
	"registration_id" text NOT NULL,
	"session_id" text NOT NULL,
	"draft" jsonb NOT NULL,
	"draft_revision" bigint NOT NULL,
	"published" jsonb,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "conference_ratings_registration_id_session_id_pk" PRIMARY KEY("registration_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "event_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"event_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"speaker" text DEFAULT '' NOT NULL,
	"room" text DEFAULT '' NOT NULL,
	"track" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"capacity" integer,
	"status" text DEFAULT 'draft' NOT NULL,
	"stream_url" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_sessions_dates_check" CHECK ("event_sessions"."ends_at" > "event_sessions"."starts_at"),
	CONSTRAINT "event_sessions_capacity_check" CHECK ("event_sessions"."capacity" is null or "event_sessions"."capacity" between 1 and 100000),
	CONSTRAINT "event_sessions_status_check" CHECK ("event_sessions"."status" in ('draft','published','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "session_rsvps" (
	"registration_id" text NOT NULL,
	"session_id" text NOT NULL,
	"selected" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_rsvps_registration_id_session_id_pk" PRIMARY KEY("registration_id","session_id")
);
--> statement-breakpoint
ALTER TABLE "attendee_agenda_access" ADD CONSTRAINT "attendee_agenda_access_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendee_agenda_access" ADD CONSTRAINT "attendee_agenda_access_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendee_agenda_access" ADD CONSTRAINT "attendee_agenda_access_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendee_calendar_connections" ADD CONSTRAINT "attendee_calendar_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendee_calendar_connections" ADD CONSTRAINT "attendee_calendar_connections_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendee_calendar_connections" ADD CONSTRAINT "attendee_calendar_connections_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendee_calendar_events" ADD CONSTRAINT "attendee_calendar_events_connection_id_attendee_calendar_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."attendee_calendar_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendee_calendar_events" ADD CONSTRAINT "attendee_calendar_events_session_id_event_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."event_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_announcement_recipients" ADD CONSTRAINT "conference_announcement_recipients_announcement_id_conference_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."conference_announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_announcement_recipients" ADD CONSTRAINT "conference_announcement_recipients_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_announcements" ADD CONSTRAINT "conference_announcements_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_announcements" ADD CONSTRAINT "conference_announcements_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_announcements" ADD CONSTRAINT "conference_announcements_session_id_event_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."event_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_content" ADD CONSTRAINT "conference_content_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_content" ADD CONSTRAINT "conference_content_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_invitations" ADD CONSTRAINT "conference_invitations_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_invitations" ADD CONSTRAINT "conference_invitations_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_invitations" ADD CONSTRAINT "conference_invitations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_ratings" ADD CONSTRAINT "conference_ratings_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_ratings" ADD CONSTRAINT "conference_ratings_session_id_event_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."event_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_sessions" ADD CONSTRAINT "event_sessions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_sessions" ADD CONSTRAINT "event_sessions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_rsvps" ADD CONSTRAINT "session_rsvps_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_rsvps" ADD CONSTRAINT "session_rsvps_session_id_event_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."event_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendee_agenda_registration_idx" ON "attendee_agenda_access" USING btree ("registration_id");--> statement-breakpoint
CREATE INDEX "attendee_calendar_dirty_idx" ON "attendee_calendar_connections" USING btree ("enabled","event_id","wanted_revision");--> statement-breakpoint
CREATE UNIQUE INDEX "attendee_calendar_google_id_idx" ON "attendee_calendar_events" USING btree ("connection_id","google_id");--> statement-breakpoint
CREATE INDEX "conference_announcement_unread_idx" ON "conference_announcement_recipients" USING btree ("registration_id","read_at");--> statement-breakpoint
CREATE INDEX "conference_announcements_event_idx" ON "conference_announcements" USING btree ("event_id","published_at");--> statement-breakpoint
CREATE UNIQUE INDEX "conference_invitation_registration_idx" ON "conference_invitations" USING btree ("event_id","registration_id");--> statement-breakpoint
CREATE INDEX "conference_ratings_session_idx" ON "conference_ratings" USING btree ("session_id","submitted_at");--> statement-breakpoint
CREATE INDEX "event_sessions_agenda_idx" ON "event_sessions" USING btree ("event_id","status","starts_at");--> statement-breakpoint
CREATE INDEX "session_rsvps_capacity_idx" ON "session_rsvps" USING btree ("session_id","selected");