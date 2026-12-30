import { and, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import type { Executor } from "../db/client";
import {
  conversionLines,
  conversions,
  products,
  transactions,
} from "../db/schema";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";
import { serializeProduct } from "./products";

const txCount = sql<number>`(select count(*)::int from ${transactions} t where t.product_id = products.id)`;
const conversionInputCount = sql<number>`(select count(*)::int from ${conversions} c where c.from_product_id = products.id)`;
const conversionOutputCount = sql<number>`(select count(*)::int from ${conversionLines} cl where cl.to_product_id = products.id)`;
const movementCount = sql<number>`${txCount} + ${conversionInputCount} + ${conversionOutputCount}`;

export async function listProductReview(
  db: Executor,
  query?: string,
  page = 1,
  pageSize = 25,
) {
  const filters = [
    isNull(products.archivedAt),
    isNull(products.mergedIntoId),
    isNull(products.pokewalletCardId),
    isNull(products.pokewalletExcludedAt),
    sql`${movementCount} > 0`,
  ];
  if (query)
    filters.push(
      or(
        ilike(products.displayName, `%${query}%`),
        ilike(products.setName, `%${query}%`),
      )!,
    );
  const where = and(...filters);
  const rowsQuery = db
    .select({
      product: products,
      transactionCount: txCount,
      conversionInputCount,
      conversionOutputCount,
      movementCount,
      inStock: sql<number>`coalesce((select sum(i.in_stock)::int from inventory_summary i where i.product_id = ${products.id}), 0)`,
    })
    .from(products)
    .where(where)
    .orderBy(desc(movementCount), products.displayName)
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const [rows, totalRows] = await Promise.all([
    rowsQuery,
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(products)
      .where(where),
  ]);
  const result = rows.map((row) => ({
    product: serializeProduct(row.product),
    inStock: Number(row.inStock),
    transactionCount: Number(row.transactionCount),
    conversionInputCount: Number(row.conversionInputCount),
    conversionOutputCount: Number(row.conversionOutputCount),
    movementCount: Number(row.movementCount),
  }));
  return {
    rows: result,
    page,
    pageSize,
    total: Number(totalRows[0]?.total ?? 0),
  };
}

export async function setProductExcluded(
  tx: Executor,
  id: string,
  excluded: boolean,
  ctx: ServiceCtx,
) {
  const [current] = await tx
    .select()
    .from(products)
    .where(and(eq(products.id, id), isNull(products.mergedIntoId)))
    .for("update");
  if (!current) return null;
  const [updated] = await tx
    .update(products)
    .set({
      pokewalletExcludedAt: excluded ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(products.id, id))
    .returning();
  if (!updated) return null;
  await recordAudit(tx, {
    ctx,
    action: excluded
      ? "product.pokewallet.exclude"
      : "product.pokewallet.unexclude",
    entityType: "product",
    entityId: id,
    before: serializeProduct(current),
    after: serializeProduct(updated),
  });
  return serializeProduct(updated);
}
