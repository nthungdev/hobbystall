import { isCalendarDay } from "../core/validation";

const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const ISO_DATE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/;

const pad2 = (n: string): string => n.padStart(2, "0");

/**
 * "YYYY-MM-DD" for a sheet date cell, else null. Accepts the en-US display format m/d/yyyy (as the sheet
 * writes it) and yyyy-mm-dd / yyyy/m/d; a trailing time ("11/7/2026 14:05:00") is ignored.
 */
export function parseSheetDate(value: string): string | null {
  const text = value.trim().split(/\s+/)[0] ?? "";
  let iso: string | null = null;
  const us = US_DATE.exec(text);
  if (us) iso = `${us[3]}-${pad2(us[1] ?? "")}-${pad2(us[2] ?? "")}`;
  const isoMatch = ISO_DATE.exec(text);
  if (isoMatch)
    iso = `${isoMatch[1]}-${pad2(isoMatch[2] ?? "")}-${pad2(isoMatch[3] ?? "")}`;
  return iso !== null && isCalendarDay(iso) ? iso : null;
}
