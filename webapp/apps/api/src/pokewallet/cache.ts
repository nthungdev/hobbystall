import { and, desc, eq, gt, lt, sql } from "drizzle-orm";
import type { Executor } from "../db/client";
import { pokewalletCache } from "../db/schema";
import { sha256Hex } from "../lib/crypto";

export type CacheKind = (typeof pokewalletCache.$inferSelect)["kind"];
export type CacheRow = typeof pokewalletCache.$inferSelect;

export const CACHE_NAMESPACE = "pw:v1:";
const MINUTE_MS = 60_000;

export const CACHE_TTL_MS: Readonly<Record<CacheKind, number>> = {
  search: 15 * MINUTE_MS,
  card: 15 * MINUTE_MS,
  set_cards: 15 * MINUTE_MS,
  sets: 6 * 60 * MINUTE_MS,
  image: 30 * 24 * 60 * MINUTE_MS,
};

/** Stale rows stay this long past expiry so they can be served when upstream fails. */
export const STALE_RETENTION_MS = 7 * 24 * 60 * MINUTE_MS;

export function cacheKey(url: string): string {
  return CACHE_NAMESPACE + sha256Hex(url);
}

export async function readCache(
  db: Executor,
  key: string,
): Promise<CacheRow | undefined> {
  const [row] = await db
    .select()
    .from(pokewalletCache)
    .where(eq(pokewalletCache.key, key));
  return row;
}

/** Marks a cached search in the default language, the one GET /cards/:id answers in when no `lang` is sent. */
export const DEFAULT_LANG_SEARCH = { defaultLang: true } as const;

/** The newest unexpired default-language search that returned this card. */
export async function readSearchWithCard(
  db: Executor,
  cardId: string,
  now: Date,
): Promise<CacheRow | undefined> {
  const wanted = { ...DEFAULT_LANG_SEARCH, cards: [{ id: cardId }] };
  const [row] = await db
    .select()
    .from(pokewalletCache)
    .where(
      and(
        eq(pokewalletCache.kind, "search"),
        gt(pokewalletCache.expiresAt, now),
        sql`${pokewalletCache.body} @> ${JSON.stringify(wanted)}::jsonb`,
      ),
    )
    .orderBy(desc(pokewalletCache.fetchedAt))
    .limit(1);
  return row;
}

export interface CacheWrite {
  key: string;
  kind: CacheKind;
  body?: unknown;
  bytes?: Buffer;
  contentType?: string;
}

export async function writeCache(
  db: Executor,
  entry: CacheWrite,
  now: Date,
): Promise<void> {
  const values = {
    key: entry.key,
    kind: entry.kind,
    body: entry.body ?? null,
    bytes: entry.bytes ?? null,
    contentType: entry.contentType ?? null,
    fetchedAt: now,
    expiresAt: new Date(now.getTime() + CACHE_TTL_MS[entry.kind]),
  };
  const { key: _key, ...set } = values;
  await db
    .insert(pokewalletCache)
    .values(values)
    .onConflictDoUpdate({ target: pokewalletCache.key, set });
}

/** Deletes rows expired for longer than STALE_RETENTION_MS. */
export async function purgeCache(db: Executor, now: Date): Promise<number> {
  const deleted = await db
    .delete(pokewalletCache)
    .where(
      lt(
        pokewalletCache.expiresAt,
        new Date(now.getTime() - STALE_RETENTION_MS),
      ),
    )
    .returning({ key: pokewalletCache.key });
  return deleted.length;
}
