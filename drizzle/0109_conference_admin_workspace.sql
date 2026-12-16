CREATE TABLE "conference_access_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"event_id" text NOT NULL,
	"kind" text NOT NULL,
	"requester_user_id" text,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"registration_id" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	CONSTRAINT "conference_access_kind_check" CHECK ("conference_access_requests"."kind" in ('attendee','staff') and (("conference_access_requests"."kind"='staff' and "conference_access_requests"."requester_user_id" is not null) or ("conference_access_requests"."kind"='attendee' and "conference_access_requests"."requester_user_id" is null))),
	CONSTRAINT "conference_access_status_check" CHECK ("conference_access_requests"."status" in ('pending','approved','declined'))
);
--> statement-breakpoint
CREATE TABLE "conference_admins" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"event_id" text NOT NULL,
	"user_id" text NOT NULL,
	"granted_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conference_import_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"event_id" text NOT NULL,
	"imported_by" text NOT NULL,
	"file_name" text NOT NULL,
	"content_hash" text NOT NULL,
	"status" text NOT NULL,
	"row_count" integer NOT NULL,
	"imported_count" integer DEFAULT 0 NOT NULL,
	"people_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"registration_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conference_import_status_check" CHECK ("conference_import_batches"."status" in ('completed','failed')),
	CONSTRAINT "conference_import_counts_check" CHECK ("conference_import_batches"."row_count" between 1 and 2000 and "conference_import_batches"."imported_count">=0 and "conference_import_batches"."skipped_count">=0 and "conference_import_batches"."people_count">=0 and "conference_import_batches"."attempts">0)
);
--> statement-breakpoint
ALTER TABLE "conference_access_requests" ADD CONSTRAINT "conference_access_requests_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_access_requests" ADD CONSTRAINT "conference_access_requests_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_access_requests" ADD CONSTRAINT "conference_access_requests_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_admins" ADD CONSTRAINT "conference_admins_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_admins" ADD CONSTRAINT "conference_admins_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_admins" ADD CONSTRAINT "conference_admins_workspace_id_user_id_workspace_members_workspace_id_user_id_fk" FOREIGN KEY ("workspace_id","user_id") REFERENCES "public"."workspace_members"("workspace_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_import_batches" ADD CONSTRAINT "conference_import_batches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conference_import_batches" ADD CONSTRAINT "conference_import_batches_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conference_access_queue_idx" ON "conference_access_requests" USING btree ("workspace_id","event_id","status","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "conference_access_pending_email_idx" ON "conference_access_requests" USING btree ("event_id","kind","email") WHERE "conference_access_requests"."status"='pending';--> statement-breakpoint
CREATE UNIQUE INDEX "conference_access_pending_staff_idx" ON "conference_access_requests" USING btree ("event_id","requester_user_id") WHERE "conference_access_requests"."kind"='staff' and "conference_access_requests"."status"='pending';--> statement-breakpoint
CREATE UNIQUE INDEX "conference_admin_event_user_idx" ON "conference_admins" USING btree ("event_id","user_id");--> statement-breakpoint
CREATE INDEX "conference_import_event_idx" ON "conference_import_batches" USING btree ("workspace_id","event_id","created_at");