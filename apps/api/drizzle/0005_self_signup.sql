CREATE TABLE "signups" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"clinic_name" text NOT NULL,
	"owner_name" text NOT NULL,
	"phone" text,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"expires_at" timestamp(3) with time zone NOT NULL,
	"accepted_terms_at" timestamp(3) with time zone NOT NULL,
	"ip" text,
	"used_at" timestamp(3) with time zone,
	"clinic_id" text,
	CONSTRAINT "signups_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "status" text;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "trial_ends_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "paid_until" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "created_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "self_signup" boolean;--> statement-breakpoint
ALTER TABLE "signups" ADD CONSTRAINT "signups_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "signups_email_index" ON "signups" USING btree ("email");