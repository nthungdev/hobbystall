import type { EntryPayment, EntryPaySummary } from "@hobbystall/shared";
import { and, asc, count, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Executor } from "../db/client";
import { entryPayments, transactions, users } from "../db/schema";
import { conflict, notFound, validationError } from "../lib/errors";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";

function payment(row: typeof entryPayments.$inferSelect): EntryPayment {
  return {
    id: row.id,
    userId: row.userId,
    paidOn: row.paidOn,
    amount: row.amount,
    currency: row.currency as EntryPayment["currency"],
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listEntryPay(db: Executor): Promise<EntryPaySummary[]> {
  const [people, entries, payments] = await Promise.all([
    db
      .select({
        id: users.id,
        displayName: users.displayName,
        email: users.email,
        rate: users.entryPayRate,
        currency: users.entryPayCurrency,
      })
      .from(users)
      .orderBy(asc(users.displayName)),
    db
      .select({ userId: transactions.createdBy, n: count() })
      .from(transactions)
      .where(
        and(isNotNull(transactions.createdBy), isNull(transactions.voidedAt)),
      )
      .groupBy(transactions.createdBy),
    db
      .select({
        userId: entryPayments.userId,
        total: sql<string>`coalesce(sum(${entryPayments.amount}), 0)`,
      })
      .from(entryPayments)
      .groupBy(entryPayments.userId),
  ]);
  const counts = new Map(entries.map((row) => [row.userId, row.n]));
  const paid = new Map(payments.map((row) => [row.userId, Number(row.total)]));
  return people.map((person) => {
    const entryCount = counts.get(person.id) ?? 0;
    const owed =
      Math.round((entryCount * person.rate + Number.EPSILON) * 100) / 100;
    const amountPaid = paid.get(person.id) ?? 0;
    const remaining =
      Math.round((owed - amountPaid + Number.EPSILON) * 100) / 100;
    return {
      userId: person.id,
      displayName: person.displayName,
      email: person.email,
      entryCount,
      rate: person.rate,
      currency: person.currency as EntryPaySummary["currency"],
      owed,
      paid: amountPaid,
      remaining,
    };
  });
}

export async function setEntryPayRate(
  tx: Executor,
  userId: string,
  rate: number,
  currency: EntryPaySummary["currency"],
  ctx: ServiceCtx,
): Promise<EntryPaySummary> {
  if (currency === "VND" && !Number.isInteger(rate))
    throw validationError("VND rates must be whole numbers.", "rate");
  const [before] = await tx
    .select({ rate: users.entryPayRate, currency: users.entryPayCurrency })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  if (!before) throw notFound("User not found.");
  if (currency !== before.currency) {
    const [payment] = await tx
      .select({ id: entryPayments.id })
      .from(entryPayments)
      .where(eq(entryPayments.userId, userId))
      .limit(1);
    if (payment)
      throw conflict(
        "Currency cannot be changed after a payment has been recorded.",
      );
  }
  await tx
    .update(users)
    .set({
      entryPayRate: rate,
      entryPayCurrency: currency,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));
  await recordAudit(tx, {
    ctx,
    action: "entry_pay.rate.update",
    entityType: "user",
    entityId: userId,
    before: { rate: before.rate, currency: before.currency },
    after: { rate, currency },
  });
  const summaries = await listEntryPay(tx);
  return summaries.find((item) => item.userId === userId)!;
}

export async function listEntryPayments(
  db: Executor,
  userId: string,
): Promise<EntryPayment[]> {
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw notFound("User not found.");
  const rows = await db
    .select()
    .from(entryPayments)
    .where(eq(entryPayments.userId, userId))
    .orderBy(desc(entryPayments.paidOn), desc(entryPayments.createdAt));
  return rows.map(payment);
}

export async function createEntryPayment(
  tx: Executor,
  userId: string,
  input: { paidOn: string; amount: number },
  ctx: ServiceCtx,
): Promise<EntryPayment> {
  const [user] = await tx
    .select({ id: users.id, currency: users.entryPayCurrency })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  if (!user) throw notFound("User not found.");
  if (user.currency === "VND" && !Number.isInteger(input.amount))
    throw validationError("VND payments must be whole numbers.", "amount");
  const [row] = await tx
    .insert(entryPayments)
    .values({
      userId,
      paidOn: input.paidOn,
      amount: input.amount,
      currency: user.currency,
      createdBy: ctx.userId,
    })
    .returning();
  const result = payment(row!);
  await recordAudit(tx, {
    ctx,
    action: "entry_pay.payment.create",
    entityType: "entry_payment",
    entityId: result.id,
    after: result,
  });
  return result;
}

export async function updateEntryPayment(
  tx: Executor,
  paymentId: string,
  input: { paidOn: string; amount: number },
  ctx: ServiceCtx,
): Promise<EntryPayment> {
  const [before] = await tx
    .select()
    .from(entryPayments)
    .where(eq(entryPayments.id, paymentId))
    .for("update");
  if (!before) throw notFound("Payment not found.");
  const [user] = await tx
    .select({ currency: users.entryPayCurrency })
    .from(users)
    .where(eq(users.id, before.userId));
  if (!user) throw notFound("User not found.");
  if (user.currency === "VND" && !Number.isInteger(input.amount))
    throw validationError("VND payments must be whole numbers.", "amount");
  const [row] = await tx
    .update(entryPayments)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(entryPayments.id, paymentId))
    .returning();
  const result = payment(row!);
  await recordAudit(tx, {
    ctx,
    action: "entry_pay.payment.update",
    entityType: "entry_payment",
    entityId: paymentId,
    before: payment(before),
    after: result,
  });
  return result;
}
