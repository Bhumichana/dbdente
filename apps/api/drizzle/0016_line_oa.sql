CREATE TABLE "line_channels" (
	"seq" bigserial NOT NULL,
	"clinic_id" text PRIMARY KEY NOT NULL,
	"channel_secret" text NOT NULL,
	"access_token" text NOT NULL,
	"bot_user_id" text,
	"basic_id" text,
	"display_name" text,
	"picture_url" text,
	"reminder_time" text NOT NULL,
	"notify" jsonb NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"updated_by" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "line_reminded_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "patients" ADD COLUMN "line_user_id" text;--> statement-breakpoint
ALTER TABLE "patients" ADD COLUMN "line_linked_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "line_channels" ADD CONSTRAINT "line_channels_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- RLS แยกคลินิก (เหมือนตารางอื่น) · ให้สิทธิ์ role คลินิกตรง ๆ เผื่อ default privileges ไม่ครอบคลุม
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dbdente_tenant') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON line_channels TO dbdente_tenant;
    GRANT USAGE, SELECT ON SEQUENCE line_channels_seq_seq TO dbdente_tenant;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE line_channels ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON line_channels
  USING (clinic_id = current_setting('app.clinic_id', true))
  WITH CHECK (clinic_id = current_setting('app.clinic_id', true));
