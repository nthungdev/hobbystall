import type { ImportKind } from "../schemas/imports";
import type { ProductKind } from "../schemas/products";
import type { Variant } from "../trade/variants";

export type ImportCellValue = string | number | null;

/** One source row: `data` is null when the row has errors. */
export interface ImportRowResult<T> {
  /** 1-based source row number (as shown in the sheet). */
  row: number;
  data: T | null;
  /** Mapped cells for the preview grid: parsed values where valid, raw text otherwise. */
  values: Record<string, ImportCellValue>;
  errors: string[];
  warnings: string[];
}

export interface ImportProductRef {
  name: string;
  variant: Variant;
}

export interface TransactionImportData {
  type: "buy" | "sell";
  date: string;
  product: ImportProductRef;
  /** Buys only: the first buy with a category sets the product's category. */
  category: string | null;
  quantity: number;
  unitPrice: number;
  total: number;
  marketPrice: number | null;
  counterparty: string | null;
  note: string;
}

/** One legacy Conversions row, imported as a one-line conversion (D1). */
export interface ConversionImportData {
  date: string;
  from: ImportProductRef;
  fromQty: number;
  to: ImportProductRef;
  toQty: number;
  costTransferred: number;
  note: string;
}

export interface CounterpartyImportData {
  kind: "supplier" | "customer";
  name: string;
}

export interface CatalogImportData {
  product: ImportProductRef;
  category: string | null;
  kind: ProductKind;
}

interface ParsedBase<K extends ImportKind, T> {
  kind: K;
  /** 1-based header row used. */
  headerRow: number;
  rows: ImportRowResult<T>[];
}

export type ParsedImport =
  | ParsedBase<"buy" | "sell", TransactionImportData>
  | ParsedBase<"conversions", ConversionImportData>
  | ParsedBase<"config", CounterpartyImportData>
  | ParsedBase<"product_list" | "sealed_list", CatalogImportData>;

export interface ParseImportOptions {
  /** 1-based header row; detected when omitted. */
  headerRow?: number;
  /** Split `Name (Holofoil)` cells into name + variant (default true). */
  splitVariants?: boolean;
  /** "YYYY-MM-DD" used for blank dates (today in APP_TIMEZONE). */
  today: string;
}
