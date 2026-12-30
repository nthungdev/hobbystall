import {
  CONVERSIONS_HEADERS,
  type conversionListQuerySchema,
  type ExportKind,
  INVENTORY_HEADERS,
  type inventoryListQuerySchema,
  type transactionListQuerySchema,
} from "@hobbystall/shared";
import type { z } from "zod";
import type { Executor } from "../db/client";
import { CSV_BOM, type CsvValue, csvRow } from "../lib/csv";
import { validationError } from "../lib/errors";
import { listConversions } from "./conversions";
import { listInventory } from "./inventory";
import { listTransactions } from "./transactions";

const BATCH = 1000;
export const MAX_EXPORT_ROWS = 100_000;

// Sheet tab headers (the "%" column is never exported), so a filtered export re-imports into the same tab.
const BUY_EXPORT_HEADERS = [
  "Date",
  "Where",
  "Product name",
  "Category",
  "Qty",
  "Price/Item",
  "Market Price",
  "Total",
  "Note",
  "Original Product Name",
];
const SELL_EXPORT_HEADERS = [
  "Date",
  "Customer",
  "Product Name",
  "Category",
  "Qty",
  "Sell Price / Unit",
  "Market price",
  "Total Revenue",
  "note",
  "Original Product Name",
];
const LEDGER_EXPORT_HEADERS = [
  "Date",
  "Type",
  "Where / Customer",
  "Product Name",
  "Category",
  "Qty",
  "Price",
  "Market Price",
  "Total",
  "Note",
  "Voided",
  "Original Product Name",
];

async function collect<T>(
  fetchPage: (limit: number, offset: number) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += BATCH) {
    const page = await fetchPage(BATCH, offset);
    out.push(...page);
    if (out.length > MAX_EXPORT_ROWS)
      throw validationError(
        "Too many rows to export. Narrow the filters and try again.",
      );
    if (page.length < BATCH) return out;
  }
}

type TransactionExportQuery = Omit<
  z.output<typeof transactionListQuerySchema>,
  "page" | "pageSize"
>;
type ConversionExportQuery = Omit<
  z.output<typeof conversionListQuerySchema>,
  "page" | "pageSize"
>;
type InventoryExportQuery = Omit<
  z.output<typeof inventoryListQuerySchema>,
  "page" | "pageSize"
>;

export async function transactionsCsv(
  db: Executor,
  query: TransactionExportQuery,
): Promise<string> {
  const rows = await collect(
    async (limit, offset) =>
      (await listTransactions(db, query, limit, offset)).rows,
  );
  const header =
    query.type === "buy"
      ? BUY_EXPORT_HEADERS
      : query.type === "sell"
        ? SELL_EXPORT_HEADERS
        : LEDGER_EXPORT_HEADERS;
  let out = CSV_BOM + csvRow(header);
  for (const t of rows) {
    const shared: CsvValue[] = [
      t.product.displayName,
      t.product.category,
      t.quantity,
      t.unitPrice,
      t.marketPrice,
      t.total,
      t.note,
    ];
    const [name, category, qty, price, market, total, note] = shared;
    out += query.type
      ? csvRow([
          t.occurredOn,
          t.counterparty?.name ?? "",
          ...shared,
          t.originalProductName ?? "",
        ])
      : csvRow([
          t.occurredOn,
          t.type.toUpperCase(),
          t.counterparty?.name ?? "",
          name,
          category,
          qty,
          price,
          market,
          total,
          note,
          t.voidedAt ? "yes" : "",
          t.originalProductName ?? "",
        ]);
  }
  return out;
}

export async function conversionsCsv(
  db: Executor,
  query: ConversionExportQuery,
): Promise<string> {
  const rows = await collect(
    async (limit, offset) =>
      (await listConversions(db, query, limit, offset)).rows,
  );
  let out = CSV_BOM + csvRow(CONVERSIONS_HEADERS);
  for (const c of rows) {
    for (const line of c.lines) {
      out += csvRow([
        c.occurredOn,
        c.fromProduct.displayName,
        c.fromQty,
        line.product.displayName,
        line.toQty,
        line.costTransferred,
        line.unitCostAfter,
        c.note,
      ]);
    }
  }
  return out;
}

export async function inventoryCsv(
  db: Executor,
  query: InventoryExportQuery,
): Promise<string> {
  const rows = await collect(
    async (limit, offset) =>
      (await listInventory(db, query, limit, offset)).rows,
  );
  let out = CSV_BOM + csvRow(INVENTORY_HEADERS);
  for (const r of rows) {
    out += csvRow([
      r.name,
      r.category,
      r.inStock,
      r.avgBuyCost,
      r.inventoryValue,
      r.sellQty,
      r.avgSoldPrice,
      r.totalProfit,
      r.profitMargin,
    ]);
  }
  return out;
}

/** Latin letters that Unicode does not split into a plain letter and an accent. */
const PLAIN_LETTERS: Record<string, string> = {
  đ: "d",
  ð: "d",
  ø: "o",
  ł: "l",
  ı: "i",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  þ: "th",
};

/** Starts with the app name in plain letters, so the header needs no escaping. */
export function exportFilename(
  appName: string,
  kind: ExportKind,
  today: string,
): string {
  const prefix = appName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[đðøłıßæœþ]/g, (letter) => PLAIN_LETTERS[letter]!)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return [prefix || "export", kind, today].join("-") + ".csv";
}
