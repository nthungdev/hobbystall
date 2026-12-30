import { userError } from "../core/validation";
import {
  IMPORT_PARSE_ERROR_MESSAGE,
  IMPORT_TOO_MANY_COLUMNS_MESSAGE,
  IMPORT_TOO_MANY_ROWS_MESSAGE,
  type ImportKind,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
} from "../schemas/imports";
import { readCsv } from "./csv";
import { parseBuy } from "./parse-buy";
import { parseCatalog } from "./parse-catalog";
import { parseConfig } from "./parse-config";
import { parseConversions } from "./parse-conversions";
import { parseSell } from "./parse-sell";
import type { ParsedImport, ParseImportOptions } from "./types";

/** Parses one sheet tab's values grid as the given import kind; throws UserError for unusable or oversized files. */
export function parseImport(
  kind: ImportKind,
  grid: readonly (readonly string[])[],
  options: ParseImportOptions,
): ParsedImport {
  if (grid.length > MAX_IMPORT_ROWS)
    throw userError(IMPORT_TOO_MANY_ROWS_MESSAGE);
  if (grid.some((row) => row.length > MAX_IMPORT_COLUMNS))
    throw userError(IMPORT_TOO_MANY_COLUMNS_MESSAGE);
  if (!grid.some((row) => row.some((cell) => cell.trim() !== "")))
    throw userError(IMPORT_PARSE_ERROR_MESSAGE);
  switch (kind) {
    case "buy":
      return parseBuy(grid, options);
    case "sell":
      return parseSell(grid, options);
    case "conversions":
      return parseConversions(grid, options);
    case "config":
      return parseConfig(grid, options);
    case "product_list":
    case "sealed_list":
      return parseCatalog(kind, grid, options);
  }
}

/** `parseImport` over CSV text (BOM and quoted line breaks allowed). */
export function parseImportCsv(
  kind: ImportKind,
  csv: string,
  options: ParseImportOptions,
): ParsedImport {
  return parseImport(kind, readCsv(csv), options);
}
