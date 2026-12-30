import { asArray, isObject, toInt, toNumber, toText } from "../core/text";
import { userError } from "../core/validation";
import { isSafeHttpsUrl } from "../price-checker/safe-url";
import { AMBIGUOUS_SET_MESSAGE } from "./errors";
import { parseReleaseDate } from "./release-date";
import type { Card, CardList, PwSet, TcgPrice } from "./types";
import { SET_ID_RE } from "./urls";

const IMAGE_MIME_TYPES: readonly string[] = [
  "image/jpeg",
  "image/webp",
  "image/png",
];

function variantName(variant: unknown): string {
  if (typeof variant === "string") return variant;
  if (!isObject(variant)) return "";
  return toText(
    variant.name ||
      variant.sub_type_name ||
      variant.variant_type ||
      variant.type,
  );
}

function normalizeTcgPrice(price: Record<string, unknown>): TcgPrice {
  return {
    variant: toText(price.sub_type_name) || "Default",
    market: toNumber(price.market_price),
    low: toNumber(price.low_price),
    mid: toNumber(price.mid_price),
    high: toNumber(price.high_price),
    directLow: toNumber(price.direct_low_price),
    updatedAt: toText(price.updated_at),
  };
}

/** Converts a raw API card into the compact shape used everywhere else; null if unusable. */
export function normalizeCard(raw: unknown): Card | null {
  if (
    !isObject(raw) ||
    raw.id === null ||
    raw.id === undefined ||
    raw.id === ""
  )
    return null;
  const info = isObject(raw.card_info) ? raw.card_info : {};
  const tcg = isObject(raw.tcgplayer) ? raw.tcgplayer : null;
  return {
    id: toText(raw.id),
    name: toText(info.name || info.clean_name),
    setName: toText(info.set_name),
    setCode: toText(info.set_code),
    setId: toText(info.set_id),
    number: toText(info.card_number),
    rarity: toText(info.rarity),
    cardType: toText(info.card_type),
    productType: info.product_type === "sealed" ? "sealed" : "card",
    variants: asArray(info.variants).map(variantName).filter(Boolean),
    tcgplayer: tcg
      ? {
          url: isSafeHttpsUrl(tcg.url) ? tcg.url : "",
          prices: asArray(tcg.prices).filter(isObject).map(normalizeTcgPrice),
        }
      : null,
  };
}

/** Normalizes a /cards/:id response (bare card or {data: card}); throws if no card. */
export function normalizeCardResponse(json: unknown): Card {
  const raw = isObject(json) && isObject(json.data) ? json.data : json;
  const card = normalizeCard(raw);
  if (!card) throw userError("Card not found.");
  return card;
}

/** Picks the card array from a list body: /search uses `results`, /sets/:id uses `cards`. */
function rawCardArray(
  json: unknown,
  body: Record<string, unknown>,
): readonly unknown[] {
  if (Array.isArray(json)) return json;
  for (const key of ["results", "data", "cards"]) {
    const list = asArray(body[key]);
    if (list.length) return list;
  }
  return [];
}

/** Normalizes a paged card list (/search or /sets/:id) into {cards, page, total, totalPages, hasMore}. */
export function normalizeCardList(
  json: unknown,
  requestedPage?: number,
  limit?: number,
): CardList {
  const body = isObject(json) ? json : {};
  if (body.disambiguation) throw userError(AMBIGUOUS_SET_MESSAGE);
  const rawCards = rawCardArray(json, body);
  const cards: Card[] = [];
  const seen = new Set<string>();
  for (const raw of rawCards) {
    const card = normalizeCard(raw);
    if (card && !seen.has(card.id)) {
      seen.add(card.id);
      cards.push(card);
    }
  }
  const paging = isObject(body.pagination) ? body.pagination : {};
  const page = toInt(paging.page) || requestedPage || 1;
  let total = toInt(paging.total);
  if (total === null) total = toInt(body.total);
  let totalPages = toInt(paging.total_pages);
  if (totalPages === null && total !== null && limit)
    totalPages = Math.ceil(total / limit);
  const hasMore =
    totalPages !== null
      ? page < totalPages
      : rawCards.length >= (limit || Infinity);
  return { cards, page, total, totalPages, hasMore };
}

/** Normalizes /sets into PwSet[], newest first, undated last (by name). */
export function normalizeSets(json: unknown): PwSet[] {
  const raw = Array.isArray(json)
    ? json
    : isObject(json)
      ? asArray(json.data)
      : [];
  return raw
    .filter(isObject)
    .map(
      (set): PwSet => ({
        id: toText(set.set_id),
        name: toText(set.name),
        code: toText(set.set_code),
        language: toText(set.language),
        releaseDate: toText(set.release_date),
        cardCount: toNumber(set.card_count),
      }),
    )
    .filter((set) => SET_ID_RE.test(set.id) && set.name)
    .map((set) => ({ set, date: parseReleaseDate(set.releaseDate) }))
    .sort((a, b) => {
      if (a.date !== b.date) {
        if (a.date === null) return 1;
        if (b.date === null) return -1;
        return b.date - a.date;
      }
      return a.set.name.localeCompare(b.set.name);
    })
    .map((entry) => entry.set);
}

/** Returns the content type if it is an allowed image type, else ''. */
export function imageMimeType(contentType: unknown): string {
  const type = (toText(contentType).split(";")[0] ?? "").trim().toLowerCase();
  return IMAGE_MIME_TYPES.includes(type) ? type : "";
}
