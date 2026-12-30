import {
  type Card,
  foldText,
  type Product,
  padProductNumber,
  productName,
} from "@hobbystall/shared";

export type MatchConfidence = "high" | "medium" | "low";
export type ScoredCard = {
  card: Card;
  score: number;
  confidence: MatchConfidence;
};

const HIGH = 0.8;
const MEDIUM = 0.55;
const NUMBER_RE =
  /\b[A-Z]{0,4}-?[A-Z]?\s?\d{1,4}(?:\s?\/\s?[A-Z]{0,4}\d{1,4})?$/i;

type MatchSource = Pick<Product, "name" | "setName" | "cardNumber" | "kind">;

/** Joins the non-empty parts with " · ", so missing fields never leave "· ·" gaps. */
export function joinParts(...parts: (string | null | undefined)[]): string {
  return parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" · ");
}

export function confidenceFor(score: number): MatchConfidence {
  return score >= HIGH ? "high" : score >= MEDIUM ? "medium" : "low";
}

function tokens(value: string): string[] {
  return foldText(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Sørensen–Dice overlap of word tokens, 0..1. */
function overlap(a: string, b: string): number {
  const left = tokens(a);
  const right = new Set(tokens(b));
  if (!(left.length && right.size)) return 0;
  const shared = new Set(left.filter((token) => right.has(token))).size;
  return (2 * shared) / (new Set(left).size + right.size);
}

function cleanNumber(value: string): string {
  return padProductNumber(value.replace(/\s+/g, "").toUpperCase());
}

/** Legacy names carry notes like "(old sheet)" that PokeWallet search can't match; drop them. */
function cleanName(name: string): string {
  return name
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The product's card number: its own field, or a trailing number in a legacy name like "Meowth ex 062/088". */
export function sourceNumber(product: MatchSource): string {
  if (product.kind === "sealed") return "";
  if (product.cardNumber?.trim()) return product.cardNumber.trim();
  return NUMBER_RE.exec(cleanName(product.name))?.[0]?.trim() ?? "";
}

function baseName(name: string, number: string): string {
  const trimmed = name.trim();
  return number && trimmed.endsWith(number)
    ? trimmed.slice(0, -number.length).replace(/[\s-]+$/, "")
    : trimmed;
}

/** PokeWallet search text for a catalog product: name plus card number (once), name only for sealed products. */
export function matchQuery(product: MatchSource): string {
  return productName({
    name: cleanName(product.name),
    number: sourceNumber(product),
    productType: product.kind,
  });
}

/** Name-only fallback when the name + number search finds nothing usable. */
export function fallbackQuery(product: MatchSource): string | null {
  const number = sourceNumber(product);
  const name = baseName(cleanName(product.name), number);
  return number && name && name !== matchQuery(product) ? name : null;
}

/** 0..1 confidence that `card` is the catalog product, weighting name, number and set. */
export function scoreCard(product: MatchSource, card: Card): number {
  const number = sourceNumber(product);
  const cardName = baseName(card.name, card.number.trim());
  const name = overlap(baseName(cleanName(product.name), number), cardName);
  const parts: [number, number][] = [[name, number ? 0.5 : 0.75]];
  if (number)
    parts.push([
      card.number && cleanNumber(card.number) === cleanNumber(number) ? 1 : 0,
      0.35,
    ]);
  if (product.setName?.trim())
    parts.push([
      overlap(product.setName, card.setName || card.setCode),
      number ? 0.15 : 0.25,
    ]);
  const weight = parts.reduce((sum, [, w]) => sum + w, 0);
  const score = parts.reduce((sum, [value, w]) => sum + value * w, 0) / weight;
  // A card known only by name (no number, no set) is ambiguous: there are many prints of every Pokémon.
  return product.kind === "card" && parts.length === 1 ? score * 0.75 : score;
}

/** Words of a set name that name its series, not the set: "Scarlet & Violet 151" is the set 151. */
const SERIES_WORDS = new Set(
  "sv scarlet violet swsh sword shield sm sun moon xy".split(" "),
);
/** Set words shared by many sets, so mentioning them doesn't identify one. */
const COMMON_SET_WORDS = new Set([...SERIES_WORDS, "base", "set", "and"]);

/** "062/088", "62" and "062" all start with card 62. */
function leadingNumber(value: string): string {
  return (cleanNumber(value).split("/")[0] ?? "").replace(/^0+(?=\d)/, "");
}

/**
 * Why a match must not be bulk-selected although it scores well, or null when it may be. A score only measures overlap,
 * so "30th Celebration ex Box" scores 89% against "30th Celebration Sylveon ex Box", a different product. The match is
 * held back when its card number is another one, or when its name has words the product doesn't mention. An equal card
 * number identifies the print whatever the name adds, and series words don't count once the product names the set.
 */
export function bulkSelectBlocker(
  product: MatchSource & Pick<Product, "category">,
  card: Card,
): string | null {
  const number = sourceNumber(product);
  if (number && card.number) {
    if (cleanNumber(card.number) === cleanNumber(number)) return null;
    if (leadingNumber(card.number) !== leadingNumber(number))
      return `its number is ${card.number}, not ${number}`;
  }
  const known = new Set(
    tokens(joinParts(product.name, product.setName, product.category)),
  );
  const namesSet = tokens(card.setName).some(
    (word) => known.has(word) && !COMMON_SET_WORDS.has(word),
  );
  const extra = tokens(baseName(card.name, card.number.trim())).filter(
    (word) =>
      !(
        known.has(word) ||
        word === "and" ||
        (namesSet && SERIES_WORDS.has(word))
      ),
  );
  return extra.length
    ? `your product name doesn’t say “${extra.join(" ")}”`
    : null;
}

/** Same-kind cards ranked by score; a sealed product never matches a card and vice versa. */
export function rankMatches(product: MatchSource, cards: Card[]): ScoredCard[] {
  return cards
    .filter((card) => card.productType === product.kind)
    .map((card) => {
      const score = scoreCard(product, card);
      return { card, score, confidence: confidenceFor(score) };
    })
    .sort((a, b) => b.score - a.score);
}
