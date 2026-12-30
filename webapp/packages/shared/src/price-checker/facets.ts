import { asArray } from "../core/text";
import { cardVariantNames } from "./headline";
import type { CardLike, Facets } from "./types";

function uniqueSorted(values: readonly (string | undefined)[]): string[] {
  const out = [...new Set(values.filter((v): v is string => !!v))];
  return out.sort((a, b) => a.localeCompare(b));
}

/** Distinct rarities, card types and variants across cards, for filter dropdowns. */
export function facets(cards: readonly CardLike[] | null | undefined): Facets {
  const list = asArray<CardLike>(cards);
  return {
    rarities: uniqueSorted(list.map((c) => c.rarity)),
    cardTypes: uniqueSorted(list.map((c) => c.cardType)),
    variants: uniqueSorted(list.flatMap(cardVariantNames)),
  };
}
