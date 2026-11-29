CREATE SCHEMA "pacs_backup";
--> statement-breakpoint
CREATE TABLE "pacs_backup"."instances" (
	"sop_uid" text PRIMARY KEY NOT NULL,
	"study_uid" text NOT NULL,
	"series_uid" text NOT NULL,
	"patient_id" text DEFAULT '' NOT NULL,
	"study_date" text DEFAULT '' NOT NULL,
	"size" bigint NOT NULL,
	"sha256" text NOT NULL,
	"stored_size" bigint NOT NULL,
	"local" boolean DEFAULT false NOT NULL,
	"offsite" boolean DEFAULT false NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "pacs_instances_study_idx" ON "pacs_backup"."instances" USING btree ("study_uid");--> statement-breakpoint
CREATE INDEX "pacs_instances_patient_idx" ON "pacs_backup"."instances" USING btree ("patient_id");