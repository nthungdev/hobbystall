ALTER TABLE "product_merges" ADD COLUMN "group_id" uuid;--> statement-breakpoint
CREATE INDEX "product_merges_group_idx" ON "product_merges" USING btree ("group_id");