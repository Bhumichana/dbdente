CREATE TABLE "branches" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"main" boolean,
	"address" text,
	"phone" text,
	"branch_no" text,
	"active" boolean,
	"created_at" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "branches_clinic_id_code_index" ON "branches" USING btree ("clinic_id","code");--> statement-breakpoint
-- สาขาหลักของทุกคลินิกที่มีอยู่ (ที่อยู่/เบอร์/เลขสาขาว่าง = ใช้ของคลินิก)
INSERT INTO "branches" ("id", "clinic_id", "name", "code", "main", "active", "created_at")
  SELECT "id" || '-main', "id", 'สาขาหลัก', '', true, true, now() FROM "clinics";--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "branch_id" text;--> statement-breakpoint
UPDATE "appointments" SET "branch_id" = "clinic_id" || '-main';--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bridges" ADD COLUMN "branch_id" text;--> statement-breakpoint
UPDATE "bridges" SET "branch_id" = "clinic_id" || '-main';--> statement-breakpoint
ALTER TABLE "bridges" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "chairs" ADD COLUMN "branch_id" text;--> statement-breakpoint
UPDATE "chairs" SET "branch_id" = "clinic_id" || '-main';--> statement-breakpoint
ALTER TABLE "chairs" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "day_closes" ADD COLUMN "branch_id" text;--> statement-breakpoint
UPDATE "day_closes" SET "branch_id" = "clinic_id" || '-main';--> statement-breakpoint
ALTER TABLE "day_closes" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "branch_id" text;--> statement-breakpoint
UPDATE "invoices" SET "branch_id" = "clinic_id" || '-main';--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "lab_cases" ADD COLUMN "branch_id" text;--> statement-breakpoint
UPDATE "lab_cases" SET "branch_id" = "clinic_id" || '-main';--> statement-breakpoint
ALTER TABLE "lab_cases" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "dentist_shifts" ADD COLUMN "branch_id" text;--> statement-breakpoint
UPDATE "dentist_shifts" SET "branch_id" = "clinic_id" || '-main';--> statement-breakpoint
ALTER TABLE "dentist_shifts" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_moves" ADD COLUMN "branch_id" text;--> statement-breakpoint
UPDATE "stock_moves" SET "branch_id" = "clinic_id" || '-main';--> statement-breakpoint
ALTER TABLE "stock_moves" ALTER COLUMN "branch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "procedures" ADD COLUMN "branch_prices" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "branch_ids" text[];--> statement-breakpoint
-- ล็อตสต็อกและเครื่อง EDC เดิม → สาขาหลัก
UPDATE "stock_items" SET "lots" = COALESCE((SELECT jsonb_agg(l || jsonb_build_object('branchId', "stock_items"."clinic_id" || '-main')) FROM jsonb_array_elements("lots") l), '[]'::jsonb);--> statement-breakpoint
UPDATE "clinics" SET "edc_terminals" = (SELECT jsonb_agg(e || jsonb_build_object('branchId', "clinics"."id" || '-main')) FROM jsonb_array_elements("edc_terminals") e) WHERE jsonb_typeof("edc_terminals") = 'array' AND jsonb_array_length("edc_terminals") > 0;--> statement-breakpoint
-- RLS แยกคลินิก (เหมือนตารางอื่น)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dbdente_tenant') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON branches TO dbdente_tenant;
    GRANT USAGE, SELECT ON SEQUENCE branches_seq_seq TO dbdente_tenant;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON branches
  USING (clinic_id = current_setting('app.clinic_id', true))
  WITH CHECK (clinic_id = current_setting('app.clinic_id', true));
