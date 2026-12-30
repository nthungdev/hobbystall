import {
  createTransactionResponseSchema,
  type InventoryRow,
  inventoryDetailResponseSchema,
  inventoryListResponseSchema,
  inventoryTotalsSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { products, transactions } from "../../src/db/schema";
import {
  createTestApp,
  dataOf,
  envelopeOf,
  type Session,
  type TestApp,
} from "../helpers";

let t: TestApp;
let editor: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  editor = await t.loginAs("editor");
});
afterAll(async () => {
  await t.close();
});

const post = (path: string, body: unknown): Promise<Response> =>
  t.request("POST", path, { as: editor, body });
const inventory = async (query = "") =>
  envelopeOf(
    await t.request("GET", "/api/inventory" + query, { as: editor }),
    inventoryListResponseSchema,
  );
const names = async (query: string): Promise<string[]> =>
  (await inventory(query)).data.map((r) => r.name);

function row(rows: readonly InventoryRow[], name: string): InventoryRow {
  const found = rows.find((r) => r.name === name);
  if (!found) throw new Error("no inventory row " + name);
  return found;
}

describe("inventory", () => {
  // The sheet's own test case for quantity and cost rules.
  it('matches the legacy "Box 2 @ 250/3" case', async () => {
    await post("/api/transactions", {
      type: "BUY",
      product: { name: "Box", category: "SV" },
      quantity: 2,
      unitPrice: 100,
    });
    await post("/api/transactions", {
      type: "BUY",
      product: { name: "box " },
      quantity: 1,
      unitPrice: 50,
    });
    await post("/api/transactions", {
      type: "SELL",
      product: { name: "Pack" },
      quantity: 3,
      unitPrice: 5,
    });
    await post("/api/conversions", {
      fromProduct: { name: "Box" },
      fromQty: 1,
      targets: [{ product: { name: "Pack" }, toQty: 36, costTransferred: 100 }],
    });
    await post("/api/transactions", {
      type: "SELL",
      product: { name: "=x" },
      quantity: 1,
      unitPrice: 4,
    });

    const { data, meta } = await inventory("?sort=name:asc");
    const box = row(data, "Box");
    expect(box).toMatchObject({
      category: "SV",
      inStock: 2,
      sellQty: 0,
      avgSoldPrice: 0,
      profitMargin: 0,
    });
    expect(box.avgBuyCost).toBeCloseTo(250 / 3, 9);
    expect(box.inventoryValue).toBeCloseTo(2 * (250 / 3), 9);
    expect(box.totalProfit).toBeCloseTo(0, 9);

    const pack = row(data, "Pack");
    expect(pack).toMatchObject({
      category: "N/A",
      inStock: 33,
      sellQty: 3,
      avgSoldPrice: 5,
    });
    expect(pack.avgBuyCost).toBeCloseTo(100 / 36, 9);
    expect(pack.inventoryValue).toBeCloseTo(33 * (100 / 36), 9);
    expect(pack.totalProfit).toBeCloseTo((5 - 100 / 36) * 3, 9);
    expect(pack.profitMargin).toBeCloseTo((5 - 100 / 36) / 5, 9);

    expect(row(data, "=x")).toMatchObject({
      category: "N/A",
      inStock: -1,
      sellQty: 1,
      avgSoldPrice: 4,
    });

    const totals = inventoryTotalsSchema.parse(meta?.totals);
    expect(totals).toMatchObject({
      items: 3,
      inStock: 34,
      itemsWithoutMarketPrice: 3,
    });
    expect(totals.inventoryValue).toBeCloseTo(
      2 * (250 / 3) + 33 * (100 / 36),
      6,
    );
  });

  it("filters by stock and category, and computes market values", async () => {
    const card = await dataOf(
      await post("/api/transactions", {
        type: "BUY",
        product: { name: "Meowth", category: "Base", marketPrice: 15 },
        quantity: 2,
        unitPrice: 10,
      }),
      createTransactionResponseSchema,
    );
    await post("/api/transactions", {
      type: "SELL",
      product: { name: "Gone" },
      quantity: 1,
      unitPrice: 1,
    });
    await post("/api/transactions", {
      type: "BUY",
      product: { name: "Zero" },
      quantity: 1,
      unitPrice: 1,
    });
    await post("/api/transactions", {
      type: "SELL",
      product: { name: "Zero" },
      quantity: 1,
      unitPrice: 1,
    });

    const positive = (await inventory("?stock=positive")).data;
    expect(positive).toHaveLength(1);
    expect(positive[0]).toMatchObject({
      marketPrice: 15,
      marketValue: 30,
      unrealizedPnl: 10,
    });
    expect(await names("?stock=negative")).toEqual(["Gone"]);
    expect(await names("?stock=zero")).toEqual(["Zero"]);
    expect(await names("?stock=low")).toHaveLength(2);
    expect(await names("?category=base")).toEqual(["Meowth"]);
    const sorted = await inventory("?sort=marketValue:desc");
    expect(sorted.data[0]?.name).toBe("Meowth");
    expect(sorted.meta?.totals).toMatchObject({
      marketValue: 30,
      unrealizedPnl: 10,
    });

    const productId = card.transaction.product.id;
    await post("/api/transactions", {
      type: "SELL",
      product: { id: productId },
      quantity: 1,
      unitPrice: 20,
    });
    const detail = await dataOf(
      await t.request("GET", "/api/inventory/" + productId, { as: editor }),
      inventoryDetailResponseSchema,
    );
    expect(detail.row).toMatchObject({ inStock: 1, totalProfit: 10 });
    expect(
      detail.movements.map((m) => [
        m.kind,
        m.qtyDelta,
        m.amount,
        m.runningStock,
      ]),
    ).toEqual([
      ["buy", 2, 20, 2],
      ["sell", -1, 20, 1],
    ]);
    expect(
      (
        await t.request(
          "GET",
          "/api/inventory/6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f699",
          { as: editor },
        )
      ).status,
    ).toBe(404);
  });

  it("returns the requested products when more than 200 have inventory", async () => {
    const day = new Date().toISOString().slice(0, 10);
    const added = await t.db
      .insert(products)
      .values(
        Array.from({ length: 230 }, (_, i) => ({
          name: "Stock item " + String(i + 1).padStart(3, "0"),
        })),
      )
      .returning({ id: products.id, name: products.name });
    added.sort((a, b) => a.name.localeCompare(b.name));
    await t.db.insert(transactions).values(
      added.map((p, i) => ({
        type: "buy" as const,
        occurredOn: day,
        productId: p.id,
        quantity: i + 1,
        unitPrice: 1,
        total: i + 1,
        createdBy: editor.user.id,
      })),
    );

    const wanted = added.slice(200);
    const { data, meta } = await inventory(
      "?pageSize=50&productIds=" + wanted.map((p) => p.id).join(","),
    );
    expect(data.map((r) => [r.productId, r.inStock])).toEqual(
      wanted.map((p, i) => [p.id, 201 + i]),
    );
    expect(meta).toMatchObject({ total: 30 });
    expect(inventoryTotalsSchema.parse(meta?.totals).items).toBe(30);

    const unknown = "6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f699";
    expect(await names("?productIds=" + unknown + "," + wanted[0]!.id)).toEqual(
      [wanted[0]!.name],
    );
    expect(
      (await t.request("GET", "/api/inventory?productIds=nope", { as: editor }))
        .status,
    ).toBe(400);
  });
});
