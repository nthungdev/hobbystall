import { type Api, buy, expect, test } from "./fixtures";

interface Product {
  id: string;
  displayName: string;
  kind: string;
  variant: string;
  lowStockThreshold: number;
  archivedAt: string | null;
  pokewalletCardId: string | null;
  mergedIntoId: string | null;
}

const products = (api: Api, tag: string) =>
  api.get<Product[]>(
    `/products?q=${tag}&includeArchived=true&sort=displayName:asc`,
  );

test("shows stock, saves a low stock threshold, and refuses a bad one", async ({
  page,
  api,
  tag,
}) => {
  await buy(api, `${tag} Fox`, 7, 1);
  await page.goto(`/catalog?q=${tag}`);
  const row = page.getByRole("row", { name: new RegExp(tag) });
  await expect(row.getByRole("cell", { name: "7", exact: true })).toBeVisible();
  const threshold = page.getByLabel(`Low stock threshold for ${tag} Fox`);
  await threshold.fill("9");
  await threshold.press("Enter");
  await expect
    .poll(async () => (await products(api, tag))[0]?.lowStockThreshold)
    .toBe(9);
  // The row refreshes after the save and would replace what is typed meanwhile.
  await page.reload();
  await expect(threshold).toHaveValue("9");
  await threshold.fill("1.5");
  await threshold.press("Enter");
  await expect(threshold).toHaveAttribute("aria-invalid", "true");
  expect((await products(api, tag))[0]?.lowStockThreshold).toBe(9);
});

test("changes type and variant of a selection, then archives and restores a product", async ({
  page,
  api,
  tag,
}) => {
  for (const name of ["A", "B"])
    await api.send("POST", "/products", { name: `${tag} ${name}` });
  await page.goto(`/catalog?q=${tag}`);
  for (const name of ["A", "B"])
    await page.getByRole("checkbox", { name: `Select ${tag} ${name}` }).click();
  await page.getByRole("button", { name: "Change to Sealed" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /^Change/ })
    .click();
  await expect
    .poll(async () => (await products(api, tag)).map((p) => p.kind))
    .toEqual(["sealed", "sealed"]);

  await page.getByRole("button", { name: `Actions for ${tag} A` }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(page.getByText(`Archived ${tag} A.`).first()).toBeVisible();
  await expect(page.getByRole("link", { name: `${tag} A` })).toHaveCount(0);
  await page.getByLabel("Show archived").click();
  await page.getByRole("button", { name: `Actions for ${tag} A` }).click();
  await page.getByRole("menuitem", { name: "Unarchive" }).click();
  await expect(page.getByText(`Restored ${tag} A.`).first()).toBeVisible();
});

test("merges three products by hand and undoes the merge from the product page", async ({
  page,
  api,
  tag,
}) => {
  for (const [name, quantity] of [
    ["A", 3],
    ["B", 2],
    ["C", 1],
  ] as const)
    await buy(api, `${tag} ${name}`, quantity, 10);
  await page.goto(`/catalog?q=${tag}`);
  await page
    .getByRole("checkbox", { name: "Select all products on this page" })
    .click();
  await page.getByRole("button", { name: "Merge into one" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Not on PokeWallet" }).click();
  await dialog.getByLabel(/Product name/).fill(`${tag} Final`);
  await dialog.getByRole("button", { name: /Review/ }).click();
  await dialog
    .getByRole("button", { name: /^Merge/ })
    .last()
    .click();
  await expect(dialog).toBeHidden();
  const active = (await products(api, tag)).filter((p) => !p.mergedIntoId);
  expect(active.map((p) => p.displayName)).toEqual([`${tag} Final`]);

  await page.goto(`/catalog/${active[0]?.id}`);
  await expect(page.getByRole("definition").first()).toHaveText("6");
  await page.getByRole("button", { name: "Undo merge" }).click();
  await expect
    .poll(async () =>
      (await products(api, tag))
        .filter((p) => !p.mergedIntoId)
        .map((p) => p.displayName),
    )
    .toEqual([`${tag} A`, `${tag} B`, `${tag} C`]);
});

test("links a selected product to its PokeWallet card", async ({
  page,
  api,
}) => {
  // The mock knows this card; an earlier run may have linked it already.
  const name = "Pikachu ex 238/191";
  for (const p of await api.get<Product[]>(
    "/products?q=Pikachu%20ex%20238&pageSize=200",
  ))
    await api.send("PATCH", `/products/${p.id}`, {
      archived: true,
      pokewalletCardId: null,
    });
  await buy(api, name, 1, 300, { product: { name, variant: "Holofoil" } });
  await page.goto("/catalog?q=Pikachu%20ex%20238");
  await page.getByRole("checkbox", { name: /^Select Pikachu ex/ }).click();
  await page.getByRole("button", { name: "Link to PokeWallet" }).click();
  await expect(page).toHaveURL(/\/catalog\/link$/);
  await expect(page.getByText(/Surging Sparks/).first()).toBeVisible();
  await page
    .getByRole("button", {
      name: "Link Pikachu ex 238/191 (Holofoil) to Pikachu ex 238/191",
    })
    .click();
  await expect
    .poll(async () => {
      const [p] = await api.get<Product[]>("/products?q=Pikachu%20ex%20238");
      return p?.pokewalletCardId;
    })
    .toBe("pk-e2e-pikachu-ex-238");
});

test("opens a product, shows its cost basis, and marks it as not on PokeWallet", async ({
  page,
  api,
  tag,
}) => {
  const { transaction } = await buy(api, `${tag} Fox`, 4, 2.5);
  await page.goto(`/catalog/${transaction.product.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    `${tag} Fox`,
  );
  await expect(page.getByRole("definition").nth(2)).toHaveText("$10.00");
  await page.getByRole("button", { name: "Not on PokeWallet" }).click();
  await expect
    .poll(
      async () =>
        (
          await api.get<{ pokewalletExcludedAt: string | null }>(
            `/products/${transaction.product.id}`,
          )
        ).pokewalletExcludedAt,
    )
    .not.toBeNull();
});
