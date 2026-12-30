import { asArray, isObject, toText } from "../core/text";
import type { PriceLike } from "../price-checker/types";
import type { Variant } from "./variants";

// TCGplayer sub_type_name (lower-cased) → variant; anything else counts as Normal.
const SUB_TYPE_VARIANTS: Readonly<Record<string, Variant>> = {
  normal: "Normal",
  holofoil: "Holofoil",
  "reverse holofoil": "Reverse Holo",
};
const DEFAULT_VARIANT_ORDER: readonly Variant[] = [
  "Normal",
  "Holofoil",
  "Reverse Holo",
];
// Set language labels kept in the Set list; '' covers sets the API leaves unlabelled.
const SET_LANGUAGES: readonly string[] = [
  "",
  "en",
  "english",
  "ja",
  "jp",
  "japanese",
];

interface PricedEntry extends PriceLike {
  market: number;
}

/** Zero-pads purely numeric card numbers (each side of "a/b") to 3 digits. */
export function padProductNumber(number: string): string {
  const pad = (part: string): string =>
    /^\d+$/.test(part) && part.length < 3 ? part.padStart(3, "0") : part;
  if (number.indexOf("/") !== -1) {
    const parts = number.split("/");
    return pad((parts[0] ?? "").trim()) + "/" + pad((parts[1] ?? "").trim());
  }
  return pad(number);
}

/**
 * Product name for a PokeWallet card: name plus padded number, or the name alone for sealed products and
 * cards without a number. A name that already ends with the number (e.g. "Frogadier - 089/086") keeps one copy.
 */
export function productName(
  card:
    | { name?: unknown; number?: unknown; productType?: unknown }
    | null
    | undefined,
): string {
  const name = toText(card && card.name).trim();
  const number = toText(card && card.number).trim();
  if (number === "" || (card && card.productType === "sealed")) return name;
  const padded = padProductNumber(number);
  const suffix = [padded, number].find(
    (candidate) =>
      name.endsWith(candidate) &&
      (name.length === candidate.length ||
        /\s/.test(name[name.length - candidate.length - 1] ?? "")),
  );
  return suffix
    ? name.slice(0, name.length - suffix.length) + padded
    : name + " " + padded;
}

/** Variant for a TCGplayer sub_type_name (case-insensitive), or null when unmapped. */
function mappedVariant(subType: unknown): Variant | null {
  const key = toText(subType).trim().toLowerCase();
  return Object.hasOwn(SUB_TYPE_VARIANTS, key)
    ? (SUB_TYPE_VARIANTS[key] ?? null)
    : null;
}

/** Variant for a TCGplayer sub_type_name; unmapped names fall back to Normal. */
export function variantForSubType(subType: unknown): Variant {
  return mappedVariant(subType) || "Normal";
}

function pricedEntries(card: unknown): PricedEntry[] {
  const tcg =
    isObject(card) && isObject(card.tcgplayer) ? card.tcgplayer : null;
  return asArray(tcg && tcg.prices).filter(
    (p): p is PricedEntry =>
      isObject(p) && typeof p.market === "number" && Number.isFinite(p.market),
  );
}

/** True when the card carries at least one TCGplayer market price. */
export function hasMarketPrice(card: unknown): boolean {
  return pricedEntries(card).length > 0;
}

/**
 * TCGplayer market price for a variant, or null. An exact sub-type match wins; Normal falls back to the
 * first unmapped sub-type (e.g. a sealed product's only price) because unmapped names map to Normal.
 */
export function marketPriceForVariant(
  card: unknown,
  variant: Variant | string,
): number | null {
  const entries = pricedEntries(card);
  for (const entry of entries) {
    if (mappedVariant(entry.variant) === variant) return entry.market;
  }
  if (variant !== "Normal") return null;
  for (const entry of entries) {
    if (mappedVariant(entry.variant) === null) return entry.market;
  }
  return null;
}

/** Variant to pre-select for a card: the first priced variant in Normal → Holofoil → Reverse Holo, else Normal. */
export function defaultVariant(card: unknown): Variant {
  for (const variant of DEFAULT_VARIANT_ORDER) {
    if (marketPriceForVariant(card, variant) !== null) return variant;
  }
  const first = pricedEntries(card)[0];
  return first ? variantForSubType(first.variant) : "Normal";
}

/**
 * The variant a card's prices settle on: its only priced one, or null when it has none, several, or a card sub-type the
 * app has no variant for (a sealed product's single price is always Normal).
 */
export function onlyPricedVariant(card: unknown): Variant | null {
  const [entry, ...others] = pricedEntries(card);
  if (!entry || others.length) return null;
  return (
    mappedVariant(entry.variant) ??
    (isObject(card) && card.productType === "sealed" ? "Normal" : null)
  );
}

/**
 * Distinct set names (order kept, so newest first) from normalized sets. Only English, Japanese and
 * unlabelled sets are kept: the default search language returns EN and JA together.
 */
export function setNameOptions(
  sets: readonly unknown[] | null | undefined,
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const set of asArray(sets)) {
    if (!isObject(set)) continue;
    const language = toText(set.language).trim().toLowerCase();
    if (!SET_LANGUAGES.includes(language)) continue;
    const name = toText(set.name).trim();
    if (name !== "" && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}
