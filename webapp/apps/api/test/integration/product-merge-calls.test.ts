import {
  createTransactionResponseSchema,
  type ProductMergeGroupFinal,
  productMergeGroupPreviewSchema,
  productMergeGroupResponseSchema,
  productMergeListResponseSchema,
  productSchema,
} from "@hobbystall/shared";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { priceSnapshots } from "../../src/db/schema";
import {
  createTestApp,
  dataOf,
  errorOf,
  json,
  rawCard,
  type Session,
  type TestApp,
} from "../helpers";

// How many PokéWallet calls a merge costs. Every call counts against the key's hourly and daily quota.

const MINUTE_MS = 60_000;
const CARD_ID = "pk-meowth-062";

let t: TestApp;
let admin: Session;
let elapsedMs = 0;
beforeAll(async () => {
  t = await createTestApp({ now: () => new Date(Date.now() + elapsedMs) });
});
beforeEach(async () => {
  await t.reset();
  elapsedMs = 0;
  admin = await t.loginAs("admin");
});
afterAll(async () => {
  await t.close();
});

const request = (method: string, path: string, body?: unknown) =>
  t.request(method, path, { as: admin, body });

const wait = (minutes: number) => {
  elapsedMs += minutes * MINUTE_MS;
};

/** PokéWallet calls made while `action` ran. */
async function calls(action: () => Promise<unknown>): Promise<number> {
  const before = t.pokewallet.count();
  await action();
  return t.pokewallet.count() - before;
}

async function createProduct(name: string, variant = "Holofoil") {
  const created = await dataOf(
    await request("POST", "/api/products", {
      name,
      variant,
      category: "Original",
      setName: "Original Set",
      kind: "card",
      lowStockThreshold: 0,
    }),
    productSchema,
  );
  await dataOf(
    await request("POST", "/api/transactions", {
      type: "BUY",
      date: "2026-11-05",
      product: { id: created.id },
      quantity: 1,
      unitPrice: 2,
    }),
    createTransactionResponseSchema,
  );
  return created;
}

/** Two products with different variants, so the dialog also asks for the final one. */
const twoProducts = async () => [
  (await createProduct("Meowth A", "Holofoil")).id,
  (await createProduct("Meowth B", "Normal")).id,
];

const final: ProductMergeGroupFinal = {
  source: "pokewallet",
  cardId: CARD_ID,
  variant: "Holofoil",
};

async function search(query = "meowth") {
  const response = await request("GET", `/api/pokewallet/search?q=${query}`);
  expect(response.status).toBe(200);
}

const preview = async (productIds: string[]) =>
  dataOf(
    await request("POST", "/api/products/merge-group/preview", {
      productIds,
      final,
    }),
    productMergeGroupPreviewSchema,
  );

const confirm = async (productIds: string[], impactHash: string) =>
  dataOf(
    await request("POST", "/api/products/merge-group", {
      productIds,
      final,
      impactHash,
    }),
    productMergeGroupResponseSchema,
  );

const merged = {
  name: "Meowth ex 062/088",
  variant: "Holofoil",
  setName: "Pokemon Card 151",
  cardNumber: "062/088",
  rarity: "Double Rare",
  pokewalletCardId: CARD_ID,
  source: "pokewallet",
  marketPrice: 2.5,
};

describe("PokéWallet calls of a product merge", () => {
  it("spends one call, on the search, from opening the dialog to undo", async () => {
    const ids = await twoProducts();
    const counts: Record<string, number> = {};
    let hash = "";
    counts.search = await calls(() => search());
    counts.searchAgain = await calls(() => search());
    counts.pickCard = await calls(async () => {});
    counts.preview = await calls(async () => {
      hash = (await preview(ids)).impactHash;
    });
    counts.previewAgain = await calls(() => preview(ids));
    counts.confirm = await calls(async () => {
      const result = await confirm(ids, hash);
      expect(result.product).toMatchObject(merged);
    });
    counts.undo = await calls(async () => {
      const history = await dataOf(
        await request("GET", "/api/products/merges"),
        productMergeListResponseSchema,
      );
      const undo = await request(
        "POST",
        `/api/products/merges/${history[0]!.id}/undo`,
      );
      expect(undo.status).toBe(200);
    });
    expect(counts).toEqual({
      search: 1,
      searchAgain: 0,
      pickCard: 0,
      preview: 0,
      previewAgain: 0,
      confirm: 0,
      undo: 0,
    });
  });

  it("keeps the price snapshot of a card taken from the search", async () => {
    const ids = await twoProducts();
    await search();
    const shown = await preview(ids);
    await confirm(ids, shown.impactHash);
    const snapshots = await t.db.select().from(priceSnapshots);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      pokewalletCardId: CARD_ID,
      variant: "Holofoil",
    });
  });

  it("keeps one price snapshot when several previews run at once", async () => {
    const ids = await twoProducts();
    await search();
    // Open the pool's connections first. Otherwise one preview finishes before the others have a connection.
    await Promise.all(
      [1, 2, 3, 4, 5].map(() => t.db.execute(sql`SELECT pg_sleep(0.1)`)),
    );
    expect(
      await calls(() =>
        Promise.all([preview(ids), preview(ids), preview(ids)]),
      ),
    ).toBe(0);
    expect(await t.db.select().from(priceSnapshots)).toHaveLength(1);
  });

  it("reads the price again at confirm once the search is 15 minutes old", async () => {
    const ids = await twoProducts();
    await search();
    wait(5);
    let hash = "";
    expect(
      await calls(async () => {
        hash = (await preview(ids)).impactHash;
      }),
    ).toBe(0);
    wait(11);
    t.pokewallet.on(/^\/cards\//, () =>
      json(
        rawCard(CARD_ID, {
          tcgplayer: {
            url: "",
            prices: [{ sub_type_name: "Holofoil", market_price: 3.75 }],
          },
        }),
      ),
    );
    expect(
      await calls(async () => {
        const result = await confirm(ids, hash);
        expect(result.product.marketPrice).toBe(3.75);
      }),
    ).toBe(1);
  });

  it("confirms with the searched price when PokéWallet fails after those 15 minutes", async () => {
    const ids = await twoProducts();
    await search();
    const shown = await preview(ids);
    wait(16);
    t.pokewallet.on(/^\/cards\//, () => json({ error: "down" }, 503));
    const result = await confirm(ids, shown.impactHash);
    expect(result.product).toMatchObject(merged);
  });

  it("previews from the search when the hourly quota is used up", async () => {
    const ids = await twoProducts();
    t.pokewallet.on(/^\/search$/, () =>
      json({ results: [rawCard()] }, 200, {
        "X-RateLimit-Remaining-Hour": "0",
        "X-RateLimit-Remaining-Day": "500",
      }),
    );
    await search();
    expect(await calls(() => preview(ids))).toBe(0);
  });

  it("asks for the card when no search returned it", async () => {
    const ids = await twoProducts();
    expect(await calls(() => preview(ids))).toBe(1);
  });

  it("asks for the card when the search is more than 15 minutes old", async () => {
    const ids = await twoProducts();
    await search();
    wait(16);
    expect(await calls(() => preview(ids))).toBe(1);
  });

  it("asks for the card when the search returned it without a price", async () => {
    const ids = await twoProducts();
    t.pokewallet.on(/^\/search$/, () =>
      json({ results: [rawCard(CARD_ID, { tcgplayer: null })] }),
    );
    await search();
    let hash = "";
    expect(
      await calls(async () => {
        hash = (await preview(ids)).impactHash;
      }),
    ).toBe(1);
    const result = await confirm(ids, hash);
    expect(result.product).toMatchObject(merged);
  });

  it("does not take a card from a search in another language", async () => {
    const ids = await twoProducts();
    t.pokewallet.on(/^\/search$/, () =>
      json({
        results: [
          rawCard(CARD_ID, {
            card_info: { name: "Mauzi ex", set_name: "Karten 151" },
          }),
        ],
      }),
    );
    const response = await request(
      "GET",
      "/api/pokewallet/search?q=mauzi&lang=de",
    );
    expect(response.status).toBe(200);
    let hash = "";
    expect(
      await calls(async () => {
        hash = (await preview(ids)).impactHash;
      }),
    ).toBe(1);
    const result = await confirm(ids, hash);
    expect(result.product).toMatchObject(merged);
  });

  it("still reports an unknown card", async () => {
    const ids = await twoProducts();
    await search();
    t.pokewallet.on(/^\/cards\//, () => json({ error: "not found" }, 404));
    const response = await request(
      "POST",
      "/api/products/merge-group/preview",
      {
        productIds: ids,
        final: { ...final, cardId: "pk-unknown" },
      },
    );
    expect((await errorOf(response)).error.code).toBe("NOT_FOUND");
  });
});
