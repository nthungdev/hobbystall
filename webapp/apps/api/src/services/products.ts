import type {
  Product,
  ProductDraft,
  ProductSummary,
  productListQuerySchema,
  updateProductRequestSchema,
} from "@hobbystall/shared";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import type { z } from "zod";
import { type Executor, pgErrorCode, UNIQUE_VIOLATION } from "../db/client";
import {
  conversionLines,
  conversions,
  products,
  transactions,
} from "../db/schema";
import { concurrentChange, conflict, notFound } from "../lib/errors";
import { likePattern, offsetOf } from "../lib/http";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";

export type ProductRow = typeof products.$inferSelect;
type ProductSource = ProductRow["source"];

export const DUPLICATE_PRODUCT_MESSAGE =
  "A product with this name already exists.";

export function serializeProduct(row: ProductRow): Product {
  return {
    id: row.id,
    name: row.name,
    variant: row.variant,
    displayName: row.displayName,
    category: row.category,
    kind: row.kind,
    source: row.source,
    setName: row.setName,
    cardNumber: row.cardNumber,
    rarity: row.rarity,
    pokewalletCardId: row.pokewalletCardId,
    mergedIntoId: row.mergedIntoId,
    pokewalletExcludedAt: row.pokewalletExcludedAt?.toISOString() ?? null,
    marketPrice: row.marketPrice,
    marketPriceAt: row.marketPriceAt ? row.marketPriceAt.toISOString() : null,
    lowStockThreshold: row.lowStockThreshold,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    needsAttention: row.needsAttention,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function summarizeProduct(row: ProductRow): ProductSummary {
  return {
    id: row.id,
    name: row.name,
    variant: row.variant,
    displayName: row.displayName,
    category: row.category,
    kind: row.kind,
    setName: row.setName,
    cardNumber: row.cardNumber,
    pokewalletCardId: row.pokewalletCardId,
  };
}

/** The SQL that computes `products.name_key` from a display name, so lookups match the generated column exactly. */
export function nameKeyOf(display: string | SQL): SQL {
  return sql`lower(regexp_replace(trim(${display}), '\\s+', ' ', 'g'))`;
}

function displayNameOf(name: string, variant: string): string {
  return variant === "Normal" ? name : name + " (" + variant + ")";
}

function defaultSource(draft: ProductDraft, ctx: ServiceCtx): ProductSource {
  if (ctx.importBatchId) return "import";
  return draft.pokewalletCardId ? "pokewallet" : "manual";
}

export async function findProductByName(
  tx: Executor,
  name: string,
  variant: string,
): Promise<ProductRow | undefined> {
  const [row] = await tx
    .select()
    .from(products)
    .where(
      and(
        eq(products.nameKey, nameKeyOf(displayNameOf(name, variant))),
        isNull(products.archivedAt),
      ),
    );
  return row;
}

/** `findProductByName`, keeping the product from being archived by an import undo until this transaction ends. */
async function lockProductByName(
  tx: Executor,
  name: string,
  variant: string,
): Promise<ProductRow | undefined> {
  const [row] = await tx
    .select()
    .from(products)
    .where(
      and(
        eq(products.nameKey, nameKeyOf(displayNameOf(name, variant))),
        isNull(products.archivedAt),
      ),
    )
    .for("key share");
  return row;
}

export async function getProduct(
  tx: Executor,
  id: string,
): Promise<ProductRow> {
  const [row] = await tx
    .select()
    .from(products)
    .where(and(eq(products.id, id), isNull(products.mergedIntoId)));
  if (!row) throw notFound("Product not found.");
  return row;
}

/**
 * Locks the products a new ledger row names by id, so a merge or an import undo waits until this transaction ends, or
 * this transaction waits for theirs. The id order is theirs too, which avoids most deadlocks. An edit, or a conversion
 * that also names products by text, can still deadlock with them; one request then gets the 409 "Try again".
 */
export async function lockProductsForLedger(
  tx: Executor,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .select({ id: products.id })
    .from(products)
    .where(inArray(products.id, [...ids]))
    .orderBy(asc(products.id))
    .for("key share");
}

async function hasLedgerRows(tx: Executor, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ used: boolean }>(sql`
    select exists (select 1 from ${transactions} where ${transactions.productId} = ${id})
      or exists (select 1 from ${conversions} where ${conversions.fromProductId} = ${id})
      or exists (select 1 from ${conversionLines} where ${conversionLines.toProductId} = ${id}) as used`);
  return rows[0]?.used === true;
}

/**
 * The product a new ledger row names by id, locked until this transaction ends. A merged product is not found. An
 * archived product is accepted only while it has ledger rows, so leftover stock can still be sold or converted; without
 * rows it was archived as unused, for example by an import undo, and a new row would be hidden from the catalog.
 */
export async function getProductForLedger(
  tx: Executor,
  id: string,
): Promise<ProductRow> {
  await lockProductsForLedger(tx, [id]);
  const product = await getProduct(tx, id);
  if (product.archivedAt && !(await hasLedgerRows(tx, id)))
    throw conflict(
      `${product.displayName} is archived. Unarchive it in the catalog, then try again.`,
      { id: product.id }, // The forms show the message of a conflict only when it names what is in conflict.
    );
  return product;
}

export interface FindOrCreateResult {
  product: ProductRow;
  created: boolean;
}

function buildMissingProductFields(
  existing: ProductRow,
  draft: ProductDraft,
  now: Date,
): Partial<typeof products.$inferInsert> {
  const fill: Partial<typeof products.$inferInsert> = {};
  if (existing.category === null && draft.category)
    fill.category = draft.category;
  if (existing.setName === null && draft.setName) fill.setName = draft.setName;
  if (existing.cardNumber === null && draft.cardNumber)
    fill.cardNumber = draft.cardNumber;
  if (existing.rarity === null && draft.rarity) fill.rarity = draft.rarity;
  if (existing.pokewalletCardId === null && draft.pokewalletCardId)
    fill.pokewalletCardId = draft.pokewalletCardId;
  if (existing.marketPrice === null && draft.marketPrice !== null) {
    fill.marketPrice = draft.marketPrice;
    fill.marketPriceAt = now;
  }
  return fill;
}

/**
 * Finds a product by normalized display name (variant included) or creates it. An existing product only has
 * blank fields filled in, so the first draft carrying a category sets it; pass `category: null` for sells and
 * conversions, which never set it. Does not write audit rows; the caller records its own.
 */
export async function findOrCreateProduct(
  tx: Executor,
  draft: ProductDraft,
  ctx: ServiceCtx,
  source: ProductSource = defaultSource(draft, ctx),
  retry = true,
): Promise<FindOrCreateResult> {
  const now = new Date();
  const [inserted] = await tx
    .insert(products)
    .values({
      name: draft.name,
      variant: draft.variant,
      category: draft.category,
      kind: draft.kind,
      source,
      setName: draft.setName,
      cardNumber: draft.cardNumber,
      rarity: draft.rarity,
      pokewalletCardId: draft.pokewalletCardId,
      marketPrice: draft.marketPrice,
      marketPriceAt: draft.marketPrice === null ? null : now,
    })
    .onConflictDoNothing({
      target: products.nameKey,
      where: isNull(products.archivedAt),
    })
    .returning();
  if (inserted) return { product: inserted, created: true };

  const existing = await lockProductByName(tx, draft.name, draft.variant);
  if (!existing) {
    // An import undo archived it between the insert and the lock, so the name is free now.
    if (retry) return findOrCreateProduct(tx, draft, ctx, source, false);
    throw concurrentChange();
  }
  const fill = buildMissingProductFields(existing, draft, now);
  if (Object.keys(fill).length === 0)
    return { product: existing, created: false };
  const [updated] = await tx
    .update(products)
    .set({ ...fill, updatedAt: now })
    .where(eq(products.id, existing.id))
    .returning();
  return { product: updated ?? existing, created: false };
}

type ProductListQuery = z.output<typeof productListQuerySchema>;

const PRODUCT_SORT_COLUMNS = {
  displayName: products.displayName,
  category: products.category,
  createdAt: products.createdAt,
  updatedAt: products.updatedAt,
  marketPrice: products.marketPrice,
} as const;

export async function listProducts(
  db: Executor,
  query: ProductListQuery,
): Promise<{ rows: Product[]; total: number }> {
  const conditions: SQL[] = [];
  if (!query.includeArchived) conditions.push(isNull(products.archivedAt));
  if (query.q)
    conditions.push(ilike(products.displayName, likePattern(query.q)));
  if (query.kind) conditions.push(eq(products.kind, query.kind));
  if (query.needsAttention) conditions.push(eq(products.needsAttention, true));
  if (query.pokewalletLink === "linked")
    conditions.push(isNotNull(products.pokewalletCardId));
  if (query.pokewalletLink === "unlinked")
    conditions.push(isNull(products.pokewalletCardId));
  if (query.category)
    conditions.push(
      sql`lower(${products.category}) = lower(${query.category})`,
    );
  const where = conditions.length ? and(...conditions) : undefined;
  const sort = query.sort ?? { field: "displayName", dir: "asc" };
  const column = PRODUCT_SORT_COLUMNS[sort.field];
  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(products)
      .where(where)
      .orderBy(
        sort.dir === "asc" ? asc(column) : desc(column),
        asc(products.id),
      )
      .limit(query.pageSize)
      .offset(offsetOf(query)),
    db.select({ n: count() }).from(products).where(where),
  ]);
  return { rows: rows.map(serializeProduct), total: totals[0]?.n ?? 0 };
}

export async function listCategories(db: Executor): Promise<string[]> {
  const rows = await db
    .selectDistinct({ category: products.category })
    .from(products)
    .where(and(isNotNull(products.category), isNull(products.archivedAt)))
    .orderBy(asc(products.category));
  return rows.flatMap((r) => (r.category ? [r.category] : []));
}

async function duplicateConflict(
  tx: Executor,
  name: string,
  variant: string,
): Promise<never> {
  const existing = await findProductByName(tx, name, variant);
  throw conflict(
    DUPLICATE_PRODUCT_MESSAGE,
    existing ? { id: existing.id } : undefined,
  );
}

export async function createProduct(
  tx: Executor,
  draft: ProductDraft,
  ctx: ServiceCtx,
): Promise<Product> {
  const now = new Date();
  const [row] = await tx
    .insert(products)
    .values({
      name: draft.name,
      variant: draft.variant,
      category: draft.category,
      kind: draft.kind,
      source: draft.pokewalletCardId ? "pokewallet" : "catalog",
      setName: draft.setName,
      cardNumber: draft.cardNumber,
      rarity: draft.rarity,
      pokewalletCardId: draft.pokewalletCardId,
      marketPrice: draft.marketPrice,
      marketPriceAt: draft.marketPrice === null ? null : now,
    })
    .onConflictDoNothing({
      target: products.nameKey,
      where: isNull(products.archivedAt),
    })
    .returning();
  if (!row) return duplicateConflict(tx, draft.name, draft.variant);
  const product = serializeProduct(row);
  await recordAudit(tx, {
    ctx,
    action: "product.create",
    entityType: "product",
    entityId: row.id,
    after: product,
  });
  return product;
}

type ProductPatch = z.output<typeof updateProductRequestSchema>;

const DIRECT_PATCH_KEYS = [
  "name",
  "variant",
  "category",
  "kind",
  "setName",
  "cardNumber",
  "rarity",
  "pokewalletCardId",
  "lowStockThreshold",
] as const;

function buildProductUpdateSet(
  current: ProductRow,
  patch: ProductPatch,
  now: Date,
): Partial<typeof products.$inferInsert> {
  const set: Partial<typeof products.$inferInsert> = { updatedAt: now };
  for (const key of DIRECT_PATCH_KEYS) {
    if (patch[key] !== undefined) set[key] = patch[key] as never;
  }
  if (patch.marketPrice !== undefined) {
    set.marketPrice = patch.marketPrice;
    set.marketPriceAt = patch.marketPrice === null ? null : now;
  }
  if (patch.archived !== undefined) {
    set.archivedAt = patch.archived ? (current.archivedAt ?? now) : null;
  }
  return set;
}

export async function updateProduct(
  tx: Executor,
  id: string,
  patch: ProductPatch,
  ctx: ServiceCtx,
): Promise<Product> {
  const [current] = await tx
    .select()
    .from(products)
    .where(and(eq(products.id, id), isNull(products.mergedIntoId)))
    .for("update");
  if (!current) throw notFound("Product not found.");
  const set = buildProductUpdateSet(current, patch, new Date());

  let row: ProductRow | undefined;
  try {
    // A savepoint keeps the outer transaction usable after a unique violation.
    row = await tx.transaction(async (inner) => {
      const [updated] = await inner
        .update(products)
        .set(set)
        .where(eq(products.id, id))
        .returning();
      return updated;
    });
  } catch (error) {
    if (pgErrorCode(error) !== UNIQUE_VIOLATION) throw error;
    return duplicateConflict(
      tx,
      patch.name ?? current.name,
      patch.variant ?? current.variant,
    );
  }
  if (!row) throw notFound("Product not found.");
  const product = serializeProduct(row);
  await recordAudit(tx, {
    ctx,
    action: "product.update",
    entityType: "product",
    entityId: id,
    before: serializeProduct(current),
    after: product,
  });
  return product;
}

export async function countUnresolvedProducts(db: Executor): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(products)
    .where(and(eq(products.needsAttention, true), isNull(products.archivedAt)));
  return row?.n ?? 0;
}

export async function setProductAttention(
  tx: Executor,
  id: string,
  needsAttention: boolean,
  ctx: ServiceCtx,
): Promise<Product> {
  const [current] = await tx
    .select()
    .from(products)
    .where(and(eq(products.id, id), isNull(products.mergedIntoId)))
    .for("update");
  if (!current) throw notFound("Product not found.");
  const [row] = await tx
    .update(products)
    .set({ needsAttention, updatedAt: new Date() })
    .where(eq(products.id, id))
    .returning();
  if (!row) throw notFound("Product not found.");
  const after = serializeProduct(row);
  await recordAudit(tx, {
    ctx,
    action: needsAttention ? "product.flag" : "product.solve",
    entityType: "product",
    entityId: id,
    before: serializeProduct(current),
    after,
  });
  return after;
}
