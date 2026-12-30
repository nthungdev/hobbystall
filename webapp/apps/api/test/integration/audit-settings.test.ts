import {
  auditListResponseSchema,
  counterpartySchema,
  settingsResponseSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pokewalletQuota } from "../../src/db/schema";
import {
  createTestApp,
  dataOf,
  envelopeOf,
  errorOf,
  type Session,
  type TestApp,
} from "../helpers";

let t: TestApp;
let admin: Session;
let editor: Session;
beforeAll(async () => {
  t = await createTestApp({ env: { POKEWALLET_API_KEY: undefined } });
});
beforeEach(async () => {
  await t.reset();
  admin = await t.loginAs("admin");
  editor = await t.loginAs("editor");
});
afterAll(async () => {
  await t.close();
});

describe("audit log", () => {
  it("records who did what with request id and filters", async () => {
    const res = await t.request("POST", "/api/counterparties", {
      as: editor,
      body: { kind: "supplier", name: "Shop" },
      headers: { "X-Request-Id": "req-abc-12345" },
    });
    const id = (await dataOf(res, counterpartySchema)).id;
    await t.request("PATCH", "/api/counterparties/" + id, {
      as: editor,
      body: { name: "Shop 2" },
    });

    const list = await envelopeOf(
      await t.request("GET", "/api/audit?entityType=counterparty", {
        as: admin,
      }),
      auditListResponseSchema,
    );
    expect(list.meta).toMatchObject({ total: 2, page: 1 });
    const entries = list.data;
    const create = entries.find((e) => e.action === "counterparty.create");
    expect(create).toMatchObject({
      entityId: id,
      requestId: "req-abc-12345",
      user: { id: editor.user.id, email: editor.user.email },
    });
    const update = entries.find((e) => e.action === "counterparty.update");
    expect(update).toMatchObject({
      before: { name: "Shop" },
      after: { name: "Shop 2" },
    });

    const byAction = await dataOf(
      await t.request("GET", "/api/audit?action=counterparty.update", {
        as: admin,
      }),
      auditListResponseSchema,
    );
    expect(byAction).toHaveLength(1);
    expect((await t.request("GET", "/api/audit", { as: editor })).status).toBe(
      403,
    );
  });

  it("does not expose Google subject identifiers in user audit rows", async () => {
    await t.request("POST", "/api/users", {
      as: admin,
      body: { email: "new@example.com", displayName: "New", role: "viewer" },
    });
    const text = await (
      await t.request("GET", "/api/audit?entityType=user", { as: admin })
    ).text();
    expect(text).not.toContain("googleSubject");
  });
});

describe("settings", () => {
  const getSettings = async () =>
    dataOf(
      await t.request("GET", "/api/settings", { as: admin }),
      settingsResponseSchema,
    );

  it("reports no key, saves one (clearing quota), and deletes it", async () => {
    const initial = await getSettings();
    expect(initial).toEqual({
      pokewallet: { configured: false, source: null },
      quota: null,
    });

    await t.db
      .insert(pokewalletQuota)
      .values({ id: 1, hourRemaining: 3, dayRemaining: 40 });
    const withQuota = await getSettings();
    expect(withQuota.quota).toEqual({ hour: 3, day: 40 });

    const put = await dataOf(
      await t.request("PUT", "/api/settings/pokewallet-key", {
        as: admin,
        body: { apiKey: "abc-123" },
      }),
      settingsResponseSchema,
    );
    expect(put).toEqual({
      pokewallet: { configured: true, source: "db" },
      quota: null,
    });

    const blank = await t.request("PUT", "/api/settings/pokewallet-key", {
      as: admin,
      body: { apiKey: "   " },
    });
    expect(blank.status).toBe(400);
    expect(await errorOf(blank)).toMatchObject({
      error: { message: "No key entered. The API key was not changed." },
    });

    const del = await dataOf(
      await t.request("DELETE", "/api/settings/pokewallet-key", { as: admin }),
      settingsResponseSchema,
    );
    expect(del).toEqual({
      pokewallet: { configured: false, source: null },
      quota: null,
    });

    const audit = await dataOf(
      await t.request("GET", "/api/audit?entityType=settings", { as: admin }),
      auditListResponseSchema,
    );
    const actions = audit.map((e) => e.action);
    expect(actions).toEqual([
      "settings.pokewallet_key.delete",
      "settings.pokewallet_key.set",
    ]);
  });

  it("refuses to store a key without SETTINGS_ENCRYPTION_KEY", async () => {
    const plain = await createTestApp({
      env: {
        POKEWALLET_API_KEY: undefined,
        SETTINGS_ENCRYPTION_KEY: undefined,
      },
    });
    try {
      const a = await plain.loginAs("admin");
      const res = await plain.request("PUT", "/api/settings/pokewallet-key", {
        as: a,
        body: { apiKey: "abc" },
      });
      expect(res.status).toBe(409);
    } finally {
      await plain.close();
    }
  });
});
