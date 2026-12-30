import type {
  InventoryDetail,
  InventoryMovementRow,
  InventoryRow,
  InventoryTotals,
  inventoryListQuerySchema,
} from "@hobbystall/shared";
import { and, asc, desc, eq, ilike, inArray, type SQL, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Executor } from "../db/client";
import {
  conversions,
  inventoryMovements,
  inventorySummary,
  products,
  transactions,
} from "../db/schema";
import { notFound } from "../lib/errors";
import { likePattern } from "../lib/http";

type InventoryListQuery = z.output<typeof inventoryListQuerySchema>;

const marketValueSql = sql<
  string | null
>`case when ${products.marketPrice} is null then null else ${inventorySummary.inStock} * ${products.marketPrice} end`;
const unrealizedSql = sql<
  string | null
>`case when ${products.marketPrice} is null then null else ${inventorySummary.inStock} * ${products.marketPrice} - ${inventorySummary.inventoryValue} end`;

const summaryColumns = {
  productId: inventorySummary.productId,
  name: inventorySummary.name,
  category: inventorySummary.category,
  inStock: inventorySummary.inStock,
  avgBuyCost: inventorySummary.avgBuyCost,
  inventoryValue: inventorySummary.inventoryValue,
  sellQty: inventorySummary.sellQty,
  avgSoldPrice: inventorySummary.avgSoldPrice,
  totalProfit: inventorySummary.totalProfit,
  profitMargin: inventorySummary.profitMargin,
};

const movementColumns = {
  occurredOn: inventoryMovements.occurredOn,
  kind: inventoryMovements.kind,
  refId: inventoryMovements.refId,
  qtyIn: inventoryMovements.qtyIn,
  costIn: inventoryMovements.costIn,
  qtyOut: inventoryMovements.qtyOut,
  revenue: inventoryMovements.revenue,
};

const rowSelection = {
  s: summaryColumns,
  variant: products.variant,
  kind: products.kind,
  setName: products.setName,
  cardNumber: products.cardNumber,
  pokewalletCardId: products.pokewalletCardId,
  lowStockThreshold: products.lowStockThreshold,
  marketPrice: products.marketPrice,
  marketPriceAt: products.marketPriceAt,
  marketValue: marketValueSql,
  unrealizedPnl: unrealizedSql,
};

function rowQuery(db: Executor) {
  return db
    .select(rowSelection)
    .from(inventorySummary)
    .innerJoin(products, eq(products.id, inventorySummary.productId));
}

type JoinedRow = Awaited<
  ReturnType<ReturnType<typeof rowQuery>["execute"]>
>[number];

const num = (value: string | number | null): number | null =>
  value === null ? null : Number(value);

function serializeRow(r: JoinedRow): InventoryRow {
  return {
    productId: r.s.productId,
    name: r.s.name,
    category: r.s.category,
    variant: r.variant,
    kind: r.kind,
    setName: r.setName,
    cardNumber: r.cardNumber,
    pokewalletCardId: r.pokewalletCardId,
    inStock: Number(r.s.inStock),
    avgBuyCost: Number(r.s.avgBuyCost),
    inventoryValue: Number(r.s.inventoryValue),
    sellQty: Number(r.s.sellQty),
    avgSoldPrice: Number(r.s.avgSoldPrice),
    totalProfit: Number(r.s.totalProfit),
    profitMargin: Number(r.s.profitMargin),
    lowStockThreshold: r.lowStockThreshold,
    marketPrice: r.marketPrice,
    marketPriceAt: r.marketPriceAt ? r.marketPriceAt.toISOString() : null,
    marketValue: num(r.marketValue),
    unrealizedPnl: num(r.unrealizedPnl),
  };
}

const INVENTORY_SORT_COLUMNS = {
  name: sql`${inventorySummary.name}`,
  category: sql`${inventorySummary.category}`,
  inStock: sql`${inventorySummary.inStock}`,
  avgBuyCost: sql`${inventorySummary.avgBuyCost}`,
  inventoryValue: sql`${inventorySummary.inventoryValue}`,
  sellQty: sql`${inventorySummary.sellQty}`,
  avgSoldPrice: sql`${inventorySummary.avgSoldPrice}`,
  totalProfit: sql`${inventorySummary.totalProfit}`,
  profitMargin: sql`${inventorySummary.profitMargin}`,
  marketValue: marketValueSql,
  unrealizedPnl: unrealizedSql,
} as const;

function inventoryFilters(
  query: Omit<InventoryListQuery, "page" | "pageSize" | "sort">,
): SQL | undefined {
  const conditions: SQL[] = [];
  if (query.q)
    conditions.push(ilike(inventorySummary.name, likePattern(query.q)));
  if (query.productIds)
    conditions.push(inArray(inventorySummary.productId, query.productIds));
  if (query.category)
    conditions.push(
      sql`lower(${inventorySummary.category}) = lower(${query.category})`,
    );
  if (query.stock === "positive")
    conditions.push(sql`${inventorySummary.inStock} > 0`);
  if (query.stock === "zero")
    conditions.push(sql`${inventorySummary.inStock} = 0`);
  if (query.stock === "negative")
    conditions.push(sql`${inventorySummary.inStock} < 0`);
  if (query.stock === "low")
    conditions.push(
      sql`${inventorySummary.inStock} <= ${products.lowStockThreshold}`,
    );
  return conditions.length ? and(...conditions) : undefined;
}

export interface InventoryPage {
  rows: InventoryRow[];
  total: number;
  totals: InventoryTotals;
}

export async function listInventory(
  db: Executor,
  query: Omit<InventoryListQuery, "page" | "pageSize">,
  limit: number,
  offset: number,
): Promise<InventoryPage> {
  const where = inventoryFilters(query);
  const sort = query.sort ?? { field: "name", dir: "asc" };
  const column = INVENTORY_SORT_COLUMNS[sort.field];
  const [rows, [agg]] = await Promise.all([
    rowQuery(db)
      .where(where)
      .orderBy(
        sort.dir === "asc"
          ? sql`${column} asc nulls last`
          : sql`${column} desc nulls last`,
        asc(inventorySummary.productId),
      )
      .limit(limit)
      .offset(offset),
    db
      .select({
        items: sql<number>`count(*)::int`,
        inStock: sql<string>`coalesce(sum(${inventorySummary.inStock}), 0)`,
        inventoryValue: sql<string>`coalesce(sum(${inventorySummary.inventoryValue}), 0)`,
        marketValue: sql<string>`coalesce(sum(${marketValueSql}), 0)`,
        unrealizedPnl: sql<string>`coalesce(sum(${unrealizedSql}), 0)`,
        totalProfit: sql<string>`coalesce(sum(${inventorySummary.totalProfit}), 0)`,
        itemsWithoutMarketPrice: sql<number>`(count(*) filter (where ${products.marketPrice} is null and ${inventorySummary.inStock} <> 0))::int`,
      })
      .from(inventorySummary)
      .innerJoin(products, eq(products.id, inventorySummary.productId))
      .where(where),
  ]);
  const totals: InventoryTotals = {
    items: Number(agg?.items ?? 0),
    inStock: Number(agg?.inStock ?? 0),
    inventoryValue: Number(agg?.inventoryValue ?? 0),
    marketValue: Number(agg?.marketValue ?? 0),
    unrealizedPnl: Number(agg?.unrealizedPnl ?? 0),
    totalProfit: Number(agg?.totalProfit ?? 0),
    itemsWithoutMarketPrice: Number(agg?.itemsWithoutMarketPrice ?? 0),
  };
  return { rows: rows.map(serializeRow), total: totals.items, totals };
}

/** The product's inventory row (null before its first movement) and its ledger with running stock. */
export async function getInventoryDetail(
  db: Executor,
  productId: string,
): Promise<InventoryDetail> {
  const [product] = await db
    .select({ id: products.id })
    .from(products)
    .where(eq(products.id, productId));
  if (!product) throw notFound("Product not found.");
  const [rows, movements] = await Promise.all([
    rowQuery(db).where(eq(inventorySummary.productId, productId)),
    db
      .select({ m: movementColumns })
      .from(inventoryMovements)
      .leftJoin(transactions, eq(transactions.id, inventoryMovements.refId))
      .leftJoin(conversions, eq(conversions.id, inventoryMovements.refId))
      .where(eq(inventoryMovements.productId, productId))
      .orderBy(
        asc(inventoryMovements.occurredOn),
        sql`coalesce(${transactions.createdAt}, ${conversions.createdAt})`,
        desc(inventoryMovements.qtyIn),
        asc(inventoryMovements.refId),
      ),
  ]);
  let running = 0;
  const ledger = movements.map(({ m }): InventoryMovementRow => {
    const qtyDelta = Number(m.qtyIn) - Number(m.qtyOut);
    running += qtyDelta;
    const amount = m.kind === "sell" ? Number(m.revenue) : Number(m.costIn);
    return {
      date: m.occurredOn,
      kind: m.kind,
      refId: m.refId,
      qtyDelta,
      amount,
      runningStock: running,
    };
  });
  const [row] = rows;
  return { row: row ? serializeRow(row) : null, movements: ledger };
}
