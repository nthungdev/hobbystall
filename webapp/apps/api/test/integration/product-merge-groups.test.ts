import {
  conversionSchema,
  createConversionResponseSchema,
  createTransactionResponseSchema,
  inventoryListResponseSchema,
  type ProductMergeGroupFinal,
  productMergeGroupPreviewSchema,
  productMergeGroupResponseSchema,
  productMergeListResponseSchema,
  productSchema,
  transactionSchema,
} from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { products } from "../../src/db/schema";
import {
  createTestApp,
  dataOf,
  errorOf,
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

type ProductOptions = {
  variant?: string;
  kind?: "card" | "sealed";
  category?: string | null;
  setName?: string | null;
  pokewalletCardId?: string;
};

async function createProduct(name: string, options: ProductOptions = {}) {
  const product = await dataOf(
    await request("POST", "/api/products", editor, {
      name,
      variant: options.variant ?? "Normal",
      category: options.category === undefined ? "Original" : options.category,
      setName: options.setName === undefined ? "Original Set" : options.setName,
      kind: options.kind ?? "sealed",
      lowStockThreshold: 0,
    }),
    productSchema,
  );
  if (!options.pokewalletCardId) return product;
  return dataOf(
    await request("PATCH", `/api/products/${product.id}`, editor, {
      pokewalletCardId: options.pokewalletCardId,
    }),
    productSchema,
  );
}

async function buy(productId: string, quantity: number) {
  return dataOf(
    await request("POST", "/api/transactions", editor, {
      type: "BUY",
      date: "2026-11-05",
      product: { id: productId },
      quantity,
      unitPrice: 2,
    }),
    createTransactionResponseSchema,
  );
}

async function product(id: string) {
  const [row] = await t.db.select().from(products).where(eq(products.id, id));
  return row!;
}

async function preview(productIds: string[], final: ProductMergeGroupFinal) {
  return request("POST", "/api/products/merge-group/preview", admin, {
    productIds,
    final,
  });
}

async function merge(productIds: string[], final: ProductMergeGroupFinal) {
  const shown = await dataOf(
    await preview(productIds, final),
    productMergeGroupPreviewSchema,
  );
  const merged = await dataOf(
    await request("POST", "/api/products/merge-group", admin, {
      productIds,
      final,
      impactHash: shown.impactHash,
    }),
    productMergeGroupResponseSchema,
  );
  return { preview: shown, merged };
}

const inventory = async () =>
  dataOf(
    await request("GET", "/api/inventory?stock=all&pageSize=200", editor),
    inventoryListResponseSchema,
  );

describe("multi-product merges", () => {
  it("merges three products into the one with the most history, renames it by hand, and undoes the whole group", async () => {
    const one = await createProduct("Charizard Box", { category: null });
    const two = await createProduct("Charizard box (EN)", {
      setName: "Scarlet & Violet",
    });
    const three = await createProduct("Charizard Bx", { category: "Boxes" });
    const oneBuy = await buy(one.id, 1);
    const twoBuys = [
      await buy(two.id, 2),
      await buy(two.id, 1),
      await buy(two.id, 1),
    ];
    await buy(three.id, 4);
    const conversion = await dataOf(
      await request("POST", "/api/conversions", editor, {
        date: "2026-11-06",
        fromProduct: { id: three.id },
        fromQty: 1,
        targets: [{ product: { id: one.id }, toQty: 1, costTransferred: 0 }],
      }),
      createConversionResponseSchema,
    );
    const before = await inventory();
    const totalBefore = before.reduce((sum, row) => sum + row.inStock, 0);

    const { preview: shown, merged } = await merge([one.id, two.id, three.id], {
      source: "manual",
      name: "Charizard ex Premium Box",
      setName: "Obsidian Flames",
    });
    // two has 3 movements; one and three have 2 each.
    expect(shown.survivorProductId).toBe(two.id);
    expect(shown).toMatchObject({
      finalDisplayName: "Charizard ex Premium Box",
      finalSetName: "Obsidian Flames",
      warnings: [],
    });
    expect(shown.products.find((p) => p.productId === one.id)).toMatchObject({
      transactionCount: 1,
      conversionInputCount: 0,
      conversionOutputCount: 1,
    });
    expect(merged.product).toMatchObject({
      id: two.id,
      name: "Charizard ex Premium Box",
      setName: "Obsidian Flames",
      category: "Original",
      pokewalletCardId: null,
      pokewalletExcludedAt: expect.any(String),
    });
    expect((await product(one.id)).mergedIntoId).toBe(two.id);
    expect((await product(three.id)).mergedIntoId).toBe(two.id);

    const after = await inventory();
    expect(after.find((row) => row.productId === two.id)?.inStock).toBe(
      totalBefore,
    );
    expect(after.reduce((sum, row) => sum + row.inStock, 0)).toBe(totalBefore);
    expect(
      await dataOf(
        await request(
          "GET",
          `/api/transactions/${oneBuy.transaction.id}`,
          editor,
        ),
        transactionSchema,
      ),
    ).toMatchObject({
      product: { id: two.id },
      originalProductName: "Charizard Box",
      originalProductSetName: "Original Set",
    });
    // The survivor's own history keeps the label it was recorded under.
    expect(
      await dataOf(
        await request(
          "GET",
          `/api/transactions/${twoBuys[0]!.transaction.id}`,
          editor,
        ),
        transactionSchema,
      ),
    ).toMatchObject({
      product: { id: two.id },
      originalProductName: "Charizard box (EN)",
      originalProductSetName: "Scarlet & Violet",
    });
    const movedConversion = await dataOf(
      await request(
        "GET",
        `/api/conversions/${conversion.conversion.id}`,
        editor,
      ),
      conversionSchema,
    );
    expect(movedConversion.fromProduct.id).toBe(two.id);
    expect(movedConversion.lines[0]?.product.id).toBe(two.id);

    const history = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    const groupRows = history.filter((row) => row.groupId === merged.groupId);
    expect(groupRows).toHaveLength(2);
    // Undo from the oldest row of the group still reverses every row.
    const undo = await request(
      "POST",
      `/api/products/merges/${groupRows.at(-1)!.id}/undo`,
      admin,
    );
    expect(undo.status).toBe(200);
    const undone = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    expect(
      undone
        .filter((row) => row.groupId === merged.groupId)
        .every((row) => row.undoneAt),
    ).toBe(true);
    expect(await product(two.id)).toMatchObject({
      name: "Charizard box (EN)",
      setName: "Scarlet & Violet",
      category: "Original",
      pokewalletExcludedAt: null,
    });
    expect(await product(one.id)).toMatchObject({
      mergedIntoId: null,
      archivedAt: null,
      category: null,
    });
    expect(await product(three.id)).toMatchObject({
      mergedIntoId: null,
      archivedAt: null,
    });
    const restored = await inventory();
    expect(
      restored.map(({ productId, inStock }) => [productId, inStock]).sort(),
    ).toEqual(
      before.map(({ productId, inStock }) => [productId, inStock]).sort(),
    );
    expect(
      await dataOf(
        await request(
          "GET",
          `/api/transactions/${twoBuys[0]!.transaction.id}`,
          editor,
        ),
        transactionSchema,
      ),
    ).toMatchObject({
      product: { id: two.id },
      originalProductName: null,
      originalProductSetName: null,
    });
    expect(
      await dataOf(
        await request(
          "GET",
          `/api/transactions/${oneBuy.transaction.id}`,
          editor,
        ),
        transactionSchema,
      ),
    ).toMatchObject({ product: { id: one.id }, originalProductName: null });
  });

  it("restores every survivor field when undoing a four-product merge", async () => {
    const survivor = await createProduct("Umbreon Tin", {
      category: null,
      setName: "Evolving Skies",
    });
    await request("PATCH", `/api/products/${survivor.id}/attention`, editor, {
      needsAttention: false,
    });
    await request("PATCH", `/api/products/${survivor.id}`, editor, {
      lowStockThreshold: 2,
    });
    await buy(survivor.id, 5);
    const others = [
      await createProduct("Umbreon tin A", {
        category: "Tins",
        setName: "Set A",
      }),
      await createProduct("Umbreon tin B", {
        category: "Gift",
        setName: "Set B",
      }),
      await createProduct("Umbreon tin C", { category: null, setName: null }),
    ];
    await request("PATCH", `/api/products/${others[1]!.id}/attention`, editor, {
      needsAttention: true,
    });
    await request("PATCH", `/api/products/${others[2]!.id}`, editor, {
      lowStockThreshold: 9,
    });
    const before = await product(survivor.id);
    const { merged } = await merge(
      [others[0]!.id, survivor.id, others[1]!.id, others[2]!.id],
      { source: "manual", name: "Umbreon VMAX Tin", setName: "Promo" },
    );
    expect(merged.product).toMatchObject({
      id: survivor.id,
      name: "Umbreon VMAX Tin",
      setName: "Promo",
      category: "Tins",
      needsAttention: true,
      lowStockThreshold: 9,
    });
    const rows = (
      await dataOf(
        await request("GET", "/api/products/merges", admin),
        productMergeListResponseSchema,
      )
    ).filter((row) => row.groupId === merged.groupId);
    expect(rows).toHaveLength(3);
    expect(
      (await request("POST", `/api/products/merges/${rows[1]!.id}/undo`, admin))
        .status,
    ).toBe(200);
    const after = await product(survivor.id);
    for (const key of [
      "name",
      "setName",
      "category",
      "needsAttention",
      "lowStockThreshold",
      "pokewalletCardId",
      "pokewalletExcludedAt",
      "source",
      "cardNumber",
      "rarity",
      "marketPrice",
    ] as const) {
      expect(after[key], key).toEqual(before[key]);
    }
    for (const other of others)
      expect(await product(other.id)).toMatchObject({
        mergedIntoId: null,
        archivedAt: null,
      });
  });

  it("fills a missing survivor category from the other products and restores it on undo", async () => {
    const big = await createProduct("Pikachu Tin", { category: null });
    await buy(big.id, 3);
    const small = await createProduct("Pikachu tin 2", { category: "Tins" });
    const { merged } = await merge([small.id, big.id], {
      source: "manual",
      name: "Pikachu Tin",
      setName: null,
    });
    expect(merged.product).toMatchObject({
      id: big.id,
      category: "Tins",
      setName: null,
    });
    const [row] = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    expect(
      (await request("POST", `/api/products/merges/${row!.id}/undo`, admin))
        .status,
    ).toBe(200);
    expect(await product(big.id)).toMatchObject({
      category: null,
      setName: "Original Set",
    });
  });

  it("keeps the product already linked to the chosen card and copies the card details", async () => {
    const busy = await createProduct("Meowth 62", {
      variant: "Holofoil",
      kind: "card",
    });
    await buy(busy.id, 5);
    const linked = await createProduct("Meowth ex SV2a", {
      variant: "Holofoil",
      kind: "card",
      pokewalletCardId: "pk-meowth-062",
    });
    const { preview: shown, merged } = await merge([busy.id, linked.id], {
      source: "pokewallet",
      cardId: "pk-meowth-062",
    });
    expect(shown.survivorProductId).toBe(linked.id);
    expect(merged.product).toMatchObject({
      id: linked.id,
      name: "Meowth ex 062/088",
      displayName: "Meowth ex 062/088 (Holofoil)",
      setName: "Pokemon Card 151",
      cardNumber: "062/088",
      rarity: "Double Rare",
      pokewalletCardId: "pk-meowth-062",
      source: "pokewallet",
      marketPrice: 2.5,
    });
    expect(
      (await inventory()).find((row) => row.productId === linked.id)?.inStock,
    ).toBe(5);
  });

  it("warns when products link to different cards or when the manual path removes a link", async () => {
    const a = await createProduct("Card A", {
      kind: "card",
      pokewalletCardId: "pk-a",
    });
    const b = await createProduct("Card B", {
      kind: "card",
      pokewalletCardId: "pk-b",
    });
    const pokewallet = await dataOf(
      await preview([a.id, b.id], { source: "pokewallet", cardId: "pk-a" }),
      productMergeGroupPreviewSchema,
    );
    expect(pokewallet.warnings).toEqual([
      "The selected products are linked to 2 different PokeWallet cards. Only the final product's link is kept.",
    ]);
    const manual = await dataOf(
      await preview([a.id, b.id], {
        source: "manual",
        name: "Card AB",
        setName: null,
      }),
      productMergeGroupPreviewSchema,
    );
    expect(manual.warnings).toHaveLength(2);
    expect(manual.warnings[1]).toBe(
      "Card A will be marked Not on PokeWallet. Its PokeWallet link, card number, rarity and market price will be removed.",
    );
  });

  it("clears card details from a linked survivor on the manual path and restores them on undo", async () => {
    const linked = await createProduct("Meowth old", {
      variant: "Holofoil",
      kind: "card",
      pokewalletCardId: "pk-meowth-062",
    });
    await request("PATCH", `/api/products/${linked.id}`, editor, {
      cardNumber: "062/088",
      rarity: "Double Rare",
      marketPrice: 2.5,
    });
    await buy(linked.id, 2);
    const other = await createProduct("Meowth dup", {
      variant: "Holofoil",
      kind: "card",
    });
    const { merged } = await merge([other.id, linked.id], {
      source: "manual",
      name: "Meowth ex promo",
      setName: "Promo",
    });
    expect(merged.product).toMatchObject({
      id: linked.id,
      pokewalletCardId: null,
      cardNumber: null,
      rarity: null,
      marketPrice: null,
      pokewalletExcludedAt: expect.any(String),
    });
    const [row] = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    expect(
      (await request("POST", `/api/products/merges/${row!.id}/undo`, admin))
        .status,
    ).toBe(200);
    expect(await product(linked.id)).toMatchObject({
      name: "Meowth old",
      pokewalletCardId: "pk-meowth-062",
      cardNumber: "062/088",
      rarity: "Double Rare",
      pokewalletExcludedAt: null,
    });
    expect(Number((await product(linked.id)).marketPrice)).toBe(2.5);
  });

  it.each(["Normal", "Holofoil", "Reverse Holo"] as const)(
    "merges same-name products of different variants into %s and undoes it",
    async (variant) => {
      const name = "Testmon 001/100";
      const normal = await createProduct(name, { kind: "card" });
      const holo = await createProduct(name, {
        kind: "card",
        variant: "Holofoil",
      });
      const master = await createProduct(name, {
        kind: "card",
        variant: "Master Ball",
      });
      const normalBuys = [await buy(normal.id, 3), await buy(normal.id, 3)];
      const holoBuy = await buy(holo.id, 2);
      await buy(master.id, 1);
      await dataOf(
        await request("POST", "/api/conversions", editor, {
          date: "2026-11-06",
          fromProduct: { id: normal.id },
          fromQty: 1,
          targets: [{ product: { id: holo.id }, toQty: 1, costTransferred: 2 }],
        }),
        createConversionResponseSchema,
      );
      await request("PATCH", `/api/products/${normal.id}`, editor, {
        marketPrice: 4,
      });
      const before = await inventory();

      const { preview: shown, merged } = await merge(
        [normal.id, holo.id, master.id],
        { source: "manual", name, setName: null, variant },
      );
      const displayName = variant === "Normal" ? name : `${name} (${variant})`;
      expect(shown).toMatchObject({
        survivorProductId: normal.id,
        variant,
        finalDisplayName: displayName,
      });
      expect(shown.warnings).toEqual([
        expect.stringMatching(
          new RegExp(
            `combined as ${variant}, and average cost is recalculated`,
          ),
        ),
      ]);
      // The typed price was for Normal, so it only stays when Normal does.
      expect(merged.product).toMatchObject({
        id: normal.id,
        variant,
        displayName,
        marketPrice: variant === "Normal" ? 4 : null,
      });
      expect(merged.product.marketPriceAt === null).toBe(variant !== "Normal");
      for (const id of [holo.id, master.id])
        expect(await product(id)).toMatchObject({
          mergedIntoId: normal.id,
          archivedAt: expect.any(Date),
        });

      const after = await inventory();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ productId: normal.id, inStock: 9 });
      // History keeps the label each transaction was recorded under.
      expect(
        await dataOf(
          await request(
            "GET",
            `/api/transactions/${holoBuy.transaction.id}`,
            editor,
          ),
          transactionSchema,
        ),
      ).toMatchObject({
        product: { id: normal.id, variant },
        originalProductName: `${name} (Holofoil)`,
        quantity: 2,
        unitPrice: 2,
      });
      const kept = await dataOf(
        await request(
          "GET",
          `/api/transactions/${normalBuys[0]!.transaction.id}`,
          editor,
        ),
        transactionSchema,
      );
      expect(kept.originalProductName ?? kept.product.displayName).toBe(name);

      const [row] = await dataOf(
        await request("GET", "/api/products/merges", admin),
        productMergeListResponseSchema,
      );
      expect(
        (await request("POST", `/api/products/merges/${row!.id}/undo`, admin))
          .status,
      ).toBe(200);
      expect(await product(normal.id)).toMatchObject({
        variant: "Normal",
        displayName: name,
        marketPrice: 4,
        mergedIntoId: null,
      });
      expect(await product(holo.id)).toMatchObject({
        variant: "Holofoil",
        mergedIntoId: null,
        archivedAt: null,
      });
      expect(await product(master.id)).toMatchObject({
        variant: "Master Ball",
        mergedIntoId: null,
        archivedAt: null,
      });
      const byId = (rows: typeof before) =>
        [...rows].sort((a, b) => a.productId.localeCompare(b.productId));
      expect(byId(await inventory())).toEqual(byId(before));
      expect(
        await dataOf(
          await request(
            "GET",
            `/api/transactions/${holoBuy.transaction.id}`,
            editor,
          ),
          transactionSchema,
        ),
      ).toMatchObject({ product: { id: holo.id }, originalProductName: null });
    },
  );

  it("prices a card merge by the chosen variant, or leaves the price empty", async () => {
    for (const [variant, marketPrice] of [
      ["Holofoil", 2.5],
      ["Normal", null],
    ] as const) {
      await t.reset();
      admin = await t.loginAs("admin");
      editor = await t.loginAs("editor");
      const normal = await createProduct("Meowth a", { kind: "card" });
      const holo = await createProduct("Meowth a", {
        kind: "card",
        variant: "Holofoil",
      });
      const { merged } = await merge([normal.id, holo.id], {
        source: "pokewallet",
        cardId: "pk-meowth-062",
        variant,
      });
      expect(merged.product).toMatchObject({
        name: "Meowth ex 062/088",
        variant,
        setName: "Pokemon Card 151",
        pokewalletCardId: "pk-meowth-062",
        marketPrice,
      });
    }
  });

  it("checks the final name and card against the chosen variant, and rejects a changed variant at confirm", async () => {
    const normal = await createProduct("Testmon a", { kind: "card" });
    const holo = await createProduct("Testmon a", {
      kind: "card",
      variant: "Holofoil",
    });
    const productIds = [normal.id, holo.id];
    await createProduct("Testmon b", { kind: "card", variant: "Holofoil" });
    const taken = await preview(productIds, {
      source: "manual",
      name: "Testmon b",
      setName: null,
      variant: "Holofoil",
    });
    expect(taken.status).toBe(409);
    expect((await errorOf(taken)).error.message).toBe(
      "Testmon b (Holofoil) already uses this name. Add it to the merge or choose another name.",
    );
    expect(
      (
        await preview(productIds, {
          source: "manual",
          name: "Testmon b",
          setName: null,
          variant: "Normal",
        })
      ).status,
    ).toBe(200);

    await createProduct("Linked elsewhere", {
      kind: "card",
      variant: "Holofoil",
      pokewalletCardId: "pk-meowth-062",
    });
    expect(
      (
        await preview(productIds, {
          source: "pokewallet",
          cardId: "pk-meowth-062",
          variant: "Holofoil",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await preview(productIds, {
          source: "pokewallet",
          cardId: "pk-meowth-062",
          variant: "Normal",
        })
      ).status,
    ).toBe(200);

    const final = {
      source: "manual",
      name: "Testmon a",
      setName: null,
    } as const;
    const shown = await dataOf(
      await preview(productIds, { ...final, variant: "Normal" }),
      productMergeGroupPreviewSchema,
    );
    const changed = await request("POST", "/api/products/merge-group", admin, {
      productIds,
      final: { ...final, variant: "Holofoil" },
      impactHash: shown.impactHash,
    });
    expect(changed.status).toBe(409);
    expect(
      (await preview(productIds, { ...final, variant: "Foil" as "Normal" }))
        .status,
    ).toBe(400);
    // One product into another has no final variant to choose, so it still needs matching variants.
    expect(
      (
        await request("POST", "/api/products/merge/preview", admin, {
          sourceProductId: normal.id,
          targetProductId: holo.id,
        })
      ).status,
    ).toBe(409);
  });

  it("refuses a final variant that differs from the one the products share", async () => {
    const a = await createProduct("Testmon c", { variant: "Holofoil" });
    const b = await createProduct("Testmon d", { variant: "Holofoil" });
    const final = {
      source: "manual",
      name: "Testmon c",
      setName: null,
    } as const;
    const refused = await preview([a.id, b.id], {
      ...final,
      variant: "Normal",
    });
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).error.message).toBe(
      "The selected products are all Holofoil. A final variant can only be chosen when their variants differ.",
    );
    expect(
      (await preview([a.id, b.id], { ...final, variant: "Holofoil" })).status,
    ).toBe(200);
  });

  it("blocks mixed variants without a final variant, mixed types, names and cards used outside the selection, and archived products", async () => {
    const holo = await createProduct("Mew", { variant: "Holofoil" });
    const reverse = await createProduct("Mew alt", { variant: "Reverse Holo" });
    const variantError = await preview([holo.id, reverse.id], {
      source: "manual",
      name: "Mew",
      setName: null,
    });
    expect(variantError.status).toBe(409);
    expect((await errorOf(variantError)).error.message).toBe(
      "The selected products have different variants. Choose the final variant.",
    );

    const card = await createProduct("Mew card", { kind: "card" });
    const sealed = await createProduct("Mew sealed", { kind: "sealed" });
    const kindError = await preview([card.id, sealed.id], {
      source: "manual",
      name: "Mew",
      setName: null,
    });
    expect(kindError.status).toBe(409);
    expect((await errorOf(kindError)).error.message).toMatch(
      /Cards and sealed/,
    );

    const first = await createProduct("Eevee box");
    const second = await createProduct("Eevee bx");
    await createProduct("Eevee Premium Box");
    const nameError = await preview([first.id, second.id], {
      source: "manual",
      name: "eevee  premium box",
      setName: null,
    });
    expect(nameError.status).toBe(409);
    expect((await errorOf(nameError)).error.message).toBe(
      "Eevee Premium Box already uses this name. Add it to the merge or choose another name.",
    );
    // A selected product may already hold the final name.
    expect(
      (
        await preview([first.id, second.id], {
          source: "manual",
          name: "Eevee box",
          setName: null,
        })
      ).status,
    ).toBe(200);

    const outsider = await createProduct("Linked elsewhere", {
      pokewalletCardId: "pk-meowth-062",
    });
    const cardError = await preview([first.id, second.id], {
      source: "pokewallet",
      cardId: "pk-meowth-062",
    });
    expect(cardError.status).toBe(409);
    expect((await errorOf(cardError)).error.message).toBe(
      `${outsider.displayName} is already linked to this PokeWallet card. Add it to the merge.`,
    );

    await request("PATCH", `/api/products/${second.id}`, editor, {
      archived: true,
    });
    expect(
      (
        await preview([first.id, second.id], {
          source: "manual",
          name: "Eevee box",
          setName: null,
        })
      ).status,
    ).toBe(409);
  });

  it("validates the request, requires admin, and rejects stale previews", async () => {
    const a = await createProduct("Snorlax");
    const b = await createProduct("Snorlax 2");
    const final = { source: "manual", name: "Snorlax", setName: null } as const;
    expect((await preview([a.id], final)).status).toBe(400);
    expect((await preview([a.id, a.id], final)).status).toBe(400);
    expect(
      (
        await preview(
          Array.from({ length: 11 }, () => crypto.randomUUID()),
          final,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await request("POST", "/api/products/merge-group/preview", editor, {
          productIds: [a.id, b.id],
          final,
        })
      ).status,
    ).toBe(403);

    const shown = await dataOf(
      await preview([a.id, b.id], final),
      productMergeGroupPreviewSchema,
    );
    await buy(b.id, 1);
    const stale = await request("POST", "/api/products/merge-group", admin, {
      productIds: [a.id, b.id],
      final,
      impactHash: shown.impactHash,
    });
    expect(stale.status).toBe(409);
    expect((await product(b.id)).mergedIntoId).toBeNull();
  });

  it("blocks group undo while a later change depends on one of its products", async () => {
    const a = await createProduct("Gengar");
    const b = await createProduct("Gengar 2");
    const c = await createProduct("Gengar 3");
    const { merged } = await merge([a.id, b.id], {
      source: "manual",
      name: "Gengar",
      setName: null,
    });
    const later = await merge([merged.product.id, c.id], {
      source: "manual",
      name: "Gengar VMAX",
      setName: null,
    });
    const history = await dataOf(
      await request("GET", "/api/products/merges", admin),
      productMergeListResponseSchema,
    );
    const first = history.find((row) => row.groupId === merged.groupId)!;
    const blocked = await request(
      "POST",
      `/api/products/merges/${first.id}/undo`,
      admin,
    );
    expect(blocked.status).toBe(409);
    expect((await errorOf(blocked)).error.message).toMatch(/newest first/);
    const second = history.find((row) => row.groupId === later.merged.groupId)!;
    expect(
      (await request("POST", `/api/products/merges/${second.id}/undo`, admin))
        .status,
    ).toBe(200);
    expect(
      (await request("POST", `/api/products/merges/${first.id}/undo`, admin))
        .status,
    ).toBe(200);
    expect(await product(a.id)).toMatchObject({
      name: "Gengar",
      mergedIntoId: null,
    });
  });
});
