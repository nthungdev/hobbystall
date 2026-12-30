ALTER TABLE "users" ADD COLUMN "entry_pay_currency" text DEFAULT 'VND' NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_entry_pay_currency_check" CHECK ("users"."entry_pay_currency" IN ('VND', 'USD'));
--> statement-breakpoint
ALTER TABLE "entry_payments" ADD COLUMN "currency" text DEFAULT 'VND' NOT NULL;
--> statement-breakpoint
ALTER TABLE "entry_payments" ADD CONSTRAINT "entry_payments_currency_check" CHECK ("entry_payments"."currency" IN ('VND', 'USD'));
