import {
  type Conversion,
  type ConversionLine,
  type CreateConversionRequest,
  type conversionListQuerySchema,
  negativeStockMessage,
  type ProductRef,
  type Warning,
} from "@hobbystall/shared";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { Executor } from "../db/client";
import { conversionLines, conversions, products, users } from "../db/schema";
import { conflict, notFound, validationError } from "../lib/errors";
import { likePattern } from "../lib/http";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";
import {
  findOrCreateProduct,
  getProductForLedger,
  lockProductsForLedger,
  type ProductRow,
  summarizeProduct,
} from "./products";
import { roundCents, stockOf } from "./transactions";

export type ConversionRow = typeof conversions.$inferSelect;

const createdByUser = alias(users, "created_by_user");
const voidedByUser = alias(users, "voided_by_user");
const toProduct = alias(products, "to_product");

const headerSelection = {
  c: conversions,
  p: products,
  cb: { id: createdByUser.id, displayName: createdByUser.displayName },
  vb: { id: voidedByUser.id, displayName: voidedByUser.displayName },
};

function headerQuery(db: Executor) {
  return db
    .select(headerSelection)
    .from(conversions)
    .innerJoin(products, eq(products.id, conversions.fromProductId))
    .leftJoin(createdByUser, eq(createdByUser.id, conversions.createdBy))
    .leftJoin(voidedByUser, eq(voidedByUser.id, conversions.voidedBy));
}

type HeaderRow = Awaited<
  ReturnType<ReturnType<typeof headerQuery>["execute"]>
>[number];

async function linesFor(
  db: Executor,
  ids: readonly string[],
): Promise<Map<string, ConversionLine[]>> {
  const out = new Map<string, ConversionLine[]>();
  if (!ids.length) return out;
  const rows = await db
    .select({ l: conversionLines, p: toProduct })
    .from(conversionLines)
    .innerJoin(toProduct, eq(toProduct.id, conversionLines.toProductId))
    .where(inArray(conversionLines.conversionId, [...ids]))
    .orderBy(asc(conversionLines.conversionId), asc(conversionLines.lineNo));
  for (const { l, p } of rows) {
    const list = out.get(l.conversionId) ?? [];
    list.push({
      id: l.id,
      lineNo: l.lineNo,
      product: summarizeProduct(p),
      originalProductName: l.toProductNameSnapshot,
      originalProductSetName: l.toProductSetSnapshot,
      toQty: l.toQty,
      costTransferred: l.costTransferred,
      unitCostAfter: l.unitCostAfter,
    });
    out.set(l.conversionId, list);
  }
  return out;
}

async function serializeConversions(
  db: Executor,
  headers: readonly HeaderRow[],
): Promise<Conversion[]> {
  const lines = await linesFor(
    db,
    headers.map((h) => h.c.id),
  );
  return headers.map(({ c, p, cb, vb }) => ({
    id: c.id,
    occurredOn: c.occurredOn,
    fromProduct: summarizeProduct(p),
    originalFromProductName: c.fromProductNameSnapshot,
    originalFromProductSetName: c.fromProductSetSnapshot,
    fromQty: c.fromQty,
    note: c.note,
    lines: lines.get(c.id) ?? [],
    createdBy: cb,
    createdAt: c.createdAt.toISOString(),
    voidedAt: c.voidedAt ? c.voidedAt.toISOString() : null,
    voidedBy: vb,
    voidReason: c.voidReason,
    replacesId: c.replacesId,
    importBatchId: c.importBatchId,
    sourceRow: c.sourceRow,
  }));
}

export async function getConversion(
  db: Executor,
  id: string,
): Promise<Conversion> {
  const headers = await headerQuery(db).where(eq(conversions.id, id));
  const [conversion] = await serializeConversions(db, headers);
  if (!conversion) throw notFound("Conversion not found.");
  return conversion;
}

export interface ConversionLineInsert {
  toProductId: string;
  toQty: number;
  costTransferred: number;
}

export interface ConversionInsert {
  occurredOn: string;
  fromProductId: string;
  fromQty: number;
  note?: string;
  lines: readonly ConversionLineInsert[];
  sourceRow?: number | null;
  replacesId?: string | null;
}

/**
 * Inserts one conversion header and its lines, stamped with `ctx.userId` and `ctx.importBatchId`.
 * Rejects a target equal to the source. Does not write audit rows; the caller records one.
 */
export async function insertConversion(
  tx: Executor,
  input: ConversionInsert,
  ctx: ServiceCtx,
): Promise<ConversionRow> {
  input.lines.forEach((line, i) => {
    if (line.toProductId === input.fromProductId) {
      throw validationError(
        "Target " + (i + 1) + " must be a different product.",
        "targets." + i + ".product",
      );
    }
  });
  const [header] = await tx
    .insert(conversions)
    .values({
      occurredOn: input.occurredOn,
      fromProductId: input.fromProductId,
      fromQty: input.fromQty,
      note: input.note ?? "",
      createdBy: ctx.userId,
      importBatchId: ctx.importBatchId ?? null,
      sourceRow: input.sourceRow ?? null,
      replacesId: input.replacesId ?? null,
    })
    .returning();
  if (!header) throw new Error("Conversion insert returned no row.");
  await tx.insert(conversionLines).values(
    input.lines.map((line, i) => ({
      conversionId: header.id,
      lineNo: i + 1,
      toProductId: line.toProductId,
      toQty: line.toQty,
      costTransferred: roundCents(line.costTransferred),
    })),
  );
  return header;
}

async function resolveRef(
  tx: Executor,
  ref: ProductRef,
  ctx: ServiceCtx,
): Promise<ProductRow> {
  if ("id" in ref) return getProductForLedger(tx, ref.id);
  // Conversions never set a category (only buys do).
  const { product, created } = await findOrCreateProduct(
    tx,
    { ...ref, category: null },
    ctx,
  );
  if (created) {
    await recordAudit(tx, {
      ctx,
      action: "product.create",
      entityType: "product",
      entityId: product.id,
      after: { displayName: product.displayName },
    });
  }
  return product;
}

export interface CreateConversionResult {
  conversion: Conversion;
  warnings?: Warning[];
}

/** One header, `from_qty` subtracted once (D1); D4 warns when the source goes negative. */
export async function createConversion(
  tx: Executor,
  input: CreateConversionRequest,
  ctx: ServiceCtx,
  options: { today: string },
): Promise<CreateConversionResult> {
  const refs = [input.fromProduct, ...input.targets.map((t) => t.product)];
  await lockProductsForLedger(
    tx,
    refs.flatMap((ref) => ("id" in ref ? [ref.id] : [])),
  );
  const from = await resolveRef(tx, input.fromProduct, ctx);
  const lines: ConversionLineInsert[] = [];
  for (const target of input.targets) {
    const product = await resolveRef(tx, target.product, ctx);
    lines.push({
      toProductId: product.id,
      toQty: target.toQty,
      costTransferred: target.costTransferred,
    });
  }
  const header = await insertConversion(
    tx,
    {
      occurredOn: input.date ?? options.today,
      fromProductId: from.id,
      fromQty: input.fromQty,
      note: input.note,
      lines,
    },
    { ...ctx, importBatchId: null },
  );
  const conversion = await getConversion(tx, header.id);
  await recordAudit(tx, {
    ctx,
    action: "conversion.create",
    entityType: "conversion",
    entityId: header.id,
    after: conversion,
  });
  const stockAfter = await stockOf(tx, from.id);
  if (stockAfter >= 0) return { conversion };
  return {
    conversion,
    warnings: [
      {
        code: "NEGATIVE_STOCK",
        message: negativeStockMessage(stockAfter + input.fromQty),
        productId: from.id,
        stockAfter,
      },
    ],
  };
}

async function lockConversion(
  tx: Executor,
  id: string,
): Promise<ConversionRow> {
  const [row] = await tx
    .select()
    .from(conversions)
    .where(eq(conversions.id, id))
    .for("update");
  if (!row) throw notFound("Conversion not found.");
  return row;
}

export async function voidConversion(
  tx: Executor,
  id: string,
  reason: string,
  ctx: ServiceCtx,
): Promise<Conversion> {
  const current = await lockConversion(tx, id);
  if (current.voidedAt) throw conflict("This conversion is already void.");
  const before = await getConversion(tx, id);
  await tx
    .update(conversions)
    .set({
      voidedAt: new Date(),
      voidedBy: ctx.userId,
      voidReason: reason || null,
    })
    .where(eq(conversions.id, id));
  const after = await getConversion(tx, id);
  await recordAudit(tx, {
    ctx,
    action: "conversion.void",
    entityType: "conversion",
    entityId: id,
    before,
    after,
  });
  return after;
}

export async function unvoidConversion(
  tx: Executor,
  id: string,
  ctx: ServiceCtx,
): Promise<Conversion> {
  const current = await lockConversion(tx, id);
  if (!current.voidedAt) throw conflict("This conversion is not void.");
  const [replacement] = await tx
    .select({ id: conversions.id })
    .from(conversions)
    .where(eq(conversions.replacesId, id))
    .limit(1);
  if (replacement)
    throw conflict(
      "This conversion was replaced. Void the replacement instead.",
      { id: replacement.id },
    );
  const before = await getConversion(tx, id);
  await tx
    .update(conversions)
    .set({ voidedAt: null, voidedBy: null, voidReason: null })
    .where(eq(conversions.id, id));
  const after = await getConversion(tx, id);
  await recordAudit(tx, {
    ctx,
    action: "conversion.unvoid",
    entityType: "conversion",
    entityId: id,
    before,
    after,
  });
  return after;
}

type ConversionListQuery = z.output<typeof conversionListQuerySchema>;

const CONVERSION_SORT_COLUMNS = {
  occurredOn: conversions.occurredOn,
  createdAt: conversions.createdAt,
  fromProduct: products.displayName,
  fromQty: conversions.fromQty,
} as const;

function conversionFilters(
  db: Executor,
  query: Omit<ConversionListQuery, "page" | "pageSize" | "sort">,
): SQL | undefined {
  const conditions: SQL[] = [];
  if (!query.includeVoided) conditions.push(isNull(conversions.voidedAt));
  if (query.from) conditions.push(gte(conversions.occurredOn, query.from));
  if (query.to) conditions.push(lte(conversions.occurredOn, query.to));
  const touches = (productCondition: SQL): SQL =>
    exists(
      db
        .select({ one: conversionLines.id })
        .from(conversionLines)
        .innerJoin(toProduct, eq(toProduct.id, conversionLines.toProductId))
        .where(
          and(
            eq(conversionLines.conversionId, conversions.id),
            productCondition,
          ),
        ),
    );
  if (query.productId) {
    const either = or(
      eq(conversions.fromProductId, query.productId),
      touches(eq(conversionLines.toProductId, query.productId)),
    );
    if (either) conditions.push(either);
  }
  if (query.q) {
    const pattern = likePattern(query.q);
    const match = or(
      ilike(products.displayName, pattern),
      ilike(conversions.note, pattern),
      touches(ilike(toProduct.displayName, pattern)),
    );
    if (match) conditions.push(match);
  }
  return conditions.length ? and(...conditions) : undefined;
}

export async function listConversions(
  db: Executor,
  query: Omit<ConversionListQuery, "page" | "pageSize">,
  limit: number,
  offset: number,
): Promise<{ rows: Conversion[]; total: number }> {
  const where = conversionFilters(db, query);
  const sort = query.sort;
  const order = sort
    ? [
        sort.dir === "asc"
          ? asc(CONVERSION_SORT_COLUMNS[sort.field])
          : desc(CONVERSION_SORT_COLUMNS[sort.field]),
        desc(conversions.createdAt),
      ]
    : [desc(conversions.occurredOn), desc(conversions.createdAt)];
  const [headers, totals] = await Promise.all([
    headerQuery(db)
      .where(where)
      .orderBy(...order, asc(conversions.id))
      .limit(limit)
      .offset(offset),
    db
      .select({ n: count() })
      .from(conversions)
      .innerJoin(products, eq(products.id, conversions.fromProductId))
      .where(where),
  ]);
  return {
    rows: await serializeConversions(db, headers),
    total: totals[0]?.n ?? 0,
  };
}
