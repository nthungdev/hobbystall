import { createHash } from "node:crypto";
import {
  type CommitImportResponse,
  counterpartyKey,
  displayName,
  IMPORT_PARSE_ERROR_MESSAGE,
  IMPORT_SAMPLE_SIZE,
  type ImportBatch,
  type ImportCounterpartyRef,
  type ImportDetail,
  type ImportKind,
  type ImportPreview,
  type ImportProductRef,
  type ImportRowIssue,
  importCounterpartyRefs,
  importIssues,
  type importListQuerySchema,
  importProductRefs,
  isObject,
  isUserError,
  ledgerDuplicateKey,
  MAX_IMPORT_ISSUES,
  type ParsedImport,
  type ProductKind,
  parseImportCsv,
  productKey,
  type RevertImportPreviewResponse,
  type RevertImportResponse,
  transactionDuplicateKey,
} from "@hobbystall/shared";
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import type { Executor } from "../db/client";
import {
  auditLog,
  conversionLines,
  conversions,
  counterparties,
  importBatches,
  productMergeMoves,
  productMerges,
  products,
  transactions,
  users,
} from "../db/schema";
import { conflict, notFound, validationError } from "../lib/errors";
import { offsetOf } from "../lib/http";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";
import { insertConversion } from "./conversions";
import { nameKeyOf } from "./products";
import { insertTransactions, type TransactionInsert } from "./transactions";

type ImportBatchRow = typeof importBatches.$inferSelect;
type ImportListQuery = z.output<typeof importListQuerySchema>;

const DUPLICATE_ROW_MESSAGE =
  "Already imported (same date, product, qty, price and where).";
const LOOKUP_CHUNK = 1000;
/** Uncommitted previews older than this are deleted by maintenance. */
export const PREVIEW_RETENTION_MS = 7 * 86_400_000;

/**
 * What `import_batches.preview` holds: the preview the client saw plus every parsed row for commit. Stored rows
 * drop the preview-only `values` and `warnings`; the preview lists at most MAX_IMPORT_ISSUES errors and warnings.
 */
interface StoredImport {
  version: 1;
  preview: Omit<ImportPreview, "id">;
  parsed: ParsedImport;
  /** Source row numbers flagged as already in the ledger. */
  duplicateRows: number[];
}

// The jsonb is only ever written by createImportPreview below; this checks the envelope before trusting it.
const storedImportSchema = z.object({
  version: z.literal(1),
  preview: z.custom<StoredImport["preview"]>(isObject),
  parsed: z.custom<ParsedImport>(
    (v) => isObject(v) && Array.isArray(v.rows) && typeof v.kind === "string",
  ),
  duplicateRows: z.array(z.number().int()),
});

function readStored(batch: ImportBatchRow): StoredImport | null {
  const result = storedImportSchema.safeParse(batch.preview);
  return result.success ? result.data : null;
}

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += LOOKUP_CHUNK)
    out.push(items.slice(i, i + LOOKUP_CHUNK));
  return out;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** UTF-8 text of an uploaded file; anything else is the parse error users see. */
function decodeCsv(bytes: Uint8Array): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\u0000")) throw new Error("binary");
    return text;
  } catch {
    throw validationError(IMPORT_PARSE_ERROR_MESSAGE, "file");
  }
}

async function existingProductKeys(
  db: Executor,
  keys: readonly string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunks(keys)) {
    const rows = await db
      .select({ key: products.nameKey })
      .from(products)
      .where(
        and(
          inArray(products.nameKey, part),
          isNull(products.archivedAt),
          isNull(products.mergedIntoId),
        ),
      );
    for (const row of rows) found.add(row.key);
  }
  return found;
}

async function existingCounterpartyKeys(
  db: Executor,
  refs: readonly ImportCounterpartyRef[],
): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const kinds = [...new Set(refs.map((r) => r.kind))];
  const rows = await db
    .select({ kind: counterparties.kind, name: counterparties.name })
    .from(counterparties)
    .where(inArray(counterparties.kind, kinds));
  return new Set(rows.map((row) => counterpartyKey(row)));
}

/**
 * Source rows of a Buy/Sell import that are already in the ledger (non-voided). Matching is a multiset:
 * a file with two identical rows against one existing row flags only the first.
 */
async function findDuplicateRows(
  db: Executor,
  parsed: ParsedImport,
): Promise<number[]> {
  if (parsed.kind !== "buy" && parsed.kind !== "sell") return [];
  const valid = parsed.rows.flatMap((r) =>
    r.data ? [{ row: r.row, data: r.data }] : [],
  );
  if (valid.length === 0) return [];
  const dates = valid.map((r) => r.data.date).sort();
  const from = dates[0] ?? "";
  const to = dates[dates.length - 1] ?? "";
  const existing = await db
    .select({
      date: transactions.occurredOn,
      productKey: products.nameKey,
      quantity: transactions.quantity,
      unitPrice: transactions.unitPrice,
      counterparty: counterparties.name,
    })
    .from(transactions)
    .innerJoin(products, eq(products.id, transactions.productId))
    .leftJoin(
      counterparties,
      eq(counterparties.id, transactions.counterpartyId),
    )
    .where(
      and(
        eq(transactions.type, parsed.kind),
        isNull(transactions.voidedAt),
        gte(transactions.occurredOn, from),
        lte(transactions.occurredOn, to),
      ),
    );

  const available = new Map<string, number>();
  for (const row of existing) {
    const key = ledgerDuplicateKey({ type: parsed.kind, ...row });
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  const duplicates: number[] = [];
  for (const { row, data } of valid) {
    const key = transactionDuplicateKey(data);
    const left = available.get(key) ?? 0;
    if (left > 0) {
      available.set(key, left - 1);
      duplicates.push(row);
    }
  }
  return duplicates;
}

async function userRefs(
  db: Executor,
  ids: readonly string[],
): Promise<Map<string, { id: string; displayName: string }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, unique));
  return new Map(rows.map((row) => [row.id, row]));
}

/** What a batch listing needs. Leaves out `preview`, which holds every parsed row of the file. */
const batchSummaryColumns = {
  id: importBatches.id,
  kind: importBatches.kind,
  filename: importBatches.filename,
  status: importBatches.status,
  rowCount: importBatches.rowCount,
  errorCount: importBatches.errorCount,
  createdBy: importBatches.createdBy,
  createdAt: importBatches.createdAt,
  committedAt: importBatches.committedAt,
  revertedAt: importBatches.revertedAt,
};
type ImportBatchSummary = Pick<
  ImportBatchRow,
  keyof typeof batchSummaryColumns
>;

function serializeBatch(
  row: ImportBatchSummary,
  createdBy: { id: string; displayName: string } | null,
): ImportBatch {
  return {
    id: row.id,
    kind: row.kind,
    filename: row.filename,
    status: row.status,
    rowCount: row.rowCount,
    errorCount: row.errorCount,
    createdBy,
    createdAt: row.createdAt.toISOString(),
    committedAt: row.committedAt ? row.committedAt.toISOString() : null,
    revertedAt: row.revertedAt ? row.revertedAt.toISOString() : null,
  };
}

async function batchWithUser(
  db: Executor,
  row: ImportBatchSummary,
): Promise<ImportBatch> {
  const refs = await userRefs(db, row.createdBy ? [row.createdBy] : []);
  return serializeBatch(
    row,
    row.createdBy ? (refs.get(row.createdBy) ?? null) : null,
  );
}

export interface CreateImportInput {
  kind: ImportKind;
  filename: string;
  bytes: Uint8Array;
  headerRow?: number;
  splitVariants: boolean;
  /** "YYYY-MM-DD" in APP_TIMEZONE, used for blank dates. */
  today: string;
}

function commitRowsOnly(parsed: ParsedImport): ParsedImport {
  const strip = <T extends { values: unknown; warnings: unknown }>(
    row: T,
  ): T => ({ ...row, values: {}, warnings: [] });
  switch (parsed.kind) {
    case "buy":
    case "sell":
      return { ...parsed, rows: parsed.rows.map(strip) };
    case "conversions":
      return { ...parsed, rows: parsed.rows.map(strip) };
    case "config":
      return { ...parsed, rows: parsed.rows.map(strip) };
    case "product_list":
    case "sealed_list":
      return { ...parsed, rows: parsed.rows.map(strip) };
  }
}

/** Dry run: parses the CSV, flags duplicates and stores the preview as a `previewed` batch. Writes no ledger rows. */
export async function createImportPreview(
  db: Executor,
  input: CreateImportInput,
  ctx: ServiceCtx,
): Promise<ImportPreview> {
  const text = decodeCsv(input.bytes);
  let parsed: ParsedImport;
  try {
    parsed = parseImportCsv(input.kind, text, {
      today: input.today,
      headerRow: input.headerRow,
      splitVariants: input.splitVariants,
    });
  } catch (error) {
    if (isUserError(error)) throw validationError(error.message, "file");
    throw error;
  }

  const fileSha256 = sha256Hex(input.bytes);
  const [previous] = await db
    .select({ n: count() })
    .from(importBatches)
    .where(
      and(
        eq(importBatches.kind, input.kind),
        eq(importBatches.fileSha256, fileSha256),
        eq(importBatches.status, "committed"),
      ),
    );
  const duplicateRows = await findDuplicateRows(db, parsed);
  const duplicateSet = new Set(duplicateRows);
  const productRefs = importProductRefs(parsed);
  const knownProducts = await existingProductKeys(
    db,
    productRefs.map(productKey),
  );
  const counterpartyRefs = importCounterpartyRefs(parsed);
  const knownCounterparties = await existingCounterpartyKeys(
    db,
    counterpartyRefs,
  );

  const issues = importIssues(parsed);
  const duplicateWarnings: ImportRowIssue[] = duplicateRows.map((row) => ({
    row,
    message: DUPLICATE_ROW_MESSAGE,
  }));
  const warnedRows = new Set([
    ...issues.warnings.map((w) => w.row),
    ...duplicateRows,
  ]);
  const preview: StoredImport["preview"] = {
    kind: input.kind,
    filename: input.filename,
    rowCount: issues.rowCount,
    errorCount: issues.errorCount,
    warningCount: warnedRows.size,
    duplicateCount: duplicateRows.length,
    errors: issues.errors.slice(0, MAX_IMPORT_ISSUES),
    warnings: [...issues.warnings, ...duplicateWarnings]
      .sort((a, b) => a.row - b.row)
      .slice(0, MAX_IMPORT_ISSUES),
    sample: parsed.rows.slice(0, IMPORT_SAMPLE_SIZE).map((r) => ({
      row: r.row,
      values: r.values,
      errors: r.errors,
      duplicate: duplicateSet.has(r.row),
    })),
    newProducts: productRefs.filter(
      (ref) => !knownProducts.has(productKey(ref)),
    ).length,
    newCounterparties: counterpartyRefs.filter(
      (ref) => !knownCounterparties.has(counterpartyKey(ref)),
    ).length,
    duplicateFile: (previous?.n ?? 0) > 0,
  };
  const stored: StoredImport = {
    version: 1,
    preview,
    parsed: commitRowsOnly(parsed),
    duplicateRows,
  };

  const [batch] = await db
    .insert(importBatches)
    .values({
      kind: input.kind,
      filename: input.filename,
      fileSha256,
      status: "previewed",
      preview: stored,
      rowCount: issues.rowCount,
      errorCount: issues.errorCount,
      createdBy: ctx.userId,
    })
    .returning({ id: importBatches.id });
  if (!batch) throw new Error("Import batch insert returned no row.");
  return { id: batch.id, ...preview };
}

export async function listImports(
  db: Executor,
  query: ImportListQuery,
): Promise<{ rows: ImportBatch[]; total: number }> {
  const conditions: SQL[] = [];
  if (query.kind) conditions.push(eq(importBatches.kind, query.kind));
  if (query.status) conditions.push(eq(importBatches.status, query.status));
  const where = conditions.length ? and(...conditions) : undefined;
  const [rows, totals] = await Promise.all([
    db
      .select(batchSummaryColumns)
      .from(importBatches)
      .where(where)
      .orderBy(desc(importBatches.createdAt), desc(importBatches.id))
      .limit(query.pageSize)
      .offset(offsetOf(query)),
    db.select({ n: count() }).from(importBatches).where(where),
  ]);
  const refs = await userRefs(
    db,
    rows.flatMap((r) => (r.createdBy ? [r.createdBy] : [])),
  );
  return {
    total: totals[0]?.n ?? 0,
    rows: rows.map((row) =>
      serializeBatch(
        row,
        row.createdBy ? (refs.get(row.createdBy) ?? null) : null,
      ),
    ),
  };
}

async function requireBatch(
  db: Executor,
  id: string,
  lock = false,
): Promise<ImportBatchRow> {
  const query = db.select().from(importBatches).where(eq(importBatches.id, id));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw notFound("Import not found.");
  return row;
}

export async function getImport(
  db: Executor,
  id: string,
): Promise<ImportDetail> {
  const row = await requireBatch(db, id);
  const stored = readStored(row);
  return {
    batch: await batchWithUser(db, row),
    preview: stored ? { id: row.id, ...stored.preview } : null,
  };
}

interface ProductDraftFor {
  ref: ImportProductRef;
  category: string | null;
  kind: ProductKind;
}

/** The first item for each key, in input order. */
function firstByKey<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): Map<string, T> {
  const out = new Map<string, T>();
  for (const item of items)
    if (!out.has(keyOf(item))) out.set(keyOf(item), item);
  return out;
}

type ProductMatch = { n: number; id: string; category: string | null };

/**
 * Finds or creates each product once, in batches; returns name_key → id and how many were created. Like
 * `findOrCreateProduct`, an existing product only gets a blank category filled. Matching uses the database's
 * `name_key`, so two names that differ here but share a `name_key` resolve to one product.
 */
async function resolveProducts(
  tx: Executor,
  drafts: readonly ProductDraftFor[],
): Promise<{ ids: Map<string, string>; created: number }> {
  const ids = new Map<string, string>();
  let created = 0;
  const now = new Date();
  for (const part of chunks([
    ...firstByKey(drafts, (d) => productKey(d.ref)),
  ])) {
    const inserted = await tx
      .insert(products)
      .values(
        part.map(([, { ref, category, kind }]) => ({
          name: ref.name,
          variant: ref.variant,
          category,
          kind,
          source: "import" as const,
        })),
      )
      .onConflictDoNothing({
        target: products.nameKey,
        where: isNull(products.archivedAt),
      })
      .returning({
        id: products.id,
        name: products.name,
        variant: products.variant,
      });
    created += inserted.length;
    const insertedIds = new Map(
      inserted.map((row) => [displayName(row.name, row.variant), row.id]),
    );
    const existing: [string, ProductDraftFor][] = [];
    for (const entry of part) {
      const id = insertedIds.get(
        displayName(entry[1].ref.name, entry[1].ref.variant),
      );
      if (id === undefined) existing.push(entry);
      else ids.set(entry[0], id);
    }
    if (existing.length === 0) continue;

    const names = existing.map(([, { ref }]) =>
      displayName(ref.name, ref.variant),
    );
    // The lock keeps an undo of the import that created these products from archiving them before this commit.
    const { rows } = await tx.execute<ProductMatch>(sql`
      select d.n::int as n, ${products.id} as id, ${products.category} as category
      from unnest(${sql.param(names)}::text[]) with ordinality as d(display, n)
      join ${products} on ${products.nameKey} = ${nameKeyOf(sql`d.display`)} and ${products.archivedAt} is null
      order by ${products.id}, d.n
      for key share of ${products}`);
    const categories = new Map<string, string>();
    for (const row of rows) {
      const [key, draft] = existing[row.n - 1]!;
      ids.set(key, row.id);
      if (row.category === null && draft.category && !categories.has(row.id))
        categories.set(row.id, draft.category);
    }
    for (const [key] of existing) mustGet(ids, key);
    if (categories.size > 0) {
      await tx.execute(sql`
        update ${products} set category = d.category, updated_at = ${now.toISOString()}::timestamptz
        from unnest(${sql.param([...categories.keys()])}::uuid[], ${sql.param([...categories.values()])}::text[]) as d(id, category)
        where ${products.id} = d.id and ${products.category} is null`);
    }
  }
  return { ids, created };
}

/** Finds or creates each counterparty once, in batches, by kind and case-insensitive name. */
async function resolveCounterparties(
  tx: Executor,
  refs: readonly ImportCounterpartyRef[],
): Promise<{ ids: Map<string, string>; created: number }> {
  const ids = new Map<string, string>();
  let created = 0;
  for (const part of chunks([...firstByKey(refs, counterpartyKey)])) {
    const values = part.map(([, ref]) => ({
      kind: ref.kind,
      name: ref.name.trim(),
    }));
    created += (
      await tx
        .insert(counterparties)
        .values(values)
        .onConflictDoNothing()
        .returning({ id: counterparties.id })
    ).length;
    const { rows } = await tx.execute<{ n: number; id: string }>(sql`
      select d.n::int as n, ${counterparties.id} as id
      from unnest(${sql.param(values.map((v) => v.kind))}::text[], ${sql.param(values.map((v) => v.name))}::text[]) with ordinality as d(kind, name, n)
      join ${counterparties} on ${counterparties.kind} = d.kind and lower(${counterparties.name}) = lower(d.name)`);
    for (const row of rows) ids.set(part[row.n - 1]![0], row.id);
    for (const [key] of part) mustGet(ids, key);
  }
  return { ids, created };
}

/** The id for `key`; a miss means the row vanished mid-import (archived or renamed), so the commit rolls back. */
function mustGet(map: ReadonlyMap<string, string>, key: string): string {
  const value = map.get(key);
  if (value === undefined)
    throw new Error("Unresolved import reference: " + key);
  return value;
}

/** Writes the selected rows of a parsed import; returns rows inserted and catalog entries created. */
interface WriteResult {
  inserted: number;
  productsCreated: number;
  counterpartiesCreated: number;
}

async function writeRows(
  tx: Executor,
  parsed: ParsedImport,
  include: (row: number) => boolean,
  ctx: ServiceCtx,
): Promise<WriteResult> {
  switch (parsed.kind) {
    case "buy":
    case "sell": {
      const rows = parsed.rows.flatMap((r) =>
        r.data && include(r.row) ? [{ row: r.row, data: r.data }] : [],
      );
      // The first row carrying a category sets it (find-or-create only fills blanks), as in the sheet.
      const drafts = rows.map(({ data }) => ({
        ref: data.product,
        category: data.category,
        kind: "card" as const,
      }));
      const firstCategory = new Map<string, string>();
      for (const d of drafts)
        if (d.category && !firstCategory.has(productKey(d.ref)))
          firstCategory.set(productKey(d.ref), d.category);
      const productIds = await resolveProducts(
        tx,
        drafts.map((d) => ({
          ...d,
          category: firstCategory.get(productKey(d.ref)) ?? null,
        })),
      );
      const counterpartyIds = await resolveCounterparties(
        tx,
        importCounterpartyRefs({
          ...parsed,
          rows: parsed.rows.filter((r) => include(r.row)),
        }),
      );
      const cpKind = parsed.kind === "buy" ? "supplier" : "customer";
      const inserts: TransactionInsert[] = rows.map(({ row, data }) => ({
        type: data.type,
        occurredOn: data.date,
        productId: mustGet(productIds.ids, productKey(data.product)),
        quantity: data.quantity,
        unitPrice: data.unitPrice,
        total: data.total,
        marketPrice: data.marketPrice,
        counterpartyId: data.counterparty
          ? mustGet(
              counterpartyIds.ids,
              counterpartyKey({ kind: cpKind, name: data.counterparty }),
            )
          : null,
        note: data.note,
        sourceRow: row,
      }));
      const inserted = await insertTransactions(tx, inserts, ctx);
      return {
        inserted: inserted.length,
        productsCreated: productIds.created,
        counterpartiesCreated: counterpartyIds.created,
      };
    }
    case "conversions": {
      const rows = parsed.rows.flatMap((r) =>
        r.data && include(r.row) ? [{ row: r.row, data: r.data }] : [],
      );
      const productIds = await resolveProducts(
        tx,
        rows.flatMap(({ data }) => [
          { ref: data.from, category: null, kind: "card" as const },
          { ref: data.to, category: null, kind: "card" as const },
        ]),
      );
      // D1: one conversion per sheet row, so `fromQty` leaves the source once per row as the sheet counted it.
      for (const { row, data } of rows) {
        await insertConversion(
          tx,
          {
            occurredOn: data.date,
            fromProductId: mustGet(productIds.ids, productKey(data.from)),
            fromQty: data.fromQty,
            note: data.note,
            sourceRow: row,
            lines: [
              {
                toProductId: mustGet(productIds.ids, productKey(data.to)),
                toQty: data.toQty,
                costTransferred: data.costTransferred,
              },
            ],
          },
          ctx,
        );
      }
      return {
        inserted: rows.length,
        productsCreated: productIds.created,
        counterpartiesCreated: 0,
      };
    }
    case "config": {
      const refs = parsed.rows.flatMap((r) =>
        r.data && include(r.row) ? [r.data] : [],
      );
      const result = await resolveCounterparties(tx, refs);
      return {
        inserted: refs.length,
        productsCreated: 0,
        counterpartiesCreated: result.created,
      };
    }
    case "product_list":
    case "sealed_list": {
      const drafts = parsed.rows.flatMap((r) =>
        r.data && include(r.row)
          ? [
              {
                ref: r.data.product,
                category: r.data.category,
                kind: r.data.kind,
              },
            ]
          : [],
      );
      const result = await resolveProducts(tx, drafts);
      return {
        inserted: drafts.length,
        productsCreated: result.created,
        counterpartiesCreated: 0,
      };
    }
  }
}

export interface CommitOptions {
  skipErrorRows: boolean;
  skipDuplicateRows: boolean;
}

/** Writes a previewed batch in the caller's DB transaction and audits it as `import.commit`. */
export async function commitImport(
  tx: Executor,
  id: string,
  options: CommitOptions,
  ctx: ServiceCtx,
  now: Date,
): Promise<CommitImportResponse> {
  const batch = await requireBatch(tx, id, true);
  if (batch.status !== "previewed")
    throw conflict("This import was already " + batch.status + ".");
  const stored = readStored(batch);
  if (!stored)
    throw conflict("This import has no stored preview. Upload the file again.");
  if (stored.preview.errorCount > 0 && !options.skipErrorRows) {
    throw validationError(
      stored.preview.errorCount +
        (stored.preview.errorCount === 1 ? " row has" : " rows have") +
        " errors. Fix the file or skip error rows.",
      "skipErrorRows",
    );
  }

  const duplicates = new Set(
    options.skipDuplicateRows ? stored.duplicateRows : [],
  );
  const skippedRows: ImportRowIssue[] = [];
  for (const row of stored.parsed.rows) {
    if (row.errors.length > 0)
      skippedRows.push({
        row: row.row,
        message: row.errors[0] ?? "Invalid row.",
      });
    else if (duplicates.has(row.row))
      skippedRows.push({ row: row.row, message: DUPLICATE_ROW_MESSAGE });
  }
  const skipped = new Set(skippedRows.map((s) => s.row));
  const importCtx: ServiceCtx = { ...ctx, importBatchId: batch.id };
  const result = await writeRows(
    tx,
    stored.parsed,
    (row) => !skipped.has(row),
    importCtx,
  );

  const [updated] = await tx
    .update(importBatches)
    .set({ status: "committed", committedAt: now })
    .where(eq(importBatches.id, batch.id))
    .returning(batchSummaryColumns);
  if (!updated) throw notFound("Import not found.");
  await recordAudit(tx, {
    ctx: importCtx,
    action: "import.commit",
    entityType: "import_batch",
    entityId: batch.id,
    before: { status: batch.status },
    after: {
      status: "committed",
      kind: batch.kind,
      filename: batch.filename,
      ...result,
      skipped: skippedRows.length,
    },
  });
  return {
    batch: await batchWithUser(tx, updated),
    inserted: result.inserted,
    skipped: skippedRows.length,
    skippedRows,
  };
}

/**
 * Active products this batch's commit created. `created_at` and `audit_log.at` both default to `now()`, which Postgres
 * fixes for a whole transaction, so a product inserted by the commit carries exactly the timestamp of its
 * `import.commit` audit row. That also identifies the products of imports committed before undo archived any.
 * Without the audit row (a staging copy truncates the log) nothing matches and every product stays.
 */
function createdByImport(batchId: string): SQL {
  return sql`${products.archivedAt} is null and ${products.createdAt} = (
    select ${auditLog.at} from ${auditLog}
    where ${auditLog.action} = 'import.commit' and ${auditLog.entityType} = 'import_batch' and ${auditLog.entityId} = ${batchId}
    limit 1)`;
}

/**
 * True when nothing but this batch needs the product: no ledger row of any state (voided included) outside the batch,
 * no link or merge history, no other committed catalog list naming it, and no change since the import. Every product
 * write sets `updated_at`, so an untouched product still has the value it was inserted with.
 */
function onlyUsedByImport(batchId: string): SQL {
  const listed = sql`r.value -> 'data' -> 'product'`;
  const listedKey = nameKeyOf(
    sql`case when ${listed} ->> 'variant' = 'Normal' then ${listed} ->> 'name' else (${listed} ->> 'name') || ' (' || (${listed} ->> 'variant') || ')' end`,
  );
  return sql`${products.source} = 'import' and ${products.updatedAt} = ${products.createdAt}
    and not exists (select 1 from ${transactions} t
      where t.product_id = ${products.id} and t.import_batch_id is distinct from ${batchId})
    and not exists (select 1 from ${conversions} c
      where c.from_product_id = ${products.id} and c.import_batch_id is distinct from ${batchId})
    and not exists (select 1 from ${conversionLines} l join ${conversions} c on c.id = l.conversion_id
      where l.to_product_id = ${products.id} and c.import_batch_id is distinct from ${batchId})
    and not exists (select 1 from ${productMerges} m
      where m.source_product_id = ${products.id} or m.target_product_id = ${products.id})
    and not exists (select 1 from ${productMergeMoves} v where v.previous_product_id = ${products.id})
    and ${products.nameKey} not in (
      select ${listedKey} from ${importBatches} b
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(b.preview -> 'parsed' -> 'rows') = 'array' then b.preview -> 'parsed' -> 'rows' else '[]' end) r
      where b.id <> ${batchId} and b.status = 'committed' and b.kind in ('product_list', 'sealed_list')
        and ${listed} ->> 'name' is not null and ${listed} ->> 'variant' is not null)`;
}

function requireCommitted(batch: ImportBatchRow): void {
  if (batch.status !== "committed")
    throw conflict("Only committed imports can be reverted.");
}

/** What `revertImport` would do right now, for the confirmation. Changes nothing. */
export async function previewRevertImport(
  db: Executor,
  id: string,
): Promise<RevertImportPreviewResponse> {
  requireCommitted(await requireBatch(db, id));
  const countOf = async (
    table: typeof transactions | typeof conversions | typeof products,
    where: SQL | undefined,
  ): Promise<number> => {
    const [row] = await db.select({ n: count() }).from(table).where(where);
    return row?.n ?? 0;
  };
  const [transactionRows, conversionRows, created, productsArchived] =
    await Promise.all([
      countOf(transactions, eq(transactions.importBatchId, id)),
      countOf(conversions, eq(conversions.importBatchId, id)),
      countOf(products, createdByImport(id)),
      countOf(products, and(createdByImport(id), onlyUsedByImport(id))),
    ]);
  return {
    rows: transactionRows + conversionRows,
    productsArchived,
    productsKept: created - productsArchived,
  };
}

/**
 * Hard-deletes the ledger rows a committed batch inserted, archives the catalog products only that batch created and
 * nothing else uses, and audits it as `import.revert`. Archived products get the batch's `reverted_at` as
 * `archived_at`. Counterparties stay. Later amendments that point at a deleted row keep their own data but lose the
 * `replaces_id` link.
 */
export async function revertImport(
  tx: Executor,
  id: string,
  ctx: ServiceCtx,
  now: Date,
): Promise<RevertImportResponse> {
  const batch = await requireBatch(tx, id, true);
  requireCommitted(batch);
  // A new ledger row takes a key-share lock on its product. This lock waits for such writes, so the check below sees them.
  await tx
    .select({ id: products.id })
    .from(products)
    .where(createdByImport(batch.id))
    .orderBy(products.id)
    .for("update");

  const batchTransactions = tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.importBatchId, batch.id));
  await tx
    .update(transactions)
    .set({ replacesId: null })
    .where(
      and(
        inArray(transactions.replacesId, batchTransactions),
        or(
          isNull(transactions.importBatchId),
          ne(transactions.importBatchId, batch.id),
        ),
      ),
    );
  const batchConversions = tx
    .select({ id: conversions.id })
    .from(conversions)
    .where(eq(conversions.importBatchId, batch.id));
  await tx
    .update(conversions)
    .set({ replacesId: null })
    .where(
      and(
        inArray(conversions.replacesId, batchConversions),
        or(
          isNull(conversions.importBatchId),
          ne(conversions.importBatchId, batch.id),
        ),
      ),
    );

  // Self-references inside the batch would block a plain delete; clear them first.
  await tx
    .update(transactions)
    .set({ replacesId: null })
    .where(eq(transactions.importBatchId, batch.id));
  await tx
    .update(conversions)
    .set({ replacesId: null })
    .where(eq(conversions.importBatchId, batch.id));
  const deletedTransactions = await tx
    .delete(transactions)
    .where(eq(transactions.importBatchId, batch.id))
    .returning({ id: transactions.id });
  const deletedConversions = await tx
    .delete(conversions)
    .where(eq(conversions.importBatchId, batch.id))
    .returning({ id: conversions.id });
  const deleted = deletedTransactions.length + deletedConversions.length;
  const archived = await tx
    .update(products)
    .set({ archivedAt: now, updatedAt: now })
    .where(and(createdByImport(batch.id), onlyUsedByImport(batch.id)))
    .returning({ id: products.id });

  const [updated] = await tx
    .update(importBatches)
    .set({ status: "reverted", revertedAt: now })
    .where(eq(importBatches.id, batch.id))
    .returning(batchSummaryColumns);
  if (!updated) throw notFound("Import not found.");
  await recordAudit(tx, {
    ctx,
    action: "import.revert",
    entityType: "import_batch",
    entityId: batch.id,
    before: { status: batch.status },
    after: {
      status: "reverted",
      transactions: deletedTransactions.length,
      conversions: deletedConversions.length,
      productsArchived: archived.length,
    },
  });
  return {
    batch: await batchWithUser(tx, updated),
    deleted,
    productsArchived: archived.length,
  };
}

/** Deletes `previewed` batches nobody committed within PREVIEW_RETENTION_MS (maintenance). */
export async function purgeStalePreviews(
  db: Executor,
  now: Date,
): Promise<number> {
  const cutoff = new Date(now.getTime() - PREVIEW_RETENTION_MS);
  const deleted = await db
    .delete(importBatches)
    .where(
      and(
        eq(importBatches.status, "previewed"),
        lt(importBatches.createdAt, cutoff),
      ),
    )
    .returning({ id: importBatches.id });
  return deleted.length;
}

/** Keeps the base name of an uploaded file, without control characters, at most 200 characters. */
export function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  let clean = "";
  for (let i = 0; i < base.length; i++) {
    const code = base.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) clean += base[i];
  }
  return (clean.trim() || "import.csv").slice(0, 200);
}
