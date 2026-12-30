import {
  LAYOUTS,
  type ParsedTransactions,
  parseTransactions,
} from "./parse-transactions";
import type { ParseImportOptions } from "./types";

/** Buy History tab rows. */
export function parseBuy(
  grid: readonly (readonly string[])[],
  options: ParseImportOptions,
): ParsedTransactions {
  return parseTransactions(LAYOUTS.buy, grid, options);
}
