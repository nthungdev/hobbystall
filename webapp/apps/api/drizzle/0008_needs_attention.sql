ALTER TABLE "products" ADD COLUMN "needs_attention" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "needs_attention" boolean DEFAULT false NOT NULL;