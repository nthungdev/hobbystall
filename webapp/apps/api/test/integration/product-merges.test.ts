import {
  conversionSchema,
  createConversionResponseSchema,
  createTransactionResponseSchema,
  inventoryListResponseSchema,
  productLinkPreviewSchema,
  productListResponseSchema,
  productMergeListResponseSchema,
  productMergePreviewSchema,
  productMergeSchema,
  productSchema,
  transactionSchema,
} from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { products, transactions } from "../../src/db/schema";
import {
  createTestApp,
  dataOf,
  errorOf,
  json,
  rawCard,
  type Session,
  type TestApp,
} from "../helpers";

let t: TestApp;
let admin: Session;
let editor: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  admin = await t.loginAs("admin");
  editor = await t.loginAs("editor");
});
afterAll(async () => {
  await t.close();
});

const request = (method: string, path: string, as: Session, body?: unknown) =>
  t.request(method, path, { as, body });

async function createProduct(name: string, variant = "Normal", as = editor) {
  return dataOf(
    await request("POST", "/api/products", as, {
      name,
      variant,
      category: "Original",
      setName: "Original Set",
      kind: "sealed",
      lowStockThreshold: 0,
    }),
    productSchema,
  );
}

describe("product merges", () => {
  it("moves voided transactions and both conversion directions, snapshots names, and undoes only those movements", async () => {
    const source = await createProduct("Legacy name");
    const target = await createProduct("Canonical name");
    await request("PATCH", `/api/products/${source.id}/attention`, editor, {
      needsAttention: true,
    });
    await request("PATCH", `/api/products/${source.id}`, editor, {
      lowStockThreshold: 8,
    });
    await request("PATCH", `/api/products/${target.id}`, editor, {
      lowStockThreshold: 3,
    });
    const transaction = await dataOf(
      await request("POST", "/api/transactions", editor, {
        type: "BUY",
        date: "2026-11-01",
        product: { id: source.id },
        quantity: 1,
        unitPrice: 5,
      }),
      createTransactionResponseSchema,
    );
    await request(
      "POST",
      `/api/transactions/${transaction.transaction.id}/void`,
      editor,
      { reason: "legacy correction" },
    );
    const inputResult = await dataOf(
      await request("POST", "/api/conversions", editor, {
        date: "2026-11-02",
        fromProduct: { id: source.id },
        fromQty: 1,
        targets: [{ product: { id: target.id }, toQty: 1, costTransferred: 0 }],
      }),
      createConversionResponseSchema,
    );
    const outputResult = await dataOf(
      await request("POST", "/api/conversions", editor, {
        date: "2026-11-03",
        fromProduct: { id: target.id },
        fromQty: 1,
        targets: [{ product: { id: source.id }, toQty: 1, costTransferred: 0 }],
      }),
      createConversionResponseSchema,
    );
    const input = inputResult.conversion;
    const output = outputResult.conversion;

    await t.db
      .update(transactions)
      .set({ productSetSnapshot: "Historical set" })
      .where(eq(transactions.id, transaction.transaction.id));
    const preview = await dataOf(
      await request("POST", "/api/products/merge/preview", admin, {
        sourceProductId: source.id,
        targetProductId: target.id,
      }),
      productMergePreviewSchema,
    );
    expect(preview).toMatchObject({
      transactionCount: 1,
      conversionInputCount: 1,
      conversionOutputCount: 1,
    });
    const merged = await dataOf(
      await request("POST", "/api/products/merge", admin, {
        sourceProductId: source.id,
        targetProductId: target.id,
        impactHash: preview.impactHash,
      }),
      productMergeSchema,
    );
    const tx = await dataOf(
      await request(
        "GET",
        `/api/transactions/${transaction.transaction.id}`,
        editor,
      ),
      transactionSchema,
    );
    expect(tx).toMatchObject({
      product: { id: target.id },
      originalProductName: "Legacy name",
      originalProductSetName: "Historical set",
      voidedAt: expect.any(String),
    });
    const product = await dataOf(
      await request("GET", "/api/products?includeArchived=true", admin),
      productListResponseSchema,
    );
    expect(product.find((p) => p.id === target.id)).toMatchObject({
      category: "Original",
      kind: "sealed",
      needsAttention: true,
      lowStockThreshold: 8,
    });
    expect(product.find((p) => p.id === source.id)?.mergedIntoId).toBe(
      target.id,
    );
    const movedInput = await dataOf(
      await request("GET", `/api/conversions/${input.id}`, editor),
      conversionSchema,
    );
    const movedOutput = await dataOf(
      await request("GET", `/api/conversions/${output.id}`, editor),
      conversionSchema,
    );
    expect(movedInput.originalFromProductName).toBe("Legacy name");
    expect(movedInput.originalFromProductSetName).toBe("Original Set");
    expect(movedOutput.lines[0]?.originalProductName).toBe("Legacy name");
    expect(movedOutput.lines[0]?.originalProductSetName).toBe("Original Set");
    const csv = await request(
      "GET",
      `/api/exports/transactions.csv?productId=${target.id}&includeVoided=true`,
      editor,
    );
    expect(await csv.text()).toContain("Legacy name");
    const undo = await request(
      "POST",
      `/api/products/merges/${merged.id}/undo`,
      admin,
    );
    expect(undo.status).toBe(200);
    const restored = await dataOf(
      await request(
        "GET",
        `/api/transactions/${transaction.transaction.id}`,
        editor,
      ),
      transactionSchema,
    );
    expect(restored).toMatchObject({
      product: { id: source.id },
      originalProductName: null,
    });
    expect(
      (
        await dataOf(
          await request("GET", `/api/conversions/${input.id}`, editor),
          conversionSchema,
        )
      ).fromProduct.id,
    ).toBe(source.id);
    expect(
      (
        await dataOf(
          await request("GET", `/api/conversions/${output.id}`, editor),
          conversionSchema,
        )
      ).lines[0]?.product.id,
    ).toBe(source.id);
  });

  it("preserves aggregated inventory, original ledger attribution, and undo across each merge group", async () => {
    const source = await createProduct("Legacy stock");
    const middle = await createProduct("Canonical stock");
    const target = await createProduct("Final stock");
    const buy = async (id: string, quantity: number, unitPrice: number) =>
      dataOf(
        await request("POST", "/api/transactions", editor, {
          type: "BUY",
          date: "2026-11-05",
          product: { id },
          quantity,
          unitPrice,
        }),
        createTransactionResponseSchema,
      );
    const sourceBuy = await buy(source.id, 2, 3);
    await buy(middle.id, 1, 4);
    await buy(target.id, 3, 5);

    const inventory = async () =>
      dataOf(
        await request("GET", "/api/inventory?stock=all&pageSize=200", editor),
        inventoryListResponseSchema,
      );
    const before = await inventory();
    const totalBefore = before.reduce((sum, row) => sum + row.inStock, 0);
    expect(totalBefore).toBe(6);

    const previewOne = await dataOf(
      await request("POST", "/api/products/merge/preview", admin, {
        sourceProductId: source.id,
        targetProductId: middle.id,
      }),
      productMergePreviewSchema,
    );
    const mergeOne = await dataOf(
      await request("POST", "/api/products/merge", admin, {
        sourceProductId: source.id,
        targetProductId: middle.id,
        impactHash: previewOne.impactHash,
      }),
      productMergeSchema,
    );
    const afterOne = await inventory();
    expect(afterOne.find((row) => row.productId === middle.id)?.inStock).toBe(
      3,
    );
    expect(afterOne.find((row) => row.productId === target.id)?.inStock).toBe(
      3,
    );
    expect(afterOne.reduce((sum, row) => sum + row.inStock, 0)).toBe(
      totalBefore,
    );
    const attributed = await dataOf(
      await request(
        "GET",
        `/api/transactions/${sourceBuy.transaction.id}`,
        editor,
      ),
      transactionSchema,
    );
    expect(attributed).toMatchObject({
      product: { id: middle.id },
      originalProductName: source.name,
      originalProductSetName: "Original Set",
    });

    const previewTwo = await dataOf(
      await request("POST", "/api/products/merge/preview", admin, {
        sourceProductId: middle.id,
        targetProductId: target.id,
      }),
      productMergePreviewSchema,
    );
    const mergeTwo = await dataOf(
      await request("POST", "/api/products/merge", admin, {
        sourceProductId: middle.id,
        targetProductId: target.id,
        impactHash: previewTwo.impactHash,
      }),
      productMergeSchema,
    );
    const afterTwo = await inventory();
    expect(afterTwo.find((row) => row.productId === target.id)?.inStock).toBe(
      6,
    );
    expect(afterTwo.reduce((sum, row) => sum + row.inStock, 0)).toBe(
      totalBefore,
    );

    expect(
      (await request("POST", `/api/products/merges/${mergeTwo.id}/undo`, admin))
        .status,
    ).toBe(200);
    expect(
      (await request("POST", `/api/products/merges/${mergeOne.id}/undo`, admin))
        .status,
    ).toBe(200);
    const afterUndo = await inventory();
    expect(
      afterUndo.map(({ productId, inStock }) => [productId, inStock]).sort(),
    ).toEqual(
      before.map(({ productId, inStock }) => [productId, inStock]).sort(),
    );
    const restored = await dataOf(
      await request(
        "GET",
        `/api/transactions/${sourceBuy.transaction.id}`,
        editor,
      ),
      transactionSchema,
    );
    expect(restored).toMatchObject({
      product: { id: source.id },
      originalProductName: null,
      originalProductSetName: null,
    });
  });

  it("rejects incompatible variants and stale previews, and keeps exact PokeWallet ID and variant links eligible", async () => {
    const source = await createProduct("Old holo", "Holofoil");
    const target = await createProduct("New holo", "Holofoil");
    const incompatible = await createProduct("New reverse", "Reverse Holo");
    expect(
      (
        await request("POST", "/api/products/merge/preview", admin, {
          sourceProductId: source.id,
          targetProductId: incompatible.id,
        })
      ).status,
    ).toBe(409);
    const preview = await dataOf(
      await request("POST", "/api/products/merge/preview", admin, {
        sourceProductId: source.id,
        targetProductId: target.id,
      }),
      productMergePreviewSchema,
    );
    await request("PATCH", `/api/products/${target.id}`, editor, {
      lowStockThreshold: 4,
    });
    expect(
      (
        await request("POST", "/api/products/merge", admin, {
          sourceProductId: source.id,
          targetProductId: target.id,
          impactHash: preview.impactHash,
        })
      ).status,
    ).toBe(409);

    const old = await createProduct("Meowth ex 062/088", "Holofoil");
    await request("PATCH", `/api/products/${old.id}`, editor, {
      pokewalletCardId: "pk-meowth-062",
    });
    const linked = await createProduct("Name to link", "Holofoil");
    const oldTransaction = await dataOf(
      await request("POST", "/api/transactions", editor, {
        type: "BUY",
        product: { id: old.id },
        quantity: 1,
        unitPrice: 1,
      }),
      createTransactionResponseSchema,
    );
    const targetTransaction = await dataOf(
      await request("POST", "/api/transactions", editor, {
        type: "BUY",
        product: { id: linked.id },
        quantity: 1,
        unitPrice: 1,
      }),
      createTransactionResponseSchema,
    );
    const linkPreview = await dataOf(
      await request(
        "POST",
        `/api/products/${linked.id}/pokewallet-link/preview`,
        editor,
        { cardId: "pk-meowth-062" },
      ),
      productLinkPreviewSchema,
    );
    expect(linkPreview.collisionProductIds).toEqual([]);
    const link = await request(
      "POST",
      `/api/products/${linked.id}/pokewallet-link/confirm`,
      editor,
      { cardId: "pk-meowth-062", impactHash: linkPreview.impactHash },
    );
    expect(link.status).toBe(200);
    const [oldRow] = await t.db
      .select()
      .from(products)
      .where(eq(products.id, old.id));
    expect(oldRow?.mergedIntoId).toBe(linked.id);
    expect(
      (
        await dataOf(
          await request(
            "GET",
            `/api/transactions/${oldTransaction.transaction.id}`,
            editor,
          ),
          transactionSchema,
        )
      ).originalProductName,
    ).toBe("Meowth ex 062/088 (Holofoil)");
    expect(
      (
        await dataOf(
          await request(
            "GET",
            `/api/transactions/${targetTransaction.transaction.id}`,
            editor,
          ),
          transactionSchema,
        )
      ).originalProductName,
    ).toBe("Name to link (Holofoil)");
    const [canonicalMerge] = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    expect(canonicalMerge).toMatchObject({
      sourceProductId: old.id,
      targetProductId: linked.id,
    });
    expect(
      (
        await request(
          "POST",
          `/api/products/merges/${canonicalMerge!.id}/undo`,
          admin,
        )
      ).status,
    ).toBe(200);
    expect(
      await dataOf(
        await request(
          "GET",
          `/api/transactions/${targetTransaction.transaction.id}`,
          editor,
        ),
        transactionSchema,
      ),
    ).toMatchObject({
      product: { id: linked.id, name: linked.name },
      originalProductName: null,
      originalProductSetName: null,
    });
    const redo = await dataOf(
      await request(
        "POST",
        `/api/products/${linked.id}/pokewallet-link/preview`,
        editor,
        { cardId: "pk-meowth-062" },
      ),
      productLinkPreviewSchema,
    );
    expect(
      (
        await request(
          "POST",
          `/api/products/${linked.id}/pokewallet-link/confirm`,
          editor,
          { cardId: "pk-meowth-062", impactHash: redo.impactHash },
        )
      ).status,
    ).toBe(200);
    expect(t.pokewallet.count(/^\/cards\//)).toBe(1);
    expect(
      (
        await request(
          "POST",
          `/api/products/${linked.id}/pokewallet-link/preview`,
          editor,
          { cardId: "pk-meowth-062" },
        )
      ).status,
    ).toBe(200);

    const reverse = await createProduct(
      "Same card other variant",
      "Reverse Holo",
    );
    await request("PATCH", `/api/products/${reverse.id}`, editor, {
      pokewalletCardId: "pk-meowth-062",
    });
    const nextTarget = await createProduct("Another linked label", "Holofoil");
    const variantPreview = await dataOf(
      await request(
        "POST",
        `/api/products/${nextTarget.id}/pokewallet-link/preview`,
        editor,
        { cardId: "pk-meowth-062" },
      ),
      productLinkPreviewSchema,
    );
    expect(variantPreview.collisionProductIds).not.toContain(reverse.id);
    expect(
      (
        await request(
          "POST",
          `/api/products/${nextTarget.id}/pokewallet-link/confirm`,
          editor,
          { cardId: "pk-meowth-062", impactHash: variantPreview.impactHash },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await dataOf(
          await request("GET", `/api/products/${reverse.id}`, editor),
          productSchema,
        )
      ).pokewalletCardId,
    ).toBe("pk-meowth-062");

    const duplicateOne = await createProduct(
      "Meowth local duplicate one",
      "Holofoil",
    );
    const duplicateTwo = await createProduct(
      "Meowth local duplicate two",
      "Holofoil",
    );
    await request("PATCH", `/api/products/${duplicateOne.id}`, editor, {
      pokewalletCardId: "pk-meowth-062",
    });
    await request("PATCH", `/api/products/${duplicateTwo.id}`, editor, {
      pokewalletCardId: "pk-meowth-062",
    });
    await request("POST", "/api/transactions", editor, {
      type: "BUY",
      product: { id: duplicateOne.id },
      quantity: 1,
      unitPrice: 1,
    });
    await request("POST", "/api/transactions", editor, {
      type: "BUY",
      product: { id: duplicateTwo.id },
      quantity: 1,
      unitPrice: 1,
    });
    const allDuplicates = await dataOf(
      await request(
        "POST",
        `/api/products/${nextTarget.id}/pokewallet-link/preview`,
        editor,
        { cardId: "pk-meowth-062" },
      ),
      productLinkPreviewSchema,
    );
    expect(
      allDuplicates.mergeProducts.map((row) => row.productId).sort(),
    ).toEqual([duplicateOne.id, duplicateTwo.id].sort());
    expect(allDuplicates.transactionCount).toBe(4);
    expect(
      (
        await request(
          "POST",
          `/api/products/${nextTarget.id}/pokewallet-link/confirm`,
          editor,
          { cardId: "pk-meowth-062", impactHash: allDuplicates.impactHash },
        )
      ).status,
    ).toBe(200);

    const nameCollision = await createProduct("Pikachu 001/165", "Holofoil");
    const anotherLink = await createProduct("Pikachu old label", "Holofoil");
    t.pokewallet.on(/^\/cards\/pk-pikachu-001$/, () =>
      json(
        rawCard("pk-pikachu-001", {
          card_info: {
            name: "Pikachu",
            set_name: "Base Set",
            set_code: "BS",
            set_id: "1",
            card_number: "001/165",
            rarity: "Rare",
            card_type: "Pokemon",
            variants: ["Holofoil"],
          },
        }),
      ),
    );
    const collisionPreview = await dataOf(
      await request(
        "POST",
        `/api/products/${anotherLink.id}/pokewallet-link/preview`,
        editor,
        { cardId: "pk-pikachu-001" },
      ),
      productLinkPreviewSchema,
    );
    expect(collisionPreview.collisionProductIds).toContain(nameCollision.id);
    expect(
      (
        await request(
          "POST",
          `/api/products/${anotherLink.id}/pokewallet-link/confirm`,
          editor,
          { cardId: "pk-pikachu-001", impactHash: collisionPreview.impactHash },
        )
      ).status,
    ).toBe(409);
  });

  it("undoes a standalone link and restores only the snapshots captured by that link", async () => {
    const target = await createProduct("Standalone legacy product", "Holofoil");
    const other = await createProduct("Another conversion product");
    const buy = async () =>
      dataOf(
        await request("POST", "/api/transactions", editor, {
          type: "BUY",
          product: { id: target.id },
          quantity: 1,
          unitPrice: 1,
        }),
        createTransactionResponseSchema,
      );
    const original = await buy();
    const partial = await buy();
    await t.db
      .update(transactions)
      .set({ productSetSnapshot: "Previously captured set" })
      .where(eq(transactions.id, partial.transaction.id));
    const conversion = await dataOf(
      await request("POST", "/api/conversions", editor, {
        fromProduct: { id: target.id },
        fromQty: 1,
        targets: [{ product: { id: other.id }, toQty: 1 }],
      }),
      createConversionResponseSchema,
    );
    const readTransaction = async (id: string) =>
      dataOf(
        await request("GET", `/api/transactions/${id}`, editor),
        transactionSchema,
      );
    const readConversion = async () =>
      dataOf(
        await request(
          "GET",
          `/api/conversions/${conversion.conversion.id}`,
          editor,
        ),
        conversionSchema,
      );

    const body = { cardId: "pk-meowth-062" };
    const preview = await dataOf(
      await request(
        "POST",
        `/api/products/${target.id}/pokewallet-link/preview`,
        editor,
        body,
      ),
      productLinkPreviewSchema,
    );
    expect(
      (
        await request(
          "POST",
          `/api/products/${target.id}/pokewallet-link/confirm`,
          editor,
          { ...body, impactHash: preview.impactHash },
        )
      ).status,
    ).toBe(200);
    expect(await readTransaction(original.transaction.id)).toMatchObject({
      originalProductName: target.displayName,
      originalProductSetName: target.setName,
    });
    expect(await readTransaction(partial.transaction.id)).toMatchObject({
      originalProductName: target.displayName,
      originalProductSetName: "Previously captured set",
    });
    expect(await readConversion()).toMatchObject({
      originalFromProductName: target.displayName,
      originalFromProductSetName: target.setName,
    });
    const later = await buy();
    const [link] = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    expect(link).toMatchObject({
      sourceProductId: null,
      targetProductId: target.id,
    });
    expect(
      (await request("POST", `/api/products/merges/${link!.id}/undo`, editor))
        .status,
    ).toBe(403);
    expect(
      (await request("POST", `/api/products/merges/${link!.id}/undo`, admin))
        .status,
    ).toBe(200);
    expect(
      await dataOf(
        await request("GET", `/api/products/${target.id}`, editor),
        productSchema,
      ),
    ).toMatchObject({
      name: target.name,
      setName: target.setName,
      pokewalletCardId: null,
      archivedAt: null,
    });
    expect(await readTransaction(original.transaction.id)).toMatchObject({
      product: { id: target.id },
      originalProductName: null,
      originalProductSetName: null,
    });
    expect(await readTransaction(partial.transaction.id)).toMatchObject({
      originalProductName: null,
      originalProductSetName: "Previously captured set",
    });
    expect(await readTransaction(later.transaction.id)).toMatchObject({
      product: { id: target.id },
      originalProductName: null,
    });
    expect(await readConversion()).toMatchObject({
      originalFromProductName: null,
      originalFromProductSetName: null,
    });
  });

  it("requires admin merge and undo, rejects out-of-order undo, and leaves later ledger entries on the survivor", async () => {
    const a = await createProduct("A");
    const b = await createProduct("B");
    const c = await createProduct("C");
    const ab = await dataOf(
      await request("POST", "/api/products/merge/preview", admin, {
        sourceProductId: a.id,
        targetProductId: b.id,
      }),
      productMergePreviewSchema,
    );
    const mergeA = await request("POST", "/api/products/merge", admin, {
      sourceProductId: a.id,
      targetProductId: b.id,
      impactHash: ab.impactHash,
    });
    expect(mergeA.status).toBe(200);
    const later = await dataOf(
      await request("POST", "/api/transactions", editor, {
        type: "BUY",
        product: { id: b.id },
        quantity: 1,
        unitPrice: 2,
      }),
      createTransactionResponseSchema,
    );
    const bc = await dataOf(
      await request("POST", "/api/products/merge/preview", admin, {
        sourceProductId: b.id,
        targetProductId: c.id,
      }),
      productMergePreviewSchema,
    );
    const mergeB = await dataOf(
      await request("POST", "/api/products/merge", admin, {
        sourceProductId: b.id,
        targetProductId: c.id,
        impactHash: bc.impactHash,
      }),
      productMergeSchema,
    );
    const merges = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    const firstMergeId = merges[1]!.id;
    expect(
      (
        await request(
          "POST",
          `/api/products/merges/${firstMergeId}/undo`,
          admin,
        )
      ).status,
    ).toBe(409);
    expect(
      (await request("POST", `/api/products/merges/${mergeB.id}/undo`, admin))
        .status,
    ).toBe(200);
    expect(
      (
        await request(
          "POST",
          `/api/products/merges/${firstMergeId}/undo`,
          editor,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await request(
          "POST",
          `/api/products/merges/${firstMergeId}/undo`,
          admin,
        )
      ).status,
    ).toBe(200);
    const laterRow = await dataOf(
      await request("GET", `/api/transactions/${later.transaction.id}`, editor),
      transactionSchema,
    );
    expect(laterRow.product.id).toBe(b.id);
    const { error } = await errorOf(
      await request("POST", "/api/products/merge/preview", editor, {
        sourceProductId: a.id,
        targetProductId: b.id,
      }),
    );
    expect(error.code).toBe("FORBIDDEN");
    expect((await request("GET", "/api/products/merges", editor)).status).toBe(
      403,
    );
  });

  it("allows undo of independent merge history and restores link normalization without replacing captured null set snapshots", async () => {
    const left = await createProduct("Independent left");
    const right = await createProduct("Independent right");
    const leftPreview = await dataOf(
      await request("POST", "/api/products/merge/preview", admin, {
        sourceProductId: left.id,
        targetProductId: right.id,
      }),
      productMergePreviewSchema,
    );
    const leftMerge = await dataOf(
      await request("POST", "/api/products/merge", admin, {
        sourceProductId: left.id,
        targetProductId: right.id,
        impactHash: leftPreview.impactHash,
      }),
      productMergeSchema,
    );
    const one = await createProduct("Independent one");
    const two = await createProduct("Independent two");
    const independentPreview = await dataOf(
      await request("POST", "/api/products/merge/preview", admin, {
        sourceProductId: one.id,
        targetProductId: two.id,
      }),
      productMergePreviewSchema,
    );
    await request("POST", "/api/products/merge", admin, {
      sourceProductId: one.id,
      targetProductId: two.id,
      impactHash: independentPreview.impactHash,
    });
    expect(
      (
        await request(
          "POST",
          `/api/products/merges/${leftMerge.id}/undo`,
          admin,
        )
      ).status,
    ).toBe(200);

    const source = await createProduct("Legacy Meowth card", "Holofoil");
    await request("PATCH", `/api/products/${source.id}`, editor, {
      pokewalletCardId: "pk-meowth-062",
    });
    const target = await createProduct("Target before link", "Holofoil");
    const created = await dataOf(
      await request("POST", "/api/transactions", editor, {
        type: "BUY",
        product: { id: source.id },
        quantity: 1,
        unitPrice: 1,
      }),
      createTransactionResponseSchema,
    );
    await t.db
      .update(transactions)
      .set({
        productNameSnapshot: "Captured transaction name",
        productSetSnapshot: null,
      })
      .where(eq(transactions.id, created.transaction.id));
    const preview = await dataOf(
      await request(
        "POST",
        `/api/products/${target.id}/pokewallet-link/preview`,
        editor,
        { cardId: "pk-meowth-062" },
      ),
      productLinkPreviewSchema,
    );
    expect(
      (
        await request(
          "POST",
          `/api/products/${target.id}/pokewallet-link/confirm`,
          editor,
          { cardId: "pk-meowth-062", impactHash: preview.impactHash },
        )
      ).status,
    ).toBe(200);
    const merges = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    const linkMerge = merges[0]!;
    expect(
      (
        await dataOf(
          await request("GET", `/api/products/${target.id}`, editor),
          productSchema,
        )
      ).name,
    ).toBe("Meowth ex 062/088");
    await request("PATCH", `/api/products/${target.id}`, editor, {
      marketPrice: 99,
    });
    expect(
      (
        await request(
          "POST",
          `/api/products/merges/${linkMerge.id}/undo`,
          admin,
        )
      ).status,
    ).toBe(200);
    expect(
      await dataOf(
        await request("GET", `/api/products/${target.id}`, editor),
        productSchema,
      ),
    ).toMatchObject({
      name: "Target before link",
      pokewalletCardId: null,
      setName: "Original Set",
      marketPrice: 99,
    });
    const restored = await dataOf(
      await request(
        "GET",
        `/api/transactions/${created.transaction.id}`,
        editor,
      ),
      transactionSchema,
    );
    expect(restored).toMatchObject({
      product: { id: source.id },
      originalProductName: "Captured transaction name",
      originalProductSetName: null,
    });
  });
});
