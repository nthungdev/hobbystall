import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import CatalogPage from "@/features/catalog/catalog-page";
import { inventoryRows } from "@/mocks/db";
import { renderApp } from "./render";
import { db } from "./setup";

const COUNT = 230;
const nameOf = (index: number) =>
  `Stock item ${String(index).padStart(3, "0")}`;

/** Replaces the catalog with COUNT products; product N was bought N times over, so each has its own quantity. */
function seedStockedCatalog() {
  const template = db.products[0]!;
  const buy = db.transactions.find((t) => t.type === "buy" && !t.voidedAt)!;
  db.products = Array.from({ length: COUNT }, (_, i) => ({
    ...template,
    id: crypto.randomUUID(),
    name: nameOf(i + 1),
    displayName: nameOf(i + 1),
    archivedAt: null,
  }));
  db.transactions = db.products.map((product, i) => ({
    ...buy,
    id: crypto.randomUUID(),
    product,
    quantity: i + 1,
    total: i + 1,
  }));
  db.conversions = [];
}

function stockCell(name: string): HTMLElement {
  const row = screen.getByRole("link", { name }).closest("tr")!;
  const column = screen
    .getAllByRole("columnheader")
    .findIndex((th) => th.textContent === "In stock");
  return row.cells[column]!;
}

describe("Catalog In stock column", () => {
  it("shows every quantity on a page past the first 200 inventory rows", async () => {
    seedStockedCatalog();
    expect(inventoryRows(db)).toHaveLength(COUNT);
    renderApp(<CatalogPage />, { route: "/catalog?page=5" });
    await screen.findByRole("link", { name: nameOf(201) });
    await waitFor(() =>
      expect(stockCell(nameOf(201))).toHaveTextContent(/^201$/),
    );
    for (let i = 201; i <= COUNT; i++)
      expect(stockCell(nameOf(i))).toHaveTextContent(new RegExp(`^${i}$`));
  });

  it("loads the quantities of the next page after paging", async () => {
    seedStockedCatalog();
    const user = userEvent.setup();
    renderApp(<CatalogPage />, { route: "/catalog?page=4" });
    await screen.findByRole("link", { name: nameOf(151) });
    await waitFor(() =>
      expect(stockCell(nameOf(151))).toHaveTextContent(/^151$/),
    );
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("link", { name: nameOf(230) });
    await waitFor(() =>
      expect(stockCell(nameOf(230))).toHaveTextContent(/^230$/),
    );
  });

  it("shows a dash for a product that was never bought or sold", async () => {
    seedStockedCatalog();
    db.transactions = db.transactions.filter(
      (t) => t.product.id !== db.products[COUNT - 1]!.id,
    );
    renderApp(<CatalogPage />, { route: "/catalog?page=5" });
    await screen.findByRole("link", { name: nameOf(229) });
    await waitFor(() =>
      expect(stockCell(nameOf(229))).toHaveTextContent(/^229$/),
    );
    expect(stockCell(nameOf(230))).toHaveTextContent(/^—$/);
  });
});
