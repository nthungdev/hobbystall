import { z } from "zod";
import {
  dayValue,
  idSchema,
  queryDay,
  signedNumber,
  timestamp,
} from "./fields";

const periodShape = {
  from: queryDay("From"),
  to: queryDay("To"),
};

// GET /dashboard/summary
export const dashboardSummaryQuerySchema = z.object(periodShape);
export type DashboardSummaryQuery = z.input<typeof dashboardSummaryQuerySchema>;
export const dashboardSummaryResponseSchema = z.object({
  from: dayValue,
  to: dayValue,
  inventoryValue: signedNumber,
  itemCount: z.number().int().min(0),
  unitCount: z.number().int(),
  marketValue: signedNumber,
  unrealizedPnl: signedNumber,
  itemsWithoutMarketPrice: z.number().int().min(0),
  pricesAsOf: timestamp.nullable(),
  /** Realized: Σ (sell price − current all-time avg buy cost) × sell qty in the period. */
  periodProfit: signedNumber,
  periodMargin: signedNumber,
  previousPeriodProfit: signedNumber,
  revenue: z.number().min(0),
  spend: z.number().min(0),
  sellCount: z.number().int().min(0),
  buyCount: z.number().int().min(0),
});
export type DashboardSummary = z.infer<typeof dashboardSummaryResponseSchema>;

// GET /dashboard/timeseries
export const timeseriesBucketSchema = z.enum(["week", "month"], {
  error: "Bucket must be week or month.",
});
export const dashboardTimeseriesQuerySchema = z.object({
  ...periodShape,
  bucket: timeseriesBucketSchema.default("month"),
});
export type DashboardTimeseriesQuery = z.input<
  typeof dashboardTimeseriesQuerySchema
>;
export const timeseriesPointSchema = z.object({
  bucketStart: dayValue,
  revenue: z.number().min(0),
  spend: z.number().min(0),
  profit: signedNumber,
});
export type TimeseriesPoint = z.infer<typeof timeseriesPointSchema>;
export const dashboardTimeseriesResponseSchema = z.array(timeseriesPointSchema);

// GET /dashboard/top-products
export const TOP_PRODUCTS_LIMIT_MAX = 50;
export const topProductsMetricSchema = z.enum(["profit", "revenue", "value"], {
  error: "Metric must be profit, revenue or value.",
});
export const dashboardTopProductsQuerySchema = z.object({
  ...periodShape,
  metric: topProductsMetricSchema.default("profit"),
  limit: z.coerce
    .number({ error: "Limit must be 1 to " + TOP_PRODUCTS_LIMIT_MAX + "." })
    .int("Limit must be 1 to " + TOP_PRODUCTS_LIMIT_MAX + ".")
    .min(1, "Limit must be 1 to " + TOP_PRODUCTS_LIMIT_MAX + ".")
    .max(
      TOP_PRODUCTS_LIMIT_MAX,
      "Limit must be 1 to " + TOP_PRODUCTS_LIMIT_MAX + ".",
    )
    .default(10),
});
export type DashboardTopProductsQuery = z.input<
  typeof dashboardTopProductsQuerySchema
>;
export const topProductSchema = z.object({
  productId: idSchema,
  name: z.string(),
  value: signedNumber,
});
export type TopProduct = z.infer<typeof topProductSchema>;
export const dashboardTopProductsResponseSchema = z.array(topProductSchema);
