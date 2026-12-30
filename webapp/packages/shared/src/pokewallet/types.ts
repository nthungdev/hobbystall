export type ProductType = "card" | "sealed";

export interface TcgPrice {
  variant: string;
  market: number | null;
  low: number | null;
  mid: number | null;
  high: number | null;
  directLow: number | null;
  updatedAt: string;
}

export interface TcgPlayer {
  url: string;
  prices: TcgPrice[];
}

export interface Card {
  id: string;
  name: string;
  setName: string;
  setCode: string;
  setId: string;
  number: string;
  rarity: string;
  cardType: string;
  productType: ProductType;
  variants: string[];
  tcgplayer: TcgPlayer | null;
}

export interface CardList {
  cards: Card[];
  page: number;
  total: number | null;
  totalPages: number | null;
  hasMore: boolean;
}

export interface PwSet {
  id: string;
  name: string;
  code: string;
  language: string;
  releaseDate: string;
  cardCount: number | null;
}

export interface Quota {
  hour: number | null;
  day: number | null;
}

export interface LanguageOption {
  value: string;
  label: string;
}
