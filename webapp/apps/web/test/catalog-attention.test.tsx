import { INTERNAL_ERROR_MESSAGE } from "@hobbystall/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import CatalogPage from "@/features/catalog/catalog-page";
import { fail } from "@/mocks/handlers";
import { renderApp } from "./render";
import { db, server } from "./setup";

describe("Catalog attention", () => {
  beforeEach(() => {
    db.products = db.products.map((product) => ({
      ...product,
      needsAttention: false,
    }));
  });
  it("shows an admin global active count independent of search and filters flagged rows", async () => {
    const user = userEvent.setup();
    db.products[0]!.needsAttention = true;
    db.products[1]!.needsAttention = true;
    db.products[1]!.archivedAt = new Date().toISOString();
    renderApp(<CatalogPage />, { route: "/catalog?q=unmatched-search" });
    const count = await screen.findByRole("button", {
      name: "Needs attention (1)",
    });
    await user.click(count);
    expect(screen.getByTestId("location")).toHaveTextContent(
      "needsAttention=true",
    );
    expect(count).toHaveAttribute("aria-pressed", "true");
    expect(count).toHaveTextContent("(1)");
    expect(
      screen.queryAllByRole("img", { name: "Needs attention" }),
    ).toHaveLength(0);
    await user.clear(screen.getByRole("searchbox", { name: "Search" }));
    const warning = await screen.findByRole("img", { name: "Needs attention" });
    expect(warning.closest("tr")).toHaveClass("bg-warning-soft");
    expect(screen.getAllByRole("checkbox", { name: /^Select / })).toHaveLength(
      2,
    );
  });

  it("lets an editor flag but hides global counts and Solve", async () => {
    const user = userEvent.setup();
    db.role = "editor";
    const product = db.products[0]!;
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("button", {
        name: `Actions for ${product.displayName}`,
      }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: "Flag for attention" }),
    );
    await waitFor(() => expect(product.needsAttention).toBe(true));
    expect(
      await screen.findByRole("img", { name: "Needs attention" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Needs attention/ }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: `Actions for ${product.displayName}`,
      }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "Solve attention flag" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Flag for attention" }),
    ).not.toBeInTheDocument();
  });

  it("lets an admin solve and updates the global count", async () => {
    const user = userEvent.setup();
    const product = db.products[0]!;
    product.needsAttention = true;
    renderApp(<CatalogPage />, { route: "/catalog?needsAttention=true" });
    await screen.findByRole("button", { name: "Needs attention (1)" });
    await user.click(
      screen.getByRole("button", {
        name: `Actions for ${product.displayName}`,
      }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: "Solve attention flag" }),
    );
    await waitFor(() => expect(product.needsAttention).toBe(false));
    expect(
      await screen.findByRole("button", { name: "Needs attention (0)" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: "Needs attention" }),
    ).not.toBeInTheDocument();
  });

  it("keeps viewer rows read-only while displaying warnings", async () => {
    const user = userEvent.setup();
    db.role = "viewer";
    db.products[0]!.needsAttention = true;
    renderApp(<CatalogPage />, { route: "/catalog" });
    await screen.findByRole("img", { name: "Needs attention" });
    await user.click(
      screen.getByRole("button", {
        name: `Actions for ${db.products[0]!.displayName}`,
      }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "Flag for attention" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Solve attention flag" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: /Select / }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Needs attention/ }),
    ).not.toBeInTheDocument();
  });

  it("reports failed attention updates without removing the warning", async () => {
    const user = userEvent.setup();
    const product = db.products[0]!;
    product.needsAttention = true;
    server.use(
      http.patch("*/api/products/:id/attention", () =>
        fail(500, "INTERNAL", "Could not solve this flag."),
      ),
    );
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("button", {
        name: `Actions for ${product.displayName}`,
      }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: "Solve attention flag" }),
    );
    expect(await screen.findByText(INTERNAL_ERROR_MESSAGE)).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Needs attention" }),
    ).toBeInTheDocument();
    expect(product.needsAttention).toBe(true);
  });
});
