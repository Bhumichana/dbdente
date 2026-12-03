CREATE TABLE "df_payouts" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"dentist_id" text NOT NULL,
	"month" text NOT NULL,
	"status" text NOT NULL,
	"rule" jsonb NOT NULL,
	"revenue" bigint NOT NULL,
	"material_cost" bigint NOT NULL,
	"lab_cost" bigint NOT NULL,
	"df" bigint NOT NULL,
	"top_up" bigint NOT NULL,
	"total" bigint NOT NULL,
	"days" jsonb NOT NULL,
	"lines" jsonb NOT NULL,
	"closed_at" timestamp(3) with time zone NOT NULL,
	"closed_by" text NOT NULL,
	"paid_at" date,
	"paid_by" text,
	"pay_method" text,
	"pay_ref" text,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "consent_templates" ADD COLUMN "active" boolean;--> statement-breakpoint
ALTER TABLE "consent_templates" ADD COLUMN "updated_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "consent_templates" ADD COLUMN "updated_by" text;--> statement-breakpoint
ALTER TABLE "df_payouts" ADD CONSTRAINT "df_payouts_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "df_payouts" ADD CONSTRAINT "df_payouts_dentist_id_users_id_fk" FOREIGN KEY ("dentist_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "df_payouts_clinic_id_dentist_id_month_index" ON "df_payouts" USING btree ("clinic_id","dentist_id","month");