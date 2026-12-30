import { isObject } from "../core/text";
import {
  MAX_NOTE_LENGTH,
  MAX_TEXT_LENGTH,
  readAmount,
  readIsoDay,
  readText,
  userError,
} from "../core/validation";
import { isVariant, type Variant } from "./variants";

export const TRANSACTION_TYPES = ["BUY", "SELL"] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export interface ValidTransaction {
  type: TransactionType;
  name: string;
  category: string;
  variant: Variant;
  quantity: number;
  price: number;
  marketPrice: number | null;
  where: string;
  /** "YYYY-MM-DD" or '' (today). */
  date: string;
  note: string;
}

/** Validates a raw trade-form transaction; throws user errors with the legacy messages. Text is trimmed. */
export function validateTransaction(data: unknown): ValidTransaction {
  if (!isObject(data)) throw userError("Invalid transaction.");
  const type = data.type;
  if (type !== "BUY" && type !== "SELL")
    throw userError("Transaction type must be BUY or SELL.");
  const variant =
    readText(data.variant, "Variant", MAX_TEXT_LENGTH, false) || "Normal";
  if (!isVariant(variant)) throw userError("Unknown variant.");
  const name = readText(data.name, "Product name", MAX_TEXT_LENGTH, true);
  const category = readText(data.category, "Category", MAX_TEXT_LENGTH, true);
  const quantity = readAmount(data.quantity, "Quantity", true);
  // The legacy inventory rebuild counts a 0 quantity as 1, so it must never be stored.
  if (quantity <= 0) throw userError("Quantity must be more than 0.");
  const price = readAmount(data.price, "Price", true);
  return {
    type,
    name,
    category,
    variant,
    quantity,
    price,
    marketPrice: readAmount(data.marketPrice, "Market price", false),
    where: readText(
      data.where,
      type === "BUY" ? "Where" : "Customer",
      MAX_TEXT_LENGTH,
      false,
    ),
    date: readIsoDay(data.date, "Date"),
    note: readText(data.note, "Note", MAX_NOTE_LENGTH, false),
  };
}
