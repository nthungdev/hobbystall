import { asArray, toText } from "../core/text";
import type { CardLike, HeadlinePrice, PriceLike } from "./types";

// Headline price = first TCGplayer market price found in this order; otherwise the first market price listed.
export const VARIANT_PRIORITY: readonly string[] = [
  "Normal",
  "Holofoil",
  "Reverse Holofoil",
  "1st Edition",
  "1st Edition Normal",
  "1st Edition Holofoil",
  "Unlimited",
  "Unlimited Normal",
  "Unlimited Holofoil",
  "Shadowless",
];

const TCG_PRICE_FIELDS = ["market", "low", "mid", "high", "directLow"] as const;

function isPresent<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

function pricesOf(card: CardLike | null | undefined): readonly PriceLike[] {
  return asArray<PriceLike>(
    card && card.tcgplayer ? card.tcgplayer.prices : [],
  );
}

function hasAnyTcgValue(price: PriceLike): boolean {
  return TCG_PRICE_FIELDS.some((key) => isPresent(price[key]));
}

/** True when the card carries any TCGplayer price. */
export function hasPrices(card: CardLike | null | undefined): boolean {
  return pricesOf(card).some(hasAnyTcgValue);
}

/** The headline TCGplayer market price (see VARIANT_PRIORITY), or null. */
export function headlinePrice(
  card: CardLike | null | undefined,
): HeadlinePrice | null {
  const prices = pricesOf(card);
  for (const variant of VARIANT_PRIORITY) {
    const wanted = variant.toLowerCase();
    for (const price of prices) {
      if (
        isPresent(price.market) &&
        toText(price.variant).toLowerCase() === wanted
      ) {
        return { variant: toText(price.variant), value: price.market };
      }
    }
  }
  for (const price of prices) {
    if (isPresent(price.market))
      return { variant: toText(price.variant), value: price.market };
  }
  return null;
}

/** Variant names with a TCGplayer price; falls back to the card's listed variants. */
export function cardVariantNames(card: CardLike | null | undefined): string[] {
  const names = pricesOf(card)
    .filter(hasAnyTcgValue)
    .map((p) => toText(p.variant));
  return names.length ? names : asArray<string>(card && card.variants).slice();
}
