import { expect, type Page, test } from "@playwright/test";

const at = "2026-11-07T10:15:00.000Z";
const adminId = "11111111-1111-4111-8111-111111111111";
const frogId = "22222222-2222-4222-8222-222222222222";
const packId = "33333333-3333-4333-8333-333333333333";
const linkedId = "44444444-4444-4444-8444-444444444444";

function product(
  id: string,
  name: string,
  kind: "card" | "sealed",
  pokewalletCardId: string | null,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    name,
    variant: "Normal",
    displayName: name,
    category: null,
    kind,
    source: pokewalletCardId ? "pokewallet" : "manual",
    setName: null,
    cardNumber: null,
    rarity: null,
    pokewalletCardId,
    mergedIntoId: null,
    pokewalletExcludedAt: null,
    marketPrice: null,
    marketPriceAt: null,
    lowStockThreshold: 1,
    archivedAt: null,
    needsAttention: false,
    createdAt: at,
    updatedAt: at,
    ...extra,
  };
}
function card(
  id: string,
  name: string,
  productType: "card" | "sealed",
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    name,
    setName: "SV: White Flare",
    setCode: "WHT",
    setId: "24100",
    number: "",
    rarity: "",
    cardType: "",
    productType,
    variants: ["Normal"],
    tcgplayer: {
      url: "https://www.tcgplayer.com/product/1",
      prices: [
        {
          variant: "Normal",
          market: 2.45,
          low: 1,
          mid: 2,
          high: 3,
          directLow: null,
          updatedAt: at,
        },
      ],
    },
    ...extra,
  };
}

const frog = product(frogId, "Frogadier - 089/086", "card", null, {
  setName: "SV: White Flare",
  cardNumber: "089/086",
});
const pack = product(packId, "151 Booster Pack", "sealed", null, {
  setName: "SV: Scarlet & Violet 151",
});
const linked = product(linkedId, "Meowth ex 062/088", "card", "pk-meowth");
const frogCard = card("pk-frog", "Frogadier - 089/086", "card", {
  number: "089/086",
  rarity: "Illustration Rare",
});
const packCard = card(
  "pk-pack",
  "Scarlet & Violet 151 Booster Pack",
  "sealed",
  { setName: "SV: Scarlet & Violet 151" },
);
const envelope = (data: unknown, meta?: unknown) => ({
  data,
  ...(meta ? { meta } : {}),
});

function linkPreviewResponse(id: string, cardId: string) {
  return envelope({
    productId: id,
    cardId,
    name: "x",
    variant: "Normal",
    transactionCount: 0,
    conversionInputCount: 0,
    conversionOutputCount: 0,
    collisionProductIds: [],
    mergeProducts:
      id === frogId
        ? [
            {
              productId: linkedId,
              displayName: "Frogadier old",
              transactionCount: 1,
              conversionInputCount: 0,
              conversionOutputCount: 0,
            },
          ]
        : [],
    impactHash: "a".repeat(64),
  });
}

function searchResponse(q: string) {
  const cards = q.startsWith("Frogadier")
    ? [frogCard, packCard]
    : [packCard, frogCard];
  return envelope(
    {
      cards,
      page: 1,
      total: cards.length,
      totalPages: 1,
      hasMore: false,
    },
    { quota: { hour: 90, day: 980 } },
  );
}

function resolveLinkRoute(
  path: string,
  method: string,
  url: URL,
  postDataJSON: () => unknown,
  searches: string[],
  confirmed: string[],
): { status?: number; json?: unknown; body?: string } {
  if (path === "/api/auth/me") {
    return {
      json: envelope({
        user: {
          id: adminId,
          email: "admin@example.com",
          displayName: "Admin",
          role: "admin",
          lastLoginAt: at,
        },
      }),
    };
  }
  if (path === "/api/products" && method === "GET") {
    return {
      json: envelope([pack, frog, linked], { total: 3, unresolvedCount: 0 }),
    };
  }
  if (path === "/api/inventory") return { json: envelope([]) };
  const detail = /^\/api\/products\/([0-9a-f-]{36})$/.exec(path);
  if (detail && method === "GET") {
    return {
      json: envelope(
        [pack, frog, linked].find((item) => item.id === detail[1]),
      ),
    };
  }
  if (path === "/api/pokewallet/search") {
    const q = url.searchParams.get("q") ?? "";
    searches.push(q);
    return { json: searchResponse(q) };
  }
  if (path.startsWith("/api/pokewallet/images/"))
    return { status: 404, body: "" };
  const linkMatch =
    /^\/api\/products\/([^/]+)\/pokewallet-link\/(preview|confirm)$/.exec(path);
  if (linkMatch) {
    const [, id, step] = linkMatch;
    const body = postDataJSON() as { cardId: string };
    if (step === "preview")
      return { json: linkPreviewResponse(id!, body.cardId) };
    confirmed.push(id!);
    return {
      json: envelope({
        ...(id === frogId ? frog : pack),
        pokewalletCardId: body.cardId,
      }),
    };
  }
  return {
    status: 404,
    json: { error: { code: "NOT_FOUND", message: path }, requestId: "e2e" },
  };
}

function mockApi(
  page: Page,
  searches: string[] = [],
  confirmed: string[] = [],
) {
  return page.route("**/api/**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    return route.fulfill(
      resolveLinkRoute(
        url.pathname,
        request.method(),
        url,
        () => request.postDataJSON(),
        searches,
        confirmed,
      ),
    );
  });
}

const selectionBar = (page: Page) =>
  page.getByRole("toolbar", { name: "Selected catalog products" });

test("links selected catalog products from the selection bar and keeps the selection on Back", async ({
  page,
}) => {
  const searches: string[] = [];
  const confirmed: string[] = [];
  await mockApi(page, searches, confirmed);

  await page.goto("/catalog?q=a");
  await expect(
    page.getByText("Select products to link them to PokeWallet."),
  ).toBeVisible();
  await expect(selectionBar(page)).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: "Select all products on this page" })
    .click();
  await expect(selectionBar(page)).toContainText("3 selected");
  expect(searches).toEqual([]);
  await page
    .getByRole("button", { name: "Link 2 of 3 (1 already linked)" })
    .click();

  await expect(
    page.getByRole("heading", { name: "Link to PokeWallet" }),
  ).toBeVisible();
  const rows = page.locator("li[data-product-id]");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute("aria-label", "151 Booster Pack");
  await expect(
    page.getByRole("button", {
      name: "Link 151 Booster Pack to Scarlet & Violet 151 Booster Pack",
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Link Frogadier - 089/086 to Frogadier - 089/086",
    })
    .click();
  await expect(
    page.getByText("Linked. Merged 1 duplicate into it."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Skip 151 Booster Pack" }).click();
  await expect(
    page.getByRole("button", { name: "Undo for 151 Booster Pack" }),
  ).toBeVisible();
  await expect(rows.nth(0)).toHaveAttribute("aria-label", "151 Booster Pack");
  await expect(rows.nth(1)).toHaveAttribute(
    "aria-label",
    "Frogadier - 089/086",
  );
  expect(confirmed).toEqual([frogId]);
  expect(searches.sort()).toEqual(["151 Booster Pack", "Frogadier - 089/086"]);

  await page.getByRole("button", { name: "Back to catalog" }).click();
  await expect(page).toHaveURL(/\/catalog\?q=a$/);
  await expect(
    page.getByRole("checkbox", { name: "Select 151 Booster Pack" }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Select Meowth ex 062/088" }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Select Frogadier - 089/086" }),
  ).not.toBeChecked();
  await expect(selectionBar(page)).toContainText("2 selected");
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(selectionBar(page)).toHaveCount(0);
});

test("pins the selection bar above the bottom tabs on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockApi(page);
  await page.goto("/catalog?q=a");
  await page
    .getByRole("checkbox", { name: "Select Meowth ex 062/088" })
    .click();
  const bar = selectionBar(page);
  await expect(bar).toContainText("1 selected");
  await expect(
    page.getByRole("button", { name: "Link to PokeWallet" }),
  ).toBeDisabled();
  const box = (await bar.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(812 - 56 + 1);
  expect(box.y + box.height).toBeGreaterThan(812 - 56 - 4);
  await page.mouse.wheel(0, 600);
  await expect(bar).toBeInViewport();
});

for (const width of [320, 360]) {
  test(`keeps the last catalog row above the mobile selection bar at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 640 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockApi(page);
    await page.goto("/catalog?q=a");
    // Only a linked row selected: the bar is at its tallest (Link disabled with the reason note, bulk actions row).
    await page
      .getByRole("checkbox", { name: "Select Meowth ex 062/088" })
      .click();
    const bar = selectionBar(page);
    await expect(bar).toContainText("None of the selection can be linked");
    const lastRow = page.locator("tbody tr").last();
    // Scroll to the very bottom like a user would; re-scroll each poll since the padding follows the bar's measured height.
    await expect
      .poll(async () => {
        await page.evaluate(() => {
          document.querySelectorAll("div.overflow-auto").forEach((el) => {
            el.scrollTop = el.scrollHeight;
          });
          window.scrollTo(0, document.documentElement.scrollHeight);
        });
        const [row, barBox] = [
          await lastRow.boundingBox(),
          await bar.boundingBox(),
        ];
        return row && barBox ? barBox.y - (row.y + row.height) : -1;
      })
      .toBeGreaterThanOrEqual(0);
  });
}
