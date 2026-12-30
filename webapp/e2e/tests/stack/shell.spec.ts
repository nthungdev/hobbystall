import type { Page } from "@playwright/test";
import { buy, expect, sql, test } from "./fixtures";

const ADMIN_PAGES = [
  "/users",
  "/catalog/link",
  "/settings/locations",
  "/settings/users",
  "/settings/integrations",
  "/settings/import",
  "/settings/audit",
];
const PAGES = [
  "/",
  "/prices",
  "/transactions",
  "/conversions",
  "/inventory",
  "/catalog",
  "/settings/market-colors",
];

for (const role of ["viewer", "editor"] as const)
  test.describe(`as ${role}`, () => {
    test.use({ role });

    test("admin pages explain the missing permission", async ({ page }) => {
      for (const path of ADMIN_PAGES) {
        await page.goto(path);
        await expect(
          page.getByText(/don't have (access|permission)/i),
        ).toBeVisible();
      }
    });

    test("settings open on the market colors, the only page of this role", async ({
      page,
    }) => {
      await page.goto("/");
      await page.getByRole("link", { name: "Settings" }).click();
      await expect(page).toHaveURL(/\/settings\/market-colors$/);
      await expect(page.getByRole("form", { name: "Buys" })).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: "Settings" }).getByRole("link"),
      ).toHaveText(["Market colors"]);
    });

    test("only editors can create and void", async ({ page, api, tag }) => {
      await buy(api, `${tag} Fox`, 1, 1);
      const count = role === "editor" ? 1 : 0;
      await page.goto(`/transactions?q=${tag}`);
      await expect(page.getByText(`${tag} Fox`)).toBeVisible();
      await expect(
        page.getByRole("button", { name: "New buy", exact: true }),
      ).toHaveCount(count);
      await page.getByRole("button", { name: /^Actions for/ }).click();
      await expect(page.getByRole("menuitem", { name: "Void" })).toHaveCount(
        count,
      );
      await expect(
        page.getByRole("menuitem", { name: "View history" }),
      ).toHaveCount(0);
      await page.goto("/transactions/new?type=buy");
      await expect(page.getByRole("dialog", { name: "New buy" })).toHaveCount(
        count,
      );
    });
  });

test("sends a signed-out visitor to sign in and keeps the page", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  await page.goto("/catalog?kind=sealed");
  await expect(page).toHaveURL(/\/login\?/);
  await expect(
    page.getByRole("link", { name: "Continue with Google" }),
  ).toHaveAttribute("href", "/api/auth/google?next=%2Fcatalog%3Fkind%3Dsealed");
});

test("a session that ends mid-visit leads to sign in", async ({
  page,
  session,
}) => {
  await page.goto("/catalog");
  await expect(page.getByRole("heading", { name: "Catalog" })).toBeVisible();
  sql(`delete from sessions s using users u
    where u.id = s.user_id and u.display_name = '${session.name}'`);
  await page.getByLabel("Search", { exact: true }).fill("anything");
  await expect(page).toHaveURL(/\/login\?.*catalog/);
  await expect(
    page.getByText("Your session expired. Sign in again to continue."),
  ).toBeVisible();
  await page.goto("/catalog");
  await expect(page).toHaveURL(/\/login/);
});

test.describe("a tab left open across a deploy", () => {
  /** From here on the server only has the files of a newer build. Returns how often the page was loaded since. */
  async function deploy(page: Page, { complete }: { complete: boolean }) {
    let loads = 0;
    await page.route("**/assets/catalog-page-*.js", (route) =>
      complete && loads > 0
        ? route.fallback()
        : route.fulfill({ status: 404, body: "" }),
    );
    await page.route(/^https?:\/\/[^/]+\/(catalog)?$/, async (route) => {
      if (route.request().isNavigationRequest()) {
        loads++;
        return route.fallback();
      }
      const response = await route.fetch();
      const html = await response.text();
      return route.fulfill({
        response,
        body: html.replace(/\/assets\/index-[^"]+\.js/, "/assets/index-new.js"),
      });
    });
    return () => loads;
  }
  const openCatalog = (page: Page) =>
    page.getByRole("link", { name: "Catalog" }).first().click();

  test("reloads by itself once and shows the page", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const loads = await deploy(page, { complete: true });
    await openCatalog(page);
    await expect(page.getByRole("heading", { name: "Catalog" })).toBeVisible();
    await expect(page).toHaveURL(/\/catalog$/);
    expect(loads()).toBe(1);
  });

  test("explains it instead of reloading again when the file stays missing", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const loads = await deploy(page, { complete: false });
    await openCatalog(page);
    const message = page.getByRole("alert").filter({
      hasText: "Couldn't load this page.",
    });
    await expect(message).toBeVisible();
    await page.waitForTimeout(1000);
    expect(loads()).toBe(1);
    await expect(message).toBeVisible();
    // The rest of the app still works, and Reload works once the file is there.
    await page.getByRole("link", { name: "Inventory" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Inventory" }),
    ).toBeVisible();
    await openCatalog(page);
    await page.unrouteAll();
    await message.getByRole("button", { name: "Reload" }).click();
    await expect(page.getByRole("heading", { name: "Catalog" })).toBeVisible();
  });
});

test("signs out from the account menu", async ({ page, session }) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: `Account menu for ${session.name}` })
    .click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/catalog");
  await expect(page).toHaveURL(/\/login/);
});

test("navigates by shortcuts, command palette and shortcut sheet", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  for (const [keys, path] of [
    ["gt", "/transactions"],
    ["gc", "/conversions"],
    ["gi", "/inventory"],
    ["gk", "/catalog"],
    ["gp", "/prices"],
  ] as const) {
    for (const key of keys) await page.keyboard.press(key);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  await page.keyboard.press("?");
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("catalog");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/catalog$/);
});

test("filters by arrow keys keep shortcuts working", async ({ page }) => {
  await page.goto("/catalog");
  await page.getByRole("radio", { name: "All", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/kind=card/);
  await expect(page.getByRole("radio", { name: "Cards" })).toBeFocused();
  await page.keyboard.press("/");
  await expect(page.getByLabel("Search", { exact: true })).toBeFocused();
});

test("shows an error with a retry when a list cannot load", async ({
  page,
}) => {
  let fail = true;
  await page.route("**/api/inventory?**", (route) =>
    fail
      ? route.fulfill({
          status: 500,
          json: {
            error: { code: "INTERNAL", message: "Something went wrong." },
            requestId: "e2e",
          },
        })
      : route.continue(),
  );
  await page.goto("/inventory");
  const retry = page.getByRole("button", { name: /Retry|Try again/ });
  await expect(retry).toBeVisible({ timeout: 15_000 });
  fail = false;
  await retry.click();
  await expect(page.getByRole("table")).toBeVisible();
});

test("the row menu opens at 375 px next to a long product name", async ({
  page,
  api,
  tag,
}) => {
  const name = `${tag} Mega Charizard X ex Special Illustration Rare from Phantasmal Flames`;
  const { transaction } = await buy(api, name, 2, 1);
  await api.send("POST", "/conversions", {
    fromProduct: { id: transaction.product.id },
    fromQty: 1,
    targets: [
      { product: { name: `${tag} Pack` }, toQty: 1, costTransferred: 1 },
    ],
  });
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [path, action] of [
    ["/transactions", /^Actions for/],
    ["/catalog", /^Actions for/],
    ["/inventory", /^Actions for/],
    ["/conversions", /^Void conversion of/],
  ] as const) {
    await page.goto(`${path}?q=${tag}`);
    const row = page
      .getByRole("row")
      .filter({ hasText: "Mega Charizard" })
      .first();
    await expect(row).toBeVisible();
    await row.evaluate((element) => {
      const scroller = element.closest(".overflow-auto");
      if (scroller) scroller.scrollLeft = scroller.scrollWidth;
    });
    // A click fails when the pinned column covers the button.
    await row.getByRole("button", { name: action }).click({ timeout: 3000 });
    // Void acts at once; the other buttons open the row menu.
    await expect(
      path === "/conversions"
        ? page.getByText("Voided 1 conversion.", { exact: true }).first()
        : page.getByRole("menu"),
      path,
    ).toBeVisible();
  }
});

test("two filter clicks without a pause both apply", async ({ page }) => {
  await page.goto("/transactions");
  await expect(page.getByRole("grid")).toBeVisible();
  await page.evaluate(() => {
    const click = (selector: string, text: string) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector))
        .find((element) => element.textContent?.trim() === text)
        ?.click();
    click("label", "Buys");
    click("label", "Show voided");
  });
  await expect(page).toHaveURL(/type=buy/);
  await expect(page).toHaveURL(/voided=1/);
});

test("no page scrolls sideways at 375 px or logs an error", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of [...PAGES, ...ADMIN_PAGES]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    const extra = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(extra, path).toBe(0);
  }
  expect(problems).toEqual([]);
});
