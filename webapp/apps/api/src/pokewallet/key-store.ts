import { eq } from "drizzle-orm";
import type { Executor } from "../db/client";
import { settings } from "../db/schema";
import {
  decryptString,
  encryptedValueSchema,
  encryptString,
} from "../lib/crypto";
import { AppError } from "../lib/errors";

export const POKEWALLET_KEY_SETTING = "pokewallet_api_key";

export type KeySource = "env" | "db" | null;

export interface KeyConfig {
  envKey: string | undefined;
  encryptionKey: string | undefined;
}

export const ENCRYPTION_KEY_MISSING_MESSAGE =
  "The server has no SETTINGS_ENCRYPTION_KEY, so it cannot store an API key.";

/** Where the effective key comes from: the env var wins over the stored one. */
export async function keySource(
  db: Executor,
  config: KeyConfig,
): Promise<KeySource> {
  if (config.envKey) return "env";
  const [row] = await db
    .select({ key: settings.key })
    .from(settings)
    .where(eq(settings.key, POKEWALLET_KEY_SETTING));
  return row ? "db" : null;
}

/** The effective API key, or null. A stored key that cannot be decrypted counts as missing. */
export async function resolveApiKey(
  db: Executor,
  config: KeyConfig,
): Promise<string | null> {
  if (config.envKey) return config.envKey;
  if (!config.encryptionKey) return null;
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, POKEWALLET_KEY_SETTING));
  if (!row) return null;
  const parsed = encryptedValueSchema.safeParse(row.value);
  if (!parsed.success) return null;
  try {
    return decryptString(parsed.data, config.encryptionKey);
  } catch {
    return null;
  }
}

/** Stores the key AES-256-GCM encrypted; the plaintext never reaches the database. */
export async function storeApiKey(
  db: Executor,
  apiKey: string,
  config: KeyConfig,
  userId: string | null,
): Promise<void> {
  if (!config.encryptionKey)
    throw new AppError("CONFLICT", ENCRYPTION_KEY_MISSING_MESSAGE);
  const value = encryptString(apiKey, config.encryptionKey);
  const now = new Date();
  await db
    .insert(settings)
    .values({
      key: POKEWALLET_KEY_SETTING,
      value,
      updatedBy: userId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedBy: userId, updatedAt: now },
    });
}

export async function deleteApiKey(db: Executor): Promise<boolean> {
  const deleted = await db
    .delete(settings)
    .where(eq(settings.key, POKEWALLET_KEY_SETTING))
    .returning({ key: settings.key });
  return deleted.length > 0;
}
