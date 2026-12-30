import { describe, expect, it } from "vitest";
import {
  computeInventory,
  type InventoryMovement,
  type InventoryProduct,
  MAX_CONVERSION_TARGETS,
  parseCurrency,
  validateConversion,
} from "../src/index";

const product = (name: string, category?: string): InventoryProduct => ({
  id: name.toLowerCase(),
  name,
  category,
});
const box = product("Box");
const pack = product("Pack");
const promo = product("Promo");

describe("parseCurrency", () => {
  it("matches legacy", () => {
    expect(["$1,234.50", 7, "", null, "abc", "-2"].map(parseCurrency)).toEqual([
      1234.5, 7, 0, 0, 0, -2,
    ]);
  });
});

describe("computeInventory", () => {
  it("aggregates buys, sells and conversions with the sheet cost rules (Box 2 @ 250/3)", () => {
    const movements: InventoryMovement[] = [
      { kind: "buy", product: product("Box", "SV"), quantity: 2, total: 200 },
      { kind: "buy", product: box, quantity: 1, total: 50 },
      { kind: "sell", product: pack, quantity: 3, total: 15 },
      { kind: "sell", product: product("=x"), quantity: 1, total: 4 },
      {
        kind: "conversion",
        from: box,
        fromQty: 1,
        targets: [{ product: pack, toQty: 36, costTransferred: 100 }],
      },
    ];
    const rows = computeInventory(movements);
    expect(
      rows.map((r) => [
        r.name,
        r.category,
        r.inStock,
        r.avgBuyCost,
        r.inventoryValue,
        r.sellQty,
        r.avgSoldPrice,
      ]),
    ).toEqual([
      ["Box", "SV", 2, 250 / 3, 2 * (250 / 3), 0, 0],
      ["Pack", "N/A", 33, 100 / 36, 33 * (100 / 36), 3, 5],
      ["=x", "N/A", -1, 0, -0, 1, 4],
    ]);
    expect(Object.is(rows[0]?.totalProfit, -0)).toBe(true);
    expect(rows[1]?.totalProfit).toBeCloseTo((5 - 100 / 36) * 3, 10);
    expect(rows[1]?.profitMargin).toBeCloseTo((5 - 100 / 36) / 5, 10);
    expect(rows[2]?.profitMargin).toBe(1);
  });

  it("D1: a multi-target conversion takes fromQty from the source once", () => {
    const rows = computeInventory([
      { kind: "buy", product: box, quantity: 3, total: 300 },
      {
        kind: "conversion",
        from: box,
        fromQty: 1,
        targets: [
          { product: pack, toQty: 36, costTransferred: 90 },
          { product: promo, toQty: 1, costTransferred: 10 },
        ],
      },
    ]);
    expect(rows.map((r) => [r.name, r.inStock, r.avgBuyCost])).toEqual([
      ["Box", 2, 100],
      ["Pack", 36, 2.5],
      ["Promo", 1, 10],
    ]);
  });

  it("takes the category from the first buy that has one and never from sells or conversions", () => {
    const rows = computeInventory([
      {
        kind: "sell",
        product: product("Card", "Sold Set"),
        quantity: 1,
        total: 1,
      },
      { kind: "buy", product: product("Card", ""), quantity: 1, total: 1 },
      {
        kind: "buy",
        product: product("Card", " First "),
        quantity: 1,
        total: 1,
      },
      {
        kind: "buy",
        product: product("Card", "Second"),
        quantity: 1,
        total: 1,
      },
      {
        kind: "conversion",
        from: product("Box", "Conv"),
        fromQty: 1,
        targets: [
          { product: product("Pack", "Conv"), toQty: 1, costTransferred: 0 },
        ],
      },
    ]);
    expect(rows.map((r) => [r.name, r.category])).toEqual([
      ["Card", "First"],
      ["Box", "N/A"],
      ["Pack", "N/A"],
    ]);
  });

  it("lists a product with only conversions out, but not one with no movement in or out", () => {
    const rows = computeInventory([
      {
        kind: "conversion",
        from: box,
        fromQty: 2,
        targets: [{ product: pack, toQty: 0, costTransferred: 0 }],
      },
    ]);
    expect(rows.map((r) => [r.name, r.inStock, r.avgBuyCost])).toEqual([
      ["Box", -2, 0],
    ]);
  });

  it("returns [] for no movements and accepts any iterable", () => {
    expect(computeInventory([])).toEqual([]);
    function* gen(): Generator<InventoryMovement> {
      yield { kind: "buy", product: box, quantity: 1, total: 5 };
    }
    expect(computeInventory(gen())).toHaveLength(1);
  });
});

describe("validateConversion", () => {
  const base = {
    fromProduct: "Box",
    fromQty: "1",
    targets: [{ toProduct: "Pack", toQty: "36", costTransferred: "" }],
  };

  it("bounds targets and numbers (D3: up to 20 targets)", () => {
    expect(MAX_CONVERSION_TARGETS).toBe(20);
    expect(validateConversion(base).targets).toEqual([
      { toProduct: "Pack", toQty: 36, costTransferred: 0 },
    ]);
    expect(
      validateConversion({ ...base, targets: Array(20).fill(base.targets[0]) })
        .targets,
    ).toHaveLength(20);
    expect(() => validateConversion(null)).toThrow("Invalid conversion.");
    expect(() => validateConversion({ ...base, targets: "x" })).toThrow(
      "Add at least 1 target product.",
    );
    expect(() =>
      validateConversion({ ...base, targets: Array(21).fill(base.targets[0]) }),
    ).toThrow("At most 20 target products are allowed.");
    expect(() => validateConversion({ ...base, fromQty: "-1" })).toThrow(
      "From quantity",
    );
    expect(() => validateConversion({ ...base, fromQty: "0" })).toThrow(
      "From quantity must be more than 0.",
    );
    expect(() =>
      validateConversion({
        ...base,
        targets: [{ toProduct: "P", toQty: "0" }],
      }),
    ).toThrow("Target 1 quantity must be more than 0.");
    expect(() =>
      validateConversion({
        ...base,
        targets: [{ toProduct: "P", toQty: "1", costTransferred: "-5" }],
      }),
    ).toThrow("Target 1 cost transferred");
    expect(() =>
      validateConversion({ ...base, targets: [base.targets[0], "x"] }),
    ).toThrow("Target 2 is invalid.");
  });
});
