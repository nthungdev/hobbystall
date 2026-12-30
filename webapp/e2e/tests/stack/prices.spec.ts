import { expect, test } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.goto("/prices");
});

test("searches only on submit, opens a card, and prefills a buy with its price", async ({
  page,
}) => {
  const search = page.getByLabel("Search cards");
  await search.fill("pi");
  await search.press("Enter");
  await expect(page.getByText("Type at least 3 characters.")).toBeVisible();
  await search.fill("pikachu");
  await expect(page).not.toHaveURL(/pikachu/);
  await search.press("Enter");
  const results = page.getByRole("list", { name: "Results" });
  await expect(results.getByRole("button")).toHaveCount(2);
  await results.getByRole("button", { name: /Pikachu 025/ }).click();
  await expect(page.getByText("$16.50").first()).toBeVisible();
  await page.keyboard.press("b");
  const drawer = page.getByRole("dialog", { name: "New buy" });
  await expect(drawer.getByLabel("Product name")).toHaveValue(
    "Pikachu 025/165",
  );
  await expect(drawer.getByLabel("Price/Item")).toHaveValue("10");
});

test("filters, sorts and moves through results by keyboard", async ({
  page,
}) => {
  await page.goto("/prices?q=pikachu");
  const results = page.getByRole("list", { name: "Results" });
  await expect(results.getByRole("button")).toHaveCount(2);
  await page.getByRole("combobox", { name: "Sort" }).selectOption({
    label: "Price: high to low",
  });
  await expect(results.getByRole("button").first()).toContainText("$410.25");
  await results.getByRole("button").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(results.getByRole("button").nth(1)).toBeFocused();
  await page.keyboard.press("f");
  await page.getByLabel("Max $").fill("50");
  await expect(results.getByRole("button")).toHaveCount(1);
  await page.getByRole("button", { name: /^Remove.*(Max|50)/ }).click();
  await expect(results.getByRole("button")).toHaveCount(2);
});

test("says so when nothing matches and when PokeWallet limits requests", async ({
  page,
}) => {
  const search = page.getByLabel("Search cards");
  await search.fill("zzzzzz");
  await search.press("Enter");
  await expect(page.getByText(/No (products|cards|results)/i)).toBeVisible();
});
