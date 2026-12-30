import { expect, type Page, test } from "@playwright/test";

const at = "2026-11-07T10:15:00.000Z";
const adminId = "11111111-1111-4111-8111-111111111111";
const boxId = "22222222-2222-4222-8222-222222222222";
const boxTypoId = "33333333-3333-4333-8333-333333333333";
const boxOldId = "44444444-4444-4444-8444-444444444444";
const groupId = "55555555-5555-4555-8555-555555555555";

type Product = ReturnType<typeof product>;
function product(
  id: string,
  name: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    name,
    variant: "Normal",
    displayName: name,
    category: null,
    kind: "sealed",
    source: "manual",
    setName: "SV: Scarlet & Violet 151",
    cardNumber: null,
    rarity: null,
    pokewalletCardId: null as string | null,
    mergedIntoId: null as string | null,
    pokewalletExcludedAt: null as string | null,
    marketPrice: null,
    marketPriceAt: null,
    lowStockThreshold: 1,
    archivedAt: null as string | null,
    needsAttention: false,
    createdAt: at,
    updatedAt: at,
    ...extra,
  };
}
const boxCard = {
  id: "pk-151-box",
  name: "Scarlet & Violet 151 Booster Box",
  setName: "SV: Scarlet & Violet 151",
  setCode: "MEW",
  setId: "23237",
  number: "",
  rarity: "",
  cardType: "",
  productType: "sealed",
  variants: ["Normal"],
  tcgplayer: {
    url: "https://www.tcgplayer.com/product/1",
    prices: [
      {
        variant: "Normal",
        market: 120,
        low: 100,
        mid: 115,
        high: 140,
        directLow: null,
        updatedAt: at,
      },
    ],
  },
};
const envelope = (data: unknown, meta?: unknown) => ({
  data,
  ...(meta ? { meta } : {}),
});
const counts = (transactionCount: number) => ({
  transactionCount,
  conversionInputCount: 0,
  conversionOutputCount: 0,
});

type MergeBody = {
  productIds: string[];
  final: { source: string; name?: string; setName?: string | null };
};

function buildMergePlan(
  products: Product[],
  history: Record<string, number>,
  body: MergeBody,
) {
  const finalName =
    body.final.source === "pokewallet" ? boxCard.name : body.final.name!;
  return {
    survivorProductId: boxId,
    finalName,
    finalDisplayName: finalName,
    finalSetName:
      body.final.source === "pokewallet"
        ? boxCard.setName
        : (body.final.setName ?? null),
    variant: "Normal",
    products: body.productIds.map((id) => {
      const item = products.find((p) => p.id === id)!;
      return {
        productId: id,
        displayName: item.displayName,
        setName: item.setName,
        pokewalletCardId: item.pokewalletCardId,
        ...counts(history[id] ?? 0),
      };
    }),
    warnings: [],
    impactHash: "a".repeat(64),
  };
}

function applyMergeCommit(
  products: Product[],
  history: Record<string, number>,
  body: MergeBody,
) {
  const preview = buildMergePlan(products, history, body);
  for (const item of products) {
    if (item.id !== boxId && body.productIds.includes(item.id)) {
      Object.assign(item, { mergedIntoId: boxId, archivedAt: at });
    }
  }
  const survivor = products.find((p) => p.id === boxId)!;
  Object.assign(survivor, {
    name: preview.finalName,
    displayName: preview.finalDisplayName,
    setName: preview.finalSetName,
  });
  return survivor;
}

const STATIC_MERGE_RESPONSES: Record<
  string,
  { status?: number; json?: unknown }
> = {
  "/api/auth/me": {
    json: envelope({
      user: {
        id: adminId,
        email: "admin@example.com",
        displayName: "Admin",
        role: "admin",
        lastLoginAt: at,
      },
    }),
  },
  "/api/inventory": { json: envelope([]) },
  "/api/pokewallet/search": {
    json: envelope(
      {
        cards: [boxCard],
        page: 1,
        total: 1,
        totalPages: 1,
        hasMore: false,
      },
      { quota: { hour: 90, day: 980 } },
    ),
  },
};

/** Stands in for the API: a three-product catalog whose merge-group endpoints update the list. */
function mockApi(
  page: Page,
  merged: { productIds: string[]; final: Record<string, unknown> }[],
) {
  const products: Product[] = [
    product(boxId, "151 Booster Box"),
    product(boxTypoId, "151 Boster Box"),
    product(boxOldId, "Booster Box 151 (old)"),
  ];
  const history: Record<string, number> = {
    [boxId]: 4,
    [boxTypoId]: 1,
    [boxOldId]: 2,
  };
  return page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const preset = STATIC_MERGE_RESPONSES[path];
    if (preset) return route.fulfill(preset);
    if (path === "/api/products" && request.method() === "GET") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const active = products.filter(
        (p) => !p.mergedIntoId && p.displayName.toLowerCase().includes(q),
      );
      return route.fulfill({
        json: envelope(active, { total: active.length, unresolvedCount: 0 }),
      });
    }
    if (path.startsWith("/api/pokewallet/images/"))
      return route.fulfill({ status: 404, body: "" });
    if (path === "/api/products/merge-group/preview")
      return route.fulfill({
        json: envelope(
          buildMergePlan(products, history, request.postDataJSON()),
        ),
      });
    if (path === "/api/products/merge-group") {
      const body = request.postDataJSON();
      merged.push(body);
      const survivor = applyMergeCommit(products, history, body);
      return route.fulfill({ json: envelope({ groupId, product: survivor }) });
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND", message: path }, requestId: "e2e" },
    });
  });
}

const selectionBar = (page: Page) =>
  page.getByRole("toolbar", { name: "Selected catalog products" });

test("merges duplicates by hand into a typed name and set", async ({
  page,
}) => {
  const merged: { productIds: string[]; final: Record<string, unknown> }[] = [];
  await mockApi(page, merged);
  await page.goto("/catalog");
  await page.getByRole("checkbox", { name: "Select 151 Booster Box" }).click();
  await page.getByRole("checkbox", { name: "Select 151 Boster Box" }).click();
  await expect(selectionBar(page)).toContainText("2 selected");
  await selectionBar(page)
    .getByRole("button", { name: "Merge into one" })
    .click();

  const dialog = page.getByRole("dialog", { name: "Merge products into one" });
  await expect(
    dialog.getByRole("heading", { name: "Products to merge (2)" }),
  ).toBeVisible();
  await dialog.getByRole("radio", { name: "Not on PokeWallet" }).click();
  await dialog
    .getByRole("textbox", { name: /Product name/ })
    .fill("Scarlet & Violet 151 Booster Box");
  await dialog.getByRole("button", { name: "Review merge" }).click();
  const review = dialog.getByRole("region", { name: "Review merge" });
  await expect(review).toContainText("Scarlet & Violet 151 Booster Box");
  await expect(review).toContainText(
    "4 transactions, 0 conversions · keeps its record",
  );
  await review.getByRole("button", { name: "Merge 2 products" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByText("Merged 2 products into Scarlet & Violet 151 Booster Box.")
      .first(),
  ).toBeVisible();
  await expect(selectionBar(page)).toHaveCount(0);
  expect(merged).toEqual([
    {
      productIds: [boxId, boxTypoId],
      final: {
        source: "manual",
        name: "Scarlet & Violet 151 Booster Box",
        setName: "SV: Scarlet & Violet 151",
      },
      impactHash: "a".repeat(64),
    },
  ]);
  await expect(
    page.getByRole("checkbox", { name: "Select 151 Boster Box" }),
  ).toHaveCount(0);
});

test("adds a product from search and merges into a PokeWallet card", async ({
  page,
}) => {
  const merged: { productIds: string[]; final: Record<string, unknown> }[] = [];
  await mockApi(page, merged);
  await page.goto("/catalog?q=151%20B");
  await page.getByRole("checkbox", { name: "Select 151 Booster Box" }).click();
  await page.getByRole("checkbox", { name: "Select 151 Boster Box" }).click();
  await selectionBar(page)
    .getByRole("button", { name: "Merge into one" })
    .click();

  const dialog = page.getByRole("dialog", { name: "Merge products into one" });
  await dialog.getByRole("searchbox", { name: /Add a product/ }).fill("old");
  await dialog
    .getByRole("button", { name: /Add Booster Box 151 \(old\)/ })
    .click();
  await expect(
    dialog.getByRole("heading", { name: "Products to merge (3)" }),
  ).toBeVisible();
  await dialog.locator("#merge-card-search").fill("151 booster box");
  await dialog.locator("#merge-card-search").press("Enter");
  await dialog
    .getByRole("button", { name: /Scarlet & Violet 151 Booster Box/ })
    .click();
  await dialog.getByRole("button", { name: "Review merge" }).click();
  const review = dialog.getByRole("region", { name: "Review merge" });
  await expect(review).toContainText("Linked to PokeWallet");
  await review.getByRole("button", { name: "Merge 3 products" }).click();

  await expect(dialog).toHaveCount(0);
  expect(merged[0]).toMatchObject({
    productIds: [boxId, boxTypoId, boxOldId],
    final: { source: "pokewallet", cardId: "pk-151-box" },
  });
});
