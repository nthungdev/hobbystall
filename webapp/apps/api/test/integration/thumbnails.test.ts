import { thumbnailsSchema } from "@hobbystall/shared";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, settings } from "../../src/db/schema";
import { createTestApp, dataOf, type Session, type TestApp } from "../helpers";

let t: TestApp;
let admin: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  admin = await t.loginAs("admin");
});
afterAll(async () => {
  await t.close();
});

const read = async () => {
  const res = await t.request("GET", "/api/thumbnails");
  expect(res.status).toBe(200);
  return {
    data: await dataOf(res, thumbnailsSchema),
    header: res.headers.get("x-tcgplayer-pictures"),
  };
};
const save = (as: Session, tcgplayer: unknown) =>
  t.request("PUT", "/api/settings/thumbnails", { as, body: { tcgplayer } });

describe("TCGplayer thumbnails setting", () => {
  it("is off until an admin turns it on", async () => {
    expect(await read()).toEqual({ data: { tcgplayer: false }, header: null });

    expect((await save(admin, true)).status).toBe(200);
    expect(await read()).toEqual({ data: { tcgplayer: true }, header: "on" });

    expect((await save(admin, false)).status).toBe(200);
    expect(await read()).toEqual({ data: { tcgplayer: false }, header: null });
  });

  it.each(["editor", "viewer"] as const)(
    "cannot be changed by the %s role",
    async (role) => {
      expect((await save(await t.loginAs(role), true)).status).toBe(403);
      expect((await read()).data).toEqual({ tcgplayer: false });
    },
  );

  it("takes only true or false", async () => {
    for (const value of ["true", 1, null, undefined])
      expect((await save(admin, value)).status).toBe(400);
    expect((await read()).data).toEqual({ tcgplayer: false });
  });

  it("answers from memory until the cache time is over or the setting is saved", async () => {
    expect((await read()).data).toEqual({ tcgplayer: false });
    // A change made behind the app's back, as by another API process.
    await t.db
      .insert(settings)
      .values({ key: "tcgplayer_thumbnails", value: true });
    expect((await read()).data).toEqual({ tcgplayer: false });
    await save(admin, true);
    expect((await read()).data).toEqual({ tcgplayer: true });
  });

  it("records who changed it", async () => {
    await save(admin, true);
    await save(admin, false);
    const entries = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "settings.tcgplayer_thumbnails.set"))
      .orderBy(asc(auditLog.id));
    expect(entries.map((e) => [e.userId, e.before, e.after])).toEqual([
      [admin.user.id, { tcgplayer: false }, { tcgplayer: true }],
      [admin.user.id, { tcgplayer: true }, { tcgplayer: false }],
    ]);
  });
});
