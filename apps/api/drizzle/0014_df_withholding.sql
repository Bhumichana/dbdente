ALTER TABLE "clinics" ADD COLUMN "wht_cert_last" text;--> statement-breakpoint
ALTER TABLE "df_payouts" ADD COLUMN "wht" jsonb;--> statement-breakpoint
ALTER TABLE "df_payouts" ADD COLUMN "wht_cert" jsonb;--> statement-breakpoint
ALTER TABLE "df_rules" ADD COLUMN "wht_rate" integer;--> statement-breakpoint
ALTER TABLE "df_rules" ADD COLUMN "wht_form" text;--> statement-breakpoint
ALTER TABLE "payee_accounts" ADD COLUMN "tax_id" text;--> statement-breakpoint
ALTER TABLE "payee_accounts" ADD COLUMN "address" text;