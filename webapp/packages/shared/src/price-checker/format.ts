import { isObject, toNumber } from "../core/text";
import type { PwSet } from "../pokewallet/types";

export const MISSING = "—";
export const MARKET_LABEL = "Market";

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { USD: "$" };
const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(?:(Z)|([+-]\d{2})(?::?(\d{2}))?)?$/i;

/** Formats a price like "$1.23", or "—" when missing. Prices are USD only. */
export function formatPrice(value: unknown, currency?: string): string {
  const n = toNumber(value);
  if (n === null) return MISSING;
  return (CURRENCY_SYMBOLS[currency ?? ""] || "") + n.toFixed(2);
}

/** Muted line under a variant's market price: "Low $1.00 · Mid — · High $5.00". */
export function secondaryPriceLine(price: unknown): string {
  const p = isObject(price) ? price : {};
  return (
    "Low " +
    formatPrice(p.low, "USD") +
    " · Mid " +
    formatPrice(p.mid, "USD") +
    " · High " +
    formatPrice(p.high, "USD")
  );
}

/** Muted line below the secondary line: "Direct Low $1.00" or "Direct Low —". */
export function directLowLine(price: unknown): string {
  return (
    "Direct Low " + formatPrice(isObject(price) ? price.directLow : null, "USD")
  );
}

/** Plain text placed on the clipboard for a price. */
export function priceToClipboard(value: unknown): string {
  const n = toNumber(value);
  return n === null ? "" : n.toFixed(2);
}

/** Human label for a set option: "Name (CODE) · lang". */
export function setLabel(
  set: Pick<PwSet, "name" | "code" | "language">,
): string {
  let label = set.name;
  if (set.code) label += " (" + set.code + ")";
  if (set.language) label += " · " + set.language;
  return label;
}

function isDate(value: unknown): value is Date {
  // Dates may come from another realm, so instanceof is unreliable.
  return Object.prototype.toString.call(value) === "[object Date]";
}

function parseIntPart(part: string | undefined): number {
  return part ? parseInt(part, 10) : 0;
}

function parseUtcFromMatch(m: RegExpExecArray): number | null {
  const year = parseIntPart(m[1]);
  const month = parseIntPart(m[2]) - 1;
  const day = parseIntPart(m[3]);
  const hour = parseIntPart(m[4]);
  const min = parseIntPart(m[5]);
  const sec = parseIntPart(m[6]);
  const millis = m[7] ? parseInt(m[7].slice(0, 3).padEnd(3, "0"), 10) : 0;
  const outOfRange =
    month < 0 ||
    month > 11 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    min > 59 ||
    sec > 59;
  if (outOfRange) return null;

  const utc = Date.UTC(year, month, day, hour, min, sec, millis);
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month ||
    check.getUTCDate() !== day
  )
    return null;
  return utc;
}

function parseOffsetMinutes(m: RegExpExecArray): number | null {
  if (m[8] || !m[9]) return 0;
  const sign = m[9].charAt(0) === "-" ? -1 : 1;
  const offHours = parseInt(m[9].slice(1), 10);
  const offMins = parseIntPart(m[10]);
  if (offHours > 23 || offMins > 59) return null;
  return sign * (offHours * 60 + offMins);
}

/** Parses an ISO date string or Date; strings without a timezone offset are treated as UTC. */
export function parseIsoDate(value: unknown): Date | null {
  if (!value) return null;
  if (isDate(value)) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (!s) return null;
  const m = ISO_DATETIME_RE.exec(s);
  if (!m) return null;
  const utc = parseUtcFromMatch(m);
  if (utc === null) return null;
  const offsetMinutes = parseOffsetMinutes(m);
  if (offsetMinutes === null) return null;
  return new Date(utc - offsetMinutes * 60 * 1000);
}

/** Formats a date into local "Nov 6, 2026"; null when missing or invalid. */
export function formatPriceDate(value: unknown): string | null {
  const date = parseIsoDate(value);
  if (!date) return null;
  return (
    SHORT_MONTHS[date.getMonth()] +
    " " +
    date.getDate() +
    ", " +
    date.getFullYear()
  );
}

/** "Prices as of Nov 6, 2026" from a price ({updatedAt}), an ISO string or a Date; null when missing/invalid. */
export function priceAsOfLine(price: unknown): string | null {
  if (!price) return null;
  const raw = isObject(price) && !isDate(price) ? price.updatedAt : price;
  const formatted = formatPriceDate(raw);
  return formatted ? "Prices as of " + formatted : null;
}
