ALTER TABLE "users" ADD COLUMN "entry_pay_rate" numeric(14, 0) DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE "entry_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "paid_on" date NOT NULL,
  "amount" numeric(14, 0) NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "entry_payments_amount_positive" CHECK ("amount" > 0)
);
--> statement-breakpoint
CREATE INDEX "entry_payments_user_date_idx" ON "entry_payments" ("user_id", "paid_on" DESC);
