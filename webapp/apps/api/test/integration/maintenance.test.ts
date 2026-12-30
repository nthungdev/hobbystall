import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  importBatches,
  pokewalletCache,
  sessions,
  transactions,
} from "../../src/db/schema";
import { createLogger } from "../../src/logger";
import { runMaintenance } from "../../src/maintenance";
import { writeCache } from "../../src/pokewallet/cache";
import { createTestApp, type Session, type TestApp } from "../helpers";
import { importCsv, uploadCsv } from "./import-helpers";

const DAY_MS = 86_400_000;
const CSV = "Date,Where,Product name,Qty,Price/Item\n11/7/2026,,Fox,1,2";

let t: TestApp;
let editor: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  editor = await t.loginAs("editor");
});
afterAll(async () => {
  await t.close();
});

const runAt = (time: number) =>
  runMaintenance({
    db: t.db,
    env: t.env,
    logger: createLogger("silent"),
    limiters: t.limiters,
    now: () => new Date(time),
  });

describe("maintenance", () => {
  it("keeps a card picture for 37 days and a search for 7 days past its 15 minutes", async () => {
    const start = Date.now();
    await writeCache(t.db, { key: "image", kind: "image" }, new Date(start));
    await writeCache(t.db, { key: "search", kind: "search" }, new Date(start));
    const keys = async () =>
      (await t.db.select().from(pokewalletCache)).map((r) => r.key).sort();

    expect((await runAt(start + 7 * DAY_MS)).cache).toBe(0);
    expect((await runAt(start + 8 * DAY_MS)).cache).toBe(1);
    expect(await keys()).toEqual(["image"]);
    expect((await runAt(start + 37 * DAY_MS)).cache).toBe(0);
    expect((await runAt(start + 37 * DAY_MS + 1000)).cache).toBe(1);
    expect(await keys()).toEqual([]);
  });

  it("deletes sessions after 7 idle days and keeps live ones", async () => {
    expect((await runAt(Date.now() + 6 * DAY_MS)).sessions).toBe(0);
    expect((await runAt(Date.now() + 8 * DAY_MS)).sessions).toBe(1);
    expect(await t.db.select().from(sessions)).toHaveLength(0);
  });

  it("deletes previews nobody committed after 7 days, never committed imports or their rows", async () => {
    await importCsv(t, editor, "buy", CSV);
    await uploadCsv(t, editor, "buy", CSV);
    expect((await runAt(Date.now() + 6 * DAY_MS)).importPreviews).toBe(0);
    expect((await runAt(Date.now() + 8 * DAY_MS)).importPreviews).toBe(1);
    const left = await t.db.select().from(importBatches);
    expect(left.map((b) => b.status)).toEqual(["committed"]);
    expect(await t.db.select().from(transactions)).toHaveLength(1);
  });
});
