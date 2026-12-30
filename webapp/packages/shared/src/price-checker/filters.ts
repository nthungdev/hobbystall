import { asArray, toNumber } from "../core/text";
import { cardVariantNames, headlinePrice } from "./headline";
import type { CardFilters, CardLike } from "./types";

/** A min/max price bound: a number >= 0, else null (ignored), so the list and the filter tags agree. */
export function priceBound(value: unknown): number | null {
  const n = toNumber(value);
  return n !== null && n >= 0 ? n : null;
}

function matchesPriceBounds(
  card: CardLike,
  min: number | null,
  max: number | null,
): boolean {
  if (min === null && max === null) return true;
  const headline = headlinePrice(card);
  if (!headline) return false;
  if (min !== null && headline.value < min) return false;
  if (max !== null && headline.value > max) return false;
  return true;
}

function matchesCardAttributes(card: CardLike, f: CardFilters): boolean {
  if (f.rarity && card.rarity !== f.rarity) return false;
  if (f.cardType && card.cardType !== f.cardType) return false;
  if (
    f.productType &&
    f.productType !== "all" &&
    card.productType !== f.productType
  )
    return false;
  if (f.variant && !cardVariantNames(card).includes(f.variant)) return false;
  return true;
}

/** Applies {rarity, cardType, variant, productType ('all'|'card'|'sealed'), minPrice, maxPrice}. */
export function filterCards<T extends CardLike>(
  cards: readonly T[] | null | undefined,
  filters?: CardFilters | null,
): T[] {
  const f = filters || {};
  const min = priceBound(f.minPrice);
  const max = priceBound(f.maxPrice);
  return asArray<T>(cards).filter(
    (card) =>
      matchesCardAttributes(card, f) && matchesPriceBounds(card, min, max),
  );
}
