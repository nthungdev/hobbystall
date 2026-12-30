import {
  type AdminUser,
  AUTH_MESSAGES,
  type createUserRequestSchema,
  type EntryPayCurrency,
  type SessionUser,
  type updateUserRequestSchema,
} from "@hobbystall/shared";
import { and, asc, count, eq, isNull, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Executor } from "../db/client";
import { sessions, users } from "../db/schema";
import { conflict, notFound } from "../lib/errors";
import { offsetOf, type Paging } from "../lib/http";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";

export type UserRow = typeof users.$inferSelect;

export function toSessionUser(
  row: Pick<UserRow, "id" | "email" | "displayName" | "role">,
): SessionUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
  };
}

export function serializeAdminUser(row: UserRow): AdminUser {
  return {
    ...toSessionUser(row),
    status: row.disabledAt ? "disabled" : "active",
    disabledAt: row.disabledAt ? row.disabledAt.toISOString() : null,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listUsers(
  db: Executor,
  paging: Paging,
): Promise<{ rows: AdminUser[]; total: number }> {
  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(users)
      .orderBy(asc(users.email))
      .limit(paging.pageSize)
      .offset(offsetOf(paging)),
    db.select({ n: count() }).from(users),
  ]);
  return { rows: rows.map(serializeAdminUser), total: totals[0]?.n ?? 0 };
}

type CreateUserInput = z.output<typeof createUserRequestSchema>;

export async function createUser(
  tx: Executor,
  input: CreateUserInput,
  ctx: ServiceCtx,
  entryPayCurrency: EntryPayCurrency,
): Promise<AdminUser> {
  const [row] = await tx
    .insert(users)
    .values({
      email: input.email,
      displayName: input.displayName,
      role: input.role,
      entryPayCurrency,
    })
    .onConflictDoNothing({ target: users.email })
    .returning();
  if (!row)
    throw conflict("A user with this email already exists.", {
      email: "A user with this email already exists.",
    });
  const user = serializeAdminUser(row);
  await recordAudit(tx, {
    ctx,
    action: "user.create",
    entityType: "user",
    entityId: row.id,
    after: user,
  });
  return user;
}

type UpdateUserInput = z.output<typeof updateUserRequestSchema>;

/** Active admins other than `exceptId`, locked so two concurrent demotions cannot both pass. */
async function otherActiveAdmins(
  tx: Executor,
  exceptId: string,
): Promise<number> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.role, "admin"),
        isNull(users.disabledAt),
        ne(users.id, exceptId),
      ),
    )
    .for("update");
  return rows.length;
}

export async function updateUser(
  tx: Executor,
  id: string,
  input: UpdateUserInput,
  ctx: ServiceCtx,
): Promise<AdminUser> {
  const [current] = await tx
    .select()
    .from(users)
    .where(eq(users.id, id))
    .for("update");
  if (!current) throw notFound("User not found.");
  const removesAdmin =
    current.role === "admin" &&
    current.disabledAt === null &&
    ((input.role !== undefined && input.role !== "admin") ||
      input.disabled === true);
  if (removesAdmin && (await otherActiveAdmins(tx, id)) === 0)
    throw conflict(AUTH_MESSAGES.lastAdmin);

  const now = new Date();
  const set: Partial<typeof users.$inferInsert> = { updatedAt: now };
  if (input.displayName !== undefined) set.displayName = input.displayName;
  if (input.role !== undefined) set.role = input.role;
  if (input.disabled !== undefined)
    set.disabledAt = input.disabled ? (current.disabledAt ?? now) : null;
  const [row] = await tx
    .update(users)
    .set(set)
    .where(eq(users.id, id))
    .returning();
  if (!row) throw notFound("User not found.");
  if (input.disabled === true)
    await tx.delete(sessions).where(eq(sessions.userId, id));
  const after = serializeAdminUser(row);
  await recordAudit(tx, {
    ctx,
    action: "user.update",
    entityType: "user",
    entityId: id,
    before: serializeAdminUser(current),
    after,
  });
  return after;
}

export async function countUsers(db: Executor): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  return row ? Number(row.n) : 0;
}
