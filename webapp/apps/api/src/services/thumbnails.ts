import type { Thumbnails } from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import type { Db, Executor } from "../db/client";
import { settings } from "../db/schema";
import type { Logger } from "../logger";
import { errorForLog } from "../middleware/error-handler";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";

export const TCGPLAYER_THUMBNAILS_SETTING = "tcgplayer_thumbnails";
/** How long an answer is reused. Another API process follows a change after this long at the latest. */
export const THUMBNAILS_CACHE_MS = 10_000;
/** How long a request waits for the database before it is answered as if the setting were off. */
export const THUMBNAILS_READ_TIMEOUT_MS = 1_000;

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

export interface ThumbnailSettingOptions {
  db: Db;
  logger: Pick<Logger, "warn">;
  now?: () => Date;
  timeoutMs?: number;
}

/**
 * The setting as pages and GET /thumbnails read it. Anyone can ask for both, so the database is read at most once per
 * THUMBNAILS_CACHE_MS, with one read at a time. A read that fails or takes too long counts as off for that long.
 */
export class ThumbnailSetting {
  private readonly options: ThumbnailSettingOptions;
  private cached: { value: Thumbnails; until: number } | null = null;
  private reading: Promise<Thumbnails> | null = null;
  /** Counts the changes, so that nothing read before one is kept after it. */
  private version = 0;

  constructor(options: ThumbnailSettingOptions) {
    this.options = options;
  }

  async get(): Promise<Thumbnails> {
    if (this.cached && this.time() < this.cached.until)
      return this.cached.value;
    const { version } = this;
    const reading = this.reading ?? this.read();
    const limit = this.options.timeoutMs ?? THUMBNAILS_READ_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        reading,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("the database did not answer in time")),
            limit,
          );
        }),
      ]);
    } catch (error) {
      this.options.logger.warn(
        errorForLog(error),
        "could not read the thumbnail setting",
      );
      const off = { tcgplayer: false };
      this.keep(off, version);
      return off;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Saves the setting and forgets the old answer. */
  async save(next: Thumbnails, ctx: ServiceCtx): Promise<Thumbnails> {
    const saved = await saveThumbnails(this.options.db, next, ctx);
    this.clear();
    return saved;
  }

  clear(): void {
    this.version += 1;
    this.cached = null;
    this.reading = null;
  }

  private read(): Promise<Thumbnails> {
    const { version } = this;
    const reading = getThumbnails(this.options.db)
      .then((value) => {
        this.keep(value, version);
        return value;
      })
      .finally(() => {
        if (version === this.version) this.reading = null;
      });
    this.reading = reading;
    return reading;
  }

  private keep(value: Thumbnails, version: number): void {
    if (version !== this.version) return;
    this.cached = { value, until: this.time() + THUMBNAILS_CACHE_MS };
  }

  private time(): number {
    return (this.options.now?.() ?? new Date()).getTime();
  }
}
