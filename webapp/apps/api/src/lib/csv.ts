import { cellText } from "@hobbystall/shared";

export type CsvValue = string | number | null | undefined;

const NEEDS_QUOTES = /[",\r\n]/;

/** One RFC 4180 field. Text gets `cellText` formula escaping; numbers are written as-is. */
export function csvField(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "";
  const text = cellText(value);
  return NEEDS_QUOTES.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function csvRow(values: readonly CsvValue[]): string {
  return values.map(csvField).join(",") + "\r\n";
}

/** UTF-8 BOM so spreadsheet apps read accents (Poké Ball) correctly. */
export const CSV_BOM = "﻿";
