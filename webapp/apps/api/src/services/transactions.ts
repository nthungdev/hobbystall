import {
  type CreateTransactionRequest,
  negativeStockMessage,
  type Transaction,
  type TransactionKind,
  type transactionListQuerySchema,
  type Warning,
} from "@hobbystall/shared";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { Executor } from "../db/client";
import {
  counterparties,
  inventorySummary,
  products,
  transactions,
  users,
} from "../db/schema";
import { conflict, notFound, validationError } from "../lib/errors";
import { likePattern } from "../lib/http";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";
import {
  requireCounterparty,
  summarizeCounterparty,
  upsertCounterparty,
} from "./counterparties";
import {
  findOrCreateProduct,
  getProductForLedger,
  type ProductRow,
  summarizeProduct,
} from "./products";

export type TransactionRow = typeof transactions.$inferSelect;

const createdByUser = alias(users, "created_by_user");
const voidedByUser = alias(users, "voided_by_user");

const transactionSelection = {
  t: transactions,
  p: products,
  cp: {
    id: counterparties.id,
    kind: counterparties.kind,
    name: counterparties.name,
  },
  cb: { id: createdByUser.id, displayName: createdByUser.displayName },
  vb: { id: voidedByUser.id, displayName: voidedByUser.displayName },
};

interface JoinedTransaction {
  t: TransactionRow;
  p: ProductRow;
  cp: { id: string; kind: "supplier" | "customer"; name: string } | null;
  cb: { id: string; displayName: string } | null;
  vb: { id: string; displayName: string } | null;
}

function serializeTransaction({
  t,
  p,
  cp,
  cb,
  vb,
}: JoinedTransaction): Transaction {
  return {
    id: t.id,
    type: t.type,
    occurredOn: t.occurredOn,
    product: summarizeProduct(p),
    originalProductName: t.productNameSnapshot,
    originalProductSetName: t.productSetSnapshot,
    quantity: t.quantity,
    unitPrice: t.unitPrice,
    total: t.total,
    marketPrice: t.marketPrice,
    counterparty: cp ? summarizeCounterparty(cp) : null,
    note: t.note,
    needsAttention: t.needsAttention,
    createdBy: cb,
    createdAt: t.createdAt.toISOString(),
    voidedAt: t.voidedAt ? t.voidedAt.toISOString() : null,
    voidedBy: vb,
    voidReason: t.voidReason,
    replacesId: t.replacesId,
    importBatchId: t.importBatchId,
    sourceRow: t.sourceRow,
  };
}

function joinedQuery(db: Executor) {
  return db
    .select(transactionSelection)
    .from(transactions)
    .innerJoin(products, eq(products.id, transactions.productId))
    .leftJoin(
      counterparties,
      eq(counterparties.id, transactions.counterpartyId),
    )
    .leftJoin(createdByUser, eq(createdByUser.id, transactions.createdBy))
    .leftJoin(voidedByUser, eq(voidedByUser.id, transactions.voidedBy));
}

export async function getTransaction(
  db: Executor,
  id: string,
): Promise<Transaction> {
  const [row] = await joinedQuery(db).where(eq(transactions.id, id));
  if (!row) throw notFound("Transaction not found.");
  return serializeTransaction(row);
}

/** Current stock of a product from the live inventory view (0 when it has no movements). */
export async function stockOf(
  tx: Executor,
  productId: string,
): Promise<number> {
  const [row] = await tx
    .select({ inStock: inventorySummary.inStock })
    .from(inventorySummary)
    .where(eq(inventorySummary.productId, productId));
  return row ? Number(row.inStock) : 0;
}

/** One ledger row for `insertTransactions`; `total` is stored as given (imports compute it from the unrounded sheet price). */
export interface TransactionInsert {
  type: TransactionKind;
  occurredOn: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  total: number;
  marketPrice?: number | null;
  counterpartyId?: string | null;
  note?: string;
  sourceRow?: number | null;
  replacesId?: string | null;
  needsAttention?: boolean;
  createdAt?: Date;
  createdBy?: string | null;
}

const INSERT_CHUNK = 1000;

/**
 * Bulk-inserts ledger rows with the actor and import batch, preserving supplied correction provenance. Does not write audit rows:
 * the caller records one entry (e.g. `import.commit`) in the same DB transaction.
 */
export async function insertTransactions(
  tx: Executor,
  rows: readonly TransactionInsert[],
  ctx: ServiceCtx,
): Promise<TransactionRow[]> {
  const inserted: TransactionRow[] = [];
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const chunk = rows.slice(i, i + INSERT_CHUNK).map((row) => ({
      type: row.type,
      occurredOn: row.occurredOn,
      productId: row.productId,
      quantity: row.quantity,
      unitPrice: row.unitPrice,
      total: row.total,
      marketPrice: row.marketPrice ?? null,
      counterpartyId: row.counterpartyId ?? null,
      note: row.note ?? "",
      needsAttention: row.needsAttention ?? false,
      createdBy: row.createdBy === undefined ? ctx.userId : row.createdBy,
      createdAt: row.createdAt,
      importBatchId: ctx.importBatchId ?? null,
      sourceRow: row.sourceRow ?? null,
      replacesId: row.replacesId ?? null,
    }));
    if (chunk.length)
      inserted.push(
        ...(await tx.insert(transactions).values(chunk).returning()),
      );
  }
  return inserted;
}

export interface CreateTransactionResult {
  transaction: Transaction;
  stockAfter: number;
  warnings?: Warning[];
}

/** Half-up rounding to cents without binary float drift (1.005 → 1.01), matching numeric(14,2). */
export function roundCents(value: number): number {
  // String exponent shift avoids 1.005 * 100 = 100.49999…; exponent-form input (1e-7) falls back to multiplication.
  const shifted = Number(String(value) + "e2");
  return Math.round(Number.isFinite(shifted) ? shifted : value * 100) / 100;
}

/** Total of a new row: quantity × the unit price as stored (rounded to cents). */
export function lineTotal(quantity: number, unitPrice: number): number {
  return roundCents(quantity * roundCents(unitPrice));
}

async function resolveProduct(
  tx: Executor,
  input: CreateTransactionRequest,
  ctx: ServiceCtx,
): Promise<ProductRow> {
  if ("id" in input.product) return getProductForLedger(tx, input.product.id);
  // Category comes from the first buy that has one; sells never set it.
  const draft =
    input.type === "BUY" ? input.product : { ...input.product, category: null };
  const { product, created } = await findOrCreateProduct(tx, draft, ctx);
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

async function resolveCounterparty(
  tx: Executor,
  input: CreateTransactionRequest,
  ctx: ServiceCtx,
): Promise<string | null> {
  const kind = input.type === "BUY" ? "supplier" : "customer";
  if (input.counterpartyId)
    return (await requireCounterparty(tx, input.counterpartyId, kind)).id;
  if (!input.counterpartyName) return null;
  const { counterparty, created } = await upsertCounterparty(
    tx,
    kind,
    input.counterpartyName,
    ctx,
  );
  if (created) {
    await recordAudit(tx, {
      ctx,
      action: "counterparty.create",
      entityType: "counterparty",
      entityId: counterparty.id,
      after: { kind, name: counterparty.name },
    });
  }
  return counterparty.id;
}

/** Creates one buy or sell (find-or-create product and counterparty), audited; D4 warns on negative stock. */
export async function createTransaction(
  tx: Executor,
  input: CreateTransactionRequest,
  ctx: ServiceCtx,
  options: {
    today: string;
    replacesId?: string | null;
    action?: string;
    original?: Pick<
      TransactionRow,
      "createdAt" | "createdBy" | "needsAttention"
    >;
  },
): Promise<CreateTransactionResult> {
  const product = await resolveProduct(tx, input, ctx);
  const counterpartyId = await resolveCounterparty(tx, input, ctx);
  const type: TransactionKind = input.type === "BUY" ? "buy" : "sell";
  const [row] = await insertTransactions(
    tx,
    [
      {
        type,
        occurredOn: input.date ?? options.today,
        productId: product.id,
        quantity: input.quantity,
        unitPrice: input.unitPrice,
        total: lineTotal(input.quantity, input.unitPrice),
        marketPrice: input.marketPrice,
        counterpartyId,
        note: input.note,
        replacesId: options.replacesId ?? null,
        createdAt: options.original?.createdAt,
        createdBy: options.original?.createdBy,
        needsAttention: options.original?.needsAttention,
      },
    ],
    { ...ctx, importBatchId: null },
  );
  if (!row) throw new Error("Transaction insert returned no row.");
  const transaction = await getTransaction(tx, row.id);
  await recordAudit(tx, {
    ctx,
    action: options.action ?? "transaction.create",
    entityType: "transaction",
    entityId: row.id,
    after: transaction,
  });
  const stockAfter = await stockOf(tx, product.id);
  const warnings: Warning[] = [];
  if (type === "sell" && stockAfter < 0) {
    warnings.push({
      code: "NEGATIVE_STOCK",
      message: negativeStockMessage(stockAfter + input.quantity),
      productId: product.id,
      stockAfter,
    });
  }
  return warnings.length
    ? { transaction, stockAfter, warnings }
    : { transaction, stockAfter };
}

async function lockTransaction(
  tx: Executor,
  id: string,
): Promise<TransactionRow> {
  const [row] = await tx
    .select()
    .from(transactions)
    .where(eq(transactions.id, id))
    .for("update");
  if (!row) throw notFound("Transaction not found.");
  return row;
}

export async function voidTransaction(
  tx: Executor,
  id: string,
  reason: string,
  ctx: ServiceCtx,
): Promise<Transaction> {
  const current = await lockTransaction(tx, id);
  if (current.voidedAt) throw conflict("This transaction is already void.");
  const before = await getTransaction(tx, id);
  await tx
    .update(transactions)
    .set({
      voidedAt: new Date(),
      voidedBy: ctx.userId,
      voidReason: reason || null,
    })
    .where(eq(transactions.id, id));
  const after = await getTransaction(tx, id);
  await recordAudit(tx, {
    ctx,
    action: "transaction.void",
    entityType: "transaction",
    entityId: id,
    before,
    after,
  });
  return after;
}

export async function unvoidTransaction(
  tx: Executor,
  id: string,
  ctx: ServiceCtx,
): Promise<Transaction> {
  const current = await lockTransaction(tx, id);
  if (!current.voidedAt) throw conflict("This transaction is not void.");
  const [replacement] = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.replacesId, id))
    .limit(1);
  if (replacement)
    throw conflict(
      "This transaction was amended. Void the replacement instead.",
      { id: replacement.id },
    );
  const before = await getTransaction(tx, id);
  await tx
    .update(transactions)
    .set({ voidedAt: null, voidedBy: null, voidReason: null })
    .where(eq(transactions.id, id));
  const after = await getTransaction(tx, id);
  await recordAudit(tx, {
    ctx,
    action: "transaction.unvoid",
    entityType: "transaction",
    entityId: id,
    before,
    after,
  });
  return after;
}

/** Voids the original with reason "amended" and inserts the replacement with `replaces_id` set. */
export async function amendTransaction(
  tx: Executor,
  id: string,
  input: CreateTransactionRequest,
  ctx: ServiceCtx,
  options: { today: string },
): Promise<CreateTransactionResult> {
  const current = await lockTransaction(tx, id);
  if (current.voidedAt) throw conflict("A void transaction cannot be amended.");
  await voidTransaction(tx, id, "amended", ctx);
  return createTransaction(tx, input, ctx, {
    today: options.today,
    replacesId: id,
    action: "transaction.amend",
    original: current,
  });
}

type TransactionListQuery = z.output<typeof transactionListQuerySchema>;

const TRANSACTION_SORT_COLUMNS = {
  occurredOn: transactions.occurredOn,
  createdAt: transactions.createdAt,
  product: products.displayName,
  quantity: transactions.quantity,
  unitPrice: transactions.unitPrice,
  total: transactions.total,
  counterparty: counterparties.name,
} as const;

function transactionFilters(
  query: Omit<TransactionListQuery, "page" | "pageSize" | "sort">,
): SQL | undefined {
  const conditions: SQL[] = [];
  if (!query.includeVoided) conditions.push(isNull(transactions.voidedAt));
  if (query.needsAttention)
    conditions.push(eq(transactions.needsAttention, true));
  if (query.type) conditions.push(eq(transactions.type, query.type));
  if (query.from) conditions.push(gte(transactions.occurredOn, query.from));
  if (query.to) conditions.push(lte(transactions.occurredOn, query.to));
  if (query.productId)
    conditions.push(eq(transactions.productId, query.productId));
  if (query.counterpartyId)
    conditions.push(eq(transactions.counterpartyId, query.counterpartyId));
  if (query.q) {
    const pattern = likePattern(query.q);
    const match = or(
      ilike(products.displayName, pattern),
      ilike(transactions.note, pattern),
      ilike(counterparties.name, pattern),
    );
    if (match) conditions.push(match);
  }
  return conditions.length ? and(...conditions) : undefined;
}

export interface TransactionPage {
  rows: Transaction[];
  total: number;
  totals: Record<string, number>;
}

export async function listTransactions(
  db: Executor,
  query: Omit<TransactionListQuery, "page" | "pageSize">,
  limit: number,
  offset: number,
): Promise<TransactionPage> {
  const where = transactionFilters(query);
  const sort = query.sort;
  const order = sort
    ? [
        sort.dir === "asc"
          ? asc(TRANSACTION_SORT_COLUMNS[sort.field])
          : desc(TRANSACTION_SORT_COLUMNS[sort.field]),
        desc(transactions.createdAt),
      ]
    : [desc(transactions.createdAt)];
  const [rows, [agg]] = await Promise.all([
    joinedQuery(db)
      .where(where)
      .orderBy(...order, asc(transactions.id))
      .limit(limit)
      .offset(offset),
    db
      .select({
        n: sql<number>`count(*)::int`,
        buyQuantity: sql<string>`coalesce(sum(${transactions.quantity}) filter (where ${transactions.type} = 'buy' and ${transactions.voidedAt} is null), 0)`,
        buyTotal: sql<string>`coalesce(sum(${transactions.total}) filter (where ${transactions.type} = 'buy' and ${transactions.voidedAt} is null), 0)`,
        sellQuantity: sql<string>`coalesce(sum(${transactions.quantity}) filter (where ${transactions.type} = 'sell' and ${transactions.voidedAt} is null), 0)`,
        sellTotal: sql<string>`coalesce(sum(${transactions.total}) filter (where ${transactions.type} = 'sell' and ${transactions.voidedAt} is null), 0)`,
      })
      .from(transactions)
      .innerJoin(products, eq(products.id, transactions.productId))
      .leftJoin(
        counterparties,
        eq(counterparties.id, transactions.counterpartyId),
      )
      .where(where),
  ]);
  return {
    rows: rows.map(serializeTransaction),
    total: agg ? Number(agg.n) : 0,
    totals: {
      buyQuantity: Number(agg?.buyQuantity ?? 0),
      buyTotal: Number(agg?.buyTotal ?? 0),
      sellQuantity: Number(agg?.sellQuantity ?? 0),
      sellTotal: Number(agg?.sellTotal ?? 0),
    },
  };
}

export async function countUnresolvedTransactions(
  db: Executor,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(transactions)
    .where(
      and(eq(transactions.needsAttention, true), isNull(transactions.voidedAt)),
    );
  return row?.n ?? 0;
}

export async function setTransactionAttention(
  tx: Executor,
  id: string,
  needsAttention: boolean,
  ctx: ServiceCtx,
): Promise<Transaction> {
  const current = await lockTransaction(tx, id);
  if (current.voidedAt)
    throw conflict("A void transaction cannot be flagged or solved.");
  const before = await getTransaction(tx, id);
  await tx
    .update(transactions)
    .set({ needsAttention })
    .where(eq(transactions.id, id));
  const after = await getTransaction(tx, id);
  await recordAudit(tx, {
    ctx,
    action: needsAttention ? "transaction.flag" : "transaction.solve",
    entityType: "transaction",
    entityId: id,
    before,
    after,
  });
  return after;
}

export async function assignTransaction(
  tx: Executor,
  id: string,
  userId: string,
  ctx: ServiceCtx,
): Promise<Transaction> {
  const current = await lockTransaction(tx, id);
  if (current.voidedAt)
    throw conflict("A void transaction cannot be reassigned.");
  const [user] = await tx
    .select({ id: users.id, disabledAt: users.disabledAt })
    .from(users)
    .where(eq(users.id, userId))
    .for("share");
  if (!user) throw notFound("User not found.");
  if (user.disabledAt)
    throw validationError("Choose an active user.", "userId");
  const before = await getTransaction(tx, id);
  await tx
    .update(transactions)
    .set({ createdBy: userId })
    .where(eq(transactions.id, id));
  const after = await getTransaction(tx, id);
  await recordAudit(tx, {
    ctx,
    action: "transaction.assign",
    entityType: "transaction",
    entityId: id,
    before,
    after,
  });
  return after;
}
