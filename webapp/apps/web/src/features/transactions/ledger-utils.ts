import {
  apiRoutes,
  type CreateTransactionRequestInput,
  cellText,
  hasRole,
  type Role,
  type Transaction,
  type Variant,
} from "@hobbystall/shared";

export type AmendPatch = Partial<{
  occurredOn: string;
  counterpartyId: string | null;
  variant: Variant;
  quantity: number;
  unitPrice: number;
  marketPrice: number | null;
  note: string;
}>;

/** Full amend body from a row plus the edited fields (amend = void + replacement). */
export function amendBody(
  t: Transaction,
  patch: AmendPatch,
): CreateTransactionRequestInput {
  const variant = patch.variant ?? t.product.variant;
  const product =
    variant === t.product.variant
      ? { id: t.product.id }
      : {
          name: t.product.name,
          variant,
          category: t.product.category,
          setName: t.product.setName,
          kind: t.product.kind,
          cardNumber: t.product.cardNumber,
          pokewalletCardId: t.product.pokewalletCardId,
        };
  const counterpartyId =
    "counterpartyId" in patch
      ? patch.counterpartyId
      : (t.counterparty?.id ?? null);
  return {
    type: t.type === "buy" ? "BUY" : "SELL",
    date: patch.occurredOn ?? t.occurredOn,
    product,
    quantity: patch.quantity ?? t.quantity,
    unitPrice: patch.unitPrice ?? t.unitPrice,
    marketPrice: "marketPrice" in patch ? patch.marketPrice : t.marketPrice,
    counterpartyId,
    note: patch.note ?? t.note,
  };
}

/** Optimistic view of a row after an edit, shown until the server answers. */
export function patchedRow(
  t: Transaction,
  patch: AmendPatch,
  counterpartyName?: string,
): Transaction {
  const quantity = patch.quantity ?? t.quantity;
  const unitPrice = patch.unitPrice ?? t.unitPrice;
  return {
    ...t,
    occurredOn: patch.occurredOn ?? t.occurredOn,
    quantity,
    unitPrice,
    total: Math.round(quantity * unitPrice * 100) / 100,
    marketPrice:
      "marketPrice" in patch ? (patch.marketPrice ?? null) : t.marketPrice,
    note: patch.note ?? t.note,
    product: patch.variant
      ? { ...t.product, variant: patch.variant }
      : t.product,
    counterparty:
      "counterpartyId" in patch
        ? patch.counterpartyId
          ? {
              id: patch.counterpartyId,
              kind: t.type === "buy" ? "supplier" : "customer",
              name: counterpartyName ?? "",
            }
          : null
        : t.counterparty,
  };
}

/** Restoring a voided row is admin-only in the API; Undo follows the route's role so it never offers a 403. */
export function canUnvoid(role: Role | undefined): boolean {
  return !!role && hasRole(role, apiRoutes["transactions.unvoid"].access);
}

const CSV_HEADERS = [
  "Date",
  "Type",
  "Where",
  "Product",
  "Set",
  "Variant",
  "Qty",
  "Price/Item",
  "Market",
  "Total",
  "Note",
];

function csvCell(value: unknown): string {
  const text = cellText(value);
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/** CSV of selected rows (ISO dates, raw numbers, formula-escaped text). */
export function transactionsCsv(rows: readonly Transaction[]): string {
  const lines = [CSV_HEADERS.join(",")];
  for (const t of rows) {
    lines.push(
      [
        t.occurredOn,
        t.type,
        t.counterparty?.name ?? "",
        t.product.name,
        t.product.setName ?? t.product.category ?? "",
        t.product.variant,
        t.quantity,
        t.unitPrice,
        t.marketPrice ?? "",
        t.total,
        t.note,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export function downloadText(
  filename: string,
  text: string,
  type = "text/csv;charset=utf-8",
): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function validateQty(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return "Quantity must be a number.";
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return "Quantity must be a number.";
  if (n <= 0) return "Quantity must be more than 0.";
  if (!Number.isInteger(n)) return "Quantity must be a whole number.";
  if (n > 1e9) return "Quantity must be 1000000000 or less.";
  return null;
}

export function validateMoney(text: string, optional = false): string | null {
  const clean = text.replace(/[$,\s]/g, "");
  if (!clean) return optional ? null : "Price must be a number of 0 or more.";
  const n = Number(clean);
  if (!Number.isFinite(n) || n < 0)
    return "Price must be a number of 0 or more.";
  if (n > 1e9) return "Price must be 1000000000 or less.";
  return null;
}
