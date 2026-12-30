import {
  DEFAULT_MARKET_LIMITS,
  MARKET_LIMIT_MESSAGES,
  marketLimitsResponseSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, dataOf, type Session, type TestApp } from "../helpers";

const MINE = [30, 45.5, 55, 75];

describe.each([
  ["built-in", undefined, DEFAULT_MARKET_LIMITS.buy],
  ["deployment", "11, 22, 33.5, 44", [11, 22, 33.5, 44]],
])("market limits with the %s default", (_name, setting, defaults) => {
  let t: TestApp;
  let viewer: Session;
  let other: Session;
  beforeAll(async () => {
    t = await createTestApp({ env: { MARKET_PERCENT_BUY_LIMITS: setting } });
  });
  beforeEach(async () => {
    await t.reset();
    viewer = await t.loginAs("viewer");
    other = await t.loginAs("admin");
  });
  afterAll(async () => {
    await t.close();
  });

  const read = async (as: Session) =>
    dataOf(
      await t.request("GET", "/api/market-limits", { as }),
      marketLimitsResponseSchema,
    );
  const untouched = {
    buy: { limits: defaults, defaults, custom: false },
    sell: {
      limits: DEFAULT_MARKET_LIMITS.sell,
      defaults: DEFAULT_MARKET_LIMITS.sell,
      custom: false,
    },
  };

  it("saves one side for one user, and resets it", async () => {
    expect(await read(viewer)).toEqual(untouched);
    const saved = await dataOf(
      await t.request("PUT", "/api/market-limits/buy", {
        as: viewer,
        body: { limits: MINE },
      }),
      marketLimitsResponseSchema,
    );
    expect(saved).toEqual({
      ...untouched,
      buy: { limits: MINE, defaults, custom: true },
    });
    expect(await read(viewer)).toEqual(saved);
    expect(await read(other)).toEqual(untouched);

    const reset = await dataOf(
      await t.request("DELETE", "/api/market-limits/buy", { as: viewer }),
      marketLimitsResponseSchema,
    );
    expect(reset).toEqual(untouched);
  });

  it.each([
    [[30, 20, 50, 75], "limits.1", MARKET_LIMIT_MESSAGES.order(30)],
    [[30, "40", 50, 75], "limits.1", MARKET_LIMIT_MESSAGES.number],
    [[30, null, 50, 75], "limits.1", MARKET_LIMIT_MESSAGES.number],
    [[30, 40.55, 50, 75], "limits.1", MARKET_LIMIT_MESSAGES.number],
    [[30, 40, 50, 1001], "limits.3", MARKET_LIMIT_MESSAGES.number],
    ["30,40,50,75", "limits", MARKET_LIMIT_MESSAGES.count],
    [undefined, "limits", MARKET_LIMIT_MESSAGES.count],
  ])(
    "rejects %j and keeps the saved limits",
    async (limits, field, message) => {
      await t.request("PUT", "/api/market-limits/sell", {
        as: viewer,
        body: { limits: MINE },
      });
      const res = await t.request("PUT", "/api/market-limits/sell", {
        as: viewer,
        body: { limits },
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: { code: "VALIDATION_ERROR", fields: { [field]: message } },
      });
      expect((await read(viewer)).sell).toMatchObject({
        limits: MINE,
        custom: true,
      });
    },
  );

  it("rejects an unknown side", async () => {
    const res = await t.request("PUT", "/api/market-limits/hold", {
      as: viewer,
      body: { limits: MINE },
    });
    expect(res.status).toBe(400);
  });
});
