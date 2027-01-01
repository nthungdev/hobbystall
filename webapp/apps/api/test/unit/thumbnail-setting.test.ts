import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../src/db/client";
import {
  THUMBNAILS_CACHE_MS,
  THUMBNAILS_READ_TIMEOUT_MS,
  ThumbnailSetting,
} from "../../src/services/thumbnails";

/** A database that answers each read of the setting only when the test says so. */
function fakeDb() {
  const reads: {
    answer(value: boolean): void;
    fail(error: Error): void;
  }[] = [];
  const db = {
    select: () => ({
      from: () => ({
        where: () =>
          new Promise((resolve, reject) => {
            reads.push({
              answer: (value) => resolve([{ value }]),
              fail: reject,
            });
          }),
      }),
    }),
  } as unknown as Db;
  return { db, reads };
}

const on = { tcgplayer: true };
const off = { tcgplayer: false };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const { db, reads } = fakeDb();
  const logger = { warn: vi.fn() };
  const setting = new ThumbnailSetting({ db, logger });
  /** Reads once, answered with `value` by the database. */
  const read = async (value: boolean) => {
    const got = setting.get();
    reads.at(-1)?.answer(value);
    return got;
  };
  return { setting, reads, logger, read };
}

describe("the cached thumbnails setting", () => {
  it("reads the database once for all requests within the cache time", async () => {
    const { setting, reads } = setup();
    const together = Promise.all([setting.get(), setting.get(), setting.get()]);
    reads[0]!.answer(true);
    expect(await together).toEqual([on, on, on]);

    await vi.advanceTimersByTimeAsync(THUMBNAILS_CACHE_MS - 1);
    expect(await setting.get()).toEqual(on);
    expect(reads).toHaveLength(1);
  });

  it("reads again after the cache time", async () => {
    const { reads, read } = setup();
    expect(await read(true)).toEqual(on);
    await vi.advanceTimersByTimeAsync(THUMBNAILS_CACHE_MS);
    expect(await read(false)).toEqual(off);
    expect(reads).toHaveLength(2);
  });

  it("answers off when the database does not answer in time", async () => {
    const { setting, reads, logger } = setup();
    const got = setting.get();
    await vi.advanceTimersByTimeAsync(THUMBNAILS_READ_TIMEOUT_MS);
    expect(await got).toEqual(off);
    expect(logger.warn).toHaveBeenCalledTimes(1);

    // Later requests do not wait for the stuck read, and no second one piles up behind it.
    expect(await setting.get()).toEqual(off);
    await vi.advanceTimersByTimeAsync(THUMBNAILS_CACHE_MS);
    const again = setting.get();
    await vi.advanceTimersByTimeAsync(THUMBNAILS_READ_TIMEOUT_MS);
    expect(await again).toEqual(off);
    expect(reads).toHaveLength(1);
  });

  it("takes the late answer of a slow database", async () => {
    const { setting, reads } = setup();
    const got = setting.get();
    await vi.advanceTimersByTimeAsync(THUMBNAILS_READ_TIMEOUT_MS);
    expect(await got).toEqual(off);
    reads[0]!.answer(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(await setting.get()).toEqual(on);
  });

  it("answers off when the read fails, and tries again later", async () => {
    const { setting, reads, logger, read } = setup();
    const got = setting.get();
    reads[0]!.fail(new Error("database is down"));
    expect(await got).toEqual(off);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(await setting.get()).toEqual(off);
    expect(reads).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(THUMBNAILS_CACHE_MS);
    expect(await read(true)).toEqual(on);
  });

  it("keeps nothing that was read before a change", async () => {
    const { setting, reads, read } = setup();
    const early = setting.get();
    setting.clear();
    expect(await read(true)).toEqual(on);
    // The old read answers after the change.
    reads[0]!.answer(false);
    expect(await early).toEqual(off);
    expect(await setting.get()).toEqual(on);
  });

  it("does not let a request that timed out before a change overwrite it", async () => {
    const { setting, read } = setup();
    const early = setting.get();
    setting.clear();
    expect(await read(true)).toEqual(on);
    await vi.advanceTimersByTimeAsync(THUMBNAILS_READ_TIMEOUT_MS);
    expect(await early).toEqual(off);
    expect(await setting.get()).toEqual(on);
  });
});
