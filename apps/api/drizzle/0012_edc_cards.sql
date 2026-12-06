ALTER TABLE "clinics" ADD COLUMN "edc_terminals" jsonb;--> statement-breakpoint
ALTER TABLE "day_closes" ADD COLUMN "card_settlements" jsonb;--> statement-breakpoint
ALTER TABLE "day_closes" ADD COLUMN "card_diff" bigint;