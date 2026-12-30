import {
  type Card,
  FIXTURE_IDS,
  type Product,
  type ProductMerge,
  productFixture,
} from "@hobbystall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import CatalogPage from "@/features/catalog/catalog-page";
import { mergeHistoryFor } from "@/features/catalog/merge-history";
import { mergeBlockReason } from "@/features/catalog/merge-selection";
import { renderApp } from "./render";
import { db } from "./setup";

const picked = vi.hoisted(() => ({ card: null as Card | null }));
vi.mock("@/components/product-search/product-search", () => ({
  ProductSearch: ({ onPickCard }: { onPickCard: (card: Card) => void }) => (
    <button type="button" onClick={() => onPickCard(picked.card!)}>
      Pick card
    </button>
  ),
}));

const product = (patch: Partial<Product>): Product => ({
  ...productFixture,
  id: crypto.randomUUID(),
  archivedAt: null,
  mergedIntoId: null,
  ...patch,
});
const row = (patch: Partial<ProductMerge>): ProductMerge => ({
  id: crypto.randomUUID(),
  sourceProductId: null,
  targetProductId: "t",
  createdAt: "2026-12-01T00:00:00Z",
  undoneAt: null,
  groupId: null,
  ...patch,
});

describe("mergeBlockReason", () => {
  it("allows 2 to 10 active products of one type", () => {
    expect(mergeBlockReason([product({}), product({})])).toBeNull();
    expect(mergeBlockReason([product({})])).toBe(
      "Choose at least 2 products to merge.",
    );
    expect(
      mergeBlockReason(Array.from({ length: 11 }, () => product({}))),
    ).toBe("Merge at most 10 products at a time.");
    expect(
      mergeBlockReason([
        product({ variant: "Normal" }),
        product({ variant: "Holofoil" }),
      ]),
    ).toBeNull();
    expect(
      mergeBlockReason([
        product({ kind: "card" }),
        product({ kind: "sealed" }),
      ]),
    ).toMatch(/Cards and sealed/);
    expect(
      mergeBlockReason([
        product({}),
        product({ archivedAt: "2026-01-01T00:00:00Z" }),
      ]),
    ).toBe("Archived products cannot be merged.");
  });
});

describe("mergeHistoryFor", () => {
  it("shows a multi-product merge as one entry and undoes it from its newest row", () => {
    const group = "g";
    const newest = row({
      sourceProductId: "b",
      targetProductId: "t",
      groupId: group,
      createdAt: "2026-12-02T00:00:02Z",
    });
    const oldest = row({
      sourceProductId: "a",
      targetProductId: "t",
      groupId: group,
      createdAt: "2026-12-02T00:00:01Z",
    });
    const single = row({
      sourceProductId: "x",
      targetProductId: "t",
      createdAt: "2026-12-01T00:00:00Z",
    });
    const entries = mergeHistoryFor([newest, oldest, single], "a");
    expect(entries).toEqual([
      {
        id: newest.id,
        sourceProductIds: ["a", "b"],
        targetProductId: "t",
        createdAt: newest.createdAt,
        undone: false,
        undoAvailable: true,
      },
    ]);
    expect(
      mergeHistoryFor([newest, oldest, single], "t").map(
        (entry) => entry.undoAvailable,
      ),
    ).toEqual([true, false]);
  });

  it("blocks undo while a later change touches any product of the group", () => {
    const later = row({
      sourceProductId: "t",
      targetProductId: "z",
      createdAt: "2026-12-03T00:00:00Z",
    });
    const grouped = [
      row({ sourceProductId: "b", groupId: "g" }),
      row({ sourceProductId: "a", groupId: "g" }),
    ];
    expect(mergeHistoryFor([later, ...grouped], "a")[0]!.undoAvailable).toBe(
      false,
    );
  });
});

describe("Merge products from the catalog", () => {
  const bar = () =>
    screen.getByRole("toolbar", { name: "Selected catalog products" });
  const box = () => db.products.find((p) => p.id === FIXTURE_IDS.productBox)!;
  const pack = () => db.products.find((p) => p.id === FIXTURE_IDS.productPack)!;

  async function selectBoxAndPack() {
    const user = userEvent.setup();
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", { name: "Select Booster Box" }),
    );
    expect(
      within(bar()).queryByRole("button", { name: "Merge into one" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("checkbox", { name: "Select Booster Pack" }),
    );
    return user;
  }

  it("shows Merge for 2 or more products and disables it with the reason for mixed types", async () => {
    const user = await selectBoxAndPack();
    expect(
      within(bar()).getByRole("button", { name: "Merge into one" }),
    ).toBeEnabled();
    await user.click(
      screen.getByRole("checkbox", {
        name: `Select ${productFixture.displayName}`,
      }),
    );
    const merge = within(bar()).getByRole("button", { name: "Merge into one" });
    expect(merge).toBeDisabled();
    expect(merge).toHaveAccessibleDescription(/Cards and sealed/);
  });

  it("merges by hand into a typed name and set, then clears the selection", async () => {
    const user = await selectBoxAndPack();
    await user.click(
      within(bar()).getByRole("button", { name: "Merge into one" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Merge products into one",
    });
    expect(
      within(dialog).getByRole("button", { name: "Review merge" }),
    ).toBeDisabled();
    await user.click(
      within(dialog).getByRole("radio", { name: "Not on PokeWallet" }),
    );
    const name = within(dialog).getByRole("textbox", { name: /Product name/ });
    await user.clear(name);
    await user.type(name, "Scarlet Booster Box");
    const set = within(dialog).getByRole("textbox", { name: "Set" });
    expect(set).toHaveValue(box().setName);
    await user.clear(set);
    await user.type(set, "Scarlet & Violet");
    await user.click(
      within(dialog).getByRole("button", { name: "Review merge" }),
    );

    const review = await within(dialog).findByRole("region", {
      name: "Review merge",
    });
    expect(review).toHaveTextContent("Scarlet Booster Box");
    expect(review).toHaveTextContent("Not on PokeWallet");
    expect(review).toHaveTextContent("keeps its record");
    await user.click(
      within(review).getByRole("button", { name: "Merge 2 products" }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    const survivor = [box(), pack()].find((p) => !p.mergedIntoId)!;
    expect(survivor).toMatchObject({
      name: "Scarlet Booster Box",
      setName: "Scarlet & Violet",
      pokewalletExcludedAt: expect.any(String),
    });
    expect([box(), pack()].find((p) => p.mergedIntoId)?.mergedIntoId).toBe(
      survivor.id,
    );
    expect(
      screen.queryByRole("toolbar", { name: "Selected catalog products" }),
    ).not.toBeInTheDocument();
  });

  it("merges into a PokeWallet card and adds a product from search", async () => {
    picked.card = db.cards[0]!;
    db.products.push({
      ...pack(),
      id: crypto.randomUUID(),
      name: "Booster Pack (old)",
      displayName: "Booster Pack (old)",
    });
    const user = await selectBoxAndPack();
    await user.click(
      within(bar()).getByRole("button", { name: "Merge into one" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Merge products into one",
    });
    await user.type(
      within(dialog).getByRole("searchbox", { name: /Add a product/ }),
      "old",
    );
    await user.click(
      await within(dialog).findByRole("button", {
        name: /Add Booster Pack \(old\)/,
      }),
    );
    expect(
      within(dialog).getByRole("heading", { name: "Products to merge (3)" }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Pick card" }));
    await user.click(
      within(dialog).getByRole("button", { name: "Review merge" }),
    );
    const review = await within(dialog).findByRole("region", {
      name: "Review merge",
    });
    expect(review).toHaveTextContent("Linked to PokeWallet");
    await user.click(
      within(review).getByRole("button", { name: "Merge 3 products" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      db.products.filter((p) => p.name.startsWith("Booster") && p.mergedIntoId),
    ).toHaveLength(2);
    expect(
      db.products.find(
        (p) => p.pokewalletCardId === picked.card!.id && p.kind === "sealed",
      ),
    ).toBeDefined();
  });

  describe("with different variants", () => {
    const NAME = "Testmon 001/100";
    const card = (prices: [string, number][] | null): Card => ({
      ...db.cards[0]!,
      id: "pk-testmon",
      name: "Testmon",
      number: "001/100",
      productType: "card",
      tcgplayer: prices && {
        url: "",
        prices: prices.map(([variant, market]) => ({
          variant,
          market,
          low: market,
          mid: market,
          high: market,
          directLow: null,
          updatedAt: "2026-11-07T00:00:00Z",
        })),
      },
    });

    async function openDialog() {
      for (const variant of ["Normal", "Holofoil"] as const) {
        db.products.push(
          product({
            name: NAME,
            variant,
            displayName: variant === "Normal" ? NAME : `${NAME} (${variant})`,
            pokewalletCardId: null,
          }),
        );
      }
      const user = userEvent.setup();
      renderApp(<CatalogPage />, { route: "/catalog" });
      await user.click(
        await screen.findByRole("checkbox", { name: `Select ${NAME}` }),
      );
      await user.click(
        screen.getByRole("checkbox", { name: `Select ${NAME} (Holofoil)` }),
      );
      await user.click(
        within(bar()).getByRole("button", { name: "Merge into one" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Merge products into one",
      });
      return {
        user,
        dialog,
        variant: within(dialog).getByRole("combobox", {
          name: /Final variant/,
        }),
        review: within(dialog).getByRole("button", { name: "Review merge" }),
      };
    }

    it("requires a final variant for a manual merge, warns about average cost, and merges into it", async () => {
      const { user, dialog, variant, review } = await openDialog();
      await user.click(
        within(dialog).getByRole("radio", { name: "Not on PokeWallet" }),
      );
      expect(variant).toHaveValue("");
      expect(review).toBeDisabled();
      expect(
        within(dialog).getByText("Choose the final variant."),
      ).toBeInTheDocument();
      await user.selectOptions(variant, "Holofoil");
      await user.click(review);
      const region = await within(dialog).findByRole("region", {
        name: "Review merge",
      });
      expect(region).toHaveTextContent(`${NAME} (Holofoil)`);
      expect(within(region).getByRole("status")).toHaveTextContent(
        /average cost is recalculated over all buys/,
      );
      await user.click(
        within(region).getByRole("button", { name: "Merge 2 products" }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      const rows = db.products.filter((p) => p.name === NAME);
      const survivor = rows.find((p) => !p.mergedIntoId)!;
      expect(survivor).toMatchObject({
        variant: "Holofoil",
        displayName: `${NAME} (Holofoil)`,
      });
      expect(rows.find((p) => p.mergedIntoId)?.mergedIntoId).toBe(survivor.id);
    });

    it("preselects the only priced variant of the card, and keeps a variant the user chose", async () => {
      picked.card = card([["Holofoil", 2.5]]);
      const { user, dialog, variant, review } = await openDialog();
      await user.click(
        within(dialog).getByRole("button", { name: "Pick card" }),
      );
      expect(variant).toHaveValue("Holofoil");
      expect(variant).toHaveAccessibleDescription(/only has a Holofoil price/);
      expect(review).toBeEnabled();
      await user.selectOptions(variant, "Normal");
      expect(variant).toHaveAccessibleDescription(/no Normal price/);
      await user.click(
        within(dialog).getByRole("button", { name: "Pick card" }),
      );
      expect(variant).toHaveValue("Normal");
    });

    it("requires a choice when the card has several priced variants, or the preselecting card is dropped", async () => {
      picked.card = card([
        ["Normal", 1],
        ["Holofoil", 2.5],
      ]);
      const { user, dialog, variant, review } = await openDialog();
      await user.click(
        within(dialog).getByRole("button", { name: "Pick card" }),
      );
      expect(variant).toHaveValue("");
      expect(review).toBeDisabled();
      picked.card = { ...card([["Holofoil", 2.5]]), id: "pk-other" };
      await user.click(
        within(dialog).getByRole("button", { name: "Pick card" }),
      );
      expect(variant).toHaveValue("Holofoil");
      await user.click(
        within(dialog).getByRole("radio", { name: "Not on PokeWallet" }),
      );
      expect(variant).toHaveValue("");
      expect(review).toBeDisabled();
    });

    it("forgets the chosen variant once the remaining products share one", async () => {
      db.products.push(
        product({
          name: "Testmon old",
          variant: "Normal",
          displayName: "Testmon old",
          pokewalletCardId: null,
        }),
      );
      const { user, dialog, variant } = await openDialog();
      const add = async (query: string, name: RegExp) => {
        await user.type(
          within(dialog).getByRole("searchbox", { name: /Add a product/ }),
          query,
        );
        await user.click(await within(dialog).findByRole("button", { name }));
      };
      await user.selectOptions(variant, "Holofoil");
      await add("Testmon old", /Add Testmon old/);
      expect(variant).toHaveValue("Holofoil");
      await user.click(
        within(dialog).getByRole("button", {
          name: `Remove ${NAME} (Holofoil)`,
        }),
      );
      expect(
        within(dialog).queryByRole("combobox", { name: /Final variant/ }),
      ).not.toBeInTheDocument();
      await add("001/100", /Add Testmon 001\/100 \(Holofoil\)/);
      expect(
        within(dialog).getByRole("combobox", { name: /Final variant/ }),
      ).toHaveValue("");
    });

    it("loads the prices of a card that came without them before preselecting", async () => {
      picked.card = card(null);
      db.cards.push(card([["Holofoil", 2.5]]));
      const { user, dialog, variant } = await openDialog();
      await user.click(
        within(dialog).getByRole("button", { name: "Pick card" }),
      );
      await waitFor(() => expect(variant).toHaveValue("Holofoil"));
    });
  });

  it("asks for no variant when the products share one", async () => {
    const user = await selectBoxAndPack();
    await user.click(
      within(bar()).getByRole("button", { name: "Merge into one" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Merge products into one",
    });
    expect(
      within(dialog).queryByRole("combobox", { name: /Final variant/ }),
    ).not.toBeInTheDocument();
  });

  it("shows why the preview was refused and keeps the form", async () => {
    db.products.push({
      ...pack(),
      id: crypto.randomUUID(),
      name: "Taken Name",
      displayName: "Taken Name",
    });
    const user = await selectBoxAndPack();
    await user.click(
      within(bar()).getByRole("button", { name: "Merge into one" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Merge products into one",
    });
    await user.click(
      within(dialog).getByRole("radio", { name: "Not on PokeWallet" }),
    );
    const name = within(dialog).getByRole("textbox", { name: /Product name/ });
    await user.clear(name);
    await user.type(name, "Taken Name");
    await user.click(
      within(dialog).getByRole("button", { name: "Review merge" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "already uses this name",
    );
    expect(
      within(dialog).getByRole("button", { name: "Review merge" }),
    ).toBeEnabled();
  });
});
