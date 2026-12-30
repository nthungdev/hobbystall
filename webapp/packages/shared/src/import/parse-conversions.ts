import { detectColumns } from "../core/detect-columns";
import { normalizeKey } from "../core/text";
import {
  MAX_NOTE_LENGTH,
  MAX_TEXT_LENGTH,
  userError,
} from "../core/validation";
import { displayName } from "../trade/variants";
import {
  cellAt,
  isBlankCell,
  RowContext,
  readDateCell,
  readMoneyCell,
  readQuantityCell,
  readTextCell,
  roundCents,
} from "./cells";
import { splitVariant } from "./split-variant";
import type {
  ConversionImportData,
  ImportProductRef,
  ImportRowResult,
  ParseImportOptions,
} from "./types";

export const CONVERSION_KEYWORDS = {
  date: ["date"],
  from: ["from product"],
  fromQty: ["from qty", "from quantity"],
  to: ["to product"],
  toQty: ["to qty", "to quantity"],
  cost: ["cost transferred"],
  note: ["note"],
} as const;

type ConversionKey = keyof typeof CONVERSION_KEYWORDS;

// The sheet's fixed Conversions layout (CONVERSIONS_HEADERS); used when no header row is recognised.
const FIXED_COLUMNS: Readonly<Record<ConversionKey, number>> = {
  date: 0,
  from: 1,
  fromQty: 2,
  to: 3,
  toQty: 4,
  cost: 5,
  note: 7,
};

export const SAME_PRODUCT_MESSAGE =
  "The target product must be different from the source product.";

export interface ParsedConversions {
  kind: "conversions";
  headerRow: number;
  rows: ImportRowResult<ConversionImportData>[];
}

function columns(
  grid: readonly (readonly string[])[],
  headerRow?: number,
): { headerRowIdx: number; indices: Record<ConversionKey, number> } {
  if (headerRow !== undefined) {
    if (headerRow < 1 || headerRow > grid.length)
      throw userError(
        "Header row " + headerRow + " is past the end of the file.",
      );
    const found = detectColumns(
      [grid[headerRow - 1] ?? []],
      CONVERSION_KEYWORDS,
      1,
    ).indices;
    return {
      headerRowIdx: headerRow - 1,
      indices: found.from !== -1 && found.to !== -1 ? found : FIXED_COLUMNS,
    };
  }
  const found = detectColumns(grid, CONVERSION_KEYWORDS);
  if (found.indices.from !== -1 && found.indices.to !== -1) return found;
  return { headerRowIdx: 0, indices: FIXED_COLUMNS };
}

/**
 * Conversions tab rows. Each row becomes its own one-line conversion (D1), so `fromQty` leaves the source
 * once per row exactly as the sheet's Update Inventory counted it. Rows with neither product are skipped.
 */
export function parseConversions(
  grid: readonly (readonly string[])[],
  options: ParseImportOptions,
): ParsedConversions {
  const { headerRowIdx, indices } = columns(grid, options.headerRow);
  const split = options.splitVariants ?? true;
  const rows: ImportRowResult<ConversionImportData>[] = [];

  for (let r = headerRowIdx + 1; r < grid.length; r++) {
    const cells = grid[r];
    const cell = (key: ConversionKey): string => cellAt(cells, indices[key]);
    if (isBlankCell(cell("from")) && isBlankCell(cell("to"))) continue;
    const ctx = new RowContext(r + 1);

    const product = (
      key: "from" | "to",
      label: string,
    ): ImportProductRef | null => {
      const ref = ctx.capture(key, cell(key), () => {
        const parts = splitVariant(cell(key), split);
        return {
          ...parts,
          name: readTextCell(parts.name, label, MAX_TEXT_LENGTH, true),
        };
      });
      if (ref) ctx.values[key] = displayName(ref.name, ref.variant);
      return ref;
    };

    const date = readDateCell(ctx, cell("date"), options.today);
    const from = product("from", "From product");
    const fromQty = ctx.capture("fromQty", cell("fromQty"), () =>
      readQuantityCell(cell("fromQty"), "From quantity", false),
    );
    const to = product("to", "To product");
    const toQty = ctx.capture("toQty", cell("toQty"), () =>
      readQuantityCell(cell("toQty"), "To quantity", false),
    );
    const costTransferred = ctx.capture("costTransferred", cell("cost"), () =>
      roundCents(readMoneyCell(cell("cost"), "Cost transferred") ?? 0),
    );
    const note = ctx.capture("note", cell("note"), () =>
      readTextCell(cell("note"), "Note", MAX_NOTE_LENGTH),
    );
    if (
      from &&
      to &&
      normalizeKey(displayName(from.name, from.variant)) ===
        normalizeKey(displayName(to.name, to.variant))
    ) {
      ctx.errors.push(SAME_PRODUCT_MESSAGE);
    }

    const data: ConversionImportData | null =
      date !== null &&
      from &&
      fromQty !== null &&
      to &&
      toQty !== null &&
      costTransferred !== null &&
      note !== null
        ? { date, from, fromQty, to, toQty, costTransferred, note }
        : null;
    rows.push(ctx.result(data));
  }
  return { kind: "conversions", headerRow: headerRowIdx + 1, rows };
}
