import { MAX_TEXT_LENGTH, userError } from "../core/validation";
import { padProductNumber } from "../trade/pokewallet-mapping";
import { cellAt, RowContext, readTextCell } from "./cells";
import type {
  CatalogImportData,
  ImportRowResult,
  ParseImportOptions,
} from "./types";

export interface ParsedCatalog {
  kind: "product_list" | "sealed_list";
  headerRow: number;
  rows: ImportRowResult<CatalogImportData>[];
}

/**
 * Product List (A category, B card name, C number → `Name 001/165`) or Sealed List (A category,
 * B product name) rows, read like `masterProducts`. Rows without a name are skipped.
 */
export function parseCatalog(
  kind: ParsedCatalog["kind"],
  grid: readonly (readonly string[])[],
  options: Pick<ParseImportOptions, "headerRow">,
): ParsedCatalog {
  const headerRowIdx = (options.headerRow ?? 1) - 1;
  if (headerRowIdx < 0 || headerRowIdx >= grid.length)
    throw userError(
      "Header row " + (headerRowIdx + 1) + " is past the end of the file.",
    );
  const rows: ImportRowResult<CatalogImportData>[] = [];
  for (let r = headerRowIdx + 1; r < grid.length; r++) {
    const cells = grid[r];
    const baseName = cellAt(cells, 1).trim();
    if (baseName === "") continue;
    const ctx = new RowContext(r + 1);
    const number = kind === "product_list" ? cellAt(cells, 2).trim() : "";
    const fullName =
      number !== "" ? baseName + " " + padProductNumber(number) : baseName;
    const name = ctx.capture("product", fullName, () =>
      readTextCell(fullName, "Product name", MAX_TEXT_LENGTH, true),
    );
    const rawCategory = cellAt(cells, 0);
    const category = ctx.capture(
      "category",
      rawCategory,
      () => readTextCell(rawCategory, "Category", MAX_TEXT_LENGTH) || null,
    );
    rows.push(
      ctx.result(
        name !== null
          ? {
              product: { name, variant: "Normal" },
              category,
              kind: kind === "product_list" ? "card" : "sealed",
            }
          : null,
      ),
    );
  }
  return { kind, headerRow: headerRowIdx + 1, rows };
}
