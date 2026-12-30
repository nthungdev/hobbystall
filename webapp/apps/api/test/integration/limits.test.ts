import {
  conversionListResponseSchema,
  MAX_CONVERSION_TARGETS,
  productListResponseSchema,
  transactionListResponseSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestApp,
  envelopeOf,
  errorOf,
  type Session,
  type TestApp,
} from "../helpers";
import { importCsv } from "./import-helpers";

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

const get = (path: string) => t.request("GET", path, { as: editor });
const post = (path: string, body: unknown) =>
  t.request("POST", path, { as: editor, body });

describe("paging", () => {
  // One import gives every row the same "added" time, so only the tie-break keeps pages apart.
  it("returns every row of an import exactly once across pages, for every sort", async () => {
    await importCsv(
      t,
      editor,
      "buy",
      `Date,Where,Product name,Qty,Price/Item\n${Array.from(
        { length: 45 },
        (_, i) => `11/7/2026,Shop,Fox ${i % 5},1,${i % 3}`,
      ).join("\n")}`,
    );
    for (const sort of [
      "createdAt:desc",
      "occurredOn:asc",
      "product:desc",
      "quantity:asc",
      "unitPrice:desc",
      "total:asc",
      "counterparty:desc",
    ]) {
      const ids = new Set<string>();
      for (const page of [1, 2, 3, 4]) {
        const { data, meta } = await envelopeOf(
          await get(`/api/transactions?sort=${sort}&pageSize=20&page=${page}`),
          transactionListResponseSchema,
        );
        expect(data).toHaveLength([20, 20, 5, 0][page - 1] ?? 0);
        expect(meta?.total).toBe(45);
        for (const row of data) ids.add(row.id);
      }
      expect(ids.size, sort).toBe(45);
    }
  });

  it.each([
    "page=0",
    "page=1.5",
    "page=x",
    "pageSize=0",
    "pageSize=201",
    "sort=nope:asc",
    "sort=createdAt:up",
  ])("refuses %s on every list", async (query) => {
    for (const list of ["transactions", "conversions", "products", "inventory"])
      expect((await get(`/api/${list}?${query}`)).status, list).toBe(400);
  });
});

describe("search text", () => {
  it("matches %, _ and \\ literally", async () => {
    for (const name of ["100% Fox", "Fox_Trot", "Fox\\Hound", "Plain Fox"])
      expect((await post("/api/products", { name })).status).toBe(201);
    for (const [q, found] of [
      ["%", ["100% Fox"]],
      ["_", ["Fox_Trot"]],
      ["\\", ["Fox\\Hound"]],
    ] as const) {
      const { data } = await envelopeOf(
        await get(`/api/products?q=${encodeURIComponent(q)}`),
        productListResponseSchema,
      );
      expect(data.map((p) => p.name)).toEqual(found);
    }
  });
});

describe("conversion targets", () => {
  const conversion = (count: number) => ({
    fromProduct: { name: "Box" },
    fromQty: 1,
    targets: Array.from({ length: count }, (_, i) => ({
      product: { name: `Pack ${i}` },
      toQty: 1,
    })),
  });

  it("saves the most targets allowed, in order, and refuses one more", async () => {
    const saved = await post(
      "/api/conversions",
      conversion(MAX_CONVERSION_TARGETS),
    );
    expect(saved.status).toBe(201);
    const tooMany = await post(
      "/api/conversions",
      conversion(MAX_CONVERSION_TARGETS + 1),
    );
    expect(tooMany.status).toBe(400);
    expect((await errorOf(tooMany)).error.message).toBe(
      "At most 20 target products are allowed.",
    );
    const { data } = await envelopeOf(
      await get("/api/conversions"),
      conversionListResponseSchema,
    );
    expect(data).toHaveLength(1);
    expect(data[0]?.lines.map((l) => l.product.name)).toEqual(
      Array.from({ length: MAX_CONVERSION_TARGETS }, (_, i) => `Pack ${i}`),
    );
  });
});
