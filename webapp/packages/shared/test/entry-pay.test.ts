import { describe, expect, it } from "vitest";
import { saveEntryPaymentSchema, setEntryPayRateSchema } from "../src/index";

describe("entry pay amounts", () => {
  it.each([1, 1500, 0.01, 1.1, 1.01, 999_999_999_999.99])(
    "accepts positive payment amount %s with at most two decimals",
    (amount) => {
      expect(
        saveEntryPaymentSchema.safeParse({ paidOn: "2026-11-10", amount })
          .success,
      ).toBe(true);
    },
  );

  it.each([0, -1, -0.01, 1.001, 0.001, 1_000_000_000_000, NaN, Infinity])(
    "rejects invalid payment amount %s",
    (amount) => {
      expect(
        saveEntryPaymentSchema.safeParse({ paidOn: "2026-11-10", amount })
          .success,
      ).toBe(false);
    },
  );

  it("requires a currency with every rate", () => {
    expect(setEntryPayRateSchema.safeParse({ rate: 1500 }).success).toBe(false);
  });

  it("requires whole VND rates while retaining two-decimal USD rates", () => {
    expect(
      setEntryPayRateSchema.safeParse({ rate: 1500, currency: "VND" }).success,
    ).toBe(true);
    expect(
      setEntryPayRateSchema.safeParse({ rate: 1.5, currency: "VND" }).success,
    ).toBe(false);
    expect(
      setEntryPayRateSchema.safeParse({ rate: 1.01, currency: "USD" }).success,
    ).toBe(true);
    expect(
      setEntryPayRateSchema.safeParse({ rate: 1.001, currency: "USD" }).success,
    ).toBe(false);
  });
});
