import { normalizeKey } from "../core/text";
import type { ImportRowIssue } from "../schemas/imports";
import { displayName } from "../trade/variants";
import type {
  ImportProductRef,
  ParsedImport,
  TransactionImportData,
} from "./types";

export interface ImportIssues {
  rowCount: number;
  errorCount: number;
  warningCount: number;
  errors: ImportRowIssue[];
  warnings: ImportRowIssue[];
}

/** Row counts plus one issue per row error and warning. `errorCount` counts rows, not messages. */
export function importIssues(parsed: ParsedImport): ImportIssues {
  const errors: ImportRowIssue[] = [];
  const warnings: ImportRowIssue[] = [];
  let errorCount = 0;
  let warningCount = 0;
  for (const row of parsed.rows) {
    if (row.errors.length > 0) errorCount++;
    if (row.warnings.length > 0) warningCount++;
    for (const message of row.errors) errors.push({ row: row.row, message });
    for (const message of row.warnings)
      warnings.push({ row: row.row, message });
  }
  return {
    rowCount: parsed.rows.length,
    errorCount,
    warningCount,
    errors,
    warnings,
  };
}

/** `products.name_key` of an import product reference. */
export function productKey(ref: ImportProductRef): string {
  return normalizeKey(displayName(ref.name, ref.variant));
}

/** Distinct products referenced by valid rows, in first-seen order. */
export function importProductRefs(parsed: ParsedImport): ImportProductRef[] {
  const out = new Map<string, ImportProductRef>();
  const add = (ref: ImportProductRef): void => {
    const key = productKey(ref);
    if (!out.has(key)) out.set(key, ref);
  };
  for (const row of parsed.rows) {
    const data = row.data;
    if (!data) continue;
    if ("product" in data) add(data.product);
    if ("from" in data) {
      add(data.from);
      add(data.to);
    }
  }
  return [...out.values()];
}

export interface ImportCounterpartyRef {
  kind: "supplier" | "customer";
  name: string;
}

/** `kind:lower(name)`, matching `unique(kind, lower(name))`. */
export function counterpartyKey(ref: ImportCounterpartyRef): string {
  return ref.kind + ":" + ref.name.trim().toLowerCase();
}

function counterpartyRefFromData(
  data: NonNullable<ParsedImport["rows"][number]["data"]>,
): ImportCounterpartyRef | null {
  if (
    "kind" in data &&
    (data.kind === "supplier" || data.kind === "customer")
  ) {
    return { kind: data.kind, name: data.name };
  }
  if ("type" in data && data.counterparty) {
    return {
      kind: data.type === "buy" ? "supplier" : "customer",
      name: data.counterparty,
    };
  }
  return null;
}

/** Distinct counterparties referenced by valid rows, in first-seen order. */
export function importCounterpartyRefs(
  parsed: ParsedImport,
): ImportCounterpartyRef[] {
  const out = new Map<string, ImportCounterpartyRef>();
  for (const row of parsed.rows) {
    if (!row.data) continue;
    const ref = counterpartyRefFromData(row.data);
    if (!ref) continue;
    const key = counterpartyKey(ref);
    if (!out.has(key)) out.set(key, ref);
  }
  return [...out.values()];
}

export interface LedgerKeyParts {
  type: "buy" | "sell";
  date: string;
  /** `products.name_key`. */
  productKey: string;
  quantity: number;
  unitPrice: number;
  counterparty: string | null;
}

/**
 * Identity used to flag rows already in the ledger: date + product + qty + price + where (UX § 2.9).
 * Counterparty compares case- and whitespace-insensitively.
 */
export function ledgerDuplicateKey(parts: LedgerKeyParts): string {
  return [
    parts.type,
    parts.date,
    parts.productKey,
    parts.quantity,
    parts.unitPrice.toFixed(2),
    normalizeKey(parts.counterparty ?? ""),
  ].join("|");
}

/** `ledgerDuplicateKey` of a parsed Buy/Sell row. */
export function transactionDuplicateKey(
  row: Pick<
    TransactionImportData,
    "type" | "date" | "product" | "quantity" | "unitPrice" | "counterparty"
  >,
): string {
  return ledgerDuplicateKey({ ...row, productKey: productKey(row.product) });
}
