import type { KeywordMap } from "../core/detect-columns";
import {
  MAX_NOTE_LENGTH,
  MAX_TEXT_LENGTH,
  userError,
} from "../core/validation";
import { NO_CATEGORY } from "../inventory/compute";
import {
  BUY_SCAN_KEYWORDS,
  SELL_SCAN_KEYWORDS,
} from "../inventory/sheet-columns";
import { BUY_KEYWORDS, SELL_KEYWORDS } from "../trade/sheet-columns";
import {
  cellAt,
  isBlankCell,
  RowContext,
  readDateCell,
  readMoneyCell,
  readQuantityCell,
  readTextCell,
  resolveColumns,
  roundCents,
} from "./cells";
import { splitVariant } from "./split-variant";
import type {
  ImportRowResult,
  ParseImportOptions,
  TransactionImportData,
} from "./types";

type ScanKey = "name" | "qty" | "price" | "total";
type ExtraKey = "date" | "counterparty" | "marketPrice" | "note";
type ColumnKey = ScanKey | ExtraKey | "category";

interface TransactionLayout {
  type: "buy" | "sell";
  /** Inventory scan keywords: they pick the header row and the name/qty/price/total(/category) columns. */
  scan: KeywordMap<string>;
  extra: KeywordMap<ExtraKey>;
  priceLabel: string;
  totalLabel: string;
  counterpartyLabel: string;
}

const BUY_LAYOUT: TransactionLayout = {
  type: "buy",
  scan: BUY_SCAN_KEYWORDS,
  extra: {
    date: BUY_KEYWORDS.date,
    counterparty: [...BUY_KEYWORDS.where, "supplier", "source"],
    marketPrice: BUY_KEYWORDS.marketPrice,
    note: BUY_KEYWORDS.note,
  },
  priceLabel: "Price",
  totalLabel: "Total",
  counterpartyLabel: "Where",
};

const SELL_LAYOUT: TransactionLayout = {
  type: "sell",
  scan: SELL_SCAN_KEYWORDS,
  extra: {
    date: SELL_KEYWORDS.date,
    counterparty: [...SELL_KEYWORDS.customer, "buyer"],
    marketPrice: SELL_KEYWORDS.marketPrice,
    note: SELL_KEYWORDS.note,
  },
  priceLabel: "Price",
  totalLabel: "Total",
  counterpartyLabel: "Customer",
};

export const LAYOUTS = { buy: BUY_LAYOUT, sell: SELL_LAYOUT } as const;

export interface ParsedTransactions {
  kind: "buy" | "sell";
  headerRow: number;
  rows: ImportRowResult<TransactionImportData>[];
}

function computeRowTotal(
  ctx: RowContext,
  quantity: number | null,
  price: number | null,
  totalCell: number | null,
  rawPrice: string,
): number | null {
  if (totalCell !== null && totalCell > 0 && isBlankCell(rawPrice)) {
    ctx.values.unitPrice = null;
    ctx.errors.push("Price is blank but Total is set. Enter the unit price.");
  }
  if (quantity === null || price === null || ctx.errors.length > 0) return null;

  // The unrounded price: 4 × 49.625 is 198.50, while 4 × the stored 49.63 would be 198.52.
  const total = roundCents(quantity * price);
  ctx.values.total = total;
  if (totalCell !== null && roundCents(totalCell) !== total) {
    ctx.warnings.push(
      `Total in the file is ${totalCell.toFixed(2)}; using qty × price = ${total.toFixed(2)}.`,
    );
  }
  return total;
}

function readBuyCategory(
  ctx: RowContext,
  layout: TransactionLayout,
  rawCategory: string,
): string | null {
  if (layout.type !== "buy") return null;
  return ctx.capture("category", rawCategory, () => {
    const text = readTextCell(rawCategory, "Category", MAX_TEXT_LENGTH);
    // The sheet never takes 'N/A' as a category (it is the "none" placeholder).
    return text && text !== NO_CATEGORY ? text : null;
  });
}

function parseTransactionRow(
  rowNumber: number,
  cells: readonly string[],
  rawName: string,
  layout: TransactionLayout,
  at: (key: ColumnKey) => number,
  options: ParseImportOptions,
): ImportRowResult<TransactionImportData> {
  const ctx = new RowContext(rowNumber);
  const cell = (key: ColumnKey): string => cellAt(cells, at(key));

  const date = readDateCell(ctx, cell("date"), options.today);
  const counterparty = ctx.capture(
    "counterparty",
    cell("counterparty"),
    () =>
      readTextCell(
        cell("counterparty"),
        layout.counterpartyLabel,
        MAX_TEXT_LENGTH,
      ) || null,
  );
  const product = ctx.capture("product", rawName, () => {
    const split = splitVariant(rawName, options.splitVariants ?? true);
    return {
      ...split,
      name: readTextCell(split.name, "Product name", MAX_TEXT_LENGTH, true),
    };
  });
  if (product) {
    ctx.values.product = product.name;
    ctx.values.variant = product.variant;
  }
  const category = readBuyCategory(ctx, layout, cell("category"));
  const quantity = ctx.capture("quantity", cell("qty"), () =>
    readQuantityCell(cell("qty"), "Quantity"),
  );
  const rawPrice = cell("price");
  const price = ctx.capture(
    "unitPrice",
    rawPrice,
    () => readMoneyCell(rawPrice, layout.priceLabel) ?? 0,
  );
  const unitPrice = price === null ? null : roundCents(price);
  if (unitPrice !== null) ctx.values.unitPrice = unitPrice;
  const marketPrice = ctx.capture("marketPrice", cell("marketPrice"), () => {
    const n = readMoneyCell(cell("marketPrice"), "Market price");
    return n === null ? null : roundCents(n);
  });
  const totalCell = ctx.capture("total", cell("total"), () =>
    readMoneyCell(cell("total"), layout.totalLabel),
  );
  const note = ctx.capture("note", cell("note"), () =>
    readTextCell(cell("note"), "Note", MAX_NOTE_LENGTH),
  );
  const total = computeRowTotal(ctx, quantity, price, totalCell, rawPrice);

  const valid =
    date !== null &&
    product !== null &&
    quantity !== null &&
    unitPrice !== null &&
    total !== null &&
    note !== null;

  return ctx.result(
    valid
      ? {
          type: layout.type,
          date,
          product,
          category,
          quantity,
          unitPrice,
          total,
          marketPrice,
          counterparty,
          note,
        }
      : null,
  );
}

/**
 * Buy History / Sell History rows: rows without a product name are skipped, a blank qty is 1, and the total is
 * always qty × price. Unlike the sheet's Update Inventory, the Total cell is only checked: a different value is a
 * warning, and a Total without a price is a row error. Fractional or non-positive quantities are row errors (D2).
 */
export function parseTransactions(
  layout: TransactionLayout,
  grid: readonly (readonly string[])[],
  options: ParseImportOptions,
): ParsedTransactions {
  const { headerRowIdx, indices } = resolveColumns(
    grid,
    layout.scan,
    layout.extra,
    options.headerRow,
  );
  const col: Readonly<Record<string, number | undefined>> = indices;
  const at = (key: ColumnKey): number => col[key] ?? -1;
  if (at("name") === -1)
    throw userError(
      "Couldn't find the product name column. Check the header row.",
    );

  const rows: ImportRowResult<TransactionImportData>[] = [];
  for (let r = headerRowIdx + 1; r < grid.length; r++) {
    const cells = grid[r];
    const rawName = cellAt(cells, at("name"));
    if (isBlankCell(rawName)) continue;
    rows.push(parseTransactionRow(r + 1, cells, rawName, layout, at, options));
  }
  return { kind: layout.type, headerRow: headerRowIdx + 1, rows };
}
