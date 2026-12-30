import { detectColumns, type KeywordMap } from "../core/detect-columns";
import {
  isUserError,
  readAmount,
  readText,
  userError,
} from "../core/validation";
import { parseSheetDate } from "./parse-date";
import type { ImportCellValue, ImportRowResult } from "./types";

function isCellValue(value: unknown): value is ImportCellValue {
  return (
    typeof value === "string" || typeof value === "number" || value === null
  );
}

/** Collects one row's errors, warnings and preview values while its cells are read. */
export class RowContext {
  readonly errors: string[] = [];
  readonly warnings: string[] = [];
  readonly values: Record<string, ImportCellValue> = {};

  constructor(readonly row: number) {}

  /** Runs a reader; a UserError becomes a row error and the result null. */
  capture<T>(key: string, raw: string, read: () => T): T | null {
    try {
      const value = read();
      this.values[key] = isCellValue(value) ? value : raw;
      return value;
    } catch (error) {
      if (!isUserError(error)) throw error;
      this.values[key] = raw;
      this.errors.push(error.message);
      return null;
    }
  }

  result<T>(data: T | null): ImportRowResult<T> {
    return {
      row: this.row,
      data: this.errors.length === 0 ? data : null,
      values: this.values,
      errors: this.errors,
      warnings: this.warnings,
    };
  }
}

/** Cell text at a 0-based column; '' when the column is missing (-1) or the row is short. */
export function cellAt(
  row: readonly string[] | undefined,
  index: number,
): string {
  return index < 0 || !row ? "" : (row[index] ?? "");
}

export function isBlankCell(value: string): boolean {
  return value.trim() === "";
}

/** Amount 0..MAX_AMOUNT from a sheet money cell (`$1,234.50`); null when blank. */
export function readMoneyCell(value: string, label: string): number | null {
  const cleaned = value.replace(/[$,\s]/g, "");
  return readAmount(cleaned === "" ? null : cleaned, label, false);
}

/** Whole quantity > 0 (D2); a blank cell counts as 1, as in the sheet. */
export function readQuantityCell(
  value: string,
  label: string,
  blankAsOne = true,
): number {
  if (isBlankCell(value) && blankAsOne) return 1;
  const qty = readMoneyCell(value, label);
  if (qty === null || qty <= 0)
    throw userError(label + " must be more than 0.");
  if (!Number.isInteger(qty))
    throw userError(label + " must be a whole number.");
  return qty;
}

export function readTextCell(
  value: string,
  label: string,
  max: number,
  required = false,
): string {
  return readText(value, label, max, required);
}

/** "YYYY-MM-DD" from a sheet date; blank uses `today` with a row warning. */
export function readDateCell(
  ctx: RowContext,
  value: string,
  today: string,
): string | null {
  if (isBlankCell(value)) {
    ctx.warnings.push("Date is blank; using " + today + ".");
    ctx.values.date = today;
    return today;
  }
  return ctx.capture("date", value, () => {
    const day = parseSheetDate(value);
    if (!day) throw userError("Date must be a date (M/D/YYYY or YYYY-MM-DD).");
    return day;
  });
}

/** Rounds half up to cents, as numeric(14,2) columns store it; 15 digits drop float drift (1.115 × 3 → 3.35, not 3.34). */
export function roundCents(value: number): number {
  return Math.round(Number((value * 100).toPrecision(15))) / 100;
}

export interface ResolvedColumns<K extends string> {
  /** 0-based header row index. */
  headerRowIdx: number;
  indices: Record<K, number>;
}

/**
 * Header row and column indices. The row is picked with `scanKeywords` (as the sheet's Update Inventory
 * does) unless `headerRow` (1-based) is given; `extraKeywords` are matched on that same row.
 */
export function resolveColumns<S extends string, E extends string>(
  grid: readonly (readonly string[])[],
  scanKeywords: KeywordMap<S>,
  extraKeywords: KeywordMap<E>,
  headerRow?: number,
): ResolvedColumns<S | E> {
  let headerRowIdx: number;
  if (headerRow !== undefined) {
    if (headerRow < 1 || headerRow > grid.length)
      throw userError(
        "Header row " + headerRow + " is past the end of the file.",
      );
    headerRowIdx = headerRow - 1;
  } else {
    headerRowIdx = detectColumns(grid, scanKeywords).headerRowIdx;
  }
  const header = [grid[headerRowIdx] ?? []];
  return {
    headerRowIdx,
    indices: {
      ...detectColumns(header, scanKeywords, 1).indices,
      ...detectColumns(header, extraKeywords, 1).indices,
    },
  };
}
