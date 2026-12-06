CREATE TABLE "payee_accounts" (
	"seq" bigserial NOT NULL,
	"clinic_id" text NOT NULL,
	"dentist_id" text NOT NULL,
	"bank" text,
	"account_no" text,
	"account_name" text,
	"promptpay" text,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"updated_by" text NOT NULL,
	CONSTRAINT "payee_accounts_clinic_id_dentist_id_pk" PRIMARY KEY("clinic_id","dentist_id")
);
--> statement-breakpoint
ALTER TABLE "df_payouts" ADD COLUMN "paid_to" jsonb;--> statement-breakpoint
ALTER TABLE "payee_accounts" ADD CONSTRAINT "payee_accounts_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- RLS แยกคลินิก (เหมือนตารางอื่น) · ให้สิทธิ์ role คลินิกตรง ๆ เผื่อ default privileges ไม่ครอบคลุม
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dbdente_tenant') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON payee_accounts TO dbdente_tenant;
    GRANT USAGE, SELECT ON SEQUENCE payee_accounts_seq_seq TO dbdente_tenant;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE payee_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON payee_accounts
  USING (clinic_id = current_setting('app.clinic_id', true))
  WITH CHECK (clinic_id = current_setting('app.clinic_id', true));
