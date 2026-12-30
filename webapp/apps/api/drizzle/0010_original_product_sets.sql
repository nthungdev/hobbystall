ALTER TABLE "transactions" ADD COLUMN "product_set_snapshot" text;
ALTER TABLE "conversions" ADD COLUMN "from_product_set_snapshot" text;
ALTER TABLE "conversion_lines" ADD COLUMN "to_product_set_snapshot" text;
ALTER TABLE "product_merge_moves" ADD COLUMN "product_set_snapshot" text;
UPDATE "product_merge_moves" AS move SET "product_set_snapshot" = product."set_name"
FROM "products" AS product WHERE product."id" = move."previous_product_id";
UPDATE "transactions" AS item SET "product_set_snapshot" = product."set_name"
FROM "product_merge_moves" AS move JOIN "products" AS product ON product."id" = move."previous_product_id"
WHERE move."movement_type" = 'transaction' AND move."movement_id" = item."id";
UPDATE "conversions" AS item SET "from_product_set_snapshot" = product."set_name"
FROM "product_merge_moves" AS move JOIN "products" AS product ON product."id" = move."previous_product_id"
WHERE move."movement_type" = 'conversion_from' AND move."movement_id" = item."id";
UPDATE "conversion_lines" AS item SET "to_product_set_snapshot" = product."set_name"
FROM "product_merge_moves" AS move JOIN "products" AS product ON product."id" = move."previous_product_id"
WHERE move."movement_type" = 'conversion_to' AND move."movement_id" = item."id";
