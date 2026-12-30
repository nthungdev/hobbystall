import { z } from "zod";
import { MAX_NOTE_LENGTH, MAX_TEXT_LENGTH } from "../core/validation";
import {
  idParamSchema,
  pageQuery,
  sortParam,
  userRefSchema,
  voidStateShape,
} from "./common";
import { counterpartySummarySchema } from "./counterparties";
import {
  amountValue,
  dayValue,
  money,
  optionalIsoDay,
  optionalMoney,
  optionalText,
  quantity,
  queryDay,
  queryFlag,
  querySearch,
  timestamp,
  totalValue,
} from "./fields";
import { productRefSchema, productSummarySchema } from "./products";
import { warningSchema } from "./warnings";

export const transactionTypeSchema = z.enum(["buy", "sell"]);
export type TransactionKind = z.infer<typeof transactionTypeSchema>;

const counterpartyIdField = z
  .uuid({ error: "Invalid counterparty." })
  .nullish();

function transactionBody<T extends "BUY" | "SELL">(type: T) {
  const whereLabel = type === "BUY" ? "Where" : "Customer";
  return z.object({
    type: z.literal(type),
    date: optionalIsoDay("Date"),
    product: productRefSchema,
    quantity: quantity("Quantity"),
    unitPrice: money("Price"),
    marketPrice: optionalMoney("Market price"),
    /** An existing supplier (BUY) or customer (SELL); wins over counterpartyName. */
    counterpartyId: counterpartyIdField,
    /** Found or created as a supplier (BUY) or customer (SELL). */
    counterpartyName: optionalText(whereLabel, MAX_TEXT_LENGTH),
    note: optionalText("Note", MAX_NOTE_LENGTH),
  });
}

// POST /transactions · POST /transactions/:id/amend
export const createTransactionRequestSchema = z.discriminatedUnion(
  "type",
  [transactionBody("BUY"), transactionBody("SELL")],
  {
    error: (iss) =>
      iss.input !== null && typeof iss.input === "object"
        ? "Transaction type must be BUY or SELL."
        : "Invalid transaction.",
  },
);
export type CreateTransactionRequestInput = z.input<
  typeof createTransactionRequestSchema
>;
export type CreateTransactionRequest = z.output<
  typeof createTransactionRequestSchema
>;
export const amendTransactionRequestSchema = createTransactionRequestSchema;

export const transactionSchema = z.object({
  id: z.uuid(),
  type: transactionTypeSchema,
  occurredOn: dayValue,
  product: productSummarySchema,
  originalProductName: z.string().nullable(),
  originalProductSetName: z.string().nullable(),
  quantity: z.number().int().min(1),
  unitPrice: amountValue,
  total: totalValue,
  marketPrice: amountValue.nullable(),
  counterparty: counterpartySummarySchema.nullable(),
  note: z.string(),
  needsAttention: z.boolean(),
  createdBy: userRefSchema.nullable(),
  createdAt: timestamp,
  ...voidStateShape,
  sourceRow: z.number().int().nullable(),
});
export type Transaction = z.infer<typeof transactionSchema>;

export const createTransactionResponseSchema = z.object({
  transaction: transactionSchema,
  stockAfter: z.number().int(),
  warnings: z.array(warningSchema).optional(),
});
export type CreateTransactionResponse = z.infer<
  typeof createTransactionResponseSchema
>;
export const amendTransactionResponseSchema = createTransactionResponseSchema;

// GET /transactions
export const TRANSACTION_SORT_FIELDS = [
  "occurredOn",
  "createdAt",
  "product",
  "quantity",
  "unitPrice",
  "total",
  "counterparty",
] as const;
export const transactionListQuerySchema = z.object({
  ...pageQuery,
  sort: sortParam(TRANSACTION_SORT_FIELDS),
  type: transactionTypeSchema.optional(),
  from: queryDay("From"),
  to: queryDay("To"),
  productId: z.uuid({ error: "Invalid product." }).optional(),
  counterpartyId: z.uuid({ error: "Invalid counterparty." }).optional(),
  q: querySearch,
  needsAttention: queryFlag,
  includeVoided: queryFlag,
});
export type TransactionListQuery = z.input<typeof transactionListQuerySchema>;
export const transactionListResponseSchema = z.array(transactionSchema);

// GET /transactions/:id
export const transactionParamsSchema = idParamSchema;
export const transactionResponseSchema = transactionSchema;

// POST /transactions/:id/void · /unvoid
export const voidRequestSchema = z.object({
  reason: optionalText("Reason", 500),
});
export type VoidRequest = z.input<typeof voidRequestSchema>;
export const voidTransactionResponseSchema = transactionSchema;
export const unvoidTransactionResponseSchema = transactionSchema;

export const assignTransactionRequestSchema = z.object({
  userId: z.uuid({ error: "Invalid user." }),
});
