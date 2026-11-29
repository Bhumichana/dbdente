CREATE TABLE "appointments" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"dentist_id" text NOT NULL,
	"chair_id" text,
	"start" text NOT NULL,
	"duration_min" integer NOT NULL,
	"procedure" text NOT NULL,
	"note" text,
	"status" text NOT NULL,
	"walk_in" boolean,
	"queue_no" text,
	"arrived_at" timestamp(3) with time zone,
	"called_at" timestamp(3) with time zone,
	"finished_at" timestamp(3) with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"clinic_id" text NOT NULL,
	"action" text NOT NULL,
	"patient_id" text,
	"target" text,
	"ip" text
);
--> statement-breakpoint
CREATE TABLE "bridge_files" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"bridge_id" text NOT NULL,
	"file_name" text NOT NULL,
	"modality" text NOT NULL,
	"received_at" timestamp(3) with time zone NOT NULL,
	"status" text NOT NULL,
	"patient_hint" text,
	"patient_id" text,
	"error" text,
	"attempts" integer NOT NULL,
	"matched_by" text,
	"updated_at" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bridges" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"name" text NOT NULL,
	"device" text NOT NULL,
	"token_hash" text NOT NULL,
	"last_seen_at" timestamp(3) with time zone,
	"version" text,
	"queue" integer
);
--> statement-breakpoint
CREATE TABLE "chairs" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"active" boolean
);
--> statement-breakpoint
CREATE TABLE "clinics" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"tax_id" text,
	"phone" text,
	"kiosk_pin_hash" text,
	CONSTRAINT "clinics_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "day_closes" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"closed_at" timestamp(3) with time zone NOT NULL,
	"closed_by" text NOT NULL,
	"receipt_count" integer NOT NULL,
	"void_count" integer NOT NULL,
	"total" bigint NOT NULL,
	"by_method" jsonb NOT NULL,
	"float" bigint NOT NULL,
	"cash_counted" bigint NOT NULL,
	"diff" bigint NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "consent_templates" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"title" text NOT NULL,
	"body" json NOT NULL,
	"checks" json NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consents" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"template_id" text NOT NULL,
	"title" text NOT NULL,
	"procedure" text NOT NULL,
	"teeth" integer[] NOT NULL,
	"dentist_id" text NOT NULL,
	"body" json NOT NULL,
	"checks" json NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"accepted" json,
	"signer_name" text,
	"signer_relation" text,
	"signature" text,
	"signed_at" timestamp(3) with time zone,
	"hash" text
);
--> statement-breakpoint
CREATE TABLE "df_rules" (
	"seq" bigserial NOT NULL,
	"clinic_id" text NOT NULL,
	"dentist_id" text NOT NULL,
	"default_percent" double precision NOT NULL,
	"by_category" jsonb NOT NULL,
	"daily_minimum" bigint NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"updated_by" text NOT NULL,
	CONSTRAINT "df_rules_clinic_id_dentist_id_pk" PRIMARY KEY("clinic_id","dentist_id")
);
--> statement-breakpoint
CREATE TABLE "image_links" (
	"seq" bigserial NOT NULL,
	"sop_instance_uid" text PRIMARY KEY NOT NULL,
	"patient_id" text NOT NULL,
	"film_type" text NOT NULL,
	"teeth" integer[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"kind" text,
	"plan_id" text,
	"installment_no" integer,
	"appointment_id" text,
	"status" text NOT NULL,
	"items" jsonb NOT NULL,
	"payments" jsonb NOT NULL,
	"total" bigint NOT NULL,
	"receipt_no" text,
	"paid_at" timestamp(3) with time zone,
	"paid_by" text,
	"void_reason" text,
	"voided_at" timestamp(3) with time zone,
	"voided_by" text,
	"close_id" text,
	"replaces" text,
	"created_by" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lab_cases" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"dentist_id" text NOT NULL,
	"lab_id" text NOT NULL,
	"work" text NOT NULL,
	"teeth" integer[] NOT NULL,
	"shade" text,
	"sent_at" date NOT NULL,
	"due_date" date NOT NULL,
	"received_at" date,
	"fitted_at" date,
	"status" text NOT NULL,
	"cost" bigint NOT NULL,
	"invoice_id" text,
	"invoice_item_id" text,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "labs" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"active" boolean
);
--> statement-breakpoint
CREATE TABLE "soap_notes" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"visit_date" date NOT NULL,
	"subjective" text NOT NULL,
	"objective" text NOT NULL,
	"assessment" text NOT NULL,
	"plan" text NOT NULL,
	"teeth" integer[] NOT NULL,
	"author_id" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"signed_at" timestamp(3) with time zone
);
--> statement-breakpoint
CREATE TABLE "patients" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"hn" text NOT NULL,
	"full_name" text NOT NULL,
	"birth_date" date NOT NULL,
	"sex" text NOT NULL,
	"phone" text,
	"allergies" text[] NOT NULL,
	"medical_alerts" text[] NOT NULL,
	"citizen_id" text,
	"address" text,
	"emergency_contact" jsonb,
	"created_at" timestamp(3) with time zone,
	"pacs_patient_id" text
);
--> statement-breakpoint
CREATE TABLE "installment_plans" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"dentist_id" text NOT NULL,
	"procedure_id" text,
	"title" text NOT NULL,
	"total" bigint NOT NULL,
	"down_payment" bigint NOT NULL,
	"count" integer NOT NULL,
	"first_due" date NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "procedures" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"price" bigint NOT NULL,
	"keywords" text[] NOT NULL,
	"material_cost" bigint,
	"materials" jsonb,
	"active" boolean
);
--> statement-breakpoint
CREATE TABLE "stock_items" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"category" text NOT NULL,
	"reorder_point" double precision NOT NULL,
	"lots" jsonb NOT NULL,
	"active" boolean
);
--> statement-breakpoint
CREATE TABLE "stock_moves" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"item_id" text NOT NULL,
	"type" text NOT NULL,
	"qty" double precision NOT NULL,
	"lot" text,
	"reason" text NOT NULL,
	"ref" text,
	"shortage" double precision,
	"by" text NOT NULL,
	"at" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tooth_records" (
	"seq" bigserial NOT NULL,
	"patient_id" text NOT NULL,
	"tooth" integer NOT NULL,
	"surfaces" jsonb NOT NULL,
	"whole" text,
	"procedure" text,
	"note" text,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"updated_by" text NOT NULL,
	CONSTRAINT "tooth_records_patient_id_tooth_pk" PRIMARY KEY("patient_id","tooth")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"clinic_id" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"active" boolean
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bridge_files" ADD CONSTRAINT "bridge_files_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bridge_files" ADD CONSTRAINT "bridge_files_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bridges" ADD CONSTRAINT "bridges_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chairs" ADD CONSTRAINT "chairs_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_closes" ADD CONSTRAINT "day_closes_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_templates" ADD CONSTRAINT "consent_templates_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "df_rules" ADD CONSTRAINT "df_rules_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "image_links" ADD CONSTRAINT "image_links_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_cases" ADD CONSTRAINT "lab_cases_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_cases" ADD CONSTRAINT "lab_cases_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labs" ADD CONSTRAINT "labs_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soap_notes" ADD CONSTRAINT "soap_notes_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soap_notes" ADD CONSTRAINT "soap_notes_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tooth_records" ADD CONSTRAINT "tooth_records_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "appointments_clinic_id_start_index" ON "appointments" USING btree ("clinic_id","start");--> statement-breakpoint
CREATE INDEX "appointments_patient_id_index" ON "appointments" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "audit_log_clinic_id_at_index" ON "audit_log" USING btree ("clinic_id","at");--> statement-breakpoint
CREATE INDEX "bridge_files_clinic_id_status_index" ON "bridge_files" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE INDEX "bridges_clinic_id_index" ON "bridges" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX "chairs_clinic_id_index" ON "chairs" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX "day_closes_clinic_id_closed_at_index" ON "day_closes" USING btree ("clinic_id","closed_at");--> statement-breakpoint
CREATE INDEX "consent_templates_clinic_id_index" ON "consent_templates" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX "consents_patient_id_index" ON "consents" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "image_links_patient_id_index" ON "image_links" USING btree ("patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_clinic_id_receipt_no_index" ON "invoices" USING btree ("clinic_id","receipt_no");--> statement-breakpoint
CREATE INDEX "invoices_clinic_id_paid_at_index" ON "invoices" USING btree ("clinic_id","paid_at");--> statement-breakpoint
CREATE INDEX "invoices_patient_id_index" ON "invoices" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "lab_cases_clinic_id_due_date_index" ON "lab_cases" USING btree ("clinic_id","due_date");--> statement-breakpoint
CREATE INDEX "labs_clinic_id_index" ON "labs" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX "soap_notes_patient_id_index" ON "soap_notes" USING btree ("patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "patients_clinic_id_hn_index" ON "patients" USING btree ("clinic_id","hn");--> statement-breakpoint
CREATE INDEX "installment_plans_clinic_id_index" ON "installment_plans" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX "procedures_clinic_id_index" ON "procedures" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX "stock_items_clinic_id_index" ON "stock_items" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX "stock_moves_clinic_id_at_index" ON "stock_moves" USING btree ("clinic_id","at");--> statement-breakpoint
CREATE INDEX "users_clinic_id_index" ON "users" USING btree ("clinic_id");