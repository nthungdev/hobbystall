import {
  computeInventory,
  createConversionResponseSchema,
  createTransactionResponseSchema,
  dashboardSummaryResponseSchema,
  type InventoryMovement,
  inventoryListResponseSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestApp, dataOf, type Session, type TestApp } from "../helpers";

let t: TestApp;
let editor: Session;
beforeAll(async () => {
  t = await createTestApp();
  editor = await t.loginAs("editor");
});
afterAll(async () => {
  await t.close();
});

/** Repeatable pseudo-random whole numbers, so a failure can be reproduced. */
function generator(seed: number) {
  let state = seed;
  return (from: number, to: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return from + (state % (to - from + 1));
  };
}

type Next = ReturnType<typeof generator>;
/** Product ids by name, filled in as the API creates products. */
const ids = new Map<string, string>();
const ref = (name: string) => ({ id: ids.get(name) ?? name, name });
/** What the API should count, by the path that voids it. */
const ledger = new Map<string, InventoryMovement>();

async function addTrade(next: Next, name: string, type: "BUY" | "SELL") {
  const quantity = next(1, 40);
  const unitPrice = next(0, 99_999) / 100;
  const { transaction } = await dataOf(
    await t.request("POST", "/api/transactions", {
      as: editor,
      body: {
        type,
        date: "2026-11-07",
        product: { name },
        quantity,
        unitPrice,
      },
    }),
    createTransactionResponseSchema,
  );
  ids.set(name, transaction.product.id);
  const total = Math.round(quantity * unitPrice * 100) / 100;
  expect(transaction.total).toBe(total);
  ledger.set(`transactions/${transaction.id}`, {
    kind: type === "BUY" ? "buy" : "sell",
    product: ref(name),
    quantity,
    total,
  });
}

async function addConversion(next: Next, name: string) {
  const targets = [1, 2].map((n) => ({
    name: `Part ${next(1, 10)}-${n}`,
    toQty: next(1, 36),
    costTransferred: next(0, 9_999) / 100,
  }));
  const fromQty = next(1, 3);
  const { conversion } = await dataOf(
    await t.request("POST", "/api/conversions", {
      as: editor,
      body: {
        date: "2026-11-07",
        fromProduct: { name },
        fromQty,
        targets: targets.map(({ name: target, ...rest }) => ({
          product: { name: target },
          ...rest,
        })),
      },
    }),
    createConversionResponseSchema,
  );
  ids.set(name, conversion.fromProduct.id);
  for (const line of conversion.lines)
    ids.set(line.product.name, line.product.id);
  ledger.set(`conversions/${conversion.id}`, {
    kind: "conversion",
    from: ref(name),
    fromQty,
    targets: targets.map(({ name: target, ...rest }) => ({
      product: ref(target),
      ...rest,
    })),
  });
}

async function voidOne(next: Next) {
  const keys = [...ledger.keys()];
  const key = keys[next(0, keys.length - 1)] ?? "";
  const res = await t.request("POST", `/api/${key}/void`, {
    as: editor,
    body: {},
  });
  expect(res.status).toBe(200);
  ledger.delete(key);
}

it("inventory and dashboard match a separate calculation over 300 mixed entries", async () => {
  const next = generator(20_261_228);
  for (let i = 0; i < 300; i++) {
    const kind = next(1, 10);
    const name = `Item ${next(1, 25)}`;
    if (kind <= 8) await addTrade(next, name, kind <= 5 ? "BUY" : "SELL");
    else await addConversion(next, name);
    if (next(1, 6) === 1) await voidOne(next);
  }

  const expected = new Map(
    computeInventory(ledger.values()).map((row) => [row.name, row]),
  );
  const rows = await dataOf(
    await t.request("GET", "/api/inventory?pageSize=200", { as: editor }),
    inventoryListResponseSchema,
  );
  expect(rows.map((r) => r.name).sort()).toEqual([...expected.keys()].sort());
  for (const row of rows) {
    const want = expected.get(row.name);
    expect([row.inStock, row.sellQty]).toEqual([want?.inStock, want?.sellQty]);
    for (const key of [
      "avgBuyCost",
      "inventoryValue",
      "avgSoldPrice",
      "totalProfit",
      "profitMargin",
    ] as const)
      expect(row[key], `${row.name} ${key}`).toBeCloseTo(want?.[key] ?? NaN, 6);
  }

  const held = [...expected.values()].filter((r) => r.inStock > 0);
  const summary = await dataOf(
    await t.request(
      "GET",
      "/api/dashboard/summary?from=2026-11-01&to=2026-11-30",
      { as: editor },
    ),
    dashboardSummaryResponseSchema,
  );
  expect(summary.itemCount).toBe(held.length);
  expect(summary.unitCount).toBe(held.reduce((s, r) => s + r.inStock, 0));
  expect(summary.inventoryValue).toBeCloseTo(
    held.reduce((s, r) => s + r.inventoryValue, 0),
    4,
  );
  expect(summary.periodProfit).toBeCloseTo(
    [...expected.values()].reduce((s, r) => s + r.totalProfit, 0),
    4,
  );
});
