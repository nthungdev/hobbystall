import {
  type ApiError,
  type CreateConversionResponse,
  conversionListResponseSchema,
  conversionSchema,
  createConversionResponseSchema,
  inventoryListResponseSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, conversionLines, conversions } from "../../src/db/schema";
import {
  createTestApp,
  dataOf,
  envelopeOf,
  errorOf,
  type Session,
  type TestApp,
} from "../helpers";

let t: TestApp;
let editor: Session;
let admin: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  editor = await t.loginAs("editor");
  admin = await t.loginAs("admin");
});
afterAll(async () => {
  await t.close();
});

async function post(
  path: string,
  body: unknown,
  as: Session = editor,
): Promise<Response> {
  return t.request("POST", path, { as, body });
}

async function convert(body: unknown): Promise<CreateConversionResponse> {
  const res = await post("/api/conversions", body);
  expect(res.status).toBe(201);
  return dataOf(res, createConversionResponseSchema);
}

async function messageOf(res: Response): Promise<ApiError["error"]> {
  expect(res.status).toBe(400);
  return (await errorOf(res)).error;
}

async function stock(name: string): Promise<number | undefined> {
  const res = await t.request(
    "GET",
    "/api/inventory?q=" + encodeURIComponent(name),
    { as: editor },
  );
  const rows = await dataOf(res, inventoryListResponseSchema);
  return rows.find((r) => r.name === name)?.inStock;
}

describe("conversions", () => {
  it("subtracts from_qty once for a multi-target conversion (D1)", async () => {
    await post("/api/transactions", {
      type: "BUY",
      product: { name: "Box", category: "SV" },
      quantity: 3,
      unitPrice: 90,
    });
    const { conversion, warnings } = await convert({
      date: "2026-11-07",
      fromProduct: { name: "Box" },
      fromQty: 1,
      note: "opened",
      targets: [
        { product: { name: "Pack" }, toQty: 36, costTransferred: 72 },
        { product: { name: "Promo" }, toQty: 2, costTransferred: "" },
      ],
    });
    expect(
      conversion.lines.map((l) => [
        l.lineNo,
        l.product.displayName,
        l.toQty,
        l.costTransferred,
        l.unitCostAfter,
      ]),
    ).toEqual([
      [1, "Pack", 36, 72, 2],
      [2, "Promo", 2, 0, 0],
    ]);
    expect(conversion.lines[0]?.product.category).toBeNull();
    expect(warnings).toBeUndefined();
    expect(await stock("Box")).toBe(2);
    expect(await stock("Pack")).toBe(36);
    expect(await stock("Promo")).toBe(2);
    expect(await t.db.select().from(conversions)).toHaveLength(1);
    expect(await t.db.select().from(conversionLines)).toHaveLength(2);
  });

  it("warns when the source goes negative (D4)", async () => {
    const { warnings } = await convert({
      fromProduct: { name: "Box" },
      fromQty: 2,
      targets: [{ product: { name: "Pack" }, toQty: 1 }],
    });
    expect(warnings).toMatchObject([
      {
        code: "NEGATIVE_STOCK",
        message: "Only 0 in stock. Inventory will go negative.",
        stockAfter: -2,
      },
    ]);
  });

  it("validates targets with legacy, line-numbered messages", async () => {
    const box = { name: "Box" };
    expect(
      (
        await messageOf(
          await post("/api/conversions", {
            fromProduct: box,
            fromQty: 1,
            targets: [],
          }),
        )
      ).message,
    ).toBe("Add at least 1 target product.");
    const many = Array.from({ length: 21 }, (_, i) => ({
      product: { name: "P" + i },
      toQty: 1,
    }));
    expect(
      (
        await messageOf(
          await post("/api/conversions", {
            fromProduct: box,
            fromQty: 1,
            targets: many,
          }),
        )
      ).message,
    ).toBe("At most 20 target products are allowed.");
    const badCost = await post("/api/conversions", {
      fromProduct: box,
      fromQty: 1,
      targets: [{ product: { name: "P" }, toQty: 1, costTransferred: -5 }],
    });
    expect((await messageOf(badCost)).message).toBe(
      "Target 1 cost transferred must be a number of 0 or more.",
    );
    const same = await messageOf(
      await post("/api/conversions", {
        fromProduct: box,
        fromQty: 1,
        targets: [{ product: { name: "box " }, toQty: 1 }],
      }),
    );
    expect(same).toMatchObject({
      message: "Target 1 must be a different product.",
      fields: { "targets.0.product": "Target 1 must be a different product." },
    });
    expect(await t.db.select().from(conversions)).toHaveLength(0);
  });

  it("voids and unvoids, restoring stock, with audit rows", async () => {
    await post("/api/transactions", {
      type: "BUY",
      product: { name: "Box" },
      quantity: 1,
      unitPrice: 10,
    });
    const { conversion } = await convert({
      fromProduct: { name: "Box" },
      fromQty: 1,
      targets: [{ product: { name: "Pack" }, toQty: 10, costTransferred: 10 }],
    });
    const voided = await dataOf(
      await post("/api/conversions/" + conversion.id + "/void", {
        reason: "oops",
      }),
      conversionSchema,
    );
    expect(voided.voidReason).toBe("oops");
    expect(await stock("Box")).toBe(1);
    expect(await stock("Pack")).toBeUndefined();
    expect(
      (await post("/api/conversions/" + conversion.id + "/unvoid", {}, editor))
        .status,
    ).toBe(403);
    expect(
      (await post("/api/conversions/" + conversion.id + "/unvoid", {}, admin))
        .status,
    ).toBe(200);
    expect(await stock("Pack")).toBe(10);
    const actions = (await t.db.select().from(auditLog)).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "conversion.create",
        "conversion.void",
        "conversion.unvoid",
      ]),
    );
  });

  it("lists with lines, filters by product on either side", async () => {
    const { conversion } = await convert({
      date: "2026-11-07",
      fromProduct: { name: "Box" },
      fromQty: 1,
      targets: [{ product: { name: "Pack" }, toQty: 3 }],
    });
    const packId = conversion.lines[0]?.product.id ?? "";
    const list = await envelopeOf(
      await t.request("GET", "/api/conversions?productId=" + packId, {
        as: editor,
      }),
      conversionListResponseSchema,
    );
    expect(list.meta).toMatchObject({ total: 1 });
    expect(list.data[0]?.lines).toHaveLength(1);
    expect(
      await dataOf(
        await t.request("GET", "/api/conversions?q=pack", { as: editor }),
        conversionListResponseSchema,
      ),
    ).toHaveLength(1);
    expect(
      (
        await t.request("GET", "/api/conversions/" + conversion.id, {
          as: editor,
        })
      ).status,
    ).toBe(200);
  });
});
