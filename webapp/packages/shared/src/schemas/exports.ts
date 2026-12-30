import { z } from "zod";

export const EXPORT_KINDS = [
  "transactions",
  "conversions",
  "inventory",
] as const;
export const exportKindSchema = z.enum(EXPORT_KINDS, {
  error: "Unknown export.",
});
export type ExportKind = z.infer<typeof exportKindSchema>;

// GET /exports/:kind.csv — the query reuses the list query of that kind (transactionListQuerySchema, …).
export const exportParamsSchema = z.object({
  kind: z
    .string()
    .regex(/^[a-z]+\.csv$/, "Unknown export.")
    .transform((file) => file.slice(0, -".csv".length))
    .pipe(exportKindSchema),
});
export const EXPORT_CONTENT_TYPE = "text/csv; charset=utf-8";
