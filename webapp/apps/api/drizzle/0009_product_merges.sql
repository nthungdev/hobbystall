ALTER TABLE "products" ADD COLUMN "merged_into_id" uuid;
ALTER TABLE "products" ADD COLUMN "pokewallet_excluded_at" timestamp with time zone;
ALTER TABLE "transactions" ADD COLUMN "product_name_snapshot" text;
ALTER TABLE "conversions" ADD COLUMN "from_product_name_snapshot" text;
ALTER TABLE "conversion_lines" ADD COLUMN "to_product_name_snapshot" text;
ALTER TABLE "products" ADD CONSTRAINT "products_merged_into_id_products_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;
DROP INDEX "products_name_key_idx";
CREATE UNIQUE INDEX "products_name_key_idx" ON "products" USING btree ("name_key") WHERE "archived_at" IS NULL;
CREATE INDEX "products_merged_into_idx" ON "products" USING btree ("merged_into_id");
CREATE TABLE "product_merges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "source_product_id" uuid NOT NULL REFERENCES "products"("id"),
  "target_product_id" uuid NOT NULL REFERENCES "products"("id"),
  "survivor_before" jsonb NOT NULL,
  "survivor_after" jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "undone_at" timestamp with time zone,
  "undone_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "product_merges_distinct_products_check" CHECK ("source_product_id" <> "target_product_id")
);
CREATE INDEX "product_merges_created_at_idx" ON "product_merges" ("created_at" DESC);
CREATE INDEX "product_merges_source_idx" ON "product_merges" ("source_product_id");
CREATE INDEX "product_merges_target_idx" ON "product_merges" ("target_product_id");
CREATE TABLE "product_merge_moves" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merge_id" uuid NOT NULL REFERENCES "product_merges"("id") ON DELETE CASCADE,
  "movement_type" text NOT NULL,
  "movement_id" uuid NOT NULL,
  "previous_product_id" uuid NOT NULL REFERENCES "products"("id"),
  "product_name_snapshot" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "product_merge_moves_type_check" CHECK ("movement_type" IN ('transaction', 'conversion_from', 'conversion_to')),
  CONSTRAINT "product_merge_moves_merge_type_id_key" UNIQUE ("merge_id", "movement_type", "movement_id")
);
CREATE INDEX "product_merge_moves_movement_idx" ON "product_merge_moves" ("movement_type", "movement_id");
