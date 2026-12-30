import { describe, expect, it } from "vitest";
import {
  DEFAULT_MARKET_LIMITS,
  MARKET_LIMIT_MESSAGES,
  type MarketLimits,
  marketLimitsSchema,
  marketPercentTone,
  parseMarketLimit,
} from "../src/index";

const LIMITS: MarketLimits = [30, 45.5, 55, 75];

describe("marketPercentTone", () => {
  // side, limit, color just below, at and just above it
  const boundaries = [
    ["buy", 30, "green", "green", "light-green"],
    ["buy", 45.5, "light-green", "neutral", "neutral"],
    ["buy", 55, "neutral", "neutral", "light-red"],
    ["buy", 75, "light-red", "red", "red"],
    ["sell", 30, "red", "red", "light-red"],
    ["sell", 45.5, "light-red", "neutral", "neutral"],
    ["sell", 55, "neutral", "neutral", "light-green"],
    ["sell", 75, "light-green", "light-green", "green"],
  ] as const;

  it.each(boundaries)(
    "%s changes color at %s%% without decimal drift",
    (side, percent, below, exact, above) => {
      for (const marketPrice of [2, 6, 14, 58, 200, 1994, 1_000_000_000]) {
        const cents = Math.round(percent * marketPrice);
        for (const [delta, expected] of [
          [-1, below],
          [0, exact],
          [1, above],
        ] as const) {
          const unitPrice = (cents + delta) / 100;
          expect(
            marketPercentTone(side, unitPrice, marketPrice, LIMITS),
            `${unitPrice} / ${marketPrice}`,
          ).toBe(expected);
        }
      }
    },
  );

  it.each([null, 0])("has no color for a market price of %s", (marketPrice) => {
    expect(marketPercentTone("buy", 10, marketPrice, LIMITS)).toBeNull();
  });
});

describe("marketLimitsSchema", () => {
  const messages = (input: unknown) => {
    const result = marketLimitsSchema.safeParse(input);
    return result.success
      ? []
      : result.error.issues.map((i) => [i.path.join("."), i.message]);
  };

  it("accepts the built-in defaults, the extremes and one decimal", () => {
    for (const limits of [
      DEFAULT_MARKET_LIMITS.buy,
      DEFAULT_MARKET_LIMITS.sell,
      [0, 0.1, 62.7, 1000],
    ])
      expect(messages(limits)).toEqual([]);
  });

  it("names each limit that does not rise", () => {
    expect(messages([30, 20, 50, 50])).toEqual([
      ["1", MARKET_LIMIT_MESSAGES.order(30)],
      ["3", MARKET_LIMIT_MESSAGES.order(50)],
    ]);
  });

  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "40",
    null,
    -1,
    1000.1,
    40.55,
  ])("rejects %s", (value) => {
    expect(messages([30, value, 1000, 1000])[0]).toEqual([
      "1",
      MARKET_LIMIT_MESSAGES.number,
    ]);
  });

  it.each([[[]], [[1, 2, 3]], [[1, 2, 3, 4, 5]], ["1,2,3,4"], [undefined]])(
    "rejects %j, which is not four limits",
    (input) => {
      expect(messages(input).length).toBeGreaterThan(0);
    },
  );
});

describe("parseMarketLimit", () => {
  it.each([
    ["40", 40],
    [" 40.5 % ", 40.5],
    [".5", 0.5],
  ])("reads %j", (text, expected) => {
    expect(parseMarketLimit(text)).toBe(expected);
  });
  it.each(["", " ", "%", "abc", "1e2", "0x10", "-5", "4 0", "40,5"])(
    "rejects %j",
    (text) => {
      expect(parseMarketLimit(text)).toBeNaN();
    },
  );
});
