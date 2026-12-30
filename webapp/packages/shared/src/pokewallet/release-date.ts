import { toText } from "../core/text";

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TEXT_DATE_RE = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?,?\s+(\d{4})$/i;

/** Parses "28th March, 2025" or "2025-03-28" into a sortable YYYYMMDD number; null when unrecognized. */
export function parseReleaseDate(value: unknown): number | null {
  const text = toText(value).trim();
  let year: number;
  let month: number;
  let day: number;
  const iso = ISO_DATE_RE.exec(text);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const match = TEXT_DATE_RE.exec(text);
    if (!match) return null;
    const key = (match[2] ?? "").toLowerCase();
    if (!Object.hasOwn(MONTHS, key)) return null;
    day = Number(match[1]);
    month = MONTHS[key] ?? 0;
    year = Number(match[3]);
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return year * 10000 + month * 100 + day;
}
