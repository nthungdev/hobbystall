import type { Page } from "@playwright/test";
import { buy, expect, mintSession, signIn, test } from "./fixtures";

test("adds, renames and archives a supplier", async ({ page, tag }) => {
  await page.goto("/settings/locations");
  await page.getByLabel("New suppliers name").fill(`${tag} Shop`);
  await page.getByLabel("New suppliers name").press("Enter");
  await page.getByRole("button", { name: `Rename ${tag} Shop` }).click();
  const input = page.getByRole("textbox", { name: `Rename ${tag} Shop` });
  await input.fill(`${tag} Store`);
  await input.press("Enter");
  const item = page.getByRole("listitem").filter({ hasText: `${tag} Store` });
  await item.getByRole("button", { name: "Archive" }).click();
  await expect(item).toHaveCount(0);
  await page.getByLabel("Show archived").click();
  await expect(item).toBeVisible();
});

// The list shows the first 200 users by email, hence the leading 0.
test("invites a user, changes the role, and deactivates the account", async ({
  page,
  tag,
}) => {
  await page.goto("/settings/users");
  await page.getByRole("button", { name: "Invite" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Email/).fill("not-an-email");
  await dialog.getByLabel(/Display name/).fill(`${tag} User`);
  await dialog.getByRole("button", { name: "Add user" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/Email/).fill(`0-${tag}@e2e.example.invalid`);
  await dialog.getByRole("button", { name: "Add user" }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row", { name: new RegExp(`${tag} User`) });
  await row.getByRole("combobox").selectOption("editor");
  await expect(row.getByRole("combobox")).toHaveValue("editor");
  await row.getByRole("button", { name: "Deactivate" }).click();
  const confirm = page.getByRole("alertdialog");
  if (await confirm.isVisible())
    await confirm.getByRole("button", { name: /Deactivate/ }).click();
  await expect(row.getByText("Deactivated")).toBeVisible();
});

test("previews an import with a warning and an error, commits it, and undoes it", async ({
  page,
  api,
  tag,
}) => {
  const csv = [
    "Date,Where,Product name,Category,Qty,Price/Item,Total",
    `11/7/2026,${tag} Shop,${tag} Good,,2,10,20`,
    `11/7/2026,,${tag} Stale,,3,5,1`,
    `11/7/2026,,${tag} Bad,,1.5,5,`,
  ].join("\n");
  await page.goto("/settings/import");
  await page.locator("#import-file").setInputFiles({
    name: `${tag}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  const next = page.getByRole("button", { name: "Next" });
  await next.click();
  await page.getByLabel("Detect the header row automatically").click();
  await next.click();
  await expect(
    page
      .getByRole("list", { name: "Row warnings" })
      .getByText("Total in the file is 1.00; using qty × price = 15.00."),
  ).toBeVisible();
  await expect(
    page.getByText("Quantity must be a whole number.").first(),
  ).toBeVisible();
  await expect(page.getByLabel(/Skip.*error/i)).toBeChecked();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect
    .poll(async () =>
      (
        await api.get<{ total: number }[]>(
          `/transactions?q=${tag}&sort=total:asc`,
        )
      ).map((t) => t.total),
    )
    .toEqual([15, 20]);

  await buy(api, `${tag} Good`, 1, 1);
  await page.goto("/settings/import");
  await page.getByRole("button", { name: `Undo import of ${tag}.csv` }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(/1 catalog product/);
  await confirm.getByRole("button", { name: "Undo import" }).click();
  await expect(confirm).toBeHidden();
  await expect
    .poll(async () =>
      (await api.get<{ displayName: string }[]>(`/products?q=${tag}`)).map(
        (p) => p.displayName,
      ),
    )
    .toEqual([`${tag} Good`]);
});

test("filters the audit log and expands an entry", async ({
  page,
  api,
  tag,
}) => {
  const { transaction } = await buy(api, `${tag} Fox`, 1, 1);
  await page.goto(
    `/settings/audit?entityType=transaction&entityId=${transaction.id}`,
  );
  await expect(page.getByText("transaction.create").first()).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("table")
    .getByRole("button")
    .first()
    .click();
  await expect(page.getByText(`${tag} Fox`).first()).toBeVisible();
});

test("sets a pay rate and records and corrects a payment", async ({
  page,
  session,
}) => {
  await page.goto("/users");
  await page
    .getByRole("row", { name: new RegExp(session.name) })
    .getByRole("button", { name: "Manage pay" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Rate per entry").fill("1500");
  await dialog.getByRole("button", { name: "Save rate" }).click();
  await expect(page.getByText("Pay rate updated.").first()).toBeVisible();
  await dialog.getByLabel(/^Amount/).fill("2000");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Payment recorded.").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Correct" }).click();
  await dialog.getByLabel(/^Amount/).fill("2500");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Payment corrected.").first()).toBeVisible();
  await expect(dialog).toContainText(/Paid2[.,]500/);
});

test("market colors follow each user's own limits on every device", async ({
  page,
  api,
  tag,
  session,
  browser,
  baseURL,
}) => {
  await buy(api, `${tag} Fox`, 1, 50, { marketPrice: 100 });
  const color = (on: Page) =>
    on
      .getByRole("row")
      .filter({ hasText: `${tag} Fox` })
      .locator("[data-market-tone]");
  const ledger = `/transactions?q=${tag}`;
  await page.goto(ledger);
  await expect(color(page)).toHaveAttribute("data-market-tone", "neutral");

  await page.goto("/settings/market-colors");
  const buys = page.getByRole("form", { name: "Buys" });
  const first = buys.getByLabel("Buys, Green, up to");
  await first.fill("50");
  await buys.getByRole("button", { name: "Save" }).click();
  await expect(
    buys.getByText("Must be higher than the limit before it (50%)."),
  ).toBeVisible();
  await buys.getByLabel("Buys, Light green, below").fill("55.5");
  await buys.getByRole("button", { name: "Save" }).click();
  await expect(buys.getByText("Limits saved.")).toBeVisible();

  const device = await browser.newContext({ baseURL });
  await signIn(device, session.token, baseURL);
  const phone = await device.newPage();
  await phone.goto(ledger);
  await expect(color(phone)).toHaveAttribute("data-market-tone", "green");
  await device.close();

  const other = await browser.newContext({ baseURL });
  await signIn(other, mintSession("viewer").token, baseURL);
  const theirs = await other.newPage();
  await theirs.goto(ledger);
  await expect(color(theirs)).toHaveAttribute("data-market-tone", "neutral");
  await other.close();

  await buys.getByRole("button", { name: "Reset to default" }).click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(buys.getByText("Back to the default limits.")).toBeVisible();
  await page.goto(ledger);
  await expect(color(page)).toHaveAttribute("data-market-tone", "neutral");
});
