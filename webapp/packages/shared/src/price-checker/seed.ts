import { toText } from "../core/text";
import { userError } from "../core/validation";
import { VARIANTS } from "../trade/variants";
import { VARIANT_PRIORITY } from "./headline";

export const MIN_QUERY_LENGTH = 3;
export const MAX_SEED_LENGTH = 200;

/** Variant names a product name may carry as a " (Variant)" suffix: trade variants plus VARIANT_PRIORITY. */
export const SEED_VARIANT_SUFFIXES: readonly string[] = (() => {
  const seen = new Set<string>();
  return [...VARIANTS, ...VARIANT_PRIORITY].filter((v) => {
    const key = v.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
})();

/** True when the client should send the query (trimmed length >= 3). */
export function isQueryReady(text: unknown): boolean {
  return toText(text).trim().length >= MIN_QUERY_LENGTH;
}

function isDate(value: unknown): boolean {
  return Object.prototype.toString.call(value) === "[object Date]";
}

/**
 * Search text for a product name, without a trailing " (Variant)" suffix. `value` is the raw value
 * (numbers, booleans and Dates are rejected); `displayText` defaults to `value`.
 */
export function cleanSeedText(
  value: unknown,
  displayText: unknown = value,
): string {
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    isDate(value)
  ) {
    throw userError("Select a cell with a card name.");
  }
  let text = toText(displayText).replace(/\s+/g, " ").trim();
  // Leading space lets text holding only "(Variant)" match too, leaving it empty.
  const padded = " " + text;
  const open = padded.lastIndexOf(" (");
  if (open !== -1 && padded.charAt(padded.length - 1) === ")") {
    const variant = padded.slice(open + 2, -1).toLowerCase();
    if (SEED_VARIANT_SUFFIXES.some((v) => v.toLowerCase() === variant))
      text = padded.slice(0, open).trim();
  }
  if (!text) throw userError("The selected cell is empty.");
  return text.slice(0, MAX_SEED_LENGTH).trim();
}
