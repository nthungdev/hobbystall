import { z } from "zod";
import { pageQuery, sortParam } from "./common";
import {
  amountValue,
  dayValue,
  idSchema,
  querySearch,
  signedNumber,
  timestamp,
} from "./fields";
import { productKindSchema, variantSchema } from "./products";

export const STOCK_FILTERS = [
  "all",
  "positive",
  "zero",
  "negative",
  "low",
] as const;
export const stockFilterSchema = z.enum(STOCK_FILTERS, {
  error: "Stock must be all, positive, zero, negative or low.",
});
export type StockFilter = z.infer<typeof stockFilterSchema>;

/** One `inventory_summary` row plus catalog fields; market values are null without a cached market price. */
export const inventoryRowSchema = z.object({
  productId: idSchema,
  name: z.string(),
  category: z.string(),
  variant: variantSchema,
  kind: productKindSchema,
  setName: z.string().nullable(),
  cardNumber: z.string().nullable(),
  pokewalletCardId: z.string().nullable(),
  inStock: z.number().int(),
  avgBuyCost: z.number().min(0),
  inventoryValue: signedNumber,
  sellQty: z.number().int().min(0),
  avgSoldPrice: z.number().min(0),
  totalProfit: signedNumber,
  profitMargin: signedNumber,
  lowStockThreshold: z.number().int().min(0),
  marketPrice: amountValue.nullable(),
  marketPriceAt: timestamp.nullable(),
  marketValue: signedNumber.nullable(),
  unrealizedPnl: signedNumber.nullable(),
});
export type InventoryRow = z.infer<typeof inventoryRowSchema>;

/** `meta.totals` of GET /inventory over the whole filtered set. */
export const inventoryTotalsSchema = z.object({
  items: z.number().int().min(0),
  inStock: z.number().int(),
  inventoryValue: signedNumber,
  marketValue: signedNumber,
  unrealizedPnl: signedNumber,
  totalProfit: signedNumber,
  itemsWithoutMarketPrice: z.number().int().min(0),
});
export type InventoryTotals = z.infer<typeof inventoryTotalsSchema>;

// GET /inventory
export const INVENTORY_SORT_FIELDS = [
  "name",
  "category",
  "inStock",
  "avgBuyCost",
  "inventoryValue",
  "sellQty",
  "avgSoldPrice",
  "totalProfit",
  "profitMargin",
  "marketValue",
  "unrealizedPnl",
] as const;
/** Most products one `productIds` filter can name; keeps the URL well under the 8 kB nginx limit. */
export const MAX_INVENTORY_PRODUCT_IDS = 100;
export const inventoryListQuerySchema = z.object({
  ...pageQuery,
  sort: sortParam(INVENTORY_SORT_FIELDS),
  q: querySearch,
  category: querySearch,
  stock: stockFilterSchema.default("all"),
  /** Comma-separated product ids; products without inventory are left out of the response. */
  productIds: z
    .string()
    .transform((value) => value.split(","))
    .pipe(
      z
        .array(idSchema)
        .max(
          MAX_INVENTORY_PRODUCT_IDS,
          `Ask for at most ${MAX_INVENTORY_PRODUCT_IDS} products at a time.`,
        ),
    )
    .optional(),
});
export type InventoryListQuery = z.input<typeof inventoryListQuerySchema>;
export const inventoryListResponseSchema = z.array(inventoryRowSchema);

// GET /inventory/:productId
export const MOVEMENT_KINDS = [
  "buy",
  "sell",
  "convert_in",
  "convert_out",
] as const;
export const movementKindSchema = z.enum(MOVEMENT_KINDS);
export const inventoryMovementSchema = z.object({
  date: dayValue,
  kind: movementKindSchema,
  refId: idSchema,
  qtyDelta: z.number().int(),
  /** Cost in for buys and convert_in, revenue for sells, 0 for convert_out. */
  amount: z.number().min(0),
  runningStock: z.number().int(),
});
export type InventoryMovementRow = z.infer<typeof inventoryMovementSchema>;
export const inventoryDetailParamsSchema = z.object({ productId: idSchema });
export const inventoryDetailResponseSchema = z.object({
  row: inventoryRowSchema.nullable(),
  movements: z.array(inventoryMovementSchema),
});
export type InventoryDetail = z.infer<typeof inventoryDetailResponseSchema>;
