import { isObject, toText } from "../core/text";
import { priceBound } from "./filters";
import { formatPrice } from "./format";
import type { FilterTag } from "./types";

/** Removable tags for the active client-side filters, in panel order. Set, language and sort never produce tags. */
export function activeFilterTags(filters?: unknown): FilterTag[] {
  const f = isObject(filters) ? filters : {};
  const tags: FilterTag[] = [];
  for (const key of ["rarity", "cardType", "variant"] as const) {
    const value = toText(f[key]);
    if (value) tags.push({ key, label: value });
  }
  if (f.productType === "card")
    tags.push({ key: "productType", label: "Cards only" });
  if (f.productType === "sealed")
    tags.push({ key: "productType", label: "Sealed only" });
  for (const [key, prefix] of [
    ["minPrice", "Min "],
    ["maxPrice", "Max "],
  ] as const) {
    const n = priceBound(f[key]);
    if (n !== null) tags.push({ key, label: prefix + formatPrice(n, "USD") });
  }
  return tags;
}
