import {
  cardListSchema,
  cardSchema,
  envelopeSchema,
  HOURLY_QUOTA_MESSAGE,
  KEY_MISSING_MESSAGE,
  pokewalletQuotaResponseSchema,
  pokewalletSetNamesResponseSchema,
  pokewalletSetsResponseSchema,
  settingsResponseSchema,
} from "@hobbystall/shared";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  pokewalletCache,
  pokewalletQuota,
  priceSnapshots,
} from "../../src/db/schema";
import type { Logger } from "../../src/logger";
import { PokewalletClient } from "../../src/pokewallet/client";
import {
  createTestApp,
  dataOf,
  envelopeOf,
  json,
  MOCK_BASE_URL,
  PNG_BYTES,
  type Session,
  type TestApp,
} from "../helpers";

const ENV_KEY = "pw-env-secret-key-123";

let t: TestApp;
let viewer: Session;
beforeAll(async () => {
  t = await createTestApp({ env: { POKEWALLET_API_KEY: ENV_KEY } });
});
beforeEach(async () => {
  await t.reset();
  viewer = await t.loginAs("viewer");
});
afterAll(async () => {
  await t.close();
});

const get = (path: string) => t.request("GET", path, { as: viewer });

async function expireCache(): Promise<void> {
  await t.db
    .update(pokewalletCache)
    .set({ expiresAt: new Date(Date.now() - 1000) });
}

describe("pokewallet proxy", () => {
  it("searches through the mock, sends the key upstream without redirects, and reports quota", async () => {
    const res = await get("/api/pokewallet/search?q=meowth%20%20ex&page=1");
    expect(res.status).toBe(200);
    const body = await envelopeOf(res, cardListSchema);
    expect(body.data.cards[0]).toMatchObject({
      id: "pk-meowth-062",
      name: "Meowth ex",
    });
    expect(body.meta).toEqual({ quota: { hour: 97, day: 990 } });
    const [call] = t.pokewallet.calls;
    expect(call?.url.origin).toBe(MOCK_BASE_URL);
    expect(call?.url.searchParams.get("q")).toBe("meowth ex");
    expect(call?.apiKey).toBe(ENV_KEY);
    expect(call?.redirect).toBe("manual");
  });

  it("serves repeats from the cache", async () => {
    await get("/api/pokewallet/search?q=meowth");
    await get("/api/pokewallet/search?q=meowth");
    expect(t.pokewallet.count(/^\/search$/)).toBe(1);
    const cached = await t.db.select().from(pokewalletCache);
    expect(cached[0]?.key).toMatch(/^pw:v1:[0-9a-f]{64}$/);
  });

  it("collapses concurrent identical requests (singleflight)", async () => {
    await Promise.all([
      get("/api/pokewallet/sets"),
      get("/api/pokewallet/sets"),
      get("/api/pokewallet/sets"),
    ]);
    expect(t.pokewallet.count(/^\/sets$/)).toBe(1);
  });

  it("serves stale data on 429 and 5xx, flagged meta.stale", async () => {
    await get("/api/pokewallet/search?q=meowth");
    await expireCache();
    t.pokewallet.on(/^\/search$/, () =>
      json({ error: "slow down" }, 429, {
        "X-RateLimit-Remaining-Hour": "0",
        "X-RateLimit-Remaining-Day": "500",
      }),
    );
    const res = await get("/api/pokewallet/search?q=meowth");
    expect(res.status).toBe(200);
    const body = await envelopeOf(res, cardListSchema);
    expect(body.meta).toEqual({ quota: { hour: 0, day: 500 }, stale: true });
    expect(body.data.cards).toHaveLength(1);

    t.pokewallet.reset();
    await t.db.delete(pokewalletQuota);
    t.pokewallet.on(/^\/search$/, () => json({}, 502));
    expect(
      (
        await envelopeOf(
          await get("/api/pokewallet/search?q=meowth"),
          cardListSchema,
        )
      ).meta?.stale,
    ).toBe(true);
  });

  it("returns POKEWALLET_QUOTA on 429 without a cache row, then stops calling upstream for the hour", async () => {
    t.pokewallet.on(/^\/search$/, () =>
      json({}, 429, {
        "X-RateLimit-Remaining-Hour": "0",
        "X-RateLimit-Remaining-Day": "10",
      }),
    );
    const first = await get("/api/pokewallet/search?q=pikachu");
    expect(first.status).toBe(429);
    expect(await first.json()).toMatchObject({
      error: { code: "POKEWALLET_QUOTA", message: HOURLY_QUOTA_MESSAGE },
    });
    const second = await get("/api/pokewallet/search?q=charizard");
    expect(second.status).toBe(429);
    expect(t.pokewallet.count()).toBe(1);
  });

  it("reserves the final hourly provider request for interactive card reads", async () => {
    await t.db.insert(pokewalletQuota).values({
      id: 1,
      hourRemaining: 1,
      dayRemaining: 10,
      updatedAt: new Date(),
    });
    const background = await get(
      "/api/pokewallet/cards/pk-meowth-062?lang=en&background=true",
    );
    expect(background.status).toBe(429);
    expect(t.pokewallet.count(/^\/cards\//)).toBe(0);
    const interactive = await get(
      "/api/pokewallet/cards/pk-meowth-062?lang=en",
    );
    expect(interactive.status).toBe(200);
    expect((await envelopeOf(interactive, cardSchema)).data.id).toBe(
      "pk-meowth-062",
    );
    expect(t.pokewallet.count(/^\/cards\//)).toBe(1);
  });

  it("maps upstream failures to POKEWALLET_UPSTREAM with the Settings → Integrations hint", async () => {
    t.pokewallet.on(/^\/search$/, () => json({}, 401));
    const res = await get("/api/pokewallet/search?q=pikachu");
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      error: {
        code: "POKEWALLET_UPSTREAM",
        message:
          "PokeWallet rejected the API key. Use Settings → Integrations to update it.",
      },
    });
    t.pokewallet.on(/^\/search$/, () => {
      throw new TypeError("fetch failed");
    });
    const network = await get("/api/pokewallet/search?q=network");
    expect(network.status).toBe(502);
    t.pokewallet.on(
      /^\/search$/,
      () =>
        new Response(null, {
          status: 302,
          headers: { Location: "https://elsewhere.example" },
        }),
    );
    expect((await get("/api/pokewallet/search?q=redirect")).status).toBe(502);
  });

  it("validates queries with the legacy messages", async () => {
    const res = await get("/api/pokewallet/search?q=%20%20");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: { message: "Enter something to search for." },
    });
    expect((await get("/api/pokewallet/search?q=abc&lang=xx")).status).toBe(
      400,
    );
    expect((await get("/api/pokewallet/sets/abc/cards")).status).toBe(400);
    expect(t.pokewallet.count()).toBe(0);
  });

  it("turns a set disambiguation into 400", async () => {
    t.pokewallet.on(/^\/sets\/\d+$/, () =>
      json({ disambiguation: true, matches: [] }),
    );
    const res = await get("/api/pokewallet/sets/23237/cards");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });

  it("lists sets newest first and set names", async () => {
    const sets = await dataOf(
      await get("/api/pokewallet/sets"),
      pokewalletSetsResponseSchema,
    );
    expect(sets.map((set) => set.id)).toEqual(["23237", "100"]);
    expect(
      await dataOf(
        await get("/api/pokewallet/set-names"),
        pokewalletSetNamesResponseSchema,
      ),
    ).toEqual(["Pokemon Card 151", "Old Set"]);
  });

  it("fetches a card and records price snapshots once per upstream fetch", async () => {
    const res = await get("/api/pokewallet/cards/pk-meowth-062");
    expect((await dataOf(res, cardSchema)).tcgplayer?.prices[0]).toMatchObject({
      variant: "Holofoil",
      market: 2.5,
    });
    await get("/api/pokewallet/cards/pk-meowth-062");
    const snaps = await t.db.select().from(priceSnapshots);
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({
      pokewalletCardId: "pk-meowth-062",
      variant: "Holofoil",
      market: 2.5,
    });
    expect(snaps[0]?.priceUpdatedAt?.toISOString()).toBe(
      "2025-12-27T05:14:43.451Z",
    );
    t.pokewallet.on(/^\/cards\//, () => json({ error: "nope" }, 404));
    expect((await get("/api/pokewallet/cards/unknown-card")).status).toBe(404);
  });

  it("proxies images with private caching and rejects non-image types", async () => {
    const res = await get("/api/pokewallet/images/pk-meowth-062");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG_BYTES)).toBe(true);
    await get("/api/pokewallet/images/pk-meowth-062");
    expect(t.pokewallet.count(/^\/images\//)).toBe(1);

    t.pokewallet.on(
      /^\/images\//,
      () =>
        new Response("<svg/>", {
          status: 200,
          headers: { "Content-Type": "image/svg+xml" },
        }),
    );
    expect((await get("/api/pokewallet/images/other-card")).status).toBe(502);
  });

  it("answers 404 for a picture PokeWallet doesn't have and logs which resource was missing", async () => {
    t.pokewallet.on(/^\/images\//, () => json({ error: "nope" }, 404));
    expect((await get("/api/pokewallet/images/pk-box")).status).toBe(404);

    const warn = vi.fn();
    const client = new PokewalletClient({
      db: t.db,
      baseUrl: MOCK_BASE_URL,
      keyConfig: { envKey: ENV_KEY, encryptionKey: undefined },
      logger: { warn } as unknown as Logger,
      fetch: t.pokewallet.fetch,
    });
    await expect(client.image("pk-box")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    t.pokewallet.on(/^\/search/, () => json({ error: "nope" }, 404));
    await expect(client.search("private words", 1, "")).rejects.toThrow();
    expect(warn.mock.calls).toEqual([
      [{ status: 404, path: "/images/pk-box" }, "pokewallet upstream error"],
      [{ status: 404, path: "/search" }, "pokewallet upstream error"],
    ]);
  });

  it("rate-limits pokewallet proxy requests to 60 per minute per user", async () => {
    for (let i = 0; i < 60; i++) {
      expect(t.limiters.pokewallet.consume(viewer.user.id)).toBe(true);
    }
    const res = await get("/api/pokewallet/sets");
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  });

  it("reports the stored quota", async () => {
    await get("/api/pokewallet/sets");
    const quota = await dataOf(
      await get("/api/pokewallet/quota"),
      pokewalletQuotaResponseSchema,
    );
    expect(quota).toMatchObject({ hour: 97, day: 990 });
    expect(quota.updatedAt).toMatch(/Z$/);
  });
});

describe("key handling", () => {
  it("returns POKEWALLET_KEY_MISSING with no env or stored key", async () => {
    const bare = await createTestApp({
      env: { POKEWALLET_API_KEY: undefined },
    });
    try {
      const v = await bare.loginAs("viewer");
      const res = await bare.request("GET", "/api/pokewallet/sets", { as: v });
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({
        error: { code: "POKEWALLET_KEY_MISSING", message: KEY_MISSING_MESSAGE },
      });
      expect(bare.pokewallet.count()).toBe(0);
    } finally {
      await bare.close();
    }
  });

  it("uses a stored (encrypted) key when no env key is set; env wins otherwise; key never appears in responses", async () => {
    const dbKeyApp = await createTestApp({
      env: { POKEWALLET_API_KEY: undefined },
    });
    try {
      const admin = await dbKeyApp.loginAs("admin");
      const secret = "stored-secret-key-XYZ";
      const put = await dbKeyApp.request(
        "PUT",
        "/api/settings/pokewallet-key",
        { as: admin, body: { apiKey: secret } },
      );
      expect(put.status).toBe(200);
      const putText = await put.text();
      expect(putText).not.toContain(secret);
      expect(
        envelopeSchema(settingsResponseSchema).parse(JSON.parse(putText)).data,
      ).toEqual({
        pokewallet: { configured: true, source: "db" },
        quota: null,
      });

      const stored = await dbKeyApp.db.query.settings.findFirst();
      expect(JSON.stringify(stored?.value)).not.toContain(secret);

      const responses = [
        await dbKeyApp.request("GET", "/api/pokewallet/sets", { as: admin }),
        await dbKeyApp.request("GET", "/api/settings", { as: admin }),
        await dbKeyApp.request("GET", "/api/audit", { as: admin }),
        await dbKeyApp.request("GET", "/api/pokewallet/quota", { as: admin }),
      ];
      for (const res of responses)
        expect(await res.text()).not.toContain(secret);
      expect(dbKeyApp.pokewallet.calls[0]?.apiKey).toBe(secret);

      const del = await dbKeyApp.request(
        "DELETE",
        "/api/settings/pokewallet-key",
        { as: admin },
      );
      expect((await dataOf(del, settingsResponseSchema)).pokewallet).toEqual({
        configured: false,
        source: null,
      });
    } finally {
      await dbKeyApp.close();
    }

    const admin = await t.loginAs("admin");
    const settings = await dataOf(
      await t.request("GET", "/api/settings", { as: admin }),
      settingsResponseSchema,
    );
    expect(settings.pokewallet).toEqual({ configured: true, source: "env" });
    for (const path of [
      "/api/settings",
      "/api/pokewallet/sets",
      "/api/audit",
    ]) {
      expect(
        await (await t.request("GET", path, { as: admin })).text(),
      ).not.toContain(ENV_KEY);
    }
  });
});
