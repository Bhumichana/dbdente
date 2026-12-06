CREATE TABLE "treatment_plans" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"dentist_id" text NOT NULL,
	"quote_no" text NOT NULL,
	"title" text NOT NULL,
	"status" text NOT NULL,
	"items" jsonb NOT NULL,
	"total" bigint NOT NULL,
	"valid_until" date NOT NULL,
	"note" text,
	"replaces" text,
	"created_by" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"accepted_via" text,
	"accepted_at" timestamp(3) with time zone,
	"accepted_by" text,
	"signer_name" text,
	"signer_relation" text,
	"signature" text,
	"hash" text,
	"cancel_reason" text,
	"cancelled_at" timestamp(3) with time zone,
	"cancelled_by" text
);
--> statement-breakpoint
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "treatment_plans_patient_id_index" ON "treatment_plans" USING btree ("patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "treatment_plans_clinic_id_quote_no_index" ON "treatment_plans" USING btree ("clinic_id","quote_no");--> statement-breakpoint
-- RLS แยกคลินิก (เหมือนตารางอื่นใน 0008) · ให้สิทธิ์ role คลินิกตรง ๆ เผื่อ default privileges ไม่ครอบคลุม
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dbdente_tenant') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON treatment_plans TO dbdente_tenant;
    GRANT USAGE, SELECT ON SEQUENCE treatment_plans_seq_seq TO dbdente_tenant;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE treatment_plans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON treatment_plans
  USING (clinic_id = current_setting('app.clinic_id', true))
  WITH CHECK (clinic_id = current_setting('app.clinic_id', true));
