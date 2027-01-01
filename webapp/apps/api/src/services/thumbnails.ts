import type { Thumbnails } from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import type { Db, Executor } from "../db/client";
import { settings } from "../db/schema";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";

export const TCGPLAYER_THUMBNAILS_SETTING = "tcgplayer_thumbnails";

/** Off until an admin turns it on. */
export async function getThumbnails(db: Executor): Promise<Thumbnails> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, TCGPLAYER_THUMBNAILS_SETTING));
  return { tcgplayer: row?.value === true };
}

export async function saveThumbnails(
  db: Db,
  next: Thumbnails,
  ctx: ServiceCtx,
): Promise<Thumbnails> {
  await db.transaction(async (tx) => {
    const before = await getThumbnails(tx);
    const values = {
      value: next.tcgplayer,
      updatedBy: ctx.userId,
      updatedAt: new Date(),
    };
    await tx
      .insert(settings)
      .values({ key: TCGPLAYER_THUMBNAILS_SETTING, ...values })
      .onConflictDoUpdate({ target: settings.key, set: values });
    await recordAudit(tx, {
      ctx,
      action: "settings.tcgplayer_thumbnails.set",
      entityType: "settings",
      entityId: TCGPLAYER_THUMBNAILS_SETTING,
      before,
      after: next,
    });
  });
  return next;
}
