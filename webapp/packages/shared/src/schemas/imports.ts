import { z } from "zod";
import { idParamSchema, pageQuery, userRefSchema } from "./common";
import { idSchema, timestamp } from "./fields";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const IMPORT_SAMPLE_SIZE = 50;
/** Records (header rows included) and fields per record a CSV may have. */
export const MAX_IMPORT_ROWS = 20_000;
export const MAX_IMPORT_COLUMNS = 200;
/** Row errors and warnings listed in a preview; `errorCount` / `warningCount` still count every row. */
export const MAX_IMPORT_ISSUES = 500;
export const IMPORT_TOO_MANY_ROWS_MESSAGE =
  "The file has more than 20,000 rows. Split the tab into smaller CSV files.";
export const IMPORT_TOO_MANY_COLUMNS_MESSAGE =
  "The file has more than 200 columns. Export only the tab you are importing.";
export const IMPORT_PARSE_ERROR_MESSAGE =
  "Couldn't read this file. Export the tab as CSV from Google Sheets (File → Download → CSV) and try again.";

export const IMPORT_KINDS = [
  "buy",
  "sell",
  "conversions",
  "config",
  "product_list",
  "sealed_list",
] as const;
export const importKindSchema = z.enum(IMPORT_KINDS, {
  error: "Choose what kind of tab this file is.",
});
export type ImportKind = z.infer<typeof importKindSchema>;

export const IMPORT_STATUSES = [
  "previewed",
  "committed",
  "reverted",
  "failed",
] as const;
export const importStatusSchema = z.enum(IMPORT_STATUSES);
export type ImportStatus = z.infer<typeof importStatusSchema>;

// POST /imports (multipart: these text fields plus `file`, a CSV ≤ MAX_IMPORT_BYTES)
export const createImportFieldsSchema = z.object({
  kind: importKindSchema,
  /** 1-based header row; detected automatically when omitted. */
  headerRow: z.coerce
    .number({ error: "Header row must be a row number." })
    .int()
    .min(1)
    .max(15)
    .optional(),
  /** Split `Name (Holofoil)` cells into name + variant (default on). */
  splitVariants: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v !== "false"),
});
export type CreateImportFields = z.input<typeof createImportFieldsSchema>;

export const importRowIssueSchema = z.object({
  row: z.number().int().min(1),
  message: z.string(),
});
export type ImportRowIssue = z.infer<typeof importRowIssueSchema>;

export const importSampleRowSchema = z.object({
  /** 1-based source row number. */
  row: z.number().int().min(1),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  errors: z.array(z.string()),
  duplicate: z.boolean(),
});
export type ImportSampleRow = z.infer<typeof importSampleRowSchema>;

export const importPreviewSchema = z.object({
  id: idSchema,
  kind: importKindSchema,
  filename: z.string(),
  rowCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  warningCount: z.number().int().min(0),
  duplicateCount: z.number().int().min(0),
  errors: z.array(importRowIssueSchema),
  warnings: z.array(importRowIssueSchema),
  sample: z.array(importSampleRowSchema).max(IMPORT_SAMPLE_SIZE),
  newProducts: z.number().int().min(0),
  newCounterparties: z.number().int().min(0),
  /** The same file (sha256) was already imported for this kind. */
  duplicateFile: z.boolean(),
});
export type ImportPreview = z.infer<typeof importPreviewSchema>;
export const createImportResponseSchema = importPreviewSchema;

export const importBatchSchema = z.object({
  id: idSchema,
  kind: importKindSchema,
  filename: z.string(),
  status: importStatusSchema,
  rowCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  createdBy: userRefSchema.nullable(),
  createdAt: timestamp,
  committedAt: timestamp.nullable(),
  revertedAt: timestamp.nullable(),
});
export type ImportBatch = z.infer<typeof importBatchSchema>;

// GET /imports
export const importListQuerySchema = z.object({
  ...pageQuery,
  kind: importKindSchema.optional(),
  status: importStatusSchema.optional(),
});
export type ImportListQuery = z.input<typeof importListQuerySchema>;
export const importListResponseSchema = z.array(importBatchSchema);

// GET /imports/:id
export const importParamsSchema = idParamSchema;
export const importDetailResponseSchema = z.object({
  batch: importBatchSchema,
  preview: importPreviewSchema.nullable(),
});
export type ImportDetail = z.infer<typeof importDetailResponseSchema>;

// POST /imports/:id/commit
export const commitImportRequestSchema = z.object({
  skipErrorRows: z
    .boolean({ error: "Skip error rows must be true or false." })
    .default(false),
  skipDuplicateRows: z
    .boolean({ error: "Skip duplicate rows must be true or false." })
    .default(true),
});
export type CommitImportRequest = z.input<typeof commitImportRequestSchema>;
export const commitImportResponseSchema = z.object({
  batch: importBatchSchema,
  inserted: z.number().int().min(0),
  skipped: z.number().int().min(0),
  skippedRows: z.array(importRowIssueSchema),
});
export type CommitImportResponse = z.infer<typeof commitImportResponseSchema>;

// GET /imports/:id/revert-preview
export const revertImportPreviewResponseSchema = z.object({
  /** Ledger rows the undo removes: buys, sells and conversions, voided ones included. */
  rows: z.number().int().min(0),
  /** Catalog products only this import added, which the undo archives. */
  productsArchived: z.number().int().min(0),
  /** Catalog products this import added that stay: used elsewhere, linked or edited since. */
  productsKept: z.number().int().min(0),
});
export type RevertImportPreviewResponse = z.infer<
  typeof revertImportPreviewResponseSchema
>;

// POST /imports/:id/revert
export const revertImportResponseSchema = z.object({
  batch: importBatchSchema,
  deleted: z.number().int().min(0),
  productsArchived: z.number().int().min(0),
});
export type RevertImportResponse = z.infer<typeof revertImportResponseSchema>;
