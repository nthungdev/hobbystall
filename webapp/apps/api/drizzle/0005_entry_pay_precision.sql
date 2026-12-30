ALTER TABLE "entry_payments" ALTER COLUMN "amount" SET DATA TYPE numeric(14, 2);--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "entry_pay_rate" SET DATA TYPE numeric(14, 2);