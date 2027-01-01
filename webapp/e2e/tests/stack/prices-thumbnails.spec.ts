import type { BrowserContext, Page, Request } from "@playwright/test";
import { type Api, expect, test } from "./fixtures";

const CDN = "https://tcgplayer-cdn.tcgplayer.com";
const picture = (product: number) => `${CDN}/product/${product}_in_200x200.jpg`;

/** Stands in for TCGplayer, so that no test depends on it or reaches it. `missing` products answer 403, as there. */
async function stubTcgplayer(context: BrowserContext, missing: number[] = []) {
  const asked: Request[] = [];
  await context.route(/tcgplayer/, async (route) => {
    const request = route.request();
    if (!new URL(request.url()).hostname.endsWith("tcgplayer.com"))
      return route.fallback();
    asked.push(request);
    if (missing.some((product) => request.url() === picture(product)))
      return route.fulfill({ status: 403 });
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="143" height="200"><rect width="143" height="200" fill="#3b82f6"/></svg>',
    });
  });
  return asked;
}

function pokewalletImages(page: Page) {
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/pokewallet/images/")) asked.push(pathname);
  });
  return asked;
}

const setThumbnails = (api: Api, tcgplayer: boolean) =>
  api.send("PUT", "/settings/thumbnails", { tcgplayer });

const rows = (page: Page) =>
  page.getByRole("list", { name: "Results" }).getByRole("button");

// The setting is one for the whole stack, and other specs expect it off.
test.afterEach(async ({ api }) => {
  await setThumbnails(api, false);
});

test("with the setting off, asks TCGplayer for nothing", async ({
  page,
  context,
}) => {
  const asked = await stubTcgplayer(context);
  const pokewallet = pokewalletImages(page);
  const response = await page.goto("/prices?q=testmon");
  expect(response?.headers()["content-security-policy"]).toContain(
    "img-src 'self' data:;",
  );
  await expect(rows(page)).toHaveCount(100);
  await rows(page).last().scrollIntoViewIfNeeded();
  await page.waitForLoadState("networkidle");
  expect(asked).toHaveLength(0);
  expect(pokewallet).toHaveLength(0);
});

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  test(`with the setting on, shows thumbnails as rows come near at ${viewport.width}px`, async ({
    page,
    context,
    api,
  }) => {
    await setThumbnails(api, true);
    const asked = await stubTcgplayer(context);
    const pokewallet = pokewalletImages(page);
    await page.setViewportSize(viewport);
    const response = await page.goto("/prices?q=testmon");
    expect(response?.headers()["content-security-policy"]).toContain(
      `img-src 'self' data: ${CDN};`,
    );
    await expect(rows(page)).toHaveCount(100);
    const first = rows(page).first();
    await expect
      .poll(() =>
        first
          .locator("img")
          .evaluate((i) => (i as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await page.waitForLoadState("networkidle");

    // Only what is on or near the screen.
    expect(asked.length).toBeGreaterThan(4);
    expect(asked.length).toBeLessThan(30);
    expect(asked.map((r) => r.url())).toContain(picture(800_000));
    for (const request of asked)
      expect(request.headers().referer).toBeUndefined();

    // The picture takes the slot that was there before it.
    const heights = await rows(page).evaluateAll((all) => [
      ...new Set(all.map((row) => row.getBoundingClientRect().height)),
    ]);
    expect(heights).toHaveLength(1);

    const before = asked.length;
    await rows(page).last().scrollIntoViewIfNeeded();
    await expect.poll(() => asked.length).toBeGreaterThan(before);
    await first.scrollIntoViewIfNeeded();
    await page.waitForLoadState("networkidle");
    const urls = asked.map((r) => r.url());
    expect(new Set(urls).size).toBe(urls.length);
    expect(pokewallet).toHaveLength(0);
  });
}

test("keeps click-to-load for a picture that TCGplayer does not have", async ({
  page,
  context,
  api,
}) => {
  await setThumbnails(api, true);
  await stubTcgplayer(context, [900_001]);
  const pokewallet = pokewalletImages(page);
  await page.goto("/prices?q=pikachu");
  await expect(rows(page)).toHaveCount(2);
  const missing = rows(page).filter({ hasText: "025/165" });
  await expect(missing.locator("img")).toHaveCount(0);
  await expect(
    rows(page).filter({ hasText: "238/191" }).locator("img"),
  ).toHaveCount(1);
  expect(pokewallet).toHaveLength(0);

  await missing.click();
  await expect(missing.locator("img")).toHaveAttribute(
    "src",
    "/api/pokewallet/images/pk-e2e-pikachu-025",
  );
  // The row and the card detail show the same image, and the browser may ask a moment after they appear.
  await expect
    .poll(() => [...new Set(pokewallet)])
    .toEqual(["/api/pokewallet/images/pk-e2e-pikachu-025"]);
});

test("an admin turns the thumbnails on and off in Settings", async ({
  page,
  context,
}) => {
  const asked = await stubTcgplayer(context);
  await page.goto("/settings/integrations");
  const box = page.getByRole("checkbox", {
    name: "Show TCGplayer thumbnails in price checker results",
  });
  await expect(box).not.toBeChecked();
  await expect(
    page.getByText("TCGplayer's terms require written permission"),
  ).toBeVisible();

  const reloaded = page.waitForEvent("load");
  await box.click();
  await reloaded;
  await expect(box).toBeChecked();
  await page.getByRole("link", { name: "Price Checker" }).first().click();
  await page.getByLabel("Search cards").fill("pikachu");
  await page.getByLabel("Search cards").press("Enter");
  await expect(rows(page).locator("img")).toHaveCount(2);
  await expect.poll(() => asked.length).toBe(2);

  await page.goto("/settings/integrations");
  await box.click();
  await expect(page.getByText("Thumbnails are off.")).toBeVisible();
  await page.getByRole("link", { name: "Price Checker" }).first().click();
  await page.getByLabel("Search cards").fill("testmon");
  await page.getByLabel("Search cards").press("Enter");
  await expect(rows(page)).toHaveCount(100);
  expect(asked).toHaveLength(2);
});
