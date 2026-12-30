import type {
  Counterparty,
  CounterpartyKind,
  CounterpartySummary,
  counterpartyListQuerySchema,
  updateCounterpartyRequestSchema,
} from "@hobbystall/shared";
import { and, asc, eq, isNull, type SQL, sql } from "drizzle-orm";
import type { z } from "zod";
import { type Executor, pgErrorCode, UNIQUE_VIOLATION } from "../db/client";
import { counterparties } from "../db/schema";
import { conflict, notFound, validationError } from "../lib/errors";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";

export type CounterpartyRow = typeof counterparties.$inferSelect;

export function serializeCounterparty(row: CounterpartyRow): Counterparty {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function summarizeCounterparty(
  row: Pick<CounterpartyRow, "id" | "kind" | "name">,
): CounterpartySummary {
  return { id: row.id, kind: row.kind, name: row.name };
}

async function findByName(
  tx: Executor,
  kind: CounterpartyKind,
  name: string,
): Promise<CounterpartyRow | undefined> {
  const [row] = await tx
    .select()
    .from(counterparties)
    .where(
      and(
        eq(counterparties.kind, kind),
        sql`lower(${counterparties.name}) = lower(${name})`,
      ),
    );
  return row;
}

export interface UpsertCounterpartyResult {
  counterparty: CounterpartyRow;
  created: boolean;
}

/** Finds a counterparty by kind and case-insensitive name, or creates it. Does not write audit rows. */
export async function upsertCounterparty(
  tx: Executor,
  kind: CounterpartyKind,
  name: string,
  _ctx: ServiceCtx,
): Promise<UpsertCounterpartyResult> {
  const trimmed = name.trim();
  if (!trimmed) throw validationError("Name is required.", "name");
  const [inserted] = await tx
    .insert(counterparties)
    .values({ kind, name: trimmed })
    .onConflictDoNothing()
    .returning();
  if (inserted) return { counterparty: inserted, created: true };
  const existing = await findByName(tx, kind, trimmed);
  if (!existing)
    throw new Error("Counterparty conflict without a matching name.");
  return { counterparty: existing, created: false };
}

/** An existing counterparty of the expected kind, else a validation error on `field`. */
export async function requireCounterparty(
  tx: Executor,
  id: string,
  kind: CounterpartyKind,
  field = "counterpartyId",
): Promise<CounterpartyRow> {
  const [row] = await tx
    .select()
    .from(counterparties)
    .where(eq(counterparties.id, id));
  if (!row || row.kind !== kind)
    throw validationError("Invalid counterparty.", field);
  return row;
}

type CounterpartyListQuery = z.output<typeof counterpartyListQuerySchema>;

export async function listCounterparties(
  db: Executor,
  query: CounterpartyListQuery,
): Promise<Counterparty[]> {
  const conditions: SQL[] = [];
  if (query.kind) conditions.push(eq(counterparties.kind, query.kind));
  if (!query.includeArchived)
    conditions.push(isNull(counterparties.archivedAt));
  const rows = await db
    .select()
    .from(counterparties)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(counterparties.kind), sql`lower(${counterparties.name})`);
  return rows.map(serializeCounterparty);
}

/** POST /counterparties: returns the existing entry for a duplicate name (unarchiving it). */
export async function createCounterparty(
  tx: Executor,
  kind: CounterpartyKind,
  name: string,
  ctx: ServiceCtx,
): Promise<Counterparty> {
  const { counterparty, created } = await upsertCounterparty(
    tx,
    kind,
    name,
    ctx,
  );
  if (created) {
    const value = serializeCounterparty(counterparty);
    await recordAudit(tx, {
      ctx,
      action: "counterparty.create",
      entityType: "counterparty",
      entityId: counterparty.id,
      after: value,
    });
    return value;
  }
  if (counterparty.archivedAt === null)
    return serializeCounterparty(counterparty);
  return updateCounterparty(tx, counterparty.id, { archived: false }, ctx);
}

type CounterpartyPatch = z.output<typeof updateCounterpartyRequestSchema>;

export async function updateCounterparty(
  tx: Executor,
  id: string,
  patch: CounterpartyPatch,
  ctx: ServiceCtx,
): Promise<Counterparty> {
  const [current] = await tx
    .select()
    .from(counterparties)
    .where(eq(counterparties.id, id))
    .for("update");
  if (!current) throw notFound("Counterparty not found.");
  const set: Partial<typeof counterparties.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.archived !== undefined)
    set.archivedAt = patch.archived ? (current.archivedAt ?? new Date()) : null;
  if (Object.keys(set).length === 0) return serializeCounterparty(current);

  let row: CounterpartyRow | undefined;
  try {
    row = await tx.transaction(async (inner) => {
      const [updated] = await inner
        .update(counterparties)
        .set(set)
        .where(eq(counterparties.id, id))
        .returning();
      return updated;
    });
  } catch (error) {
    if (pgErrorCode(error) !== UNIQUE_VIOLATION) throw error;
    const existing = await findByName(
      tx,
      current.kind,
      patch.name ?? current.name,
    );
    throw conflict(
      "That name is already in use.",
      existing ? { id: existing.id } : undefined,
    );
  }
  if (!row) throw notFound("Counterparty not found.");
  const value = serializeCounterparty(row);
  await recordAudit(tx, {
    ctx,
    action: "counterparty.update",
    entityType: "counterparty",
    entityId: id,
    before: serializeCounterparty(current),
    after: value,
  });
  return value;
}
