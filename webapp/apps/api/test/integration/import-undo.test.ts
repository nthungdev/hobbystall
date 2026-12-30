import {
  commitImportResponseSchema,
  createTransactionResponseSchema,
  importPreviewSchema,
  productLinkPreviewSchema,
  type RevertImportPreviewResponse,
  revertImportPreviewResponseSchema,
  revertImportResponseSchema,
} from "@hobbystall/shared";
import { eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  BUY_HEADERS,
  buyRows,
  CONV_HEADERS,
  toCsv,
} from "../../../../packages/shared/test/fixtures/inventory-grid";
import {
  auditLog,
  conversions,
  products,
  transactions,
} from "../../src/db/schema";
import { commitImport } from "../../src/services/imports";
import { createTestApp, type Session, type TestApp } from "../helpers";
import { dataOf, importCsv, uploadCsv } from "./import-helpers";

let t: TestApp;
let editor: Session;
let admin: Session;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.reset();
  editor = await t.loginAs("editor");
  admin = await t.loginAs("admin");
});

const buyCsv = (...names: string[]) =>
  toCsv([
    BUY_HEADERS,
    ...names.map((name) => [
      "9/1/2026",
      "Shop",
      name,
      "",
      2,
      5,
      "",
      "",
      "",
      "",
    ]),
  ]);
const listCsv = (...names: string[]) =>
  toCsv([["Category", "Product"], ...names.map((name) => ["", name])]);

async function send(method: string, path: string, body?: unknown) {
  const res = await t.request(method, path, { as: admin, body });
  if (!res.ok) throw new Error(method + " " + path + " " + (await res.text()));
  return res;
}
const productNamed = async (name: string) => {
  const rows = await t.db
    .select()
    .from(products)
    .where(eq(products.name, name));
  expect(rows).toHaveLength(1);
  return rows[0]!;
};
const archivedNames = async () =>
  (
    await t.db
      .select({ name: products.name })
      .from(products)
      .where(isNotNull(products.archivedAt))
  )
    .map((row) => row.name)
    .sort();
const previewUndo = async (id: string): Promise<RevertImportPreviewResponse> =>
  dataOf(
    await send("GET", `/api/imports/${id}/revert-preview`),
    revertImportPreviewResponseSchema,
  );
const undo = async (id: string) =>
  dataOf(
    await send("POST", `/api/imports/${id}/revert`),
    revertImportResponseSchema,
  );
const sell = async (productId: string) =>
  (
    await dataOf(
      await send("POST", "/api/transactions", {
        type: "SELL",
        date: "2026-09-02",
        product: { id: productId },
        quantity: 1,
        unitPrice: 9,
      }),
      createTransactionResponseSchema,
    )
  ).transaction;

describe("undo import and the catalog", () => {
  it("archives only products that nothing but the undone import uses", async () => {
    await t.db.insert(products).values({ name: "Oldmon 001" });
    const undone = await importCsv(
      t,
      editor,
      "buy",
      buyCsv(
        "Oldmon 001",
        "Onlymon 002",
        "Onlymon 002",
        "Sharedmon 003",
        "Soldmon 004",
        "Voidmon 005",
        "Editmon 006",
        "Linkmon 007",
        "Listmon 008",
        "Convmon 009",
        "Boxmon 010",
        "Amendmon 011",
        "Flagmon 012",
        "Gonemon 013",
      ),
    );
    const other = await importCsv(
      t,
      editor,
      "buy",
      buyCsv("Sharedmon 003", "Othermon 020").replaceAll(
        "9/1/2026",
        "9/3/2026",
      ),
    );
    await importCsv(t, editor, "product_list", listCsv("LISTMON  008"));

    await sell((await productNamed("Soldmon 004")).id);
    const voided = await sell((await productNamed("Voidmon 005")).id);
    await send("POST", `/api/transactions/${voided.id}/void`, {});
    await send(
      "PATCH",
      `/api/products/${(await productNamed("Editmon 006")).id}`,
      {
        category: "Edited",
      },
    );
    const linkmon = await productNamed("Linkmon 007");
    const link = await dataOf(
      await send(
        "POST",
        `/api/products/${linkmon.id}/pokewallet-link/preview`,
        {
          cardId: "pk-meowth-062",
        },
      ),
      productLinkPreviewSchema,
    );
    await send("POST", `/api/products/${linkmon.id}/pokewallet-link/confirm`, {
      cardId: "pk-meowth-062",
      impactHash: link.impactHash,
    });
    await send("POST", "/api/conversions", {
      date: "2026-09-04",
      fromProduct: { id: (await productNamed("Boxmon 010")).id },
      fromQty: 1,
      targets: [
        { product: { id: (await productNamed("Convmon 009")).id }, toQty: 1 },
      ],
    });
    const amendmon = await productNamed("Amendmon 011");
    const [imported] = await t.db
      .select()
      .from(transactions)
      .where(eq(transactions.productId, amendmon.id));
    await send("POST", `/api/transactions/${imported!.id}/amend`, {
      type: "BUY",
      date: "2026-09-01",
      product: { id: amendmon.id },
      quantity: 3,
      unitPrice: 5,
    });
    await send(
      "PATCH",
      `/api/products/${(await productNamed("Flagmon 012")).id}/attention`,
      { needsAttention: true },
    );

    const before = new Map(
      (await t.db.select().from(products)).map((row) => [row.id, row]),
    );
    const preview = await previewUndo(undone);
    expect(preview).toEqual({
      rows: 14,
      productsArchived: 2,
      productsKept: 10,
    });
    expect(await archivedNames()).toEqual([]);

    const result = await undo(undone);
    expect(result).toMatchObject({ deleted: 14, productsArchived: 2 });
    expect(await archivedNames()).toEqual(["Gonemon 013", "Onlymon 002"]);

    const after = await t.db.select().from(products);
    expect(after).toHaveLength(before.size);
    for (const row of after)
      if (row.archivedAt === null) expect(row).toEqual(before.get(row.id));
      else expect(row.archivedAt.toISOString()).toBe(result.batch.revertedAt);
    const left = await t.db
      .select({
        name: products.name,
        batch: transactions.importBatchId,
        voided: transactions.voidedAt,
      })
      .from(transactions)
      .innerJoin(products, eq(products.id, transactions.productId));
    expect(
      left
        .map((row) => [row.name, row.batch === other, row.voided !== null])
        .sort(),
    ).toEqual([
      ["Amendmon 011", false, false],
      ["Othermon 020", true, false],
      ["Sharedmon 003", true, false],
      ["Soldmon 004", false, false],
      ["Voidmon 005", false, true],
    ]);
    expect(await t.db.select().from(conversions)).toHaveLength(1);
    const [audit] = await t.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.action, "import.revert"));
    expect(audit?.after).toMatchObject({
      transactions: 14,
      productsArchived: 2,
    });
  });

  it("archives a shared product once the last import using it is undone by the import that created it", async () => {
    const first = await importCsv(t, editor, "buy", buyCsv("Sharedmon 003"));
    const second = await importCsv(
      t,
      editor,
      "sell",
      buyCsv("Sharedmon 003", "Latemon 004"),
    );
    // The second import only used Sharedmon, so undoing it archives its own product alone.
    expect(await undo(second)).toMatchObject({
      deleted: 2,
      productsArchived: 1,
    });
    expect(await archivedNames()).toEqual(["Latemon 004"]);
    expect(await previewUndo(first)).toEqual({
      rows: 1,
      productsArchived: 1,
      productsKept: 0,
    });
    await undo(first);
    expect(await archivedNames()).toEqual(["Latemon 004", "Sharedmon 003"]);
  });

  it("undoes a catalog list without ledger rows, and conversions with both products", async () => {
    const list = await importCsv(
      t,
      editor,
      "sealed_list",
      listCsv("Booster Box", "Booster Pack"),
    );
    await importCsv(t, editor, "buy", buyCsv("Booster Box"));
    expect(await previewUndo(list)).toEqual({
      rows: 0,
      productsArchived: 1,
      productsKept: 1,
    });
    await undo(list);
    expect(await archivedNames()).toEqual(["Booster Pack"]);

    const converted = await importCsv(
      t,
      editor,
      "conversions",
      toCsv([
        CONV_HEADERS,
        ["2026-09-01", "Booster Box", 1, "Loose Pack", 36, "$90.00", 2.5, ""],
      ]),
    );
    expect(await undo(converted)).toMatchObject({
      deleted: 1,
      productsArchived: 1,
    });
    expect(await archivedNames()).toEqual(["Booster Pack", "Loose Pack"]);
  });

  it("creates fresh products when the same file is imported again after an undo", async () => {
    await undo(await importCsv(t, editor, "buy", buyCsv("Onlymon 002")));
    const preview = await dataOf(
      await uploadCsv(t, editor, "buy", buyCsv("Onlymon 002")),
      importPreviewSchema,
    );
    expect(preview).toMatchObject({ newProducts: 1, duplicateCount: 0 });
    expect(
      await dataOf(
        await send("POST", `/api/imports/${preview.id}/commit`, {}),
        commitImportResponseSchema,
      ),
    ).toMatchObject({ inserted: 1 });
    const rows = await t.db.select().from(products);
    expect(rows.map((row) => row.archivedAt === null).sort()).toEqual([
      false,
      true,
    ]);
  });

  it("keeps every product when the audit log no longer says what the import created", async () => {
    const id = await importCsv(t, editor, "buy", buyCsv("Onlymon 002"));
    await t.db.delete(auditLog);
    expect(await undo(id)).toMatchObject({ deleted: 1, productsArchived: 0 });
    expect(await archivedNames()).toEqual([]);
  });

  it("waits for a sale being saved on an imported product, then keeps that product", async () => {
    const id = await importCsv(t, editor, "buy", buyCsv("Racemon 001"));
    const racemon = await productNamed("Racemon 001");
    let undoing: Promise<unknown> = Promise.resolve();
    await t.db.transaction(async (tx) => {
      await tx.insert(transactions).values({
        type: "sell",
        occurredOn: "2026-09-02",
        productId: racemon.id,
        quantity: 1,
        unitPrice: 9,
        total: 9,
      });
      undoing = undo(id);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(await undoing).toMatchObject({ deleted: 1, productsArchived: 0 });
  });

  it("keeps a product that another import has looked up but not saved yet", async () => {
    const id = await importCsv(t, editor, "buy", buyCsv("Racemon 001"));
    const racemon = await productNamed("Racemon 001");
    const list = await dataOf(
      await uploadCsv(t, editor, "product_list", listCsv("Racemon 001")),
      importPreviewSchema,
    );
    let undoing: Promise<unknown> = Promise.resolve();
    await t.db.transaction(async (tx) => {
      const ctx = { userId: editor.user.id, ip: null, requestId: null };
      await commitImport(
        tx,
        list.id,
        { skipErrorRows: false, skipDuplicateRows: true },
        ctx,
        new Date(),
      );
      undoing = undo(id);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(await undoing).toMatchObject({ deleted: 1, productsArchived: 0 });
    expect((await productNamed("Racemon 001")).id).toBe(racemon.id);
    expect(await archivedNames()).toEqual([]);
  });

  it("saves a buy by name on a new product when an undo archives the old one first", async () => {
    await importCsv(t, editor, "buy", buyCsv("Racemon 001"));
    const old = await productNamed("Racemon 001");
    let buying: Promise<Response> | undefined;
    await t.db.transaction(async (tx) => {
      await tx
        .select()
        .from(products)
        .where(eq(products.id, old.id))
        .for("update");
      buying = send("POST", "/api/transactions", {
        type: "BUY",
        date: "2026-09-02",
        product: { name: "Racemon 001", variant: "Normal", kind: "card" },
        quantity: 1,
        unitPrice: 9,
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      await tx
        .update(products)
        .set({ archivedAt: new Date() })
        .where(eq(products.id, old.id));
    });
    const { transaction } = await dataOf(
      await buying!,
      createTransactionResponseSchema,
    );
    const rows = await t.db
      .select()
      .from(products)
      .where(eq(products.name, "Racemon 001"));
    expect(rows).toHaveLength(2);
    expect(
      rows.find((row) => row.id === transaction.product.id)?.archivedAt,
    ).toBeNull();
  });

  it("answers 409 and changes nothing when the undo loses a deadlock, then works when repeated", async () => {
    const id = await importCsv(t, editor, "buy", buyCsv("Amon 1", "Bmon 2"));
    const lock = (tx: Pick<typeof t.db, "select">, productId: string) =>
      tx
        .select({ id: products.id })
        .from(products)
        .where(eq(products.id, productId))
        .for("key share");
    // The undo locks products by id, so holding the second and then asking for the first closes the cycle.
    const [first, second] = await t.db
      .select({ id: products.id })
      .from(products)
      .orderBy(products.id);
    let undoing: Promise<Response> | undefined;
    await t.db.transaction(async (tx) => {
      await lock(tx, second!.id);
      undoing = t.request("POST", `/api/imports/${id}/revert`, { as: admin });
      await new Promise((resolve) => setTimeout(resolve, 200));
      await lock(tx, first!.id);
    });
    const response = await undoing!;
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: {
        code: "CONFLICT",
        message: expect.stringContaining("Try again"),
      },
    });
    expect(await t.db.select().from(transactions)).toHaveLength(2);
    expect(await archivedNames()).toEqual([]);
    expect(await undo(id)).toMatchObject({ deleted: 2, productsArchived: 2 });
  });

  it("previews only for admins and only committed imports", async () => {
    const id = await importCsv(t, editor, "buy", toCsv(buyRows()));
    const path = `/api/imports/${id}/revert-preview`;
    expect((await t.request("GET", path, { as: editor })).status).toBe(403);
    await undo(id);
    expect((await t.request("GET", path, { as: admin })).status).toBe(409);
    expect(
      (
        await t.request(
          "GET",
          "/api/imports/6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f6ff/revert-preview",
          { as: admin },
        )
      ).status,
    ).toBe(404);
  });
});
