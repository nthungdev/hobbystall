import { foldText, toInt, toText } from "../core/text";
import { userError } from "../core/validation";
import { DEFAULT_LANGS, LANGUAGE_OPTIONS } from "./languages";

export const API_BASE = "https://api.pokewallet.io";
export const SEARCH_LIMIT = 100;
export const SET_LIMIT = 200;
export const MAX_PAGE = 1000;
export const MAX_QUERY_LENGTH = 200;
export const CARD_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const SET_ID_RE = /^\d{1,12}$/;

/** Maps a language to the API value: '' for default, a whitelisted code, or throws. */
export function normalizeLang(lang: unknown): string {
  const value = foldText(lang).trim();
  if (DEFAULT_LANGS.includes(value)) return "";
  if (LANGUAGE_OPTIONS.some((option) => option.value === value)) return value;
  throw userError("Unsupported language.");
}

/** Validates a 1-based page number; empty means 1. */
export function normalizePage(page: unknown): number {
  if (page === undefined || page === null || page === "") return 1;
  const n = toInt(page);
  if (n === null || n < 1 || n > MAX_PAGE)
    throw userError("Invalid page number.");
  return n;
}

/** Validates a numeric PokeWallet set id. */
export function normalizeSetId(setId: unknown): string {
  const value = toText(setId).trim();
  if (!SET_ID_RE.test(value)) throw userError("Invalid set.");
  return value;
}

/** Validates a PokeWallet card id (letters, digits, '_' and '-'). */
export function normalizeCardId(id: unknown): string {
  const value = toText(id).trim();
  if (!CARD_ID_RE.test(value)) throw userError("Invalid card id.");
  return value;
}

/** Trims and collapses whitespace in a search query; throws if empty or too long. */
export function normalizeQuery(query: unknown): string {
  const value = toText(query).replace(/\s+/g, " ").trim();
  if (!value) throw userError("Enter something to search for.");
  if (value.length > MAX_QUERY_LENGTH)
    throw userError("Search text is too long.");
  return value;
}

/** Builds an encoded query string, skipping empty values. */
export function buildQueryString(
  params: Readonly<Record<string, unknown>>,
): string {
  const parts: string[] = [];
  for (const key of Object.keys(params)) {
    const value = params[key];
    if (value === undefined || value === null || value === "") continue;
    parts.push(
      encodeURIComponent(key) + "=" + encodeURIComponent(String(value)),
    );
  }
  return parts.length ? "?" + parts.join("&") : "";
}

/** URL for GET /search with validated params. */
export function searchUrl(
  query: unknown,
  page?: unknown,
  lang?: unknown,
  base = API_BASE,
): string {
  return (
    base +
    "/search" +
    buildQueryString({
      q: normalizeQuery(query),
      page: normalizePage(page),
      limit: SEARCH_LIMIT,
      lang: normalizeLang(lang),
    })
  );
}

/** URL for GET /sets. */
export function setsUrl(base = API_BASE): string {
  return base + "/sets";
}

/** URL for GET /sets/:set_id with validated params. */
export function setCardsUrl(
  setId: unknown,
  page?: unknown,
  lang?: unknown,
  base = API_BASE,
): string {
  return (
    base +
    "/sets/" +
    encodeURIComponent(normalizeSetId(setId)) +
    buildQueryString({
      page: normalizePage(page),
      limit: SET_LIMIT,
      lang: normalizeLang(lang),
    })
  );
}

/** URL for GET /cards/:id. */
export function cardUrl(id: unknown, lang?: unknown, base = API_BASE): string {
  return (
    base +
    "/cards/" +
    encodeURIComponent(normalizeCardId(id)) +
    buildQueryString({ lang: normalizeLang(lang) })
  );
}

/** URL for GET /images/:id at low size. */
export function imageUrl(id: unknown, base = API_BASE): string {
  return (
    base +
    "/images/" +
    encodeURIComponent(normalizeCardId(id)) +
    buildQueryString({ size: "low" })
  );
}
