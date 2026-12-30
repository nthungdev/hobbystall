import type { Settings } from "@hobbystall/shared";
import type { Db, Executor } from "../db/client";
import {
  deleteApiKey,
  type KeyConfig,
  keySource,
  storeApiKey,
} from "../pokewallet/key-store";
import { clearQuota, readQuota } from "../pokewallet/quota";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";

/** `{configured, source}` only: the key itself never leaves the server. */
export async function getSettings(
  db: Executor,
  config: KeyConfig,
): Promise<Settings> {
  const [source, quota] = await Promise.all([
    keySource(db, config),
    readQuota(db),
  ]);
  return {
    pokewallet: { configured: source !== null, source },
    quota:
      quota.hour === null && quota.day === null
        ? null
        : { hour: quota.hour, day: quota.day },
  };
}

/** Saves a new key (encrypted) and clears the quota recorded for the previous key. */
export async function setPokewalletKey(
  db: Db,
  apiKey: string,
  config: KeyConfig,
  ctx: ServiceCtx,
): Promise<Settings> {
  await db.transaction(async (tx) => {
    await storeApiKey(tx, apiKey, config, ctx.userId);
    await clearQuota(tx);
    await recordAudit(tx, {
      ctx,
      action: "settings.pokewallet_key.set",
      entityType: "settings",
      entityId: "pokewallet_api_key",
      after: { configured: true },
    });
  });
  return getSettings(db, config);
}

export async function removePokewalletKey(
  db: Db,
  config: KeyConfig,
  ctx: ServiceCtx,
): Promise<Settings> {
  await db.transaction(async (tx) => {
    const removed = await deleteApiKey(tx);
    await clearQuota(tx);
    await recordAudit(tx, {
      ctx,
      action: "settings.pokewallet_key.delete",
      entityType: "settings",
      entityId: "pokewallet_api_key",
      before: { configured: removed },
      after: { configured: false },
    });
  });
  return getSettings(db, config);
}
