import { readFileSync } from "node:fs";
import { buy, expect, pickOption, test } from "./fixtures";

const row = (tag: string) => new RegExp(tag);

test("logs a buy, updates stock, and undoes it from the toast", async ({
  page,
  tag,
}) => {
  await page.goto("/transactions");
  await page.getByRole("button", { name: "New buy" }).click();
  const drawer = page.getByRole("dialog", { name: "New buy" });
  await drawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(drawer.getByRole("alert")).toHaveText(
    "Please fill in all required fields!",
  );
  await pickOption(page, "Set", `${tag} Set`);
  await drawer.getByLabel("Product name").fill(`${tag} Fox`);
  await drawer.getByLabel("Price/Item").fill("12.50");
  await drawer.getByLabel("Market price").fill("10");
  await drawer.getByRole("button", { name: "Increase quantity" }).click();
  await expect(drawer.getByText("Total $25.00")).toBeVisible();
  await expect(drawer.getByText("vs market +25.0%")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(drawer).toBeHidden();
  await expect(page.getByText("Saved.", { exact: true }).first()).toBeVisible();

  await page.getByLabel("Search", { exact: true }).fill(tag);
  await expect(page).toHaveURL(new RegExp(`q=${tag}`));
  await expect(page.getByRole("row", { name: row(tag) })).toContainText(
    "$25.00",
  );
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("row", { name: row(tag) })).toHaveCount(0);
});

test("warns before and after selling more than is in stock", async ({
  page,
  api,
  tag,
}) => {
  const { transaction } = await buy(api, `${tag} Box`, 1, 100);
  await page.goto(`/catalog/${transaction.product.id}`);
  await page.getByRole("button", { name: "New sell" }).click();
  const drawer = page.getByRole("dialog", { name: "New sell" });
  await expect(drawer.getByLabel("Product name")).toHaveValue(`${tag} Box`);
  await pickOption(page, "Set", `${tag} Set`);
  await drawer.getByRole("textbox", { name: "Qty" }).fill("3");
  await drawer.getByLabel("Sell price/Unit").fill("150");
  await expect(
    drawer.getByText("Only 1 in stock. Inventory will go negative."),
  ).toBeVisible();
  await expect(drawer.getByText("Est. profit $150.00")).toBeVisible();
  await drawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole("definition").first()).toContainText("−2");
});

test("save and add another keeps the drawer, and closing a changed form asks first", async ({
  page,
  tag,
}) => {
  await page.goto("/transactions/new?type=buy");
  const drawer = page.getByRole("dialog", { name: "New buy" });
  await pickOption(page, "Set", `${tag} Set`);
  await drawer.getByLabel("Product name").fill(`${tag} One`);
  await drawer.getByLabel("Price/Item").fill("1");
  await drawer.getByRole("button", { name: "Save & add another" }).click();
  await expect(drawer.getByLabel("Product name")).toHaveValue("");
  await expect(drawer.getByRole("textbox", { name: "Qty" })).toHaveValue("1");
  await page.reload();
  await drawer.getByLabel("Product name").fill("unsaved");
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button").first().click();
  await expect(drawer.getByLabel("Product name")).toHaveValue("unsaved");
});

test("a save made offline says so and is not sent later by itself", async ({
  page,
  context,
  api,
  tag,
}) => {
  await page.goto("/transactions/new?type=buy");
  const drawer = page.getByRole("dialog", { name: "New buy" });
  await pickOption(page, "Set", `${tag} Set`);
  await drawer.getByLabel("Product name").fill(`${tag} Offline`);
  await drawer.getByLabel("Price/Item").fill("1");
  const save = drawer.getByRole("button", { name: "Save", exact: true });
  await context.setOffline(true);
  await save.click();
  await expect(drawer.getByRole("alert")).toContainText(
    "Could not reach the server. Check your connection and try again.",
  );
  await expect(save).toBeEnabled();
  await context.setOffline(false);
  await page.waitForTimeout(500);
  const saved = () => api.get<unknown[]>(`/transactions?q=${tag}`);
  expect(await saved()).toHaveLength(0);
  await save.click();
  await expect(drawer).toBeHidden();
  expect(await saved()).toHaveLength(1);
});

test("edits a cell with the keyboard, rejects a bad value, and keeps the original as void", async ({
  page,
  api,
  tag,
}) => {
  await buy(api, `${tag} Edit`, 2, 10);
  await page.goto(`/transactions?q=${tag}`);
  const cell = page.locator('[data-pos="0:8"]');
  await expect(cell).toHaveText("2");
  await cell.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("1.5");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Quantity must be a whole number."),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cell).toHaveText("2");
  await cell.focus();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect(cell).toHaveText("5");
  await expect(page.getByRole("row", { name: row(tag) })).toContainText(
    "$50.00",
  );
  await page.getByLabel("Show voided").click();
  await expect(page.getByText("Voided", { exact: true })).toHaveCount(1);
});

test("moves through the grid with arrow keys, Home, End, Space and sort keys", async ({
  page,
  api,
  tag,
}) => {
  for (const [name, price] of [
    ["A", 3],
    ["B", 1],
    ["C", 2],
  ] as const)
    await buy(api, `${tag} ${name}`, 1, price);
  await page.goto(`/transactions?q=${tag}&sort=product:asc`);
  await expect(page.getByRole("checkbox", { name: /^Select Zz/ })).toHaveCount(
    3,
  );
  await page.locator('[data-pos="0:1"]').focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('[data-pos="1:1"]')).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByText(/^1 selected/)).toBeVisible();
  await page.keyboard.press("End");
  await expect(
    page.getByRole("button", { name: `Actions for ${tag} B` }),
  ).toBeFocused();
  await page.locator('[data-pos="-1:9"]').focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/sort=unitPrice/);
});

test("selects everything, voids it, and undoes the void from the keyboard", async ({
  page,
  api,
  tag,
}) => {
  for (let i = 0; i < 11; i++) await buy(api, `${tag} N${i}`, 1, 1);
  await page.goto(`/transactions?q=${tag}`);
  await expect(page.getByRole("checkbox", { name: /^Select Zz/ })).toHaveCount(
    11,
  );
  await page.locator('[data-pos="0:2"]').focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.getByText(/^11 selected/)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Backspace");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: /^Void/ }).click();
  await expect(page.getByText("Voided 11 transactions.").first()).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^Select Zz/ })).toHaveCount(
    0,
  );
  await page.keyboard.press("ControlOrMeta+z");
  await expect(
    page.getByText("Restored 11 transactions.").first(),
  ).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^Select Zz/ })).toHaveCount(
    11,
  );
});

test("exports exactly the filtered rows", async ({ page, api, tag }) => {
  await buy(api, `${tag} Csv`, 2, 3, { note: "=1+1" });
  await page.goto(`/transactions?q=${tag}`);
  await expect(page.getByRole("row", { name: row(tag) })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(
    /^hobbystall-transactions-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const lines = readFileSync(await file.path(), "utf8")
    .trim()
    .split("\r\n");
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain(`${tag} Csv`);
  expect(lines[1]).toContain("'=1+1");
});

test("opens a box: splits the cost, records it, voids and restores it", async ({
  page,
  api,
  tag,
}) => {
  const { transaction } = await buy(api, `${tag} Box`, 1, 100);
  await page.goto(`/conversions/new?from=${transaction.product.id}`);
  const drawer = page.getByRole("dialog", { name: "Convert inventory" });
  await expect(
    drawer.getByText("Source cost basis: 1 × $100.00 = $100.00"),
  ).toBeVisible();
  await pickOption(page, "Target 1 product", `${tag} Pack`);
  await drawer.getByLabel("Target 1 qty").fill("3");
  await drawer.getByRole("button", { name: "Add target" }).click();
  await pickOption(page, "Target 2 product", `${tag} Promo`);
  await drawer.getByLabel("Target 2 qty").fill("1");
  await drawer.getByRole("button", { name: "Split evenly" }).click();
  await expect(drawer.getByLabel("Allocation summary")).toContainText(
    "Allocated $100.00 of $100.00 source cost",
  );
  await drawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Conversion recorded successfully!").first(),
  ).toBeVisible();

  const stock = async () =>
    Object.fromEntries(
      (
        await api.get<{ name: string; inStock: number }[]>(
          `/inventory?q=${tag}`,
        )
      ).map((r) => [r.name.replace(`${tag} `, ""), r.inStock]),
    );
  expect(await stock()).toEqual({ Box: 0, Pack: 3, Promo: 1 });
  await page.goto(`/conversions?q=${tag}`);
  await page.getByRole("button", { name: /^Void/ }).first().click();
  await expect(page.getByText("Voided 1 conversion.").first()).toBeVisible();
  expect(await stock()).toEqual({ Box: 1 });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Restored 1 conversion.").first()).toBeVisible();
  expect(await stock()).toEqual({ Box: 0, Pack: 3, Promo: 1 });
});
