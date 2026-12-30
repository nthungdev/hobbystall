import type { AuditEntry, auditListQuerySchema } from "@hobbystall/shared";
import { and, count, desc, eq, gte, type SQL, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Executor } from "../db/client";
import { auditLog, users } from "../db/schema";
import { offsetOf } from "../lib/http";
import type { ServiceCtx } from "./context";

export interface AuditInput {
  ctx: ServiceCtx;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}

/** JSON round-trip: Dates become ISO strings and undefined members drop out. */
function jsonValue(value: unknown): unknown {
  return value === undefined
    ? null
    : (JSON.parse(JSON.stringify(value)) as unknown);
}

/** Appends one audit row. Call it inside the same DB transaction as the write it describes. */
export async function recordAudit(
  tx: Executor,
  entry: AuditInput,
): Promise<void> {
  await tx.insert(auditLog).values({
    userId: entry.ctx.userId,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    before: jsonValue(entry.before),
    after: jsonValue(entry.after),
    ip: entry.ctx.ip,
    requestId: entry.ctx.requestId,
  });
}

type AuditQuery = z.output<typeof auditListQuerySchema>;

export async function listAudit(
  db: Executor,
  query: AuditQuery,
): Promise<{ rows: AuditEntry[]; total: number }> {
  const conditions: SQL[] = [];
  if (query.action) conditions.push(eq(auditLog.action, query.action));
  if (query.entityType)
    conditions.push(eq(auditLog.entityType, query.entityType));
  if (query.entityId) conditions.push(eq(auditLog.entityId, query.entityId));
  if (query.userId) conditions.push(eq(auditLog.userId, query.userId));
  if (query.from)
    conditions.push(gte(auditLog.at, new Date(query.from + "T00:00:00Z")));
  if (query.to)
    // Postgres adds the day: a JavaScript date after 9999-12-31 has a format that Postgres refuses.
    conditions.push(
      sql`${auditLog.at} < (${query.to}::date + 1)::timestamp at time zone 'UTC'`,
    );
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select({
        entry: auditLog,
        userId: users.id,
        displayName: users.displayName,
        email: users.email,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(where)
      .orderBy(desc(auditLog.at), desc(auditLog.id))
      .limit(query.pageSize)
      .offset(offsetOf(query)),
    db.select({ n: count() }).from(auditLog).where(where),
  ]);
  return {
    total: totals[0]?.n ?? 0,
    rows: rows.map(({ entry, userId, displayName, email }) => ({
      id: entry.id.toString(),
      at: entry.at.toISOString(),
      user:
        userId && displayName !== null && email !== null
          ? { id: userId, displayName, email }
          : null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: entry.before,
      after: entry.after,
      ip: entry.ip,
      requestId: entry.requestId,
    })),
  };
}
