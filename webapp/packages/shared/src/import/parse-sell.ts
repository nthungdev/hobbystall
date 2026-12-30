import {
  LAYOUTS,
  type ParsedTransactions,
  parseTransactions,
} from "./parse-transactions";
import type { ParseImportOptions } from "./types";

/** Sell History tab rows (the Category and % columns are not imported). */
export function parseSell(
  grid: readonly (readonly string[])[],
  options: ParseImportOptions,
): ParsedTransactions {
  return parseTransactions(LAYOUTS.sell, grid, options);
}
