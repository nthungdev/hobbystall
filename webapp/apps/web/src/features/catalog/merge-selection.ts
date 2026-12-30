import { MAX_MERGE_GROUP_PRODUCTS, type Product } from "@hobbystall/shared";

/** Fewest products a merge combines. */
export const MIN_MERGE_PRODUCTS = 2;

/** Why these products can't be merged as one, or null when they can. The API enforces the same rules. */
export function mergeBlockReason(products: Product[]): string | null {
  if (products.length < MIN_MERGE_PRODUCTS)
    return `Choose at least ${MIN_MERGE_PRODUCTS} products to merge.`;
  if (products.length > MAX_MERGE_GROUP_PRODUCTS)
    return `Merge at most ${MAX_MERGE_GROUP_PRODUCTS} products at a time.`;
  if (products.some((product) => product.archivedAt || product.mergedIntoId))
    return "Archived products cannot be merged.";
  if (new Set(products.map((product) => product.kind)).size > 1)
    return "Cards and sealed products cannot be merged. Change their type first.";
  return null;
}

/** True when the merge needs a final variant, because the products do not share one. */
export function hasMixedVariants(products: Product[]): boolean {
  return new Set(products.map((product) => product.variant)).size > 1;
}
