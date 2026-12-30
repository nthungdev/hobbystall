import type { Quota } from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import type { Executor } from "../db/client";
import { pokewalletQuota } from "../db/schema";

export interface StoredQuota extends Quota {
  updatedAt: Date | null;
}

const EMPTY: StoredQuota = { hour: null, day: null, updatedAt: null };

export async function readQuota(db: Executor): Promise<StoredQuota> {
  const [row] = await db
    .select()
    .from(pokewalletQuota)
    .where(eq(pokewalletQuota.id, 1));
  return row
    ? {
        hour: row.hourRemaining,
        day: row.dayRemaining,
        updatedAt: row.updatedAt,
      }
    : EMPTY;
}

/** Upserts the singleton row; a missing header keeps the previous value. */
export async function storeQuota(
  db: Executor,
  quota: Quota,
  now: Date,
): Promise<void> {
  const values = {
    id: 1,
    hourRemaining: quota.hour,
    dayRemaining: quota.day,
    updatedAt: now,
  };
  const set: Partial<typeof pokewalletQuota.$inferInsert> = { updatedAt: now };
  if (quota.hour !== null) set.hourRemaining = quota.hour;
  if (quota.day !== null) set.dayRemaining = quota.day;
  await db
    .insert(pokewalletQuota)
    .values(values)
    .onConflictDoUpdate({ target: pokewalletQuota.id, set });
}

export async function clearQuota(db: Executor): Promise<void> {
  await db.delete(pokewalletQuota).where(eq(pokewalletQuota.id, 1));
}

const HOUR_MS = 3_600_000;

/** 'hour' or 'day' when the last recorded quota (under an hour old) says it is used up. */
export function exhaustedQuota(
  quota: StoredQuota,
  now: Date,
): "hour" | "day" | null {
  if (!quota.updatedAt || now.getTime() - quota.updatedAt.getTime() >= HOUR_MS)
    return null;
  if (quota.day === 0) return "day";
  if (quota.hour === 0) return "hour";
  return null;
}
