ALTER TABLE "bridges" ALTER COLUMN "token_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bridge_files" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "bridge_files" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "bridge_files" ADD COLUMN "sha256" text;--> statement-breakpoint
ALTER TABLE "bridge_files" ADD COLUMN "size_bytes" bigint;--> statement-breakpoint
ALTER TABLE "bridge_files" ADD COLUMN "sop_instance_uid" text;--> statement-breakpoint
ALTER TABLE "bridge_files" ADD COLUMN "next_attempt_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "pairing_code_hash" text;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "pairing_expires_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "paired_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "hostname" text;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "config" jsonb;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "inputs" jsonb;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "active" boolean;--> statement-breakpoint
CREATE INDEX "bridge_files_clinic_id_sha256_index" ON "bridge_files" USING btree ("clinic_id","sha256");--> statement-breakpoint
ALTER TABLE "bridges" ADD CONSTRAINT "bridges_token_hash_unique" UNIQUE("token_hash");