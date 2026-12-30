import { toText } from "./text";

// Unsigned decimal as an HTML number input may send it: "12", "12.", ".5", "1e3".
const AMOUNT_PATTERN = /^\+?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
const ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const MAX_AMOUNT = 1e9;
export const MAX_TEXT_LENGTH = 200;
export const MAX_NOTE_LENGTH = 1000;

/** An error whose message is safe to show to the user. */
export class UserError extends Error {
  readonly isUserError = true;

  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}

export function userError(message: string): UserError {
  return new UserError(message);
}

export function isUserError(error: unknown): error is UserError {
  return error instanceof UserError;
}

/** True for null, undefined and whitespace-only strings. */
export function isBlank(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  );
}

/** Validates a trimmed text input of at most max characters; '' when absent unless required. */
export function readText(
  value: unknown,
  label: string,
  max: number,
  required = false,
): string {
  if (value !== null && value !== undefined && typeof value !== "string")
    throw userError(label + " is invalid.");
  const text = toText(value).trim();
  if (required && !text) throw userError(label + " is required.");
  if (text.length > max)
    throw userError(label + " must be " + max + " characters or fewer.");
  return text;
}

/** Parses an amount (number or unsigned decimal string) without range checks; null when unparseable. */
export function parseAmount(value: unknown): number | null {
  let n: number | null = null;
  if (typeof value === "number") n = value;
  else if (typeof value === "string" && AMOUNT_PATTERN.test(value.trim()))
    n = Number(value.trim());
  return n === null || !Number.isFinite(n) || n < 0 ? null : n;
}

/** Validates a number from 0 to MAX_AMOUNT; null when blank unless required. */
export function readAmount(
  value: unknown,
  label: string,
  required: true,
): number;
export function readAmount(
  value: unknown,
  label: string,
  required?: boolean,
): number | null;
export function readAmount(
  value: unknown,
  label: string,
  required = false,
): number | null {
  if (isBlank(value)) {
    if (required) throw userError(label + " is required.");
    return null;
  }
  const n = parseAmount(value);
  if (n === null) throw userError(label + " must be a number of 0 or more.");
  if (n > MAX_AMOUNT)
    throw userError(label + " must be " + MAX_AMOUNT + " or less.");
  return n;
}

/** True when text is "YYYY-MM-DD" naming a real Gregorian day; plain arithmetic avoids timezone parsing. */
export function isCalendarDay(text: string): boolean {
  if (!ISO_DAY_PATTERN.test(text)) return false;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  // Postgres has no year 0.
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const monthDays = [
    31,
    leap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day <= (monthDays[month - 1] ?? 0);
}

/** Validates an optional "YYYY-MM-DD" date; '' when blank. */
export function readIsoDay(value: unknown, label: string): string {
  const text = readText(value, label, 10, false);
  if (text && !isCalendarDay(text))
    throw userError(label + " must be a date (YYYY-MM-DD).");
  return text;
}

/** Formats a Date as "YYYY-MM-DD" in the local timezone (toISOString would use UTC). */
export function localIsoDay(
  date: Pick<Date, "getFullYear" | "getMonth" | "getDate">,
): string {
  const pad = (n: number): string => (n < 10 ? "0" : "") + n;
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate())
  );
}
