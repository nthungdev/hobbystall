import { z } from "zod";

/** The two kinds of price that people judge against the market. */
export const MARKET_LIMIT_SIDES = ["buy", "sell"] as const;
export const marketLimitSideSchema = z.enum(MARKET_LIMIT_SIDES);
export type MarketLimitSide = z.infer<typeof marketLimitSideSchema>;

export type MarketPercentTone =
  | "green"
  | "light-green"
  | "neutral"
  | "light-red"
  | "red";

/** Colors from the lowest percent to the highest. Each limit ends one color; the last color has no upper limit. */
export const MARKET_TONES = {
  buy: ["green", "light-green", "neutral", "light-red", "red"],
  sell: ["red", "light-red", "neutral", "light-green", "green"],
} as const satisfies Record<MarketLimitSide, readonly MarketPercentTone[]>;

/** Whether a price at exactly the limit still has the color that the limit ends. */
export const MARKET_LIMIT_INCLUSIVE = {
  buy: [true, false, true, false],
  sell: [true, false, true, true],
} as const satisfies Record<MarketLimitSide, readonly boolean[]>;

export const MAX_MARKET_LIMIT = 1000;

export const MARKET_LIMIT_MESSAGES = {
  number: `Enter a number from 0 to ${MAX_MARKET_LIMIT}, with at most one decimal.`,
  count: "Enter four limits.",
  order: (previous: number) =>
    `Must be higher than the limit before it (${previous}%).`,
} as const;

const limit = z
  .number({ error: MARKET_LIMIT_MESSAGES.number })
  .min(0, MARKET_LIMIT_MESSAGES.number)
  .max(MAX_MARKET_LIMIT, MARKET_LIMIT_MESSAGES.number)
  .refine((value) => Math.round(value * 10) / 10 === value, {
    error: MARKET_LIMIT_MESSAGES.number,
  });

/** Percents of the market price, lowest first. */
export const marketLimitsSchema = z
  .tuple([limit, limit, limit, limit], { error: MARKET_LIMIT_MESSAGES.count })
  .superRefine((limits, ctx) => {
    limits.forEach((value, index) => {
      const previous = limits[index - 1];
      if (previous !== undefined && value <= previous)
        ctx.addIssue({
          code: "custom",
          path: [index],
          message: MARKET_LIMIT_MESSAGES.order(previous),
        });
    });
  });
export type MarketLimits = z.infer<typeof marketLimitsSchema>;

/** Evenly spaced placeholders. A deployment sets its own with MARKET_PERCENT_BUY_LIMITS and MARKET_PERCENT_SELL_LIMITS. */
export const DEFAULT_MARKET_LIMITS: Record<MarketLimitSide, MarketLimits> = {
  buy: [20, 40, 60, 80],
  sell: [20, 40, 60, 80],
};

/** A typed percent, or NaN. `Number` alone would also accept an empty text, "1e2" and "0x10". */
export function parseMarketLimit(text: string): number {
  const cleaned = text.trim().replace(/\s*%$/, "");
  return /^(\d+(\.\d*)?|\.\d+)$/.test(cleaned) ? Number(cleaned) : Number.NaN;
}

/** The color of a price, or null without a market price. */
export function marketPercentTone(
  side: MarketLimitSide,
  unitPrice: number,
  marketPrice: number | null,
  limits: MarketLimits,
): MarketPercentTone | null {
  if (marketPrice === null || marketPrice <= 0) return null;
  // Money has two decimals and a limit has one, so whole-number cross-products keep the exact boundaries.
  const price = Math.round(unitPrice * 100) * 1000;
  const market = Math.round(marketPrice * 100);
  const level = limits.findIndex((value, index) => {
    const end = market * Math.round(value * 10);
    return MARKET_LIMIT_INCLUSIVE[side][index] ? price <= end : price < end;
  });
  return MARKET_TONES[side][level === -1 ? limits.length : level]!;
}

// GET /market-limits · PUT, DELETE /market-limits/:side
const effectiveLimitsSchema = z.object({
  /** What colors the user's screens. */
  limits: marketLimitsSchema,
  /** What a reset goes back to. */
  defaults: marketLimitsSchema,
  /** True when the user saved their own limits. */
  custom: z.boolean(),
});
export type EffectiveMarketLimits = z.infer<typeof effectiveLimitsSchema>;

export const marketLimitsResponseSchema = z.object({
  buy: effectiveLimitsSchema,
  sell: effectiveLimitsSchema,
});
export type MarketLimitsResponse = z.infer<typeof marketLimitsResponseSchema>;

export const marketLimitsParamsSchema = z.object({
  side: marketLimitSideSchema,
});
export const saveMarketLimitsRequestSchema = z.object({
  limits: marketLimitsSchema,
});
