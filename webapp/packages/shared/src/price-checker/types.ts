import type { ProductType } from "../pokewallet/types";

/** Any TCGplayer price entry; fields may be missing on partially loaded data. */
export interface PriceLike {
  variant?: string;
  market?: number | null;
  low?: number | null;
  mid?: number | null;
  high?: number | null;
  directLow?: number | null;
  updatedAt?: string;
}

/** The parts of a normalized Card the price helpers read. */
export interface CardLike {
  tcgplayer?: { prices?: readonly PriceLike[] | null } | null;
  variants?: readonly string[];
  rarity?: string;
  cardType?: string;
  productType?: ProductType;
}

export interface SortableCard extends CardLike {
  name: string;
  number: string;
}

export interface HeadlinePrice {
  variant: string;
  value: number;
}

export type ProductFilter = "all" | "card" | "sealed";

export interface CardFilters {
  rarity?: string;
  cardType?: string;
  variant?: string;
  productType?: ProductFilter | string;
  /** A number >= 0 (number or decimal string); anything else is ignored. */
  minPrice?: unknown;
  maxPrice?: unknown;
}

export type FilterTagKey =
  | "rarity"
  | "cardType"
  | "variant"
  | "productType"
  | "minPrice"
  | "maxPrice";

export interface FilterTag {
  key: FilterTagKey;
  label: string;
}

export interface Facets {
  rarities: string[];
  cardTypes: string[];
  variants: string[];
}

export const SORT_KEYS = [
  "relevance",
  "price-desc",
  "price-asc",
  "number",
  "name",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];
