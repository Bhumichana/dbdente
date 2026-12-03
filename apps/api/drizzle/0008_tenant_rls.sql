-- Row-Level Security: แยกข้อมูลแต่ละคลินิกในระดับฐานข้อมูล
--
-- store ทำงานของคลินิกใน transaction ที่ `SET LOCAL ROLE dbdente_tenant` + `set_config('app.clinic_id', <id>, true)`
-- → role นี้เห็น/เขียนได้เฉพาะแถวของคลินิกนั้น ต่อให้โค้ดลืมกรอง clinic_id ก็ข้ามคลินิกไม่ได้
-- งานระบบ (migration, สำรองข้อมูล, หาคลินิกจากรหัสตอนเข้าระบบ) ใช้ user หลักซึ่งเป็นเจ้าของตาราง → ไม่ถูก RLS
-- (ไม่ใช้ FORCE ROW LEVEL SECURITY — pg_dump ของ user หลักจึงยังสำรองได้ครบ)
--
-- ถ้า user ของแอปสร้าง role ไม่ได้ (ไม่มีสิทธิ์ CREATEROLE): ข้ามไป · store จะเตือนตอนเริ่มระบบว่า RLS ไม่ทำงาน
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dbdente_tenant') THEN
    CREATE ROLE dbdente_tenant NOLOGIN;
  END IF;
  EXECUTE format('GRANT dbdente_tenant TO %I', current_user);
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'dbdente: ไม่มีสิทธิ์สร้าง role dbdente_tenant — RLS จะไม่ทำงาน';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dbdente_tenant') THEN
    RETURN;
  END IF;
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO dbdente_tenant', current_schema());
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO dbdente_tenant', current_schema());
  EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO dbdente_tenant', current_schema());
  -- ตารางที่ migration ในอนาคตสร้าง ได้สิทธิ์เดียวกันอัตโนมัติ (และต้องเปิด RLS ให้ตารางนั้นด้วย)
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dbdente_tenant', current_schema());
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT USAGE, SELECT ON SEQUENCES TO dbdente_tenant', current_schema());
  -- ตารางของระบบ: คลินิกไม่ต้องเข้าถึง (schema pacs_backup ไม่ได้ให้สิทธิ์ตั้งแต่แรก)
  REVOKE ALL ON signups FROM dbdente_tenant;
  -- audit log: เพิ่มได้ อ่านได้ แก้/ลบไม่ได้
  REVOKE UPDATE, DELETE ON audit_log FROM dbdente_tenant;
END $$;
--> statement-breakpoint
ALTER TABLE clinics ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON clinics
  USING (id = current_setting('app.clinic_id', true))
  WITH CHECK (id = current_setting('app.clinic_id', true));
--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'credentials', 'password_resets', 'patients', 'soap_notes', 'chairs', 'appointments', 'procedures',
    'invoices', 'day_closes', 'consent_templates', 'consents', 'df_rules', 'df_payouts', 'installment_plans',
    'labs', 'lab_cases', 'stock_items', 'stock_moves', 'bridges', 'bridge_files', 'audit_log'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (clinic_id = current_setting(''app.clinic_id'', true)) WITH CHECK (clinic_id = current_setting(''app.clinic_id'', true))',
      t
    );
  END LOOP;
  -- ผังฟัน / ภาพ: ไม่มี clinic_id ของตัวเอง → ผ่านคนไข้ (ตาราง patients ถูก RLS กรองอยู่แล้ว)
  FOREACH t IN ARRAY ARRAY['tooth_records', 'image_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (patient_id IN (SELECT id FROM patients)) WITH CHECK (patient_id IN (SELECT id FROM patients))',
      t
    );
  END LOOP;
  -- ตารางของระบบ: เปิด RLS แต่ไม่มี policy = role คลินิกไม่เห็นอะไรเลย (กันพลาดถ้ามีคน GRANT ภายหลัง)
  ALTER TABLE signups ENABLE ROW LEVEL SECURITY;
END $$;
