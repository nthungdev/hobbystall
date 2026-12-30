import {
  marketLimitsParamsSchema,
  saveMarketLimitsRequestSchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import { type AppContext, type AppEnv, currentUser } from "../context";
import { ok, parseJson, parseParams } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import {
  getMarketLimits,
  type MarketLimitDefaults,
  saveMarketLimits,
} from "../services/market-limits";

function defaultsOf(c: AppContext): MarketLimitDefaults {
  const { env } = c.get("app");
  return {
    buy: env.MARKET_PERCENT_BUY_LIMITS,
    sell: env.MARKET_PERCENT_SELL_LIMITS,
  };
}

/** Every route reads or writes the signed-in user's own limits. */
export const marketLimitsRoutes = new Hono<AppEnv>()
  .use(requireRole("viewer"))
  .get("/", async (c) =>
    ok(c, await getMarketLimits(c.get("db"), currentUser(c).id, defaultsOf(c))),
  )
  .put("/:side", async (c) => {
    const { side } = parseParams(c, marketLimitsParamsSchema);
    const { limits } = await parseJson(c, saveMarketLimitsRequestSchema);
    return ok(
      c,
      await saveMarketLimits(
        c.get("db"),
        currentUser(c).id,
        side,
        limits,
        defaultsOf(c),
      ),
    );
  })
  .delete("/:side", async (c) => {
    const { side } = parseParams(c, marketLimitsParamsSchema);
    return ok(
      c,
      await saveMarketLimits(
        c.get("db"),
        currentUser(c).id,
        side,
        null,
        defaultsOf(c),
      ),
    );
  });
