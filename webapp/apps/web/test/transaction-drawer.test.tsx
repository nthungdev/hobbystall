import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import TransactionDrawer from "@/features/transactions/transaction-drawer";
import { renderApp } from "./render";
import { db } from "./setup";

describe("TransactionDrawer", () => {
  it("prefills a new sell from URL params", async () => {
    renderApp(<TransactionDrawer />, {
      route:
        "/transactions/new?type=sell&product=Charizard+ex&set=151&variant=Holofoil&price=42.50&market=45.00",
    });

    expect(
      await screen.findByRole("heading", { name: "New sell" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Product name/)).toHaveValue("Charizard ex");
    expect(screen.getByLabelText("Variant")).toHaveValue("Holofoil");
    expect(screen.getByLabelText(/Sell price/)).toHaveValue("42.50");
    expect(screen.getByLabelText("Market price")).toHaveValue("45.00");
  });

  it("loads an existing transaction for amend mode", async () => {
    const existing = db.transactions[0]!;
    renderApp(<TransactionDrawer />, {
      route: `/transactions/new?amend=${existing.id}`,
    });

    expect(
      await screen.findByRole("heading", { name: "Edit transaction" }),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText(/Product name/)).toHaveValue(
      existing.product.name,
    );
  });

  it("loads a product from inventory when productId is provided", async () => {
    const product = db.products[0]!;
    renderApp(<TransactionDrawer />, {
      route: `/transactions/new?type=buy&productId=${product.id}`,
    });

    expect(
      await screen.findByRole("heading", { name: "New buy" }),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText(/Product name/)).toHaveValue(
      product.name,
    );
  });
});
