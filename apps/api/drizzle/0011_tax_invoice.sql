ALTER TABLE "clinics" ADD COLUMN "vat_registered" boolean;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "branch_no" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "buyer" jsonb;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "tax_invoice_no" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "vat" jsonb;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "seller" jsonb;--> statement-breakpoint
ALTER TABLE "procedures" ADD COLUMN "vat" boolean;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_clinic_id_tax_invoice_no_index" ON "invoices" USING btree ("clinic_id","tax_invoice_no");