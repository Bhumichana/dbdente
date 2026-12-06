CREATE TABLE "dentist_shifts" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"dentist_id" text NOT NULL,
	"date" text NOT NULL,
	"start" text NOT NULL,
	"end" text NOT NULL,
	"chair_id" text,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dentist_shifts" ADD CONSTRAINT "dentist_shifts_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dentist_shifts_clinic_id_date_index" ON "dentist_shifts" USING btree ("clinic_id","date");--> statement-breakpoint
-- RLS แยกคลินิก (เหมือนตารางอื่น) · ให้สิทธิ์ role คลินิกตรง ๆ เผื่อ default privileges ไม่ครอบคลุม
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dbdente_tenant') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON dentist_shifts TO dbdente_tenant;
    GRANT USAGE, SELECT ON SEQUENCE dentist_shifts_seq_seq TO dbdente_tenant;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE dentist_shifts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON dentist_shifts
  USING (clinic_id = current_setting('app.clinic_id', true))
  WITH CHECK (clinic_id = current_setting('app.clinic_id', true));
