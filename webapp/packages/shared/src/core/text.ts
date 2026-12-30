const DECIMAL_PATTERN = /^\s*-?\d+(\.\d+)?\s*$/;
// Leading characters Sheets (and spreadsheet apps opening a CSV) evaluate as a formula.
const FORMULA_PREFIX_PATTERN = /^[=+\-@]/;

/** Returns a finite number from a number or plain decimal string (no hex/exponent), else null. */
export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && DECIMAL_PATTERN.test(value))
    return Number(value);
  return null;
}

/** Whole number from a number or plain decimal string, else null. */
export function toInt(value: unknown): number | null {
  const n = toNumber(value);
  return n !== null && Math.floor(n) === n ? n : null;
}

/** String form of a value; '' for null and undefined. */
export function toText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : String(value);
}

/** The value itself when it is an array, else []. */
export function asArray<T>(
  value: readonly T[] | null | undefined,
): readonly T[];
export function asArray(value: unknown): readonly unknown[];
export function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Lowercases and strips diacritics for loose text matching. */
export function foldText(value: unknown): string {
  return toText(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Lowercased, whitespace-collapsed product identity key (matches the products.name_key column). */
export function normalizeKey(value: unknown): string {
  if (!value) return "";
  return String(value).toLowerCase().replace(/\s+/g, " ").trim();
}

/** Prefixes text a spreadsheet would evaluate as a formula with an apostrophe (CSV export). */
export function cellText(value: unknown): string {
  const text = toText(value);
  return FORMULA_PREFIX_PATTERN.test(text) ? "'" + text : text;
}
