import {
  createConversionResponseSchema,
  createTransactionResponseSchema,
} from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Tx } from "../../src/db/client";
import {
  conversionLines,
  conversions,
  products,
  transactions,
} from "../../src/db/schema";
import { revertImport } from "../../src/services/imports";
import {
  mergeProducts,
  previewProductMerge,
} from "../../src/services/product-merges";
import {
  createTestApp,
  dataOf,
  errorOf,
  type Session,
  type TestApp,
} from "../helpers";
import { importCsv } from "./import-helpers";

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

const ctx = () => ({ userId: admin.user.id, ip: null, requestId: null });
const send = (method: string, path: string, body: unknown, as = editor) =>
  t.request(method, path, { as, body });

const productRow = async (id: string) => {
  const [row] = await t.db.select().from(products).where(eq(products.id, id));
  return row!;
};

async function buy(name: string) {
  const res = await send("POST", "/api/transactions", {
    type: "BUY",
    product: { name },
    quantity: 5,
    unitPrice: 2,
  });
  return (await dataOf(res, createTransactionResponseSchema)).transaction;
}

/** Sends the request while `change` holds its locks, so the request always meets the change half-way. */
async function sendDuring(
  change: (tx: Tx) => Promise<unknown>,
  request: () => Promise<Response>,
): Promise<Response> {
  let pending: Promise<Response> | undefined;
  await t.db.transaction(async (tx) => {
    await change(tx);
    pending = request();
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  return pending!;
}

const merge = (sourceId: string, targetId: string) => async (tx: Tx) => {
  const { impactHash } = await previewProductMerge(tx, sourceId, targetId);
  await mergeProducts(tx, sourceId, targetId, impactHash, ctx());
};

/** Every write that adds a ledger row for a product named by id. `other` is an unrelated product with a row to edit. */
const WRITES: [
  name: string,
  write: (
    id: string,
    other: { id: string; product: { id: string } },
  ) => Promise<Response>,
][] = [
  [
    "a sale",
    (id) =>
      send("POST", "/api/transactions", {
        type: "SELL",
        product: { id },
        quantity: 1,
        unitPrice: 9,
      }),
  ],
  [
    "an edit that moves a row to it",
    (id, other) =>
      send("POST", `/api/transactions/${other.id}/amend`, {
        type: "BUY",
        product: { id },
        quantity: 1,
        unitPrice: 9,
      }),
  ],
  [
    "a conversion from it",
    (id, other) =>
      send("POST", "/api/conversions", {
        fromProduct: { id },
        fromQty: 1,
        targets: [
          { product: { id: other.product.id }, toQty: 1, costTransferred: 1 },
        ],
      }),
  ],
  [
    "a conversion into it",
    (id, other) =>
      send("POST", "/api/conversions", {
        fromProduct: { id: other.product.id },
        fromQty: 1,
        targets: [{ product: { id }, toQty: 1, costTransferred: 1 }],
      }),
  ],
];

async function ledgerRowsOf(id: string): Promise<number> {
  const found = await Promise.all([
    t.db.select().from(transactions).where(eq(transactions.productId, id)),
    t.db.select().from(conversions).where(eq(conversions.fromProductId, id)),
    t.db
      .select()
      .from(conversionLines)
      .where(eq(conversionLines.toProductId, id)),
  ]);
  return found.flat().length;
}

describe("a ledger row that names a product by id", () => {
  describe.each(WRITES)("%s", (_name, write) => {
    it("is refused when an import undo archives the product first", async () => {
      const other = await buy("Othermon 001");
      const batch = await importCsv(
        t,
        editor,
        "buy",
        "Date,Where,Product name,Qty,Price/Item\n11/7/2026,,Racemon 002,1,2",
      );
      const [racemon] = await t.db
        .select()
        .from(products)
        .where(eq(products.name, "Racemon 002"));
      const res = await sendDuring(
        (tx) => revertImport(tx, batch, ctx(), new Date()),
        () => write(racemon!.id, other),
      );
      expect(res.status).toBe(409);
      expect((await errorOf(res)).error).toEqual({
        code: "CONFLICT",
        message:
          "Racemon 002 is archived. Unarchive it in the catalog, then try again.",
        fields: { id: racemon!.id },
      });
      expect((await productRow(racemon!.id)).archivedAt).not.toBeNull();
      expect(await ledgerRowsOf(racemon!.id)).toBe(0);
    });

    it("is refused when the product is being merged away", async () => {
      const other = await buy("Othermon 001");
      const source = (await buy("Dupemon 002")).product.id;
      const target = (await buy("Keepmon 003")).product.id;
      const res = await sendDuring(merge(source, target), () =>
        write(source, other),
      );
      expect(res.status).toBe(404);
      expect(await ledgerRowsOf(source)).toBe(0);
    });
  });

  it("makes a merge that started later ask for a new preview", async () => {
    const source = (await buy("Dupemon 002")).product.id;
    const target = (await buy("Keepmon 003")).product.id;
    const { impactHash } = await previewProductMerge(t.db, source, target);
    let merging: Promise<Response> | undefined;
    await t.db.transaction(async (tx) => {
      await tx.insert(transactions).values({
        type: "buy",
        occurredOn: "2026-11-07",
        productId: source,
        quantity: 1,
        unitPrice: 1,
        total: 1,
      });
      merging = send(
        "POST",
        "/api/products/merge",
        { sourceProductId: source, targetProductId: target, impactHash },
        admin,
      );
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect((await merging!).status).toBe(409);
    expect((await productRow(source)).mergedIntoId).toBeNull();
  });

  it("still sells, edits and converts leftover stock of an archived product", async () => {
    const row = await buy("Oldmon 001");
    const { id } = row.product;
    await send("PATCH", `/api/products/${id}`, { archived: true });
    const other = await buy("Othermon 001");
    for (const [name, write] of WRITES)
      expect(
        (await write(id, name.includes("edit") ? row : other)).status,
        name,
      ).toBe(201);
  });

  it("converts between the same two products both ways at once", async () => {
    const a = (await buy("Amon 001")).product.id;
    const b = (await buy("Bmon 002")).product.id;
    const convert = (from: string, to: string) =>
      send("POST", "/api/conversions", {
        fromProduct: { id: from },
        fromQty: 1,
        targets: [{ product: { id: to }, toQty: 1, costTransferred: 1 }],
      });
    const responses = await Promise.all([
      convert(a, b),
      convert(b, a),
      convert(a, b),
      convert(b, a),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(201);
      await dataOf(res, createConversionResponseSchema);
    }
  });
});

it("does not mark a product as Not on PokeWallet while it is being merged away", async () => {
  const source = (await buy("Dupemon 002")).product.id;
  const target = (await buy("Keepmon 003")).product.id;
  const res = await sendDuring(merge(source, target), () =>
    send(
      "PATCH",
      `/api/products/${source}/exclusion`,
      { excluded: true },
      admin,
    ),
  );
  expect(res.status).toBe(404);
  expect((await productRow(source)).pokewalletExcludedAt).toBeNull();
});
