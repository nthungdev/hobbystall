import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../db/client";
import {
  conversionLines,
  conversions,
  productMergeMoves,
  productMerges,
  products,
  transactions,
} from "../db/schema";
import { conflict, notFound, validationError } from "../lib/errors";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";
import {
  findProductByName,
  getProduct,
  type ProductRow,
  serializeProduct,
} from "./products";

type Movement = {
  movementType: "transaction" | "conversion_from" | "conversion_to";
  movementId: string;
  snapshot: string | null;
  setSnapshot: string | null;
};

export async function productMovements(
  db: Executor,
  sourceId: string,
): Promise<Movement[]> {
  const [txs, froms, tos] = await Promise.all([
    db
      .select({
        movementId: transactions.id,
        snapshot: transactions.productNameSnapshot,
        setSnapshot: transactions.productSetSnapshot,
      })
      .from(transactions)
      .where(eq(transactions.productId, sourceId))
      .orderBy(asc(transactions.id)),
    db
      .select({
        movementId: conversions.id,
        snapshot: conversions.fromProductNameSnapshot,
        setSnapshot: conversions.fromProductSetSnapshot,
      })
      .from(conversions)
      .where(eq(conversions.fromProductId, sourceId))
      .orderBy(asc(conversions.id)),
    db
      .select({
        movementId: conversionLines.id,
        snapshot: conversionLines.toProductNameSnapshot,
        setSnapshot: conversionLines.toProductSetSnapshot,
      })
      .from(conversionLines)
      .where(eq(conversionLines.toProductId, sourceId))
      .orderBy(asc(conversionLines.id)),
  ]);
  return [
    ...txs.map((r) => ({ ...r, movementType: "transaction" as const })),
    ...froms.map((r) => ({ ...r, movementType: "conversion_from" as const })),
    ...tos.map((r) => ({ ...r, movementType: "conversion_to" as const })),
  ];
}

function impactHash(
  source: ProductRow,
  target: ProductRow,
  rows: Movement[],
): string {
  const payload = JSON.stringify({
    source: [source.id, source.updatedAt.toISOString()],
    target: [target.id, target.updatedAt.toISOString()],
    movements: rows.map((r) => [
      r.movementType,
      r.movementId,
      r.snapshot,
      r.setSnapshot,
    ]),
  });
  return createHash("sha256").update(payload).digest("hex");
}

/** `allowMixedVariants` is for group merges, which set the survivor's final variant themselves. */
async function validatePair(
  db: Executor,
  sourceId: string,
  targetId: string,
  allowMixedVariants: boolean,
): Promise<[ProductRow, ProductRow]> {
  if (sourceId === targetId)
    throw validationError("Choose two different products.");
  const [source, target] = await Promise.all([
    getProduct(db, sourceId),
    getProduct(db, targetId),
  ]);
  if (source.archivedAt || target.archivedAt)
    throw conflict("Archived products cannot be merged.");
  if (!allowMixedVariants && source.variant !== target.variant)
    throw conflict("Products with different variants cannot be merged.");
  return [source, target];
}

export async function previewProductMerge(
  db: Executor,
  sourceId: string,
  targetId: string,
  allowMixedVariants = false,
) {
  const [source, target] = await validatePair(
    db,
    sourceId,
    targetId,
    allowMixedVariants,
  );
  const rows = await productMovements(db, source.id);
  return {
    sourceProductId: source.id,
    targetProductId: target.id,
    transactionCount: rows.filter((r) => r.movementType === "transaction")
      .length,
    conversionInputCount: rows.filter(
      (r) => r.movementType === "conversion_from",
    ).length,
    conversionOutputCount: rows.filter(
      (r) => r.movementType === "conversion_to",
    ).length,
    impactHash: impactHash(source, target, rows),
  };
}

export async function lockProducts(tx: Executor, ids: string[]) {
  await tx
    .select({ id: products.id })
    .from(products)
    .where(inArray(products.id, ids))
    .orderBy(asc(products.id))
    .for("update");
}

export async function recordProductChange(
  tx: Executor,
  sourceId: string | null,
  before: ReturnType<typeof serializeProduct>,
  after: ReturnType<typeof serializeProduct>,
  ctx: ServiceCtx,
  groupId: string | null = null,
) {
  const [change] = await tx
    .insert(productMerges)
    .values({
      sourceProductId: sourceId,
      groupId,
      targetProductId: before.id,
      survivorBefore: before,
      survivorAfter: after,
      createdBy: ctx.userId,
      createdAt: sql`clock_timestamp()`,
    })
    .returning();
  if (!change) throw new Error("Product history insert returned no row.");
  return change;
}

export async function recordProductMovements(
  tx: Executor,
  changeId: string,
  previousProductId: string,
  rows: Movement[],
) {
  if (!rows.length) return;
  await tx.insert(productMergeMoves).values(
    rows.map((row) => ({
      movementType: row.movementType,
      movementId: row.movementId,
      productNameSnapshot: row.snapshot,
      productSetSnapshot: row.setSnapshot,
      mergeId: changeId,
      previousProductId,
    })),
  );
}

export async function moveProductRows(
  tx: Executor,
  source: ProductRow,
  targetId: string,
  rows: Movement[],
) {
  for (const row of rows) {
    const oldName = row.snapshot ?? source.displayName;
    const oldSet =
      row.snapshot !== null
        ? row.setSnapshot
        : (row.setSnapshot ?? source.setName);
    if (row.movementType === "transaction")
      await tx
        .update(transactions)
        .set({
          productId: targetId,
          productNameSnapshot: oldName,
          productSetSnapshot: oldSet,
        })
        .where(eq(transactions.id, row.movementId));
    if (row.movementType === "conversion_from")
      await tx
        .update(conversions)
        .set({
          fromProductId: targetId,
          fromProductNameSnapshot: oldName,
          fromProductSetSnapshot: oldSet,
        })
        .where(eq(conversions.id, row.movementId));
    if (row.movementType === "conversion_to")
      await tx
        .update(conversionLines)
        .set({
          toProductId: targetId,
          toProductNameSnapshot: oldName,
          toProductSetSnapshot: oldSet,
        })
        .where(eq(conversionLines.id, row.movementId));
  }
}

type MergeRow = typeof productMerges.$inferSelect;

function serializeMerge(row: MergeRow) {
  return {
    id: row.id,
    sourceProductId: row.sourceProductId,
    targetProductId: row.targetProductId,
    createdAt: row.createdAt.toISOString(),
    undoneAt: row.undoneAt?.toISOString() ?? null,
    groupId: row.groupId,
  };
}

/** Moves the source's history onto the target and archives the source. `groupId` ties the rows of one multi-product merge together. */
export async function mergeProducts(
  tx: Executor,
  sourceId: string,
  targetId: string,
  expectedHash: string,
  ctx: ServiceCtx,
  groupId: string | null = null,
  allowMixedVariants = false,
) {
  await lockProducts(tx, [sourceId, targetId]);
  const [source, target] = await validatePair(
    tx,
    sourceId,
    targetId,
    allowMixedVariants,
  );
  const rows = await productMovements(tx, source.id);
  if (impactHash(source, target, rows) !== expectedHash)
    throw conflict("Product merge impact changed. Preview the merge again.");
  const now = new Date();
  const before = serializeProduct(target);
  const after = await tx
    .update(products)
    .set({
      needsAttention: source.needsAttention || target.needsAttention,
      lowStockThreshold: Math.max(
        source.lowStockThreshold,
        target.lowStockThreshold,
      ),
      updatedAt: now,
    })
    .where(and(eq(products.id, target.id), isNull(products.mergedIntoId)))
    .returning();
  const survivor = after[0];
  if (!survivor)
    throw conflict("The target product changed. Preview the merge again.");
  const merge = await recordProductChange(
    tx,
    source.id,
    before,
    serializeProduct(survivor),
    ctx,
    groupId,
  );
  await recordProductMovements(tx, merge.id, source.id, rows);
  await moveProductRows(tx, source, target.id, rows);
  await tx
    .update(products)
    .set({ archivedAt: now, mergedIntoId: target.id, updatedAt: now })
    .where(eq(products.id, source.id));
  await recordAudit(tx, {
    ctx,
    action: "product.merge",
    entityType: "product",
    entityId: target.id,
    before,
    after: {
      ...serializeProduct(survivor),
      mergeId: merge.id,
      sourceProductId: source.id,
      movementCount: rows.length,
    },
  });
  return serializeMerge(merge);
}

export async function listProductMerges(db: Executor) {
  const rows = await db
    .select()
    .from(productMerges)
    .orderBy(desc(productMerges.createdAt), desc(productMerges.id));
  return rows.map(serializeMerge);
}

/** Undoes one change, or every row of its multi-product merge group, newest first. */
export async function undoProductMerge(
  tx: Executor,
  id: string,
  ctx: ServiceCtx,
) {
  // Lock every row of the group in id order first, so two undos of one group queue instead of deadlocking.
  const [found] = await tx
    .select({ groupId: productMerges.groupId })
    .from(productMerges)
    .where(eq(productMerges.id, id));
  if (!found) throw notFound("Product merge not found.");
  const locked = await tx
    .select()
    .from(productMerges)
    .where(
      found.groupId
        ? eq(productMerges.groupId, found.groupId)
        : eq(productMerges.id, id),
    )
    .orderBy(asc(productMerges.id))
    .for("update");
  const merge = locked.find((row) => row.id === id);
  if (!merge) throw notFound("Product merge not found.");
  if (merge.undoneAt) throw conflict("This product change is already undone.");
  const group = [...locked].sort(
    (a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id),
  );
  if (group.some((row) => row.undoneAt))
    throw conflict("This product change is already undone.");
  const productIds = [
    ...new Set(
      group.flatMap((row) =>
        row.sourceProductId
          ? [row.sourceProductId, row.targetProductId]
          : [row.targetProductId],
      ),
    ),
  ];
  await lockProducts(tx, productIds);
  const groupIds = new Set(group.map((row) => row.id));
  const later = await tx
    .select({
      id: productMerges.id,
      sourceProductId: productMerges.sourceProductId,
      targetProductId: productMerges.targetProductId,
      createdAt: productMerges.createdAt,
    })
    .from(productMerges)
    .where(isNull(productMerges.undoneAt))
    .orderBy(desc(productMerges.createdAt), desc(productMerges.id));
  const connected = new Set(productIds);
  for (const row of later) {
    if (groupIds.has(row.id)) break;
    if (
      connected.has(row.targetProductId) ||
      (row.sourceProductId !== null && connected.has(row.sourceProductId))
    ) {
      throw conflict(
        "Undo product changes newest first. A later change depends on this history.",
      );
    }
  }
  let result: ReturnType<typeof serializeMerge> | undefined;
  for (const row of group) {
    const undone = await undoMergeRow(tx, row, ctx);
    if (row.id === id) result = undone;
  }
  return result!;
}

type MergeMoveRow = typeof productMergeMoves.$inferSelect;
type SerializedProduct = ReturnType<typeof serializeProduct>;

const RESTORABLE_PRODUCT_KEYS = [
  "name",
  "variant",
  "category",
  "setName",
  "cardNumber",
  "rarity",
  "pokewalletCardId",
  "source",
  "marketPrice",
  "marketPriceAt",
] as const;

async function revertMergeMoves(
  tx: Executor,
  moves: MergeMoveRow[],
  targetId: string,
): Promise<void> {
  for (const move of moves) {
    if (move.movementType === "transaction") {
      await tx
        .update(transactions)
        .set({
          productId: move.previousProductId,
          productNameSnapshot: move.productNameSnapshot,
          productSetSnapshot: move.productSetSnapshot,
        })
        .where(
          and(
            eq(transactions.id, move.movementId),
            eq(transactions.productId, targetId),
          ),
        );
    } else if (move.movementType === "conversion_from") {
      await tx
        .update(conversions)
        .set({
          fromProductId: move.previousProductId,
          fromProductNameSnapshot: move.productNameSnapshot,
          fromProductSetSnapshot: move.productSetSnapshot,
        })
        .where(
          and(
            eq(conversions.id, move.movementId),
            eq(conversions.fromProductId, targetId),
          ),
        );
    } else if (move.movementType === "conversion_to") {
      await tx
        .update(conversionLines)
        .set({
          toProductId: move.previousProductId,
          toProductNameSnapshot: move.productNameSnapshot,
          toProductSetSnapshot: move.productSetSnapshot,
        })
        .where(
          and(
            eq(conversionLines.id, move.movementId),
            eq(conversionLines.toProductId, targetId),
          ),
        );
    }
  }
}

function buildUndoSurvivorPatch(
  target: ProductRow,
  previous: SerializedProduct,
  applied: SerializedProduct,
): Partial<typeof products.$inferInsert> {
  const patch: Partial<typeof products.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (target.needsAttention === applied.needsAttention)
    patch.needsAttention = previous.needsAttention;
  if (target.lowStockThreshold === applied.lowStockThreshold)
    patch.lowStockThreshold = previous.lowStockThreshold;
  const targetSerialized = serializeProduct(target);
  for (const key of RESTORABLE_PRODUCT_KEYS) {
    if (targetSerialized[key] === applied[key]) {
      patch[key] = (
        key === "marketPriceAt" && previous.marketPriceAt
          ? new Date(previous.marketPriceAt)
          : previous[key]
      ) as never;
    }
  }
  if (
    target.pokewalletExcludedAt?.toISOString() ===
    (applied.pokewalletExcludedAt ?? undefined)
  ) {
    patch.pokewalletExcludedAt = previous.pokewalletExcludedAt
      ? new Date(previous.pokewalletExcludedAt)
      : null;
  }
  return patch;
}

async function restoreMergedSource(
  tx: Executor,
  source: ProductRow,
  targetId: string,
): Promise<void> {
  const sourceNameOwner = await findProductByName(
    tx,
    source.name,
    source.variant,
  );
  if (sourceNameOwner && sourceNameOwner.id !== source.id)
    throw conflict(
      "The merged product name is already in use; resolve the name conflict before undoing this merge.",
    );
  await tx
    .update(products)
    .set({ mergedIntoId: null, archivedAt: null, updatedAt: new Date() })
    .where(
      and(eq(products.id, source.id), eq(products.mergedIntoId, targetId)),
    );
}

async function assertSurvivorUndoNameAvailable(
  tx: Executor,
  target: ProductRow,
  patch: Partial<typeof products.$inferInsert>,
): Promise<void> {
  if (
    target.archivedAt ||
    (patch.name === undefined && patch.variant === undefined)
  ) {
    return;
  }
  const nameOwner = await findProductByName(
    tx,
    patch.name ?? target.name,
    patch.variant ?? target.variant,
  );
  if (nameOwner && nameOwner.id !== target.id) {
    throw conflict(
      "The survivor name is already in use; resolve the name conflict before undoing this change.",
    );
  }
}

async function undoMergeRow(tx: Executor, merge: MergeRow, ctx: ServiceCtx) {
  const id = merge.id;
  const [source] = merge.sourceProductId
    ? await tx
        .select()
        .from(products)
        .where(eq(products.id, merge.sourceProductId))
    : [];
  if (merge.sourceProductId && !source) throw notFound("Product not found.");
  const target = await getProduct(tx, merge.targetProductId);
  if (target.mergedIntoId || (source && source.mergedIntoId !== target.id)) {
    throw conflict("The products have changed since this operation.");
  }
  const moves = await tx
    .select()
    .from(productMergeMoves)
    .where(eq(productMergeMoves.mergeId, id));
  await revertMergeMoves(tx, moves, target.id);

  const before = serializeProduct(target);
  const patch = buildUndoSurvivorPatch(
    target,
    merge.survivorBefore as SerializedProduct,
    merge.survivorAfter as SerializedProduct,
  );
  await assertSurvivorUndoNameAvailable(tx, target, patch);
  await tx.update(products).set(patch).where(eq(products.id, target.id));
  if (source) await restoreMergedSource(tx, source, target.id);

  const [undone] = await tx
    .update(productMerges)
    .set({ undoneAt: new Date(), undoneBy: ctx.userId })
    .where(eq(productMerges.id, id))
    .returning();
  const [afterRow] = await tx
    .select()
    .from(products)
    .where(eq(products.id, target.id));
  if (!afterRow) throw notFound("Product not found.");
  await recordAudit(tx, {
    ctx,
    action: source ? "product.merge.undo" : "product.pokewallet.link.undo",
    entityType: "product",
    entityId: target.id,
    before,
    after: { ...serializeProduct(afterRow), mergeId: id },
  });
  if (!undone) throw notFound("Product merge not found.");
  return serializeMerge(undone);
}
