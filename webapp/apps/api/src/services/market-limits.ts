import type {
  MarketLimitSide,
  MarketLimits,
  MarketLimitsResponse,
} from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import type { Executor } from "../db/client";
import { users } from "../db/schema";
import { notFound } from "../lib/errors";

export type MarketLimitDefaults = Record<MarketLimitSide, MarketLimits>;

const columns = {
  buy: users.buyMarketLimits,
  sell: users.sellMarketLimits,
};

function effective(
  saved: Record<MarketLimitSide, MarketLimits | null> | undefined,
  defaults: MarketLimitDefaults,
): MarketLimitsResponse {
  if (!saved) throw notFound();
  const side = (key: MarketLimitSide) => ({
    limits: saved[key] ?? defaults[key],
    defaults: defaults[key],
    custom: saved[key] !== null,
  });
  return { buy: side("buy"), sell: side("sell") };
}

/** The user's own limits, or the deployment's for a side that the user never set. */
export async function getMarketLimits(
  db: Executor,
  userId: string,
  defaults: MarketLimitDefaults,
): Promise<MarketLimitsResponse> {
  const [saved] = await db
    .select(columns)
    .from(users)
    .where(eq(users.id, userId));
  return effective(saved, defaults);
}

/** Null goes back to the deployment default. A personal display setting, so it stays out of the audit log that admins read. */
export async function saveMarketLimits(
  db: Executor,
  userId: string,
  side: MarketLimitSide,
  limits: MarketLimits | null,
  defaults: MarketLimitDefaults,
): Promise<MarketLimitsResponse> {
  const [saved] = await db
    .update(users)
    .set(
      side === "buy"
        ? { buyMarketLimits: limits }
        : { sellMarketLimits: limits },
    )
    .where(eq(users.id, userId))
    .returning(columns);
  return effective(saved, defaults);
}
