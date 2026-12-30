import {
  cardFixture,
  productReviewResponseSchema,
  productSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, dataOf, type Session, type TestApp } from "../helpers";

let t: TestApp;
let admin: Session;
let editor: Session;
let viewer: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  admin = await t.loginAs("admin");
  editor = await t.loginAs("editor");
  viewer = await t.loginAs("viewer");
});
afterAll(async () => {
  await t.close();
});

const request = (method: string, path: string, as: Session, body?: unknown) =>
  t.request(method, path, { as, body });

describe("product match review", () => {
  it("lists movement-backed unlinked products and protects admin review actions", async () => {
    const source = await dataOf(
      await request("POST", "/api/products", editor, {
        name: "Meowth ex 062/088",
        variant: "Holofoil",
        kind: "card",
        setName: "Pokemon Card 151",
      }),
      productSchema,
    );
    const sealed = await dataOf(
      await request("POST", "/api/products", editor, {
        name: "151 Display Box",
        variant: "Normal",
        kind: "sealed",
        setName: "Pokemon Card 151",
      }),
      productSchema,
    );
    const empty = await dataOf(
      await request("POST", "/api/products", editor, {
        name: "No movement",
        variant: "Normal",
        kind: "card",
      }),
      productSchema,
    );
    const excluded = await dataOf(
      await request("POST", "/api/products", editor, {
        name: "Not represented",
        variant: "Normal",
        kind: "card",
      }),
      productSchema,
    );
    const linkedCandidate = await dataOf(
      await request("POST", "/api/products", editor, {
        name: cardFixture.name,
        variant: "Holofoil",
        kind: "card",
        setName: cardFixture.setName,
        cardNumber: cardFixture.number,
      }),
      productSchema,
    );
    await request("PATCH", `/api/products/${linkedCandidate.id}`, editor, {
      pokewalletCardId: cardFixture.id,
    });
    await request("POST", "/api/transactions", editor, {
      type: "BUY",
      product: { id: source.id },
      quantity: 2,
      unitPrice: 3,
    });
    await request("POST", "/api/conversions", editor, {
      fromProduct: { id: sealed.id },
      fromQty: 1,
      targets: [{ product: { id: source.id }, toQty: 1, costTransferred: 0 }],
    });
    await request("PATCH", `/api/products/${excluded.id}/exclusion`, admin, {
      excluded: true,
    });

    expect((await request("GET", "/api/products/review", viewer)).status).toBe(
      403,
    );
    const response = await dataOf(
      await request("GET", "/api/products/review?page=1&pageSize=25", admin),
      productReviewResponseSchema,
    );
    const rows = response.rows;
    expect(rows.map((row) => row.product.id)).toEqual(
      expect.arrayContaining([source.id, sealed.id]),
    );
    expect(rows.map((row) => row.product.id)).not.toEqual(
      expect.arrayContaining([empty.id, excluded.id]),
    );
    expect(rows.find((row) => row.product.id === source.id)).toMatchObject({
      transactionCount: 1,
      conversionOutputCount: 1,
      movementCount: 2,
    });
    expect(rows.find((row) => row.product.id === source.id)).not.toHaveProperty(
      "candidates",
    );
    expect(response).toMatchObject({ page: 1, pageSize: 25, total: 2 });
    const firstPage = await dataOf(
      await request("GET", "/api/products/review?page=1&pageSize=1", admin),
      productReviewResponseSchema,
    );
    const secondPage = await dataOf(
      await request("GET", "/api/products/review?page=2&pageSize=1", admin),
      productReviewResponseSchema,
    );
    expect(firstPage.rows).toHaveLength(1);
    expect(secondPage.rows).toHaveLength(1);
    expect(firstPage.rows[0]?.product.id).not.toBe(
      secondPage.rows[0]?.product.id,
    );
    expect(
      (
        await request(
          "PATCH",
          `/api/products/${excluded.id}/exclusion`,
          editor,
          { excluded: false },
        )
      ).status,
    ).toBe(403);
  });
});
